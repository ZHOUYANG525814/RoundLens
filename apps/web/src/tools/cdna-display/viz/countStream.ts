import { createCountSummary, type CountRow, type CountSummary } from "./countSummary";

// Narrow projection of our own *completed* matrix. The compact serializer
// restricts these leading columns to unquoted identifiers and integers.
// Never accept arbitrary user CSV, and fail if the source schema changes.
const encoder = new TextEncoder();
export type CountLevel = "Peptide" | "DNA";
export function countHeader(samples: string[], level: CountLevel = "Peptide") {
  const header = ["Peptide_Seq", ...samples.map(s => "Count_" + s)];
  if (level === "DNA") header.unshift("DNA_Seq");
  return header;
}

export type TableCheck = { level?: CountLevel; samples: string[]; rows: number; columns: { total: number }[] };
export async function* matrixRows(
  source: Blob | null, summary: TableCheck, signal?: AbortSignal, compact = false,
  accept?: (id: string, counts: number[]) => void | boolean,
  // Custom exports opt into chunk boundaries for progress and backpressure.
  exportChunks = false,
) {
  const paired = summary.level === "DNA";
  if (paired && (!compact || !exportChunks || !accept)) throw new Error("Expected a paired export.");
  const header = countHeader(summary.samples, summary.level);
  const compactHeader = header.join(",");
  const expected = [header[0], "Dominant_DNA_Seq", ...header.slice(1)].join(",") + ",";
  if (!source) {
    if (summary.rows) throw new Error("Missing source table.");
    return;
  }
  let seen = 0;
  let first = true;
  let carry = "";
  const sums = summary.columns.map(() => 0);
  const counts = sums.slice();
  const reader = source.stream().getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { value, done } = await reader.read();
      const text = carry + decoder.decode(value, { stream: !done });
      const batch: string[] = [];
      let pos = 0;
      while (pos < text.length) {
        const end = text.indexOf("\n", pos);
        if (end < 0) break;
        const row = text.slice(pos, end);
        pos = end + 1;
        if (first) {
          if (compact ? row !== compactHeader : !row.startsWith(expected)) throw new Error("Unexpected matrix header.");
          first = false;
          continue;
        }
        const offset = compact && !paired ? 1 : 2;
        const cells = compact ? row.split(",") : row.split(",", 2 + sums.length);
        if (cells.length !== offset + sums.length || !cells[0] || /["\r]/.test(cells[0] + cells[1])) {
          throw new Error("Invalid count row.");
        }
        for (let i = 0; i < sums.length; i++) {
          const v = cells[i + offset]!;
          const n = Number(v);
          if (!/^(0|[1-9]\d*)$/.test(v) || !Number.isSafeInteger(n) || !Number.isSafeInteger(sums[i]! + n)) {
            throw new Error("Invalid count value.");
          }
          sums[i] = sums[i]! + n;
          counts[i] = n;
        }
        seen++;
        if (accept) {
          const peptide = cells[paired ? 1 : 0]!;
          if (exportChunks && !/^[A-Z*]{1,64}$/.test(peptide)) throw new Error("Invalid peptide identifier.");
          if (paired && !/^[ACGTRYSWKMBDHVN]{1,192}$/i.test(cells[0])) throw new Error("Invalid DNA identifier.");
          // Both identifier columns have been validated as unquoted ASCII.
          const keep = accept(paired ? cells[0] + "," + peptide : peptide, counts);
          if (exportChunks && keep) batch.push(row);
          continue;
        }
        if (!compact) cells.splice(1, 1);
        batch.push(cells.join(",") + "\n");
      }
      carry = text.slice(pos);
      if (compact && carry.length > Math.max(compactHeader.length, paired ? 384 : 256)) throw new Error("Oversized count row.");
      if (batch.length || exportChunks) yield batch;
      if (done) break;
    }
    if (first || carry || seen !== summary.rows || sums.some((n, i) => n !== summary.columns[i]!.total)) {
      throw new Error("Incomplete count table. Check the original matrix.");
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function countStream(source: Blob | null, summary: CountSummary) {
  const batches = matrixRows(source, summary);
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) { controller.enqueue(encoder.encode(countHeader(summary.samples).join(",") + "\n")); },
    async pull(controller) {
      const { value, done } = await batches.next();
      if (done) controller.close();
      else controller.enqueue(encoder.encode(value.join("")));
    },
    async cancel() { await batches.return(undefined); },
  });
}

// Only look up an exact label on explicit request. Do not associate the
// existing DNA form value with a row, or infer a reference from abundance.
export async function findReference(source: Blob | null, summary: CountSummary, id: string, signal: AbortSignal, compact = false): Promise<CountRow | null> {
  if (!id || /[,"\r\n]/.test(id)) return null;
  const top = summary.top.find(r => r.id === id);
  if (top) return top;
  const prefix = id + ",";
  let lastYield = performance.now();
  for await (const batch of matrixRows(source, summary, signal, compact)) {
    const match = batch.find(row => row.startsWith(prefix));
    if (match) return { id, counts: match.slice(prefix.length).split(",").map(Number) };
    if (performance.now() - lastYield > 40) {
      await new Promise(resolve => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
  }
  return null;
}

// Consume each compact t6 row in the worker without serializing a second
// matrix or retaining peptide identifiers. The stream checks the header,
// row count and column totals against the completed job before returning.
export async function summarizeCounts(source: Blob, samples: string[], rows: number, totals: number[]) {
  const reducer = createCountSummary(samples, false);
  const check = { samples, rows, columns: totals.map(total => ({ total })) };
  const stream = matrixRows(source, check, undefined, true, reducer.accept);
  // Callback mode consumes every row before returning, without yielding batches.
  if (!(await stream.next()).done) throw new Error("Unexpected summary output.");
  return reducer.finish(rows, totals);
}

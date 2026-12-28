import type { CountRow, CountSummary } from "./countSummary";

// Narrow projection of our own *completed* matrix. The compact serializer
// restricts these leading columns to unquoted identifiers and integers.
// Never accept arbitrary user CSV, and fail if the source schema changes.
const encoder = new TextEncoder();
function countHeader(samples: string[]) {
  return ["Peptide_Seq", ...samples.map(s => "Count_" + s)];
}

async function* matrixRows(source: Blob | null, summary: CountSummary, signal?: AbortSignal, compact = false) {
  const header = countHeader(summary.samples);
  const expected = [header[0], "Dominant_DNA_Seq", ...header.slice(1)].join(",") + ",";
  if (!source) {
    if (summary.rows) throw new Error("Missing source table.");
    return;
  }
  let seen = 0;
  let first = true;
  let carry = "";
  const sums = summary.columns.map(() => 0);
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
          if (compact ? row !== header.join(",") : !row.startsWith(expected)) throw new Error("Unexpected matrix header.");
          first = false;
          continue;
        }
        const offset = compact ? 1 : 2;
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
        }
        seen++;
        if (!compact) cells.splice(1, 1);
        batch.push(cells.join(",") + "\n");
      }
      carry = text.slice(pos);
      if (batch.length) yield batch;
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

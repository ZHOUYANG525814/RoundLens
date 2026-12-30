import { countHeader, matrixRows, type CountLevel, type TableCheck } from "../viz/countStream";
import type { PipelineOutcome } from "../../../worker/types";

export const MAX_RANKED_ROWS = 100;
export const DISK_THRESHOLD = 16 * 1024 * 1024;

export function separateDna(outcome: PipelineOutcome) {
  const workspace = outcome.partitioned;
  const dna = workspace?.dna;
  if (!dna || !workspace || dna.file === workspace.file || dna.file.name === workspace.file.name ||
      !Number.isSafeInteger(dna.rows) || dna.rows < 0) return undefined;
  return dna;
}

type Pair = { earlier: number; later: number };
export type Selection =
  | { kind: "filtered"; minimum: number }
  | ({ kind: "top"; minimum: number } & Pair);
export interface ExportDetails {
  level: CountLevel;
  name: string;
  selection: Selection;
  sourceRows: number;
  passing: number;
  written: number;
}
export type RequestData = {
  source: File; folder: string; table: TableCheck; selection: Selection; name: string;
};
export type Reply =
  | { type: "progress"; rows: number }
  | { type: "done"; file: Blob; details: ExportDetails }
  | { type: "error"; message: string };

// Use the completed run, never a chart preview or a possibly edited design.
export function tableFor(outcome: PipelineOutcome, level: CountLevel = "Peptide"): TableCheck {
  const saved = JSON.parse(outcome.runStatsJson).counting;
  const file = outcome.partitioned?.file;
  if (file && saved?.bytes !== undefined && file.size !== saved.bytes)
    throw Error("Saved table size has changed. Resume and verify the run.");
  const samples = outcome.roundNames;
  const columns = samples.map(s => ({ total: outcome.statsByRound[s]!.passed_qc }));
  if (saved?.samples?.length !== samples.length || saved?.counts?.length !== samples.length ||
      samples.some((s,i) => saved.samples[i] !== s || saved.counts[i] !== columns[i]!.total)) {
    throw Error("Saved table and QC totals disagree.");
  }
  if (level === "DNA") {
    const dna = separateDna(outcome);
    if (!dna) throw Error("No separate DNA count table for this run.");
    if (saved.dna?.bytes !== dna.file.size || saved.dna?.rows !== dna.rows)
      throw Error("Saved DNA table metadata has changed. Resume and verify the run.");
    return { level, samples, columns, rows: dna.rows };
  }
  return { level, samples, columns, rows: saved.rows };
}

export function validateSelection({ samples, rows, columns }: TableCheck, choice: Selection) {
  if (!Number.isSafeInteger(rows) || rows < 0 || !samples.length || samples.length > 8 ||
      new Set(samples).size !== samples.length || samples.some(n => !/^[A-Za-z0-9_-]{1,50}$/.test(n)) ||
      columns.length !== samples.length || columns.some(c => !Number.isSafeInteger(c.total) || c.total < 0))
    throw Error("Invalid saved count metadata.");
  if (!Number.isSafeInteger(choice.minimum) || choice.minimum < 0)
    throw Error("Enter a nonnegative integer.");
  if (choice.kind === "filtered") return;
  if (choice.kind !== "top") throw Error("Unknown table selection.");
  const { earlier, later } = choice;
  if (!Number.isInteger(earlier) || !Number.isInteger(later) ||
      earlier < 0 || later >= samples.length || earlier >= later)
    throw Error("Select two different rounds in table order.");
  if (!columns[earlier]!.total || !columns[later]!.total) throw Error("Both rounds need positive totals.");
}

interface Item { id: string; values: number[] }

// The full-column normalization factor is constant for a selected pair.
// Compare fractions exactly, including near-ties above the safe product range.
function fraction(a: number, b: number, c: number, d: number) {
  const left = a * d, right = c * b;
  if (Number.isSafeInteger(left) && Number.isSafeInteger(right)) return left - right;
  const diff = BigInt(a) * BigInt(d) - BigInt(c) * BigInt(b);
  return diff > 0n ? 1 : diff < 0n ? -1 : 0;
}

class BoundedRanking {
  private heap: Item[] = [];
  constructor(private pair: Pair) {}
  // Positive means the incoming row ranks ahead of b. The root ranks last.
  private compare(id: string, v: number[], b: Item) {
    const { earlier, later } = this.pair;
    const delta = fraction(v[later]!, v[earlier]!, b.values[later]!, b.values[earlier]!);
    return delta || (id < b.id ? 1 : id > b.id ? -1 : 0);
  }
  add(id: string, values: number[]) {
    const h = this.heap;
    if (h.length < MAX_RANKED_ROWS) {
      let i = h.length;
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (this.compare(id, values, h[parent]!) >= 0) break;
        h[i] = h[parent]!;
        i = parent;
      }
      h[i] = { id, values: values.slice() };
    } else {
      if (this.compare(id, values, h[0]!) <= 0) return;
      let i = 0;
      while (2 * i + 1 < h.length) {
        let j = 2 * i + 1;
        if (j + 1 < h.length && this.compare(h[j]!.id, h[j]!.values, h[j+1]!) > 0) j++;
        if (this.compare(id, values, h[j]!) <= 0) break;
        h[i] = h[j]!;
        i = j;
      }
      h[i] = { id, values: values.slice() };
    }
  }
  finish() {
    return this.heap.sort((a,b) => -this.compare(a.id, a.values, b));
  }
}

// The sink must stage data until this function resolves. A truncated file
// can pass all earlier row checks but fail the final conservation check.
export async function exportCounts(source: Blob, table: TableCheck, selection: Selection, name: string,
  sink: (text: string) => Promise<void>, signal: AbortSignal, progress: (n: number) => void) {
  validateSelection(table, selection);
  signal.throwIfAborted();
  const { columns, samples } = table;
  const header = countHeader(samples, table.level);
  const ranking = selection.kind === "top" ? new BoundedRanking(selection) : null;
  let seen = 0, passing = 0, written = 0;
  function accept(id: string, v: number[]) {
    seen++;
    // The same strict gate applies to all columns, including unselected rounds.
    // Even at a threshold of zero the denominator is positive after this gate.
    for (const count of v) if (count <= selection.minimum) return false;
    passing++;
    if (!ranking) return true;
    ranking.add(id, v);
    return false;
  }
  if (ranking) {
    header.unshift("Rank");
    header.push("Normalized_ratio");
  }
  await sink(header.join(",") + "\n");
  let last = performance.now();
  for await (const batch of matrixRows(source, table, signal, true, accept, true)) {
    signal.throwIfAborted();
    if (batch.length) {
      await sink(batch.join("\n") + "\n");
      written += batch.length;
    }
    if (performance.now() - last >= 150) {
      progress(seen);
      await new Promise(resolve => setTimeout(resolve, 0));
      last = performance.now();
    }
  }
  signal.throwIfAborted();
  if (ranking && selection.kind === "top") {
    const { earlier, later } = selection;
    const lines = ranking.finish().map(({id, values}, i) => {
      const a = values[later]! / columns[later]!.total;
      const b = values[earlier]! / columns[earlier]!.total;
      return [String(i+1), id, ...values.map(String), String(a / b)].join(",");
    });
    if (lines.length) await sink(lines.join("\n") + "\n");
    written = lines.length;
  }
  signal.throwIfAborted();
  return { name, level: table.level ?? "Peptide", selection, sourceRows: seen, passing, written } satisfies ExportDetails;
}

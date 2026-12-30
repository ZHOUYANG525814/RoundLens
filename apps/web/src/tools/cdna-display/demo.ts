// Deterministic teaching data. Keep the two-round parity fixture independent
// so the tutorial can show repeated peptides and several different QC paths.
import type { RoundForm } from "@/state/useRunStore";

const forwards = [
  "GTCAATGCCTAGAGGCTCAGATCG", "GTCAATGCCTAGAGGCTCAGATTG",
  "GTCAATGCCTAGAGCTGTATCCGA", "GTCAATGCCTAGAGACTAGTGGCA",
];
const reverse = "GCATCGATCGATCGATCGATTG";
const reverseAnchor = "CAATCGATCGATCGATCGATGC";
const codons = ["GCT", "TGT", "GAT", "GAA", "TTT", "GGT", "CAT", "ATT", "AAA", "CTT"];
const copies = [
  // Number of distinct peptides observed once, twice, three times, etc.
  [300, 100, 50, 20, 10, 5, 2, 1],
  [180, 80, 40, 25, 15, 10, 5, 3, 2, 1],
  [90, 55, 35, 20, 10, 10, 8, 5, 3, 2],
  [40, 30, 20, 15, 10, 8, 6, 4, 3, 2],
];
const repeats = [[12, 14, 16], [24, 36, 52], [48, 82, 124], [85, 154, 258]];

function codingWindow(id: number) {
  // Distinct synthetic identifiers encoded as 12 codons.
  return String(100000000000 + id * 7919).split("").map(d => codons[Number(d)]).join("");
}

export const DEMO_ROUNDS: ReadonlyArray<Omit<RoundForm, "id">> = forwards.map((fwPrimer, i) => ({
  name: `Round_${i}`, fwPrimer, rvPrimer: reverse, cdsStart: 1, cdsEnd: 36, sources: [],
}));
export const DEMO_REFERENCE = forwards.map(fw => fw + codingWindow(0) + reverseAnchor).join("NNNNN");

// Keep the teaching-data warning even if the user renames the project.
const demoFiles = new WeakSet<File>();
export function isDemoFile(file: File) { return demoFiles.has(file); }

export async function loadDemoFastq(): Promise<File> {
  const records: string[] = [];
  function add(n: number, seq: string, quality = "I".repeat(seq.length)) {
    for (let i = 0; i < n; i++) records.push(`@synthetic_${records.length}\n${seq}\n+\n${quality}\n`);
  }
  forwards.forEach((fw, i) => {
    const read = (id: number) => fw + codingWindow(id) + reverseAnchor;
    // Two distinct spellings of the first synthetic label. Keep all peptide
    // counts and QC totals unchanged so both output modes share a reference.
    repeats[i]!.forEach((n, id) => {
      const alternate = id === 0 ? Math.floor(n / 2) : 0;
      add(n - alternate, read(id));
      if (alternate) add(alternate, fw + "TGC" + codingWindow(id).slice(3) + reverseAnchor);
    });
    let id = 3;
    copies[i]!.forEach((size, bin) => {
      for (let j = 0; j < size; j++) add(bin + 1, read(id++));
    });
    add(30 - i * 4, fw + codingWindow(0).slice(0, 15));
    add(18 + i * 3, fw + "TAA" + codingWindow(0).slice(3) + reverseAnchor);
    add(24 - i * 2, read(0), "I".repeat(fw.length) + "$".repeat(36) + "I".repeat(reverseAnchor.length));
  });
  add(120, "A".repeat(82), "$".repeat(82));
  add(80, "C".repeat(82));
  const file = new File(records, "synthetic_four_rounds.fastq", { type: "application/octet-stream" });
  demoFiles.add(file);
  return file;
}

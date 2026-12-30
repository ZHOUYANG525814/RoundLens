import { encodeDna, decodeDna } from "../../apps/web/src/worker/t6/dna.mjs";
export { encodeDna, decodeDna };

// Tiny oracle for a supplied association. Production partitions and checkpoint
// files are intentionally out of scope until storage costs have been measured.
export function pairedTables(records, rounds) {
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 8 || records.length > 10000)
    throw Error("Outside the small-fixture limit");
  const byDna = new Map(), byLabel = new Map();
  for (const { dna, label, round } of records) {
    if (!Number.isInteger(round) || round < 0 || round >= rounds || !label) throw Error("Bad record");
    const packed = encodeDna(dna);
    const key = String.fromCharCode(...packed);
    let row = byDna.get(key);
    if (!row) {
      row = { packed, label, counts: Array(rounds).fill(0) };
      byDna.set(key, row);
    }
    if (row.label !== label) throw Error("Conflicting labels for the same key");
    row.counts[round]++;
  }
  const dna = Array.from(byDna.values(), ({ packed, label, counts }) => {
    if (!byLabel.has(label)) byLabel.set(label, Array(rounds).fill(0));
    const totals = byLabel.get(label);
    counts.forEach((n, i) => { totals[i] += n; });
    return { dna: decodeDna(packed), label, counts };
  });
  return { dna, peptides: Array.from(byLabel, ([label, counts]) => ({ label, counts })) };
}

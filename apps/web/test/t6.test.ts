import { describe, expect, it } from "vitest";
import { Combiner, Table, decodeInto, encode, layout, mix, writeAll } from "../src/worker/t6/codec.mjs";
import { addPositive, checkSummary, mergeSummary, offerSorted, startSummary } from "../src/worker/t6/summary.mjs";
import { createCountSummary } from "../src/tools/cdna-display/viz/countSummary";
import { isCountFolder } from "../src/worker/t6/workspace";

describe("t6 count kernel", () => {
  it("round trips all key widths, including prefix keys, retained stops and X", () => {
    const key = new Uint32Array(layout(64, ["A"]));
    const out = new Uint8Array(66);
    for (let n = 64; n > 0; n--) {
      const peptide = "*AXZYQ".repeat(11).slice(0, n);
      encode(peptide, key, 64);
      const end = decodeInto(key, 0, key.length, out, 0);
      expect(new TextDecoder().decode(out.slice(0, end))).toBe(peptide);
    }
    for (const id of ["", "a", "A,B", "A".repeat(65)]) expect(() => encode(id, key, 64)).toThrow();
    expect(() => layout(12, Array.from({ length: 9 }, (_, i) => String(i)))).toThrow();
    expect(() => layout(65, ["B"])).toThrow();
  });

  it("compares full keys and rounds on hash collisions, and rejects overflow", () => {
    const table = new Table(2, 8, 4, 1048576);
    const cache = new Combiner(2, 1, (_: number, keys: Uint32Array, at: number, column: number, n: number) =>
      table.add(keys.subarray(at, at + 2), column, n, 1));
    const key = new Uint32Array(2);
    for (const [id, c] of [["A", 7], ["A", 7], ["AA", 7], ["A", 0], ["A", 7]] as const) {
      encode(id, key, 12);
      cache.add(key, c, 1);
    }
    cache.finish();
    expect(table.n).toBe(2);
    expect([table.cols[0], table.cols[7], table.cols[15]]).toEqual([1, 3, 1]);
    table.add(key, 7, 0xffffffff - 3, 1);
    expect(() => table.add(key, 7, 1, 1)).toThrow(/uint32/);
    expect(table.cols[7]).toBe(0xffffffff);
    expect(() => table.add(key, 8, 1, 1)).toThrow();
  });

  it("retains keys through table growth and the radix sort", () => {
    const table = new Table(2, 1, 1, 1048576);
    const key = new Uint32Array(2);
    const ids = Array.from({ length: 5000 }, (_, i) =>
      "AAAXYZ" + String.fromCharCode(65 + i % 26, 65 + Math.floor(i / 26) % 26, 65 + Math.floor(i / 676)));
    for (const id of ids) {
      encode(id, key, 12);
      table.add(key, 0, 1, mix(key, 0, 2));
    }
    const sorted = Array.from(table.sorted() as Uint32Array, i => ids[i]);
    expect(sorted).toEqual(ids.sort());
  });

  it("merges cutoff ties and sparse counts across independently sorted partitions", () => {
    const samples = ["A", "B"];
    const totals = [100, 200];
    const merged = startSummary(samples, totals);
    const baseline = createCountSummary(samples);
    const encoder = new TextEncoder();
    for (let p = 0; p < 5; p++) {
      const part = startSummary(samples, totals);
      for (let i = 0; i < 40; i++) {
        const id = String.fromCharCode(65 + (i >> 4), 65 + i % 16, 65 + p);
        const bytes = encoder.encode(id);
        const counts = new Uint32Array([i % 2, 1]);
        baseline.accept(id, counts);
        if (i % 2) addPositive(part.columns[0], 1);
        addPositive(part.columns[1], 1);
        offerSorted(part, counts, 0, 2, bytes, 0, bytes.length);
      }
      mergeSummary(merged, part);
    }
    checkSummary(merged, { samples, counts: totals, zeros: 100, rows: 200 });
    expect(merged.top).toEqual(baseline.finish(200, totals).top);
    expect(merged.tied).toBe(200);
  });

  it("completes short writes, rejects stalled storage and isolates the workspace namespace", () => {
    expect(writeAll({ write: () => 1 }, new Uint8Array(7), 19)).toBe(26);
    expect(() => writeAll({ write: () => 0 }, new Uint8Array(7), 0)).toThrow(/Short/);
    const id = "e206ec49-58b5-4dda-a330-4b4f7ee47633";
    expect(isCountFolder("rl-ngs-t6-" + id)).toBe(true);
    for (const name of ["rlc-t6-" + id, "../rl-ngs-t6-" + id, "rl-ngs-t6-"]) expect(isCountFolder(name)).toBe(false);
  });
});

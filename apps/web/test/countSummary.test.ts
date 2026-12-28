import { describe, expect, it } from "vitest";
import { createCountSummary, type CountRow } from "../src/tools/cdna-display/viz/countSummary";
import { countStream, findReference } from "../src/tools/cdna-display/viz/countStream";

function summarize(samples: string[], rows: CountRow[]) {
  const s = createCountSummary(samples);
  for (const row of rows) s.accept(row.id, row.counts);
  return s.finish(rows.length, samples.map((_, i) => rows.reduce((n, row) => n + row.counts[i]!, 0)));
}
const table = "Peptide_Seq,Dominant_DNA_Seq,Count_A,Count_B,RPM_A,RPM_B\n";
const summary = summarize(["A", "B"], [{ id: "ITEM", counts: [4, 0] }, { id: "NEXT", counts: [0, 2] }]);
const fixture = table + "ITEM,_,4,0,0,0\nNEXT,_,0,2,0,0\n";

describe("bounded output summaries", () => {
  it("preserves empty columns, zero in last column and exact large counts", () => {
    const data = summarize(["A", "B", "C"], [
      { id: "A", counts: [1, 4294967296, 0] },
      { id: "B", counts: [0, 9000000000000, 0] },
    ]);
    expect(data.columns[0]).toMatchObject({ total: 1, unique: 1, singletons: 1 });
    expect(data.columns[1]).toMatchObject({ total: 9004294967296, unique: 2, singletons: 0 });
    expect(data.columns[2]).toMatchObject({ total: 0, unique: 0 });
    expect(data.top).toEqual([]);
  });
  it("handles every low count and both sides of long-tail bin boundaries", () => {
    for (const n of [1,2,3,4,5,6,7,8,9,10,11,20,21,50,51,100,101,1e9,1e9+1,2**32,1e15,Number.MAX_SAFE_INTEGER]) {
      const v = summarize(["A"], [{id: "ROW", counts:[n]}]);
      const label = v.labels[v.columns[0]!.hist.indexOf(1)]!;
      if (label.startsWith(">")) expect(n).toBeGreaterThan(Number(label.slice(1)));
      else {
        const limits = label.split("–").map(Number);
        expect(n).toBeGreaterThanOrEqual(limits[0]!);
        expect(n).toBeLessThanOrEqual(limits.at(-1)!);
      }
    }
  });
  it("matches an independent full sort over tied, unsorted and sparse rows", () => {
    let seed = 8652;
    for (let k = 0; k < 500; k++) {
      const rows = Array.from({length: k % 139}, (_, j) => {
        seed = Math.imul(1664525, seed) + 1013904223 >>> 0;
        return { id: "ITEM_" + (560 - j), counts: [k, k % 3 ? seed % 6 : 1] };
      });
      const s = summarize(["A", "B"], rows);
      const ranked = rows.filter(r => r.counts[1]).sort((a,b) => b.counts[1]! - a.counts[1]! || (a.id < b.id ? -1 : 1));
      expect(s.top).toEqual(ranked.slice(0, 10));
      expect(s.tied).toBe(ranked.length < 10 ? 0 : ranked.filter(r => r.counts[1] === ranked[9]!.counts[1]).length);
    }
  });
  it("rejects invalid values, truncated rows, duplicate columns and false totals", () => {
    expect(() => createCountSummary(["R", "R"])).toThrow();
    for (const v of [NaN, Infinity, -1, .1, 2**53]) expect(() => createCountSummary(["R"]).accept("X",[v])).toThrow();
    const s = createCountSummary(["R"]);
    expect(() => s.accept("X", [])).toThrow();
    s.accept("X", [Number.MAX_SAFE_INTEGER]);
    expect(() => s.accept("Y", [1])).toThrow();
    expect(() => s.finish(1,[0])).toThrow();
  });
});

describe("streamed count files", () => {
  it("preserves order, numeric zeros and labels even with arbitrary byte splits", async () => {
    const data = new TextEncoder().encode(fixture);
    const source = { stream: () => new ReadableStream({
      start(c) { for (const byte of data) c.enqueue(Uint8Array.of(byte)); c.close(); },
    }) } as Blob;
    expect(await new Response(countStream(source,summary)).text()).toBe("Peptide_Seq,Count_A,Count_B\nITEM,4,0\nNEXT,0,2\n");
    expect(await findReference(source,summary,"ITEM",new AbortController().signal)).toEqual({id:"ITEM",counts:[4,0]});
    expect(await findReference(source,summary,"IT",new AbortController().signal)).toBeNull();
    const c = new AbortController();
    c.abort();
    await expect(findReference(source,summary,"ITEM",c.signal)).rejects.toThrow();
  });
  it("saves only the header for an empty run", async () => {
    const data = summarize(["A"],[]);
    expect(await new Response(countStream(null,data)).text()).toBe("Peptide_Seq,Count_A\n");
  });
  it("does not report a truncated or inconsistent output as successful", async () => {
    for (const bad of [fixture.slice(0,-1), fixture.replace("Count_B","Count_C"), fixture.replace("4,0","5,0"),
      fixture.replace("4,0","0.4,0"), fixture.replace("4,0",",0"), ""]) {
      await expect(new Response(countStream(new Blob([bad]),summary)).text()).rejects.toThrow();
    }
  });
});


describe("streaming file destination", () => {
  it("saves through a native writer and aborts it on a failed check", async () => {
    const { vi } = await import("vitest");
    const { gunzipSync } = await import("node:zlib");
    const { downloadCounts } = await import("../src/adapters/downloadCounts");
    const chunks: Uint8Array[] = [];
    let closed = 0, aborted = 0;
    const picker = vi.fn(async () => ({
      createWritable: async () => new WritableStream<Uint8Array>({
        write(data) { chunks.push(data); }, close() { closed++; }, abort() { aborted++; },
      }),
    }));
    vi.stubGlobal("window", { showSaveFilePicker: picker });
    try {
      const source = new Blob([fixture]);
      // Exercise the file-picker branch without allocating a large fixture.
      const large = { size: 70 * 1024 * 1024, stream: () => source.stream() } as Blob;
      await downloadCounts(large, summary, "report");
      expect(picker).toHaveBeenCalledWith({ suggestedName: "report_Counts.csv.gz" });
      expect(gunzipSync(Buffer.concat(chunks)).toString()).toBe("Peptide_Seq,Count_A,Count_B\nITEM,4,0\nNEXT,0,2\n");
      expect(closed).toBe(1);
      await expect(downloadCounts(large, {...summary, rows: 3}, "report")).rejects.toThrow();
      expect(aborted).toBe(1);
      expect(closed).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("t6 visual summary", () => {
  it("reduces compact counts without retaining sequences, even across byte boundaries", async () => {
    const { summarizeCounts } = await import("../src/tools/cdna-display/viz/countStream");
    const bytes = new TextEncoder().encode("Peptide_Seq,Count_A,Count_B\nAA,0,1\nCX*,11,1\n");
    const source = { stream: () => new ReadableStream({
      start(c) { for (const byte of bytes) c.enqueue(Uint8Array.of(byte)); c.close(); },
    }) } as Blob;
    const result = await summarizeCounts(source, ["A", "B"], 2, [11, 2]);
    expect(result.top).toEqual([]);
    expect(result.columns[0]).toMatchObject({ unique: 1, total: 11, singletons: 0 });
    expect(result.columns[1]).toMatchObject({ unique: 2, total: 2, singletons: 2 });
    expect(result.columns[0]!.hist[result.labels.indexOf("11–20")]).toBe(1);
  });

  it("rejects partial files, wrong column order and conflicting counts", async () => {
    const { summarizeCounts } = await import("../src/tools/cdna-display/viz/countStream");
    const csv = "Peptide_Seq,Count_A,Count_B\nAA,3,0\n";
    for (const data of [csv.slice(0, -1), csv.replace("Count_A", "Count_C"), csv.replace("3,0", "4,0"), csv + "XX,0,0\n"]) {
      await expect(summarizeCounts(new Blob([data]), ["A", "B"], 1, [3, 0])).rejects.toThrow();
    }
  });
});

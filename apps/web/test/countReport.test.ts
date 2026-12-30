import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { tableFor } from "../src/tools/cdna-display/exports/countExport";
import { buildCountReport } from "../src/adapters/CountReport";
import type { PipelineOutcome } from "../src/worker/types";

function savedRun() {
  const samples = ["Baseline", "Selection"];
  const stats = {
    total_assigned: 10, passed_qc: 9, discard_truncated: 1, discard_low_quality_cds: 0,
    discard_stop_codon: 0, discard_length_indel: 0,
  };
  const record = {
    run: {
      project: "A & B <test>", startedUtc: "2026-12-28T01:20:00Z", mode: "per-round",
      maxBarcodeError: 1, minMargin: 1, revision: "77cbaa11880abcde",
    },
    settings: { adaptive: true, filterStop: true, minMeanPhred: 12, minMeanPhredCds: 27 },
    design: samples.map((name, i) => ({
      name, fwPrimer: "A".repeat(100), rvPrimer: "C".repeat(100), cdsStart: i + 1, cdsEnd: i + 36,
    })),
    provenance: {
      inputs: samples.map(round => ({ round, fileName: "private.fastq", compressed: false })),
      referenceSha256: "0".repeat(64), runtime: { scoringEngine: "cdna-wasm" },
    },
    counting: { samples, rows: 16, counts: [9, 9], protocol: "roundlens-fastq-t6/v2" },
  };
  const outcome: PipelineOutcome = {
    runStatsJson: JSON.stringify(record), csvBlob: null,
    globalUnassigned: 2, unassignedBreakdown: { no_anchor: 1, ambiguous: 0, low_quality: 1, barcode_mismatch: 0 },
    statsByRound: { Baseline: stats, Selection: stats }, roundNames: samples, libraryMedianEnrich: {}, hitCounts: [],
  };
  return { outcome, record };
}

async function xml(outcome: PipelineOutcome) {
  const word = buildCountReport(outcome);
  const contents = unzipSync(new Uint8Array(await word.arrayBuffer()));
  return strFromU8(contents["word/document.xml"]!);
}

describe("NGS Word report", () => {
  it("preserves the saved layout, coordinates, threshold and primer length", async () => {
    const document = await xml(savedRun().outcome);
    for (const phrase of ["Separate files by round", "A &amp; B &lt;test&gt;", "90%", "round-specific positions",
      "below 12", "below 27", "A".repeat(100), "77cbaa11880abcde", "2026-12-28 01:20 UTC"]) {
      expect(document).toContain(phrase);
    }
    expect(document).not.toMatch(/next best score|private.fastq|Pooled reads|WebAssembly scoring/);
  });

  it("marks missing legacy metadata without applying current job defaults", async () => {
    const { record, outcome } = savedRun();
    const legacy = { ...record, run: undefined };
    outcome.runStatsJson = JSON.stringify(legacy);
    const doc = await xml(outcome);
    expect(doc).toContain("Thresholds not recorded");
    expect(doc).toContain("Run date not recorded");
    expect(doc).not.toMatch(/77cbaa|undefined|NaN/);
  });

  it("rejects inconsistent read totals and mismatched design columns", () => {
    const { outcome } = savedRun();
    expect(() => buildCountReport({ ...outcome, globalUnassigned: 0 })).toThrow(/Unassigned/);
    expect(() => buildCountReport({ ...outcome, roundNames: ["Selection", "Baseline"] })).toThrow(/matching count settings/);
  });
});

it("documents all prepared tables in one report and keeps QC totals unchanged", async () => {
  const {outcome, record} = savedRun();
  record.counting.rows = 9;
  outcome.runStatsJson = JSON.stringify(record);
  const word = buildCountReport(outcome, [{
    level:"Peptide", name:"demo_Filtered.csv", sourceRows:9, passing:3, written:3,
    selection:{kind:"filtered",minimum:1},
  }, {
    level:"Peptide", name:"demo_Top100.csv", sourceRows:9, passing:3, written:3,
    selection:{kind:"top",earlier:0,later:1,minimum:1},
  }]);
  const text = strFromU8(unzipSync(new Uint8Array(await word.arrayBuffer()))["word/document.xml"]!);
  for (const phrase of ["demo_Filtered.csv","demo_Top100.csv","count in Selection / 9","count in Baseline / 9",
    "strictly greater than 1 in every round","Up to 100 filtered rows","No pseudocount"]) expect(text).toContain(phrase);
  expect(await xml(outcome)).not.toContain("demo_Top100.csv");
});

it("refuses stale sizes, aliased DNA files and inconsistent report entries", async () => {
  const {outcome,record} = savedRun();
  const file = {name:"counts.csv",size:128} as File;
  outcome.partitioned = {file,folder:"local",dna:{file,rows:16}};
  expect(() => tableFor(outcome,"DNA")).toThrow(/separate DNA/);
  expect(await xml(outcome)).not.toContain("DNA and peptide counting report");
  const details = {level:"Peptide",name:"table.csv",sourceRows:16,passing:1,written:1,
    selection:{kind:"top",earlier:0,later:1,minimum:0}} as const;
  expect(() => buildCountReport(outcome,[{...details,level:"DNA"}])).toThrow(/disagree/);
  expect(() => buildCountReport(outcome,[{...details,written:0}])).toThrow(/row counts/);
  expect(() => buildCountReport(outcome,[{...details,selection:{...details.selection,later:2}}])).toThrow(/two different/);
  outcome.runStatsJson = JSON.stringify({...record, counting:{...record.counting, bytes:129}});
  expect(() => tableFor(outcome)).toThrow(/size has changed/);
});

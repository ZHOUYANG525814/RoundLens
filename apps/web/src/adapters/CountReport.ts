import { MAX_RANKED_ROWS, separateDna, validateSelection, type ExportDetails } from "../tools/cdna-display/exports/countExport";
import type { DemultiplexSettings, RoundConfigInput } from "@cdna/core";
import type { RunProvenance } from "../worker/provenance";
import type { PipelineOutcome } from "../worker/types";
import { readSummary } from "../tools/cdna-display/readSummary";
import { paragraph as p, table, wordDocument } from "./wordDocument";

// Read only the saved run. Older count workspaces lack the run metadata.
interface CountRecord {
  run?: {
    project?: string;
    startedUtc: string;
    includesDemo?: boolean;
    revision?: string;
    workerBuild?: string;
    mode: "per-round" | "multiplexed";
    maxBarcodeError: number;
    minMargin: number;
  };
  settings: DemultiplexSettings;
  design: RoundConfigInput[];
  provenance: RunProvenance;
  counting: { protocol: string; rows: number; counts: number[]; samples: string[] };
}

const fmt = (n: number) => n.toLocaleString("en-US");

function exportSection(details: ExportDetails, counting: CountRecord["counting"], dnaRows?: number) {
  const { selection, name, passing, sourceRows, written } = details;
  const level = details.level;
  if (sourceRows !== (level === "DNA" ? dnaRows : counting.rows)) throw Error("Export and saved count table disagree.");
  const { samples, counts } = counting;
  validateSelection({samples, columns: counts.map(total => ({total})), rows: sourceRows}, selection);
  if (!Number.isSafeInteger(passing) || passing < 0 || passing > sourceRows ||
      written !== (selection.kind === "top" ? Math.min(passing, MAX_RANKED_ROWS) : passing))
    throw Error("Inconsistent filtered row counts.");
  const description = [
    "Only rows with a raw count strictly greater than " + selection.minimum +
    " in every round were retained.",
  ];
  if (selection.kind === "top") {
    const { earlier, later } = selection;
    description.push("All rounds were filtered before ranking, including those outside the selected pair.",
      "The normalized ratio was (count in " + samples[later] + " / " + fmt(counts[later]!) +
      ") divided by (count in " + samples[earlier] + " / " + fmt(counts[earlier]!) +
      "). Totals include all reads passing QC in each round before row filtering. No pseudocount was added.",
      "Up to 100 filtered rows were retained in descending ratio order. Ties were resolved by ascending " + level + " sequence.");
  } else description.push("Rows kept their original order.");
  return [
    p("Filtered " + level + (selection.kind === "top" ? " Top 100" : " counts"), "title", false, true), p(name, "sequence"),
    p("Export settings", "heading"), p(description.join(" ")),
    p("Rows included", "heading"),
    table([6500,3400], [
      ["Stage","Rows"], ["Original " + level + " table",fmt(sourceRows)],
      ["After count filter",fmt(passing)],
      ["Written to CSV",fmt(written)],
    ]),
    p("Read counts and QC statistics on the preceding pages describe the full run. The derived table is descriptive. Its order does not establish statistical significance or activity.", "note"),
  ];
}

export function buildCountReport(outcome: PipelineOutcome, exports: readonly ExportDetails[] = []) {
  const { run, settings, design, provenance, counting } = JSON.parse(outcome.runStatsJson) as CountRecord;
  const { rounds, total, assigned, passed, rate } = readSummary(outcome);
  const dna = separateDna(outcome);
  const u = outcome.unassignedBreakdown;
  const unassigned = outcome.globalUnassigned;
  if (!settings || !provenance?.inputs || !counting || design?.length !== rounds.length ||
      !Number.isSafeInteger(counting.rows) || counting.rows < 0 || counting.rows > passed ||
      counting.samples?.length !== rounds.length || counting.counts?.length !== rounds.length ||
      !Number.isFinite(settings.minMeanPhred) || !Number.isFinite(settings.minMeanPhredCds) ||
      typeof settings.filterStop !== "boolean" || settings.adaptive !== true ||
      rounds.some((r, i) => r.name !== design[i]?.name || r.name !== counting.samples[i] || r.passed !== counting.counts[i])) {
    throw new Error("The saved run lacks matching count settings. The CSV is still available.");
  }
  const before: [string, number][] = [
    ["low read quality", u.low_quality], ["no forward primer anchor", u.no_anchor],
    ["ambiguous assignment", u.ambiguous], ["barcode mismatch", u.barcode_mismatch],
    ["malformed FASTQ", u.malformed_fastq ?? 0],
  ];
  const losses = rounds.map(r => {
    const s = outcome.statsByRound[r.name]!;
    const counts = [s.discard_truncated, s.discard_low_quality_cds, s.discard_stop_codon, s.discard_length_indel];
    if (counts.reduce((a, b) => a + b, 0) !== r.assigned - r.passed) {
      throw new Error("Filter counts disagree with the saved round totals.");
    }
    return [r.name, ...counts.map(fmt)];
  });
  if (before.reduce((sum, [, n]) => sum + n, 0) !== unassigned) {
    throw new Error("Unassigned counts disagree with the saved total.");
  }
  const inputs = provenance.inputs;
  // In legacy runs the source binding also used "multiplexed" as a sentinel.
  // Avoid assuming a layout if a round itself has that name.
  const legacyMode = inputs.some(f => f.round !== "multiplexed") ? "per-round" :
    inputs.length && !rounds.some(r => r.name === "multiplexed") ? "multiplexed" : undefined;
  const mode = run?.mode ?? legacyMode;
  const layout = mode === "per-round" ? "Separate files by round" :
    mode === "multiplexed" ? "Pooled reads" : "Input layout not recorded";
  const quality = settings.minMeanPhred;
  const cdsQuality = settings.minMeanPhredCds;
  const stop = settings.filterStop ? "excluded" : "retained";
  const assignment = mode === "per-round"
    ? "Reads were checked only against the primer for the round assigned to each file."
    : mode === "multiplexed" ? "Pooled reads were assigned to rounds by forward primer and barcode matching."
    : "Forward primer and barcode matching were used. Verify the original input layout before reporting.";
  const scoring = run && Number.isFinite(run.maxBarcodeError) && Number.isFinite(run.minMargin) ? `The maximum barcode penalty was ${run.maxBarcodeError}.` +
    (mode === "multiplexed" ? ` The best score had to be at least ${run.minMargin} point${run.minMargin === 1 ? "" : "s"} lower than the next best score when multiple primers matched.` : "") : "";
  const project = run?.project || "Project name not recorded";
  const date = run?.startedUtc?.slice(0, 16).replace("T", " ");
  const label = `ROUNDLENS     /     NGS     •     ${date ? date + " UTC" : "Run date not recorded"}`;
  const windows = new Set(design.map(r => `${r.cdsStart} to ${r.cdsEnd}`));
  const coordinates = windows.size === 1 ? `positions ${[...windows][0]} (inclusive) relative to the forward primer anchor` :
    "the round-specific positions listed in the primer table";
  const draft = [
    `FASTQ reads were processed with RoundLens${run?.revision ? " (commit " + run.revision.slice(0, 12) + ")" : ""}. Malformed records and reads with a mean Phred score below ${quality} were excluded.`,
    assignment, "An exact match to the final 10 bases of the forward primer was required. If assignment failed, the reverse complement was tested.",
    scoring, `Coding sequences were extracted at ${coordinates}. Position 1 was the first base after the anchor.`,
    `Incomplete coding regions and those with a mean Phred score below ${cdsQuality} were excluded. Reads with an in-frame stop codon were ${stop}.`,
    "Each passing read was translated and counted once. Identical peptide sequences were grouped within each round.",
  ].filter(Boolean).join(" ");
  const engine = provenance.runtime.scoringEngine;
  const build = run?.revision || run?.workerBuild || "Not recorded";
  const scoringEngine = mode === "per-round" ? "Round-specific matching" :
    engine === "cdna-wasm" ? "WebAssembly scoring" : engine === "typescript" ? "TypeScript scoring" : "Engine not recorded";
  const files = mode === "per-round"
    ? design.map(r => `${r.name} (${inputs.filter(f => f.round === r.name).length})`).join(", ")
    : `${inputs.length} FASTQ file${inputs.length === 1 ? "" : "s"}`;
  const warning = run?.includesDemo ? "Synthetic demo data included. Use this report for training only." :
    !run ? "Older run. Verify the original project, input layout, software revision and barcode settings." : "";

  return wordDocument([
    p(label, "label"), p(dna ? "DNA and peptide counting report" : "Peptide counting report", "title"),
    p(project + "    /    " + layout, "note"),
    ...(warning ? [p(warning, "warning")] : []),
    p("Read counts by round", "heading"),
    p(`Of ${fmt(total)} input reads, ${fmt(passed)} (${rate(passed, total)}) passed quality control (QC). The count table contains ${fmt(counting.rows)} distinct peptides across all rounds.`),
    table([2600, 1800, 1800, 1800, 1900], [
      ["Round", "Assigned", "Filtered out", "Passed QC", "Pass rate"],
      ...rounds.map(r => [r.name, fmt(r.assigned), fmt(r.assigned - r.passed), fmt(r.passed), rate(r.passed, r.assigned)]),
    ], 1),
    p("The overall pass rate includes all input reads. Round rates use only reads assigned to that round.", "note"),
    p("Where reads were lost", "heading"),
    p(`Unassigned reads  ·  ${fmt(unassigned)}` + (unassigned ? "  (" + before.filter(([, n]) => n).map(([reason, n]) => reason + " " + fmt(n)).join(", ") + ")" : "")),
    p(`Filtered after assignment  ·  ${fmt(assigned - passed)}`),
    table([2600, 1700, 2110, 1650, 1840], [
      ["Round", "Truncated", "Low CDS quality", "Stop codon", "Length error"], ...losses,
    ], 1),
    p("CDS means coding sequence. Each rejected read appears under the first filter it failed.", "note"),
    p("Methods draft", "heading"), p(draft),
    p("Before submission, add the sample and replicate design, sequencing platform, read length, and any upstream trimming or read merging. Verify these details against the lab record.", "note"),

    p(label, "label", false, true), p("Analysis settings", "title"),
    p(project + "    /    " + layout, "note"),
    ...(warning ? [p(warning, "warning")] : []),
    p("Primer sequences and coding coordinates", "heading"),
    p("Both primers are shown as entered, 5′ to 3′. Start and end are inclusive. Position 1 is the first base after the forward primer anchor. The reverse primer was used in the design preview."),
    table([1780, 3240, 3240, 820, 820], [
      ["Round", "Forward primer", "Reverse primer", "Start", "End"],
      ...design.map(r => [r.name, r.fwPrimer, r.rvPrimer, String(r.cdsStart), String(r.cdsEnd)]),
    ], 3, [1, 2]),
    p("Read assignment and filtering", "heading"),
    table([3550, 6350], [
      ["Setting", "Value used"],
      ["Input layout", layout],
      ["FASTQ files", files + ` • ${inputs.filter(f => f.compressed).length} gzip compressed`],
      ["Whole read", `Mean Phred score ≥ ${quality}`],
      ["Coding sequence", `Mean Phred score ≥ ${cdsQuality}`],
      ["Stop codons", settings.filterStop ? "Discard the read" : "Keep the read and represent each stop as *"],
      ["Forward anchor", "Exact match to the last 10 primer bases"],
      ["Barcode assignment", scoring || "Thresholds not recorded"],
      ["Barcode penalties", "1 per missing or mismatched base, 0.5 for an observed N"],
      ["Translation", "Standard genetic code. Unresolved codons are shown as X."],
    ]),
    p("How to use the counts", "heading"),
    p("Each row in the full peptide CSV represents one peptide sequence. Columns give raw read counts by round. A zero means the peptide was not detected among passing reads. Counts alone do not establish binding affinity or statistical significance."),
    ...(dna ? [p("The separate DNA table has " + fmt(dna.rows) +
      " distinct DNA rows. Each row preserves the normalized coding sequence of reads passing QC and its peptide. " +
      "Different coding sequences can share a peptide. Their counts are combined in the peptide table. " +
      "The DNA table excludes read names, quality strings and flanking bases. Filters apply independently to each table.")] : []),
    p("Run record", "heading"),
    p(`RoundLens    /    ${counting.protocol}    /    ${scoringEngine}`, "note"),
    p(`Build    ${build}`, "note"),
    p("Source    https://github.com/ZHOUYANG525814/RoundLens", "note"),
    p("Design reference fingerprint (SHA-256)", "note"),
    p(provenance.referenceSha256 || "Not recorded", "sequence"),
    ...exports.flatMap(details => exportSection(details, counting, dna?.rows)),
  ]);
}

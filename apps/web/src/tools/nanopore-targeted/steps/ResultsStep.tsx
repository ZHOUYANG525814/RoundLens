import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { AlertTriangle, BarChart3, ChevronDown, ChevronRight, Dna, Download, FilePlus2, RotateCcw, Table2, TrendingUp } from "lucide-react";
import { TARGETED_NANOPORE_METHODS } from "@cdna/core";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MethodsCard } from "@/components/MethodsCard";
import { LazyMount } from "@/components/LazyMount";
import { EnrichmentScatter } from "@/tools/cdna-display/viz/EnrichmentScatter";
import { TARGETED_EXPORT_FILES, exportTargetedOutcome, methodSettings, type TargetedArtifactKey, type TargetedExportSnapshot } from "@/adapters/TargetedNanoporeExporter";
import { useTargetedNanoporeStore } from "@/state/useTargetedNanoporeStore";
import type { TargetedNanoporeOutcome } from "@/worker/types";
import { TargetSiteSequenceLogo } from "../TargetSiteSequenceLogo";
import { TargetedFilterFunnelSankey } from "../TargetedFilterFunnelSankey";
import { targetedRowsToChartRows } from "../viz";

export function ResultsStep() {
  const s = useTargetedNanoporeStore();
  const o = s.runState.outcome;
  const [exporting, setExporting] = useState<TargetedArtifactKey | "all" | null>(null);
  const [exportError, setExportError] = useState("");
  const [qcOpen, setQcOpen] = useState(false);
  const last = o?.roundNames[o.roundNames.length - 1] ?? "";
  const first = o?.roundNames[0] ?? "";
  const chartRows = useMemo(() => o ? targetedRowsToChartRows(o.perSiteRowsForViz, o.roundNames, s.settings.pseudocount).sort((a, b) => (b.centered[last] ?? -Infinity) - (a.centered[last] ?? -Infinity)) : [], [o, last, s.settings.pseudocount]);
  const top20 = useMemo(() => o ? [...o.perSiteRowsForViz].filter((row) => Number.isFinite(Number(row[`Centered_Enrichment_${last}_vs_${first}`]))).sort((a, b) => Number(b[`Centered_Enrichment_${last}_vs_${first}`]) - Number(a[`Centered_Enrichment_${last}_vs_${first}`])).slice(0, 20) : [], [o, last, first]);
  if (!o) return <div className="space-y-4"><p>No completed run is available.</p><Button onClick={() => s.setStep("analyze")}>Go to Analyze</Button></div>;
  const total = o.roundNames.reduce((n, r) => n + o.statsByRound[r]!.total_reads, 0);
  const full = o.roundNames.reduce((n, r) => n + o.statsByRound[r]!.full_qc_passed, 0);
  const callable = o.roundNames.reduce((n, r) => n + o.siteNames.reduce((m, site) => m + o.statsByRound[r]!.sites[site]!.passed_qc, 0), 0);
  const snapshot: TargetedExportSnapshot = { projectName: s.projectName, referenceSeq: s.referenceSeq, cdsStart: s.cdsStart, cdsEnd: s.cdsEnd, cdsStrand: s.cdsStrand, sites: s.sites, rounds: s.rounds, settings: s.settings, reportHaplotypes: s.reportHaplotypes, startedAt: s.runState.startedAt, finishedAt: s.runState.finishedAt };
  async function download(outcome: TargetedNanoporeOutcome, artifact?: TargetedArtifactKey) {
    setExporting(artifact ?? "all");
    setExportError("");
    try {
      await exportTargetedOutcome(outcome, snapshot, artifact);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : String(error));
    } finally {
      setExporting(null);
    }
  }

  return <div className="nanopore-results mx-auto flex max-w-6xl flex-col gap-6">
    <div className="grid grid-cols-1 gap-4 md:grid-cols-4"><Stat label="Total reads" value={total.toLocaleString()} /><Stat label="Reads passing all quality checks" value={full.toLocaleString()} tone={full > 0 ? "success" : "warning"} /><Stat label="Yield after all quality checks" value={pct(full, total)} tone={full > 0 ? "success" : "warning"} /><Stat label="Callable target observations" value={callable.toLocaleString()} tone={callable > 0 ? "success" : "warning"} /></div>

    <Card><CardHeader><CardTitle className="flex items-center gap-2"><BarChart3 className="h-5 w-5 text-primary" />Filtering funnel</CardTitle><CardDescription>Sankey view of every read entering an exclusive whole-read outcome. Band width shows where throughput is being lost; target-level rescue remains separate.</CardDescription></CardHeader><CardContent><LazyMount minHeight={320}><TargetedFilterFunnelSankey outcome={o} /></LazyMount></CardContent></Card>

    {chartRows.length > 0 && <Card><CardHeader><CardTitle className="flex items-center gap-2"><TrendingUp className="h-5 w-5 text-primary" />Enrichment scatter</CardTitle><CardDescription>Both axes show reads per million on a log scale. Each point represents one amino acid at one target. The 20 points with the highest enrichment are highlighted.</CardDescription></CardHeader><CardContent><LazyMount minHeight={320}><EnrichmentScatter rows={chartRows} roundNames={o.roundNames} /></LazyMount></CardContent></Card>}

    {top20.length > 0 && <Card><CardHeader><CardTitle className="flex items-center gap-2"><Table2 className="h-5 w-5 text-primary" />Top 20 by enrichment</CardTitle><CardDescription>All amino-acid states, including the reference state, are ranked by centered enrichment relative to Round 0. The false discovery rate (FDR) is calculated separately for each target.</CardDescription></CardHeader><CardContent className="overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b text-left text-muted-foreground"><th className="pb-2 pr-3">#</th><th className="pb-2 pr-3">Target</th><th className="pb-2 pr-3">Amino acid</th><th className="pb-2 pr-3">Most frequent codon</th><th className="pb-2 pr-3 text-right">Count <span translate="no">{first}</span></th><th className="pb-2 pr-3 text-right">Count <span translate="no">{last}</span></th><th className="pb-2 pr-3 text-right">Enrichment</th><th className="pb-2 pr-3 text-right">Centered</th><th className="pb-2 text-right">Adjusted p-value (q)</th></tr></thead><tbody translate="no">{top20.map((row, index) => <tr className="border-b last:border-0" key={`${row.Target}:${row.Variant_AA}`}><td className="py-1.5 pr-3 text-muted-foreground">{index + 1}</td><td className="py-1.5 pr-3 font-mono">{row.Target}</td><td className="py-1.5 pr-3 font-mono">{row.Variant_AA}</td><td className="py-1.5 pr-3 font-mono">{row.Dominant_DNA}</td><td className="py-1.5 pr-3 text-right font-mono">{num(row[`Count_${first}`])}</td><td className="py-1.5 pr-3 text-right font-mono">{num(row[`Count_${last}`])}</td><td className="py-1.5 pr-3 text-right font-mono">{fmt(row[`Enrichment_${last}_vs_${first}`])}</td><td className="py-1.5 pr-3 text-right font-mono text-primary">{fmt(row[`Centered_Enrichment_${last}_vs_${first}`])}</td><td className="py-1.5 text-right font-mono">{fmt(row[`FDR_q_${last}_vs_${first}`])}</td></tr>)}</tbody></table></CardContent></Card>}

    {o.haplotypeRowsPreview.length > 0 && <Card><CardHeader><CardTitle className="flex items-center gap-2"><Dna className="h-5 w-5 text-primary" />Top 20 target combinations</CardTitle><CardDescription>Every row is self-describing, for example <code translate="no">R233W|A304V|G331D</code>. Reference combinations such as <code translate="no">R233R|A304A|G331G</code> are ordinary rows with their own enrichment.</CardDescription></CardHeader><CardContent className="overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b text-left text-muted-foreground"><th className="pb-2 pr-3">#</th><th className="pb-2 pr-3">Amino acid combination</th><th className="pb-2 pr-3">Codon combination</th><th className="pb-2 pr-3 text-right">Count <span translate="no">{first}</span></th><th className="pb-2 pr-3 text-right">Count <span translate="no">{last}</span></th><th className="pb-2 pr-3 text-right">Enrichment</th><th className="pb-2 pr-3 text-right">Centered</th><th className="pb-2 text-right">Adjusted p-value (q)</th></tr></thead><tbody translate="no">{o.haplotypeRowsPreview.slice(0, 20).map((row, index) => <tr className="border-b last:border-0" key={String(row.Combination_DNA)}><td className="py-1.5 pr-3 text-muted-foreground">{index + 1}</td><td className="py-1.5 pr-3 font-mono font-medium">{row.Combination_AA}</td><td className="py-1.5 pr-3 font-mono text-muted-foreground">{row.Combination_DNA}</td><td className="py-1.5 pr-3 text-right font-mono">{num(row[`Count_${first}`])}</td><td className="py-1.5 pr-3 text-right font-mono">{num(row[`Count_${last}`])}</td><td className="py-1.5 pr-3 text-right font-mono">{fmt(row[`Enrichment_${last}_vs_${first}`])}</td><td className="py-1.5 pr-3 text-right font-mono text-primary">{fmt(row[`Centered_Enrichment_${last}_vs_${first}`])}</td><td className="py-1.5 text-right font-mono">{fmt(row[`FDR_q_${last}_vs_${first}`])}</td></tr>)}</tbody></table></CardContent></Card>}

    <Card><CardHeader><CardTitle className="flex items-center gap-2"><Dna className="h-5 w-5 text-primary" />Sequence logo</CardTitle><CardDescription>Each column represents one selected target codon. Letter heights are weighted by the number of reads with a callable amino acid at that position in the round.</CardDescription></CardHeader><CardContent><LazyMount minHeight={280}><TargetSiteSequenceLogo rows={o.perSiteRowsForViz} roundNames={o.roundNames} siteNames={o.siteNames} /></LazyMount></CardContent></Card>

    <Card><CardHeader><CardTitle className="flex items-center gap-2"><BarChart3 className="h-5 w-5 text-primary" />Per-round yield</CardTitle><CardDescription>Full-reference yield plus independent target rescue. Callable observations can exceed reads because one long read can cover several target codons.</CardDescription></CardHeader><CardContent className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="pb-2 pr-4">Round</th><th className="pb-2 pr-4 text-right">Total</th><th className="pb-2 pr-4 text-right">Aligned</th><th className="pb-2 pr-4 text-right">Passed all checks</th><th className="pb-2 pr-4 text-right">Callable targets</th><th className="pb-2 pr-4 text-right">Rescued targets</th><th className="pb-2">Yield</th></tr></thead><tbody translate="no">{o.roundNames.map((round) => { const x = o.statsByRound[round]!; const calls = o.siteNames.reduce((n, target) => n + x.sites[target]!.passed_qc, 0); const rescued = o.siteNames.reduce((n, target) => n + x.sites[target]!.callable_rescued, 0); return <tr className="border-b last:border-0" key={round}><td className="py-2 pr-4 font-mono text-xs">{round}</td><td className="py-2 pr-4 text-right font-mono text-xs">{x.total_reads.toLocaleString()}</td><td className="py-2 pr-4 text-right font-mono text-xs">{x.aligned.toLocaleString()}</td><td className="py-2 pr-4 text-right font-mono text-xs text-success">{x.full_qc_passed.toLocaleString()}</td><td className="py-2 pr-4 text-right font-mono text-xs">{calls.toLocaleString()}</td><td className="py-2 pr-4 text-right font-mono text-xs">{rescued.toLocaleString()}</td><td className="w-40 py-2"><YieldBar pct={x.total_reads ? x.full_qc_passed / x.total_reads * 100 : 0} /></td></tr>; })}</tbody></table></CardContent></Card>

    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <div>
          <CardTitle>Downloads</CardTitle>
          <CardDescription>Download individual files or save all available files together.</CardDescription>
        </div>
        <Button onClick={() => void download(o)} disabled={exporting !== null}>
          <Download className="mr-1.5 h-4 w-4" /><span>{exporting === "all" ? "Preparing…" : "Download all"}</span>
        </Button>
      </CardHeader>
      <CardContent>
        <ul className="space-y-2 text-sm text-muted-foreground">
          {TARGETED_EXPORT_FILES.map(([name, description, key]) => {
            const unavailable = key === "combination" && !o.haplotypeCsvBlob;
            return <li key={name} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2">
              <span><code translate="no" className="font-mono text-xs">{name}</code> — {unavailable ? "Requires at least two targets and combination reporting enabled" : description}</span>
              {!unavailable && <Button variant="outline" size="sm" aria-label={`Download artifact ${key}`}
                disabled={exporting !== null} onClick={() => void download(o, key)}>
                <Download className="mr-1.5 h-4 w-4" /><span>{exporting === key ? "Preparing…" : "Download"}</span>
              </Button>}
            </li>;
          })}
        </ul>
        {exportError && <p className="mt-3 text-sm text-destructive" role="alert">{exportError}</p>}
        <p className="mt-3 text-xs text-muted-foreground">The <code translate="no">run_stats.json</code> file includes exact codon counts, target combinations and their statistics, per-file quality checks, read filtering counts and target callability.</p>
      </CardContent>
    </Card>

    <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100"><AlertTriangle className="mr-2 inline h-4 w-4" /><strong>Low-throughput interpretation:</strong> without biological replicates, Z scores, p-values and false discovery rate estimates reflect Poisson counting uncertainty and usually underestimate total experimental uncertainty. Use the plots for prioritization and inspect counts and variance before biological claims.</div>

    <Card><button type="button" aria-expanded={qcOpen} className="w-full text-left hover:bg-muted/40" onClick={() => setQcOpen((open) => !open)}><CardHeader><CardTitle className="flex items-center gap-2 text-base">{qcOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}<span>Quality checks, sequence changes and audit tables</span></CardTitle><CardDescription className="ml-6">See how the analysis handles substitutions, insertions and deletions, and how often individual targets can be recovered.</CardDescription></CardHeader></button>{qcOpen && <CardContent className="space-y-5"><div className="grid gap-3 text-sm md:grid-cols-2"><Logic title="Substitution outside targets">Retained while target-masked protected identity passes. Accumulated fixed-region mismatches may indicate a wrong reference or poor base-calling.</Logic><Logic title="Substitution inside a target">A call requires three aligned, unambiguous bases that each meet the minimum target base quality score. Researcher-defined target codons do not penalize protected identity.</Logic><Logic title="Insertion / deletion at a target">The overlapping target is recorded as an insertion or deletion. Other covered targets can still be counted.</Logic><Logic title="Insertion / deletion in protected sequence">The alignment may contain up to {s.settings.maxProtectedIndelBases} inserted or deleted bases in the protected region. A larger total causes the read to fail this check.</Logic><Logic title="Partial read rescue">Requires 30 bases on each side of the target that pass the flanking-region checks. It contributes to independent target counts but never to a linked combination.</Logic><Logic title="Observed target codons">Every complete high-quality codon is counted without a construction assumption. Stop calls are explicitly flagged.</Logic></div><QcFunnel outcome={o} /><SiteTable outcome={o} /></CardContent>}</Card>

    <MethodsCard doc={TARGETED_NANOPORE_METHODS} pseudocount={s.settings.pseudocount} settings={methodSettings(snapshot)} libraryMedian={o.libraryMedianFitness} hitCounts={o.hitCounts} />

    <div className="space-y-2"><div className="flex flex-wrap justify-end gap-2"><Button variant="outline" onClick={s.prepareRerun}><RotateCcw className="mr-2 h-4 w-4" />Run again</Button><Button onClick={s.prepareNextRun}><FilePlus2 className="mr-2 h-4 w-4" />New run</Button></div><p className="text-right text-xs text-muted-foreground">Run again keeps all files, design and settings and returns to Analyze. New run clears the project and restores the recommended defaults.</p></div>
  </div>;
}

function QcFunnel({ outcome: o }: { outcome: TargetedNanoporeOutcome }) { return <div><h4 className="mb-2 text-sm font-medium">Exclusive whole-read funnel</h4><div className="overflow-x-auto"><table className="w-full text-right text-xs"><thead><tr><th className="text-left">Round</th><th>Malformed</th><th>Duplicate</th><th>Low read quality</th><th>Concatemer</th><th>Alignment failed</th><th>Partial</th><th>Low alignment identity</th><th>Low protected-region identity</th><th>Protected-region insertion or deletion</th></tr></thead><tbody translate="no">{o.roundNames.map((round) => { const d = o.statsByRound[round]!.primary_drop_reasons; return <tr className="border-t" key={round}><td className="text-left">{round}</td><td>{d.malformed_fastq}</td><td>{d.duplicate_read_id}</td><td>{d.low_read_q}</td><td>{d.concatemer_or_chimera}</td><td>{d.alignment_failed}</td><td>{d.partial_reference}</td><td>{d.low_alignment_identity}</td><td>{d.low_protected_identity}</td><td>{d.protected_indel}</td></tr>; })}</tbody></table></div></div>; }
function SiteTable({ outcome: o }: { outcome: TargetedNanoporeOutcome }) { return <div><h4 className="mb-2 text-sm font-medium">Target callability</h4><div className="overflow-x-auto"><table className="w-full text-right text-xs"><thead><tr><th className="text-left">Round / target</th><th>Callable</th><th>Full</th><th>Rescued</th><th>Reference amino acid</th><th>Target insertion or deletion</th><th>Low base quality</th><th>Not covered</th><th>Ambiguous</th><th>Stop</th></tr></thead><tbody translate="no">{o.roundNames.flatMap((round) => o.siteNames.map((target) => { const x = o.statsByRound[round]!.sites[target]!; return <tr className="border-t" key={`${round}:${target}`}><td className="text-left">{round} / {target}</td><td>{x.passed_qc}</td><td>{x.callable_full}</td><td>{x.callable_rescued}</td><td>{x.wt_count}</td><td>{x.target_indel}</td><td>{x.low_quality}</td><td>{x.not_covered}</td><td>{x.ambiguous}</td><td>{x.stop_codon}</td></tr>; }))}</tbody></table></div></div>; }
function Stat({ label, value, tone }: { label: string; value: string; tone?: "success" | "warning" }) { return <Card><CardContent className="pt-6"><p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p><p translate="no" className={`mt-1 text-2xl font-semibold tabular-nums ${tone === "success" ? "text-success" : tone === "warning" ? "text-warning" : ""}`}>{value}</p></CardContent></Card>; }
function YieldBar({ pct: value }: { pct: number }) { return <div className="flex items-center gap-2"><div className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-success" style={{ width: `${Math.min(100, Math.max(0, value))}%` }} /></div><span className="w-14 text-right font-mono text-xs">{value.toFixed(1)}%</span></div>; }
function Logic({ title, children }: { title: string; children: ReactNode }) { return <div className="rounded-md border p-3"><div className="mb-1 font-medium">{title}</div><p className="text-xs text-muted-foreground">{children}</p></div>; }
function pct(value: number, denominator: number): string { return `${(denominator ? value / denominator * 100 : 0).toFixed(2)}%`; }
function fmt(value: unknown): string { if (value == null || value === "") return "—"; const n = Number(value); return Number.isFinite(n) ? n.toFixed(3) : "—"; }
function num(value: unknown): string { const n = Number(value); return Number.isFinite(n) ? n.toLocaleString() : "—"; }

import { useEffect, useRef, useState } from "react";
import { Download, FilePlus2, RotateCcw } from "lucide-react";
import { useRunStore } from "@/state/useRunStore";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CDNA_EXPORT_FILES, exportOutcome, type CdnaArtifactKey } from "@/adapters/BrowserExporter";
import { downloadCounts } from "@/adapters/downloadCounts";
import { CountPanel } from "../viz/CountPanel";
import { findReference } from "../viz/countStream";
import type { CountRow } from "../viz/countSummary";
import { CDNA_METHODS } from "@cdna/core";
import { MethodsCard } from "@/components/MethodsCard";

export function ResultsStep() {
  const state = useRunStore();
  const outcome = state.outcome;
  const summary = outcome?.countSummary;
  const [exporting, setExporting] = useState(false);
  // A browser can drop the end of a five-file batch after rapid prior
  // downloads. Observe actual anchor dispatch (including chart saves).
  const [batchCooling, setBatchCooling] = useState(false);
  useEffect(() => {
    if (!outcome) return;
    let timer = 0;
    let recent: number[] = [];
    const onSave = (event: MouseEvent) => {
      if (!(event.target instanceof HTMLAnchorElement) || !event.target.hasAttribute("download")) return;
      const now = performance.now();
      recent = recent.filter(t => now - t < 1500);
      recent.push(now);
      if (recent.length < 6) return;
      setBatchCooling(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setBatchCooling(false), 1500);
    };
    document.addEventListener("click", onSave, true);
    return () => {
      document.removeEventListener("click", onSave, true);
      window.clearTimeout(timer);
    };
  }, [outcome]);

  const [exportError, setExportError] = useState<string | null>(null);
  const [reference, setReference] = useState<CountRow | null>(null);
  const [refStatus, setRefStatus] = useState("");
  const [refInput, setRefInput] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    setReference(null);
    setBatchCooling(false);
    setRefStatus("");
    setRefInput("");
    return () => pending.current?.abort();
  }, [outcome]);

  async function lookup() {
    if (!summary || !outcome) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const key = refInput.trim().toUpperCase();
    setReference(null);
    if (!key) { setRefStatus(""); return; }
    setRefStatus("Looking up the label in the results…");
    try {
      const row = await findReference(outcome.csvBlob, summary, key, controller.signal);
      if (controller.signal.aborted) return;
      setReference(row);
      setRefStatus(row ? "Reference shown on its own scale." : "Reference not detected in these results.");
    } catch {
      if (!controller.signal.aborted) setRefStatus("Could not check this label. The original results are available below.");
    }
  }

  async function saveCounts() {
    if (!summary || !outcome || exporting) return;
    setExporting(true);
    setExportError(null);
    try { await downloadCounts(outcome.csvBlob, summary, state.projectName); }
    catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) {
        setExportError(e instanceof Error ? e.message : String(e));
      }
    } finally { setExporting(false); }
  }

  if (!outcome) {
    return (
      <div className="mx-auto max-w-2xl">
        <Card>
          <CardHeader>
            <CardTitle>No results yet</CardTitle>
            <CardDescription>Run the pipeline first.</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  async function download(artifact?: CdnaArtifactKey) {
    if (!outcome || exporting) return;
    setExporting(true);
    setExportError(null);
    try {
      await exportOutcome(outcome, { projectName: state.projectName, gzipCsv: true, ...(artifact ? { artifact } : {}) });
    } catch (error) {
      setExportError(error instanceof Error ? error.message : String(error));
    } finally {
      setExporting(false);
    }
  }

  const totalAssigned = Object.values(outcome.statsByRound).reduce((a, s) => a + s.total_assigned, 0);
  const totalPassed = Object.values(outcome.statsByRound).reduce((a, s) => a + s.passed_qc, 0);
  const totalReads = totalAssigned + outcome.globalUnassigned;
  const yieldPct = totalReads > 0 ? (totalPassed / totalReads) * 100 : 0;
  const elapsed = state.startedAt && state.finishedAt ? (state.finishedAt - state.startedAt) / 1000 : 0;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <Stat label="Total reads" value={totalReads.toLocaleString()} />
        <Stat label="Passed quality control" value={totalPassed.toLocaleString()} tone={totalPassed > 0 ? "success" : "warning"} />
        <Stat label="Yield" value={`${yieldPct.toFixed(2)}%`} tone={totalPassed > 0 ? "success" : "warning"} />
        <Stat label="Unique peptides" value={summary ? summary.rows.toLocaleString() : "—"} />
      </div>

      {outcome.countError && <p role="alert" className="text-sm text-destructive">{outcome.countError}</p>}
      {summary && <>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold">Counts by round</h3>
            <p className="text-sm text-muted-foreground">One row per sequence, with integer counts in the configured round order.</p>
          </div>
          <Button disabled={exporting} onClick={() => void saveCounts()}>
            <Download className="mr-1.5 h-4 w-4" /> Download counts
          </Button>
        </div>
        {summary.rows >= 1_048_576 && (
          <p className="text-xs text-muted-foreground">The count table exceeds the row limit of one Excel worksheet. Use a CSV reader that supports large files.</p>
        )}
        {summary.samples.length > 1 && summary.rows > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer font-medium">Compare with a reference (optional)</summary>
            <form className="mt-2 flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); void lookup(); }}>
              <input className="min-w-0 flex-1 rounded border bg-background px-2 py-1 font-mono text-sm" translate="no"
                placeholder="Exact Peptide_Seq from the results" aria-label="Reference label" value={refInput}
                onChange={e => { pending.current?.abort(); setRefInput(e.currentTarget.value); setReference(null); setRefStatus(""); }} />
              <Button type="submit" variant="outline" size="sm" disabled={!refInput.trim()}>Show reference</Button>
              <Button type="button" variant="outline" size="sm" onClick={() => {
                pending.current?.abort(); setRefInput(""); setReference(null); setRefStatus("");
              }}>Clear</Button>
            </form>
            <p role="status" className="mt-1 text-xs text-muted-foreground" translate="no">{refStatus}</p>
          </details>
        )}
        <CountPanel summary={summary} reference={reference} />
      </>}
      {exportError && <p role="alert" className="text-sm text-destructive">{`Could not prepare the download: ${exportError}`}</p>}

      <Card className="order-5">
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle>Downloads</CardTitle>
            <CardDescription>Original five-file bundle with full statistics, quality control and project settings. Use Download counts above for the compact table.</CardDescription>
          </div>
          <Button disabled={exporting || batchCooling} onClick={() => void download()}>
            <Download className="mr-1.5 h-4 w-4" /> Download all
          </Button>
        </CardHeader>
        <CardContent>
          {batchCooling && <p role="status" className="mb-2 text-xs text-muted-foreground">Pausing briefly so the browser can finish recent downloads.</p>}
          <ul className="space-y-2 text-sm text-muted-foreground">
            {CDNA_EXPORT_FILES.map(([name, description, key]) => (
              <li key={key} className="flex flex-wrap items-center justify-between gap-2">
                <span><code translate="no" className="font-mono text-xs">{name}</code> — {description}</span>
                <Button variant="outline" size="sm" disabled={exporting} aria-label={`Download artifact ${key}`} onClick={() => void download(key)}>
                  <Download className="h-4 w-4" /> Download
                </Button>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">
            {`Analysis took ${elapsed.toFixed(1)} seconds using ${state.useWasm ? "WebAssembly" : "TypeScript"} scoring.`}
          </p>
        </CardContent>
      </Card>

      {/* Methods & column reference. Phase 6.14: same content as the
          QC_Summary_Report.txt download, rendered inline so users can read
          column definitions while looking at the dashboard. Default-
          collapsed so the dashboard's main viz stays above the fold. */}
      <MethodsCard
        className="order-6"
        doc={CDNA_METHODS}
        pseudocount={state.pseudocount}
        settings={[
          { label: "Pipeline mode", value: state.pipelineMode },
          { label: "WebAssembly scoring", value: state.useWasm ? "on" : "off" },
          { label: "Minimum mean read quality (Phred score)", value: `≥ ${state.minMeanPhred.toFixed(1)}` },
          { label: "Minimum mean coding sequence quality (Phred score)", value: `≥ ${state.minMeanPhredCds.toFixed(1)}` },
          { label: "Discard premature stops", value: state.filterStop ? "yes" : "no" },
          { label: "Enrichment pseudocount (reads per million)", value: state.pseudocount.toString() },
        ]}
        libraryMedian={outcome.libraryMedianEnrich}
        hitCounts={outcome.hitCounts}
      />

      <Card>
        <CardHeader>
          <CardTitle>Per-round yield</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="pb-2 pr-4 font-medium">Round</th>
                  <th className="pb-2 pr-4 font-medium text-right">Assigned</th>
                  <th className="pb-2 pr-4 font-medium text-right">Truncated</th>
                  <th className="pb-2 pr-4 font-medium text-right">Low coding sequence quality</th>
                  <th className="pb-2 pr-4 font-medium text-right">Stop</th>
                  <th className="pb-2 pr-4 font-medium text-right">Passed</th>
                  <th className="pb-2 font-medium">Yield</th>
                </tr>
              </thead>
              <tbody translate="no">
                {outcome.roundNames.map((r) => {
                  const s = outcome.statsByRound[r]!;
                  const y = s.total_assigned > 0 ? (s.passed_qc / s.total_assigned) * 100 : 0;
                  return (
                    <tr key={r} className="border-b last:border-0">
                      <td className="py-2 pr-4 font-mono text-xs">{r}</td>
                      <td className="py-2 pr-4 text-right font-mono text-xs">{s.total_assigned.toLocaleString()}</td>
                      <td className="py-2 pr-4 text-right font-mono text-xs">{s.discard_truncated.toLocaleString()}</td>
                      <td
                        className="py-2 pr-4 text-right font-mono text-xs"
                        title="The read met the overall quality threshold, but its coding sequence fell below the required quality score."
                      >
                        {(s.discard_low_quality_cds ?? 0).toLocaleString()}
                      </td>
                      <td className="py-2 pr-4 text-right font-mono text-xs">{s.discard_stop_codon.toLocaleString()}</td>
                      <td className="py-2 pr-4 text-right font-mono text-xs text-success">{s.passed_qc.toLocaleString()}</td>
                      <td className="py-2 w-40">
                        <YieldBar pct={y} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex flex-wrap gap-3 text-xs">
            <Badge variant="outline">Unassigned: {outcome.globalUnassigned.toLocaleString()}</Badge>
            <Badge variant="outline">malformed_fastq {(outcome.unassignedBreakdown.malformed_fastq ?? 0).toLocaleString()}</Badge>
            <Badge variant="outline">low_quality {outcome.unassignedBreakdown.low_quality.toLocaleString()}</Badge>
            <Badge variant="outline">no_anchor {outcome.unassignedBreakdown.no_anchor.toLocaleString()}</Badge>
            <Badge variant="outline">ambiguous {outcome.unassignedBreakdown.ambiguous.toLocaleString()}</Badge>
            <Badge variant="outline">barcode_mismatch {outcome.unassignedBreakdown.barcode_mismatch.toLocaleString()}</Badge>
          </div>
        </CardContent>
      </Card>

      <div className="order-7 space-y-2">
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={state.prepareRerun}>
            <RotateCcw className="mr-1.5 h-4 w-4" /> Run again
          </Button>
          <Button onClick={state.resetAll}>
            <FilePlus2 className="mr-1.5 h-4 w-4" /> New run
          </Button>
        </div>
        <p className="text-right text-xs text-muted-foreground">Run again keeps all files, design and settings and returns to Analyze. New run clears the project and restores defaults.</p>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "success" | "warning";
}) {
  return (
    <Card>
      <CardContent className="pt-6">
        <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
        <p
          className={`mt-1 text-2xl font-semibold tabular-nums ${
            tone === "success" ? "text-success" : tone === "warning" ? "text-warning" : ""
          }`}
        >
          {value}
        </p>
      </CardContent>
    </Card>
  );
}

function YieldBar({ pct }: { pct: number }) {
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary">
        <div
          className="h-full bg-success"
          style={{ width: `${Math.min(100, pct)}%` }}
        />
      </div>
      <span className="font-mono text-xs tabular-nums w-12 text-right">{pct.toFixed(1)}%</span>
    </div>
  );
}

import { useEffect, useState, type ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartPanel } from "./ChartPanel";
import { Button } from "@/components/ui/button";
import type { PipelineOutcome } from "@/worker/types";
import { FilterFunnelSankey } from "./FilterFunnelSankey";
import type { CountSummary } from "./countSummary";

const ink = "#17384d";
const teal = "#087970";
const muted = "#526778";
const grid = "#e6eef1";
const fmt = new Intl.NumberFormat("en-US");
const number = (n: number) => fmt.format(n);
function percent(v: number) {
  if (v === 0) return "0%";
  if (v === 1) return "100%";
  if (v > 0.99995) return ">99.99%";
  return (v < 0.00001 ? (100 * v).toExponential(2) : v < 0.01
    ? Number((100 * v).toPrecision(3)) : Number((100 * v).toFixed(2))) + "%";
}
function Plot({ name, label, width, height, children }: {
  name: string; label: string; width: number; height: number; children: ReactNode;
}) {
  return (
    <ChartPanel filename={name} className="min-w-0 pb-8">
      <div translate="no" className="overflow-x-auto">
        <svg role="img" aria-label={label} className="mx-auto block h-auto w-full tabular-nums"
          style={{ minWidth: width * 0.88, maxWidth: width * 1.35 }}
          viewBox={`0 0 ${width} ${height}`} width={width} height={height}
          fontSize={13} fontFamily="Arial, sans-serif" fill={ink}>
          <title>{label}</title>
          {children}
        </svg>
      </div>
    </ChartPanel>
  );
}

function Overview({ outcome }: { outcome: PipelineOutcome }) {
  const rounds = outcome.roundNames.map(name => {
    const { total_assigned: assigned, passed_qc: passed } = outcome.statsByRound[name]!;
    return { name, assigned, passed };
  });
  const assigned = rounds.reduce((sum, r) => sum + r.assigned, 0);
  const passed = rounds.reduce((sum, r) => sum + r.passed, 0);
  const total = assigned + outcome.globalUnassigned;
  const rate = (n: number, d: number) => d ? percent(n / d) : "—";
  return (
    <Card data-testid="count-overview">
      <CardHeader>
        <CardTitle>Descriptive statistics</CardTitle>
        <CardDescription>Overall pass rate includes every input read. Each round’s pass rate uses only reads assigned to that round.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 tabular-nums">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {[
            ["Total reads", number(total)],
            ["Unassigned", number(outcome.globalUnassigned)],
            ["Passed quality control (QC)", number(passed)],
            ["Overall pass rate", rate(passed, total)],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-1 break-all text-xl font-semibold" translate="no">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="overflow-x-auto">
          <table aria-label="Quality control by round" className="w-full whitespace-nowrap text-right text-sm">
            <thead className="border-b text-xs text-muted-foreground">
              <tr><th scope="col" className="py-2 text-left">Round</th>
                {["Assigned", "Filtered out", "Passed QC", "Pass rate"].map(label =>
                  <th key={label} scope="col" className="py-2 pl-5">{label}</th>)}
              </tr>
            </thead>
            <tbody translate="no">
              {rounds.map(r => (
                <tr key={r.name} className="border-b last:border-0">
                  <th scope="row" className="py-2 text-left font-mono font-normal">{r.name}</th>
                  <td className="pl-5">{number(r.assigned)}</td>
                  <td className="pl-5">{number(r.assigned - r.passed)}</td>
                  <td className="pl-5">{number(r.passed)}</td>
                  <td className="pl-5 font-medium">{rate(r.passed, r.assigned)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}

function Distribution({ summary }: { summary: CountSummary }) {
  const { samples, labels, columns } = summary;
  const [index, setIndex] = useState(() => Math.max(0, columns.findIndex(c => c.unique > 0)));
  const active = index < columns.length ? index : 0;
  const column = columns[active];
  if (!column) return null;
  const bins = column.hist.map((n, i) => ({ label: labels[i] ?? "", n })).filter(bin => bin.n > 0);
  const left = Math.max(78, ...bins.map(bin => bin.label.length * 8 + 14));
  const width = Math.max(left + 458, samples[active]!.length * 8 + 16);
  return (
    <Card className="min-w-0" data-testid="count-distribution">
      <CardHeader>
        <CardTitle>Count distribution</CardTitle>
        <CardDescription>Each bar shows the share of distinct peptides with that many reads in the selected round. Empty ranges are omitted.</CardDescription>
      </CardHeader>
      <CardContent>
        <label className="mb-3 flex items-center gap-3 text-sm">
          <span>Round</span>
          <select className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1.5 font-mono text-xs"
            aria-label="Distribution round" translate="no" value={active} onChange={e => setIndex(Number(e.target.value))}>
            {samples.map((name, i) => <option key={name} value={i}>{name}</option>)}
          </select>
        </label>
        {column.unique ? (
          <Plot name={`count-distribution-${active + 1}`} label={`Count distribution for ${samples[active]}`}
            width={width} height={72 + bins.length * 28}>
            <text x={4} y={17} fontFamily="monospace" fontWeight="bold">{samples[active]}</text>
            <text x={4} y={42} fill={muted}>Count</text>
            <text x={left} y={42} fill={muted}>0%</text>
            <text x={left + 221} y={42} fill={muted} textAnchor="end">100%</text>
            <text x={width - 101} y={42} fill={muted} textAnchor="end">Peptides</text>
            <text x={width - 6} y={42} fill={muted} textAnchor="end">Fraction</text>
            {bins.map(({ label, n }, i) => (
              <g key={label} transform={`translate(0 ${68 + i * 28})`}>
                <title>{`${samples[active]} · Count ${label} · ${number(n)} / ${number(column.unique)}`}</title>
                <text x={4}>{label}</text>
                <rect x={left} y={-12} width={221} height={15} rx={2} fill={grid} />
                <rect x={left} y={-12} width={221 * n / column.unique} height={15} rx={2} fill={teal} />
                <text x={width - 101} textAnchor="end">{number(n)}</text>
                <text x={width - 6} textAnchor="end" fill={teal}>{percent(n / column.unique)}</text>
              </g>
            ))}
          </Plot>
        ) : <p className="text-sm text-muted-foreground">No observations in this sample.</p>}
      </CardContent>
    </Card>
  );
}

// Small runs open directly. Avoid a surprise second pass over large CSVs.
const automaticLimit = 16 * 1024 * 1024;

export function CountPanel({ outcome, file }: { outcome: PipelineOutcome; file: File }) {
  const [attempt, setAttempt] = useState(file.size <= automaticLimit ? 1 : 0);
  const [summary, setSummary] = useState<CountSummary>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!attempt) return;
    let worker: Worker | undefined;
    function fail(message: string) {
      worker?.terminate();
      setError(message);
    }
    try {
      const { counting } = JSON.parse(outcome.runStatsJson);
      const samples = outcome.roundNames;
      const totals = samples.map(name => outcome.statsByRound[name]!.passed_qc);
      worker = new Worker(new URL("../../../worker/countSummary.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }) => {
        if (data.error) return fail(data.error);
        setSummary(data.summary);
        worker?.terminate();
      };
      worker.onerror = () => fail("The summary worker stopped.");
      worker.postMessage({ file, samples, totals, rows: counting.rows });
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    }
    return () => worker?.terminate();
  }, [attempt, file, outcome]);

  return (
    <section className="space-y-5" aria-label="Visual summary">
      <Overview outcome={outcome} />
      <Card data-testid="count-funnel">
        <CardHeader>
          <CardTitle>Quality control flow</CardTitle>
          <CardDescription>
            Band width represents read count. Unassigned reads could not be placed in a round.
            Each assigned read either passed or is shown under the first filter that stopped it.
          </CardDescription>
        </CardHeader>
        <CardContent><FilterFunnelSankey outcome={outcome} /></CardContent>
      </Card>
      {!summary && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 text-sm">
          {error ? <p role="alert">Could not summarize counts. {error}</p> :
            attempt ? <p role="status">Reading counts on this device…</p> :
              <p>Read the saved CSV locally to calculate the count distribution.</p>}
          {error || !attempt ?
            <Button variant="outline" onClick={() => { setError(""); setAttempt(attempt + 1); }}>
              {error ? "Retry distribution" : "Generate distribution"}
            </Button> :
            <Button variant="outline" onClick={() => setAttempt(0)}>Cancel distribution</Button>}
        </div>
      )}
      {summary && <Distribution summary={summary} />}
    </section>
  );
}

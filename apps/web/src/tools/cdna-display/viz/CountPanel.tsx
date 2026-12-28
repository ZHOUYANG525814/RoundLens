import { useState, type ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartPanel } from "./ChartPanel";
import type { CountRow, CountSummary } from "./countSummary";

const ink = "#17384d";
const teal = "#087970";
const blue = "#30689d";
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
const abbreviate = (value: string, n: number) =>
  value.length <= n ? value : value.slice(0, n - 8) + "…" + value.slice(-7);

function Plot({ name, label, width, height, children }: {
  name: string; label: string; width: number; height: number; children: ReactNode;
}) {
  return (
    <ChartPanel filename={name} className="min-w-0 pb-8">
      <div translate="no" className="max-h-96 overflow-auto">
        <svg role="img" aria-label={label} className="block h-auto w-full tabular-nums"
          style={{ minWidth: width * 0.88, maxWidth: width * 1.15 }}
          viewBox={`0 0 ${width} ${height}`} width={width} height={height}
          fontSize={13} fontFamily="Arial, sans-serif" fill={ink}>
          <title>{label}</title>
          {children}
        </svg>
      </div>
    </ChartPanel>
  );
}

function Overview({ summary }: { summary: CountSummary }) {
  const { samples, columns } = summary;
  const widest = Math.max(86, ...samples.map(name => 8 * name.length + 10));
  const max = Math.max(1, ...columns.map(c => c.total));
  const metrics = [
    { name: "Total counts", color: blue },
    { name: "Unique sequences", color: teal },
    { name: "Singleton fraction", color: muted },
  ];
  return (
    <Card className="min-w-0" data-testid="count-overview">
      <CardHeader>
        <CardTitle>Library overview</CardTitle>
        <CardDescription>Singletons account for one count each. Their fraction is calculated among detected sequences.</CardDescription>
      </CardHeader>
      <CardContent>
        <Plot name="library-overview" label="Counts and singleton fractions by sample"
          width={widest + 471} height={50 + columns.length * 44}>
          <text x={4} y={21} fontWeight="bold">Sample</text>
          {metrics.map((metric, i) => (
            <text key={metric.name} x={widest + 155 * (i + 1)} y={21} textAnchor="end" fontWeight="bold" fill={metric.color}>{metric.name}</text>
          ))}
          {columns.map((c, i) => (
            <g key={samples[i]} transform={`translate(0 ${47 + 44 * i})`}>
              <text x={4} y={1} fontFamily="monospace">{samples[i]}</text>
              {metrics.map((metric, k) => {
                const value = k === 0 ? c.total : k === 1 ? c.unique : c.singletons;
                const denom = k === 2 ? c.unique : max;
                return (
                  <g key={metric.name} transform={`translate(${widest + 155 * (k + 1)} 0)`}>
                    <title>{`${samples[i]} · ${metric.name} · ${number(value)}${k === 2 ? " / " + number(denom) : ""}`}</title>
                    <text textAnchor="end">{k === 2 ? denom ? percent(value / denom) : "—" : number(value)}</text>
                    <rect x={-138} y={8} width={138} height={5} rx={2} fill={grid} />
                    <rect x={-138} y={8} width={denom ? 138 * value / denom : 0} height={5} rx={2} fill={metric.color} />
                  </g>
                );
              })}
            </g>
          ))}
        </Plot>
        <p className="text-xs text-muted-foreground">Counts and unique sequences share a scale. Fractions range from 0 to 100%. A dash indicates no observations.</p>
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
  const width = left + 458;
  return (
    <Card className="min-w-0" data-testid="count-distribution">
      <CardHeader>
        <CardTitle>Count distribution</CardTitle>
        <CardDescription>Each bar shows the fraction of detected sequences in an occupied count range.</CardDescription>
      </CardHeader>
      <CardContent>
        <label className="mb-3 flex items-center gap-3 text-sm">
          <span>Sample</span>
          <select className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1.5 font-mono text-xs"
            aria-label="Distribution sample" translate="no" value={active} onChange={e => setIndex(Number(e.target.value))}>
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
            <text x={width - 101} y={42} fill={muted} textAnchor="end">Sequences</text>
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

function Series({ summary, row, isReference }: { summary: CountSummary; row: CountRow; isReference: boolean }) {
  const { samples, columns } = summary;
  const color = isReference ? blue : teal;
  const role = isReference ? "Reference" : "Selected";
  const short = samples.every(name => name.length <= 8) && samples.length <= 7;
  const width = Math.max(594, 142 + 37 * samples.length);
  const values = columns.map((col, i) => col.total ? (row.counts[i] ?? 0) / col.total : null);
  const max = Math.max(...values.map(v => v ?? 0)) || 1;
  const x = (i: number) => 96 + i * (width - 138) / (samples.length - 1);
  const y = (v: number) => 182 - (v / max) * 130;
  return (
    <Plot name={isReference ? "reference-trajectory" : "sequence-trajectory"}
      label={`${role} · ${row.id}`} width={width} height={234}>
      <text x={6} y={20} fill={color} fontFamily="monospace" fontWeight="bold">{`${role} · ${abbreviate(row.id, 54)}`}</text>
      {[0, 0.25, 0.5, 0.75, 1].map(t =>
        <g key={t}>
          <line x1={87} x2={width - 29} y1={y(t * max)} y2={y(t * max)} stroke={grid} />
          <text x={76} y={y(t * max) + 5} textAnchor="end" fill={muted}>{percent(t * max)}</text>
        </g>
      )}
      {values.map((v, i) => {
        const prev = values[i - 1];
        return v != null && prev != null ?
          <line key={i} x1={x(i - 1)} y1={y(prev)} x2={x(i)} y2={y(v)} stroke={color} strokeWidth={2} /> : null;
      })}
      {values.map((v, i) => (
        <g key={samples[i]}>
          <text x={x(i)} y={204} textAnchor="middle" fill={muted}>{short ? samples[i] : i + 1}</text>
          {v != null && <circle cx={x(i)} cy={y(v)} r={4} fill={v ? color : "white"} stroke={color} strokeWidth={2}>
            <title>{`${samples[i]} · ${number(row.counts[i] ?? 0)} / ${number(columns[i]!.total)} · ${percent(v)}`}</title>
          </circle>}
        </g>
      ))}
      <text x={width / 2} y={228} textAnchor="middle" fill={muted}>{short ? "Sample" : "Sample number in table order"}</text>
    </Plot>
  );
}

type PanelProps = { summary: CountSummary; reference: CountRow | null };

function Trajectory({ summary, reference }: PanelProps) {
  const { samples, columns, top, tied } = summary;
  const [selected, setSelected] = useState<string | null>(null);
  const options = top.filter(row => row.id !== reference?.id);
  const current = options.find(row => row.id === selected) ?? options[0];
  const rows = reference ? [reference, ...options] : options;
  return (
    <Card className="min-w-0" data-testid="count-trajectory">
      <CardHeader>
        <CardTitle>Sequence trajectory</CardTitle>
        <CardDescription>Relative abundance in the configured sample order. Open points indicate zero counts. Gaps indicate empty samples.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {columns.at(-1)?.total === 0 && <p className="text-sm text-muted-foreground">The final sample has no observations. No top rows are available.</p>}
        {current && reference && <p className="text-sm font-medium">Selected and reference charts use independent vertical scales.</p>}
        <div className={current && reference ? "grid min-w-0 gap-3 xl:grid-cols-2" : "mx-auto max-w-2xl"}>
          {current && <Series summary={summary} row={current} isReference={false} />}
          {reference && <Series summary={summary} row={reference} isReference />}
        </div>
        {top.length > 0 && <p className="text-sm text-muted-foreground">Up to 10 rows by final sample count. Select a sequence to view its trajectory.</p>}
        {top.length === 10 && tied > 1 && <p className="text-sm" translate="no">{`${number(tied)} sequences share the tenth row's final count. Ties are displayed in alphabetical order.`}</p>}
        {rows.length > 0 && <div className="overflow-x-auto">
          <table className="w-full text-left text-sm tabular-nums">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 pr-4">Sequence</th>
                {samples.map((name, i) => <th key={name} className="whitespace-nowrap px-3 py-2 text-right" translate="no">{`${i + 1} · ${name}`}</th>)}
              </tr>
            </thead>
            <tbody translate="no">
              {rows.map(row => (
                <tr key={row.id} className={`border-b last:border-0 ${row === current ? "bg-muted/50" : ""}`}>
                  <td aria-label={row.id} className="min-w-44 max-w-sm break-all py-2 pr-4 font-mono text-xs">
                    {row === reference ? <span style={{ color: blue }}>{`Reference · ${row.id}`}</span> :
                      <button type="button" aria-pressed={row === current} onClick={() => setSelected(row.id)}
                        className="rounded-sm text-left text-teal-800 underline decoration-teal-300 underline-offset-2 hover:decoration-current aria-pressed:font-bold">
                        {row.id}
                      </button>}
                  </td>
                  {columns.map((c, i) => {
                    const n = row.counts[i] ?? 0;
                    return <td key={samples[i]} className="whitespace-nowrap px-3 py-2 text-right text-xs">
                      {c.total ? n ? `${number(n)} · ${percent(n / c.total)}` : "0 · Not detected" : "No observations"}
                    </td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
      </CardContent>
    </Card>
  );
}

export function CountPanel({ summary, reference }: PanelProps) {
  return <>
    <div className="grid min-w-0 gap-6 xl:grid-cols-2">
      <Overview summary={summary} />
      <Distribution summary={summary} />
    </div>
    {summary.samples.length > 1 && <Trajectory summary={summary} reference={reference} />}
  </>;
}

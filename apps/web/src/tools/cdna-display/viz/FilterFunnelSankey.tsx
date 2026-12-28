import { useMemo } from "react";
import { Sankey, ResponsiveContainer, type SankeyLinkProps, type SankeyNodeProps } from "recharts";
import type { PipelineOutcome } from "@/worker/types";
import { ChartPanel } from "./ChartPanel";

const colors = {
  total: "#17384d", round: "#30689d", pass: "#087970", discard: "#b45c0b", unassigned: "#ab4050",
};
type Kind = keyof typeof colors;
type Node = { name: string; kind: Kind; group?: string; count: number };
type FunnelInput = Pick<PipelineOutcome, "roundNames" | "statsByRound" | "globalUnassigned" | "unassignedBreakdown">;

// Keep all leaves at the same depth. Recharts also lays out disconnected
// nodes, so omit zero-count nodes as well as their links.
export function buildSankeyData(outcome: FunnelInput) {
  const { roundNames, statsByRound, globalUnassigned, unassignedBreakdown: u } = outcome;
  const total = globalUnassigned + roundNames.reduce((n, name) => n + statsByRound[name]!.total_assigned, 0);
  const nodes: Node[] = [{ name: "Total reads", kind: "total", count: total }];
  const links: { source: number; target: number; value: number }[] = [];
  function add(source: number, node: Node) {
    const target = nodes.push(node) - 1;
    links.push({ source, target, value: node.count });
    return target;
  }
  function group(name: string, assigned: number, kind: "round" | "unassigned", reasons: [string, number][]) {
    if (reasons.reduce((sum, [, n]) => sum + n, 0) !== assigned) return false;
    if (!assigned) return true;
    const source = add(0, { name, count: assigned, kind });
    for (const [reason, count] of reasons) {
      if (!count) continue;
      add(source, {
        name: reason, count, group: name,
        kind: kind === "unassigned" ? kind : reason === "Passed" ? "pass" : "discard",
      });
    }
    return true;
  }
  if (!group("Unassigned", globalUnassigned, "unassigned", [
    ["Malformed FASTQ", u.malformed_fastq ?? 0], ["Low read quality", u.low_quality],
    ["No forward anchor", u.no_anchor], ["Ambiguous primer", u.ambiguous],
    ["Barcode mismatch", u.barcode_mismatch],
  ])) return null;
  for (const name of roundNames) {
    const s = statsByRound[name]!;
    if (!group(name, s.total_assigned, "round", [
      ["Truncated read", s.discard_truncated], ["Length mismatch", s.discard_length_indel],
      ["Low coding-region quality", s.discard_low_quality_cds ?? 0],
      ["Stop codon", s.discard_stop_codon], ["Passed", s.passed_qc],
    ])) return null;
  }
  return { nodes, links };
}

function NodeRect({ x, y, height, width, payload }: SankeyNodeProps) {
  const { name, group, count, kind } = payload as unknown as Node;
  const label = group && kind !== "unassigned" ? group + " · " + name : name;
  return (
    <g>
      <rect x={x} y={y} width={width} height={height} fill={colors[kind]} rx={2} />
      <text x={group ? x + width + 8 : x - 8} y={y + height / 2} dy="0.35em"
        textAnchor={group ? "start" : "end"} fontSize={12} fill={colors[kind]}
        fontWeight={kind === "pass" || !group ? 600 : 400}>
        {label}<tspan fontWeight={600}>{` · ${count.toLocaleString("en-US")}`}</tspan>
      </text>
    </g>
  );
}

function Band(p: SankeyLinkProps) {
  const { sourceX, sourceY, targetX, targetY, sourceControlX, targetControlX, linkWidth, payload } = p;
  const target = payload.target as unknown as Node;
  return (
    <path d={`M${sourceX},${sourceY} C${sourceControlX},${sourceY} ${targetControlX},${targetY} ${targetX},${targetY}`}
      fill="none" stroke={colors[target.kind]} strokeWidth={linkWidth} strokeOpacity={target.kind === "discard" ? 0.64 : 0.28}>
      <title>{`${payload.source.name} → ${target.name} · ${target.count.toLocaleString("en-US")}`}</title>
    </path>
  );
}

export function FilterFunnelSankey({ outcome }: { outcome: PipelineOutcome }) {
  const data = useMemo(() => buildSankeyData(outcome), [outcome]);
  if (!data) return <p role="alert">Read totals do not match the filter counts. Flow hidden.</p>;
  if (!data.links.length) return <p>No reads to chart.</p>;
  const leaves = data.nodes.filter(n => n.group);
  const labelWidth = Math.max(...outcome.roundNames.map(n => n.length), 10) * 9;
  const digits = data.nodes[0]!.count.toLocaleString("en-US").length * 8;
  const margin = { left: 94 + digits, right: 175 + labelWidth + digits, top: 14, bottom: 14 };
  return (
    <ChartPanel filename="filter_funnel_sankey" className="pb-8">
      <div className="overflow-x-auto" translate="no">
        <div role="img" aria-label="Read counts by round and quality control outcome"
          style={{ height: 210 + leaves.length * 19, minWidth: margin.left + margin.right + labelWidth + digits + 240 }}>
          <ResponsiveContainer width="100%" height="100%">
            <Sankey data={data} nodePadding={20} nodeWidth={10} sort={false}
              margin={margin} node={NodeRect} link={Band} />
          </ResponsiveContainer>
        </div>
      </div>
    </ChartPanel>
  );
}

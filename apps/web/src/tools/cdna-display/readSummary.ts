import type { PipelineOutcome } from "@/worker/types";

export function percent(v: number) {
  if (v === 0) return "0%";
  if (v === 1) return "100%";
  if (v > 0.99995) return ">99.99%";
  return (v < 0.00001 ? (100 * v).toExponential(2) : v < 0.01
    ? Number((100 * v).toPrecision(3)) : Number((100 * v).toFixed(2))) + "%";
}

export function readSummary(outcome: PipelineOutcome) {
  const rounds = outcome.roundNames.map(name => {
    const { total_assigned: assigned, passed_qc: passed } = outcome.statsByRound[name]!;
    return { name, assigned, passed };
  });
  const assigned = rounds.reduce((sum, r) => sum + r.assigned, 0);
  const passed = rounds.reduce((sum, r) => sum + r.passed, 0);
  const total = assigned + outcome.globalUnassigned;
  const rate = (n: number, d: number) => d ? percent(n / d) : "—";
  return { rounds, assigned, passed, total, rate };
}

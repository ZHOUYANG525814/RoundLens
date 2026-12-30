import type { PipelineOutcome } from "../types";

export type CountInput = {
  samples: string[];
  length: number;
  inputBytes: number;
  paired?: boolean;
  consume: (accept: (round: number, peptide: string, dna: string) => void) => Promise<Record<string, unknown>>;
};

export function runCounts(
  options: CountInput | { folder: string },
  progress: (done: number, total: number) => void,
): Promise<PipelineOutcome>;

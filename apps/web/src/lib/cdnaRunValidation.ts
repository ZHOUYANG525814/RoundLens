import { PENDING_SOURCE_MESSAGE, type SourceChecks } from "./sourceChecks";
import type { RunState } from "@/state/useRunStore";
import {
  LIMITS,
  validateCdsPair,
  validateDriveFastqRef,
  validateFastqFileSync,
  validatePrimer,
  validateProjectName,
  validateReference,
  validateRoundName,
} from "./validation";

type SourceFields = Pick<RunState,
  "projectName" | "rounds" | "pipelineMode" | "localFiles" | "driveFiles" | "expectedFileNames"
> & Partial<Pick<SourceChecks, "pendingSourceChecks">>;
type DesignFields = Pick<RunState, "referenceSeq" | "rounds" | "pipelineMode" | "previewResults">;
type SettingsFields = Pick<RunState, "minMeanPhred" | "minMeanPhredCds">;

export function cdnaSourceErrors(state: SourceFields): string[] {
  const errors: string[] = [];
  if (state.pendingSourceChecks?.length) errors.push(PENDING_SOURCE_MESSAGE);
  const projectError = validateProjectName(state.projectName);
  if (projectError) errors.push(projectError);

  if (state.rounds.length < 2) {
    errors.push("Round 0 and at least one selected round are required.");
  }
  if (state.rounds.length > LIMITS.ROUND_COUNT_MAX) {
    errors.push(`At most ${LIMITS.ROUND_COUNT_MAX} rounds are supported.`);
  }
  state.rounds.forEach((round, index) => {
    const nameError = validateRoundName(round.name);
    if (nameError) errors.push(`Round ${index}: ${nameError}`);
  });
  if (new Set(state.rounds.map((round) => round.name)).size !== state.rounds.length) {
    errors.push("Round names must be unique.");
  }
  if (state.pipelineMode === "multiplexed") {
    const actualMultiplexedCount = state.localFiles.length + state.driveFiles.length;
    if (actualMultiplexedCount > LIMITS.FASTQ_FILES_MAX) {
      errors.push(`At most ${LIMITS.FASTQ_FILES_MAX.toLocaleString()} multiplexed FASTQ files are supported.`);
    }
    if (actualMultiplexedCount === 0) errors.push("Select at least one FASTQ file.");
    if (actualMultiplexedCount < state.expectedFileNames.length) {
      errors.push("Select a FASTQ for every expected slot in the imported project config.");
    }
    if (state.localFiles.some((file) => !validateFastqFileSync(file).ok) ||
        state.driveFiles.some((file) => !validateDriveFastqRef(file).ok)) {
      errors.push("One or more multiplexed FASTQ sources are invalid.");
    }
  } else {
    if (state.rounds.some((round) =>
      round.sources.length === 0 ||
      round.sources.length > LIMITS.FASTQ_FILES_MAX ||
      round.sources.some((source) => !source.file && !source.driveRef)
    )) {
      errors.push(
        `Select every expected shard and bind 1–${LIMITS.FASTQ_FILES_MAX.toLocaleString()} FASTQs to every round.`,
      );
    }
    if (state.rounds.some((round) => round.sources.some((source) =>
      source.file ? !validateFastqFileSync(source.file).ok :
        source.driveRef ? !validateDriveFastqRef(source.driveRef).ok : false
    ))) {
      errors.push("One or more per-round FASTQ sources are invalid.");
    }
  }

  const localObjects = state.pipelineMode === "multiplexed"
    ? state.localFiles
    : state.rounds.flatMap((round) => round.sources.flatMap((source) => source.file ? [source.file] : []));
  const driveIds = state.pipelineMode === "multiplexed"
    ? state.driveFiles.map((file) => file.id)
    : state.rounds.flatMap((round) => round.sources.flatMap((source) => source.driveRef ? [source.driveRef.id] : []));
  if (new Set(localObjects).size !== localObjects.length || new Set(driveIds).size !== driveIds.length) {
    errors.push("The same FASTQ source cannot be assigned twice.");
  }

  return errors;
}

export function cdnaPrimerErrors(state: Pick<DesignFields, "pipelineMode" | "rounds">): string[] {
  const errors: string[] = [];
  for (const round of state.rounds) {
    const fwError = validatePrimer(round.fwPrimer, "Forward");
    const rvError = validatePrimer(round.rvPrimer, "Reverse");
    if (fwError) errors.push(`${round.name}: ${fwError}`);
    if (rvError) errors.push(`${round.name}: ${rvError}`);
  }
  const forwardPrimers = state.rounds.map((round) => round.fwPrimer).filter(Boolean);
  if (state.pipelineMode === "multiplexed" && new Set(forwardPrimers).size !== forwardPrimers.length) {
    errors.push("Multiplexed rounds need distinct forward primers.");
  }
  return errors;
}

export function cdnaDesignErrors(state: DesignFields): string[] {
  const errors = cdnaPrimerErrors(state);
  const referenceError = validateReference(state.referenceSeq);
  if (referenceError) errors.push(referenceError);
  for (const round of state.rounds) {
    const error = validateCdsPair(round.cdsStart, round.cdsEnd);
    if (error) errors.push(`${round.name}: ${error}`);
  }
  if (state.previewResults.length !== state.rounds.length || state.rounds.some((round, index) => {
    const preview = state.previewResults[index];
    return preview?.roundId !== round.id || preview.status === "fw-missing";
  })) {
    errors.push("Align the forward primer for every round against the current reference.");
  }
  return errors;
}

export function cdnaAnalysisErrors(state: SourceFields & DesignFields & SettingsFields): string[] {
  const errors = [...cdnaSourceErrors(state), ...cdnaDesignErrors(state)];
  if (
    !finiteBetween(state.minMeanPhred, 0, 40) ||
    !finiteBetween(state.minMeanPhredCds, 0, 40)
  ) {
    errors.push("One or more quality control settings are outside the supported range.");
  }
  if (state.rounds.length > 8 || state.rounds.some(r => (r.cdsEnd ?? 0) - (r.cdsStart ?? 1) + 1 > 192)) {
    errors.push("t6 supports up to 8 rounds and 64 amino acids per peptide.");
  }
  return [...new Set(errors)];
}

function finiteBetween(value: number, min: number, max: number): boolean {
  return Number.isFinite(value) && value >= min && value <= max;
}

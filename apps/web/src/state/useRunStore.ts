// State for the four-step NGS workflow: Inputs → Design → Analyze → Results.
// Per-step data lives in one store so backward navigation preserves the draft.

import { create } from "zustand";
import { sourceChecks, type SourceChecks } from "../lib/sourceChecks";
import type { DriveFileRef, PipelineOutcome, PipelineProgressMsg } from "../worker/types";
import { LIMITS } from "../lib/validation";
import { cdnaAnalysisErrors, cdnaDesignErrors, cdnaSourceErrors } from "../lib/cdnaRunValidation";
import { reachableStep, WORKFLOW_STEPS, type WorkflowStep } from "../lib/workflowNavigation";
export type { DriveFileRef };

export const STEP_ORDER = WORKFLOW_STEPS;
export type StepId = WorkflowStep;

export type RunStatus = "idle" | "running" | "done" | "error" | "cancelled";

/** Two ways to feed reads into the demultiplex engine.
 *
 *  - `multiplexed` (default, historical): all FASTQs are scanned against
 *    every configured round; the engine picks the best-matching barcode
 *    per read. Use when rounds were pooled-and-barcoded onto one run.
 *
 *  - `per-round`: each FASTQ is bound to exactly one round by the user.
 *    The engine scores every read only against that round's primer — no
 *    cross-round competition. Use when each selection round was sequenced
 *    independently (same primer is then safe across rounds; no cross-talk
 *    because each file is physically separate). */
export type PipelineMode = "multiplexed" | "per-round";

export interface LogEntry {
  text: string;
  tag: "info" | "success" | "warning" | "error";
  at: number;
}

export interface RoundForm {
  id: string;            // local UI id; doesn't cross worker
  name: string;          // e.g. "Round_0" — round_configs key
  fwPrimer: string;
  rvPrimer: string;
  cdsStart: number | null;
  cdsEnd: number | null;
  /** Technical shards belonging to this biological round. */
  sources: CdnaRoundSource[];
}

export interface CdnaRoundSource {
  id: string;
  file: File | null;
  driveRef: DriveFileRef | null;
  /** Filename retained by an imported locked config. This is a prompt only. */
  expectedFileName: string | null;
}

export interface CdnaLockedConfigImport {
  projectName: string;
  pipelineMode: PipelineMode;
  referenceSeq: string;
  expectedFileNames: string[];
  rounds: Array<{
    name: string;
    fwPrimer: string;
    rvPrimer: string;
    cdsStart: number;
    cdsEnd: number;
    expectedFileNames: string[];
  }>;
  settings: {
    filterStop: boolean;
    useWasm: boolean;
    minMeanPhred: number;
    minMeanPhredCds: number;
    pseudocount: number;
  };
}

// PreviewResult + PreviewStatus live in the cDNA tool module; re-export so
// store consumers don't reach across the tools/ boundary.
export type { PreviewResult, PreviewStatus } from "../tools/cdna-display/preview";
import type { PreviewResult } from "../tools/cdna-display/preview";

export interface RunState extends SourceChecks {
  currentStep: StepId;

  // Step 1 — sources
  projectName: string;
  localFiles: File[];
  driveFiles: DriveFileRef[];
  /** Multiplexed-mode filename prompts restored from a locked config. */
  expectedFileNames: string[];

  // Design inputs
  referenceSeq: string;
  rounds: RoundForm[];
  adaptive: boolean;
  filterStop: boolean;
  saveDna: boolean;
  useWasm: boolean;
  pipelineMode: PipelineMode;
  /** Per-read mean Phred gate. Default 20 (Illumina Q≥20 is the standard
   *  cutoff for high-confidence base calls). Editable on Configure → Advanced. */
  minMeanPhred: number;
  /** Per-CDS-region mean Phred gate (B2 fix). Default 20. */
  minMeanPhredCds: number;
  /** Enrichment pseudocount in RPM units. 0.5 is recommended; 1.0 reproduces RPM+1 scores. */
  pseudocount: number;

  // Design preview
  /** Estimated read length, sampled from the first FASTQ during preview. */
  estimatedReadLength: number;
  previewResults: PreviewResult[];

  // Analyze state
  status: RunStatus;
  progress: PipelineProgressMsg | null;
  perSourceBytes: Record<number, number>;
  startedAt: number | null;
  finishedAt: number | null;
  log: LogEntry[];

  // Results state
  outcome: PipelineOutcome | null;
  errorMessage: string | null;

  // Setters
  setStep: (s: string) => void;
  goNext: () => void;
  goPrev: () => void;

  setProjectName: (v: string) => void;
  setLocalFiles: (files: File[]) => void;
  setDriveFiles: (files: DriveFileRef[]) => void;
  clearAllFiles: () => void;

  setReferenceSeq: (v: string) => void;
  setRounds: (rounds: RoundForm[]) => void;
  updateRound: (id: string, patch: Partial<RoundForm>) => void;
  addRound: () => void;
  removeRound: (id: string) => void;
  setAdaptive: (v: boolean) => void;
  setFilterStop: (v: boolean) => void;
  setSaveDna: (v: boolean) => void;
  setUseWasm: (v: boolean) => void;
  setPipelineMode: (m: PipelineMode) => void;
  setMinMeanPhred: (v: number) => void;
  setMinMeanPhredCds: (v: number) => void;
  setPseudocount: (v: number) => void;

  setPreview: (estReadLen: number, results: PreviewResult[]) => void;
  clearPreview: () => void;

  startRun: () => boolean;
  updateProgress: (p: PipelineProgressMsg) => void;
  finishRun: (outcome: PipelineOutcome) => void;
  failRun: (msg: string) => void;
  cancelRun: () => void;

  appendLog: (entry: Omit<LogEntry, "at">) => void;
  loadLockedConfig: (config: CdnaLockedConfigImport) => void;

  /** Keep every input/design/setting, discard the completed run, and return
   * to Analyze so the user can adjust or rerun the same configuration. */
  prepareRerun: () => void;
  resetAll: () => void;
}

let nextRoundIdSeq = 0;
const mkRoundId = (): string => `r${++nextRoundIdSeq}_${Date.now() % 100000}`;

function defaultRound(idx: number): RoundForm {
  return {
    id: mkRoundId(),
    name: `Round_${idx}`,
    fwPrimer: "",
    rvPrimer: "",
    cdsStart: null,
    cdsEnd: null,
    sources: [],
  };
}

function invalidatedRun(): Pick<RunState,
  "status" | "progress" | "perSourceBytes" | "startedAt" | "finishedAt" | "log" | "outcome" | "errorMessage"
> {
  return {
    status: "idle",
    progress: null,
    perSourceBytes: {},
    startedAt: null,
    finishedAt: null,
    log: [],
    outcome: null,
    errorMessage: null,
  };
}

function reachableCdnaStep(state: RunState, step: string): StepId {
  return reachableStep(step, () => cdnaSourceErrors(state).length === 0,
    () => cdnaDesignErrors(state).length === 0, state.status === "done" && state.outcome != null);
}

export const useRunStore = create<RunState>((set, get) => ({
  ...sourceChecks(set, get),
  currentStep: "inputs",

  projectName: "",
  localFiles: [],
  driveFiles: [],
  expectedFileNames: [],

  referenceSeq: "",
  rounds: [defaultRound(0), defaultRound(1)],
  adaptive: true,
  filterStop: true,
  saveDna: false,
  useWasm: true,
  minMeanPhred: 20,
  minMeanPhredCds: 20,
  pseudocount: 0.5,
  pipelineMode: "multiplexed",

  estimatedReadLength: 150,
  previewResults: [],

  status: "idle",
  progress: null,
  perSourceBytes: {},
  startedAt: null,
  finishedAt: null,
  log: [],

  outcome: null,
  errorMessage: null,

  setStep: (step) => {
    const state = get();
    if (state.status === "running" || !STEP_ORDER.some((id) => id === step)) return;
    set({ currentStep: reachableCdnaStep(state, step) });
  },
  goNext: () => {
    const i = STEP_ORDER.indexOf(get().currentStep);
    if (i < STEP_ORDER.length - 1) get().setStep(STEP_ORDER[i + 1]!);
  },
  goPrev: () => {
    const i = STEP_ORDER.indexOf(get().currentStep);
    if (i > 0) get().setStep(STEP_ORDER[i - 1]!);
  },

  setProjectName: (v) => set({ projectName: v, ...invalidatedRun() }),
  setLocalFiles: (files) =>
    set({
      localFiles: files.slice(
        0,
        Math.max(0, LIMITS.FASTQ_FILES_MAX - get().driveFiles.length),
      ),
      ...invalidatedRun(),
    }),
  setDriveFiles: (files) =>
    set({
      driveFiles: files.slice(
        0,
        Math.max(0, LIMITS.FASTQ_FILES_MAX - get().localFiles.length),
      ),
      ...invalidatedRun(),
    }),
  clearAllFiles: () => set({ pendingSourceChecks: [], localFiles: [], driveFiles: [], ...invalidatedRun() }),

  setReferenceSeq: (v) => set({ referenceSeq: v.toUpperCase().replace(/[^ACGTN]/g, ""), previewResults: [], ...invalidatedRun() }),
  setRounds: (rounds) => set({ rounds, previewResults: [], ...invalidatedRun() }),
  updateRound: (id, patch) => {
    const cdsOnly = Object.keys(patch).every((key) => key === "cdsStart" || key === "cdsEnd");
    set({
      rounds: get().rounds.map((r) => (r.id === id ? { ...r, ...patch } : r)),
      ...(cdsOnly ? {} : { previewResults: [] }),
      ...invalidatedRun(),
    });
  },
  addRound: () =>
    get().rounds.length < LIMITS.ROUND_COUNT_MAX
      ? set({
          rounds: [...get().rounds, defaultRound(get().rounds.length)],
          previewResults: [],
          ...invalidatedRun(),
        })
      : undefined,
  removeRound: (id) => {
    if (get().rounds.length <= 2 || get().rounds[0]?.id === id) return;
    set({ rounds: get().rounds.filter((r) => r.id !== id), previewResults: [], ...invalidatedRun() });
  },
  setAdaptive: (v) => set({ adaptive: v, ...invalidatedRun() }),
  setSaveDna: (v) => set({ saveDna: v, ...invalidatedRun() }),
  setFilterStop: (v) => set({ filterStop: v, ...invalidatedRun() }),
  setUseWasm: (v) => set({ useWasm: v, ...invalidatedRun() }),
  setPipelineMode: (mode) => {
    if (mode !== get().pipelineMode) set({ pendingSourceChecks: [], pipelineMode: mode, previewResults: [], ...invalidatedRun() });
  },
  setMinMeanPhred: (v) => set({ minMeanPhred: v, ...invalidatedRun() }),
  setMinMeanPhredCds: (v) => set({ minMeanPhredCds: v, ...invalidatedRun() }),
  setPseudocount: (v) => set({ pseudocount: v, ...invalidatedRun() }),

  setPreview: (estReadLen, results) =>
    set({ estimatedReadLength: estReadLen, previewResults: results }),
  clearPreview: () => set({ previewResults: [] }),

  startRun: () => {
    const state = get();
    if (state.currentStep !== "analyze" || state.status === "running") return false;
    const errors = cdnaAnalysisErrors(state);
    if (errors.length) {
      state.failRun(errors.join(" "));
      return false;
    }
    set({
      status: "running",
      progress: null,
      perSourceBytes: {},
      outcome: null,
      errorMessage: null,
      log: [],
      startedAt: performance.now(),
      finishedAt: null,
    });
    return true;
  },
  updateProgress: (p) =>
    set((s) => ({
      progress: p,
      perSourceBytes: { ...s.perSourceBytes, [p.sourceIndex]: p.bytesProcessed },
    })),
  finishRun: (outcome) => {
    const state = get();
    if (state.status !== "running") return;
    set({ status: "done", outcome, finishedAt: performance.now(), currentStep: "results" });
  },
  failRun: (msg) => set({ status: "error", errorMessage: msg, finishedAt: performance.now() }),
  cancelRun: () => set({ status: "cancelled", finishedAt: performance.now() }),

  appendLog: (entry) => set((s) => ({ log: [...s.log, { ...entry, at: performance.now() }] })),
  loadLockedConfig: (config) =>
    set({
      pendingSourceChecks: [],
      currentStep: "inputs",
      projectName: config.projectName,
      localFiles: [],
      driveFiles: [],
      expectedFileNames: [...config.expectedFileNames],
      referenceSeq: config.referenceSeq,
      rounds: config.rounds.map((round) => ({
        id: mkRoundId(),
        name: round.name,
        fwPrimer: round.fwPrimer,
        rvPrimer: round.rvPrimer,
        cdsStart: round.cdsStart,
        cdsEnd: round.cdsEnd,
        sources: round.expectedFileNames.map((expectedFileName, index) => ({
          id: `expected_${index}_${mkRoundId()}`,
          file: null,
          driveRef: null,
          expectedFileName,
        })),
      })),
      adaptive: true,
      filterStop: config.settings.filterStop,
      saveDna: false,
      useWasm: config.settings.useWasm,
      minMeanPhred: config.settings.minMeanPhred,
      minMeanPhredCds: config.settings.minMeanPhredCds,
      pseudocount: config.settings.pseudocount,
      pipelineMode: config.pipelineMode,
      estimatedReadLength: 150,
      previewResults: [],
      status: "idle",
      progress: null,
      perSourceBytes: {},
      startedAt: null,
      finishedAt: null,
      log: [],
      outcome: null,
      errorMessage: null,
    }),

  prepareRerun: () => {
    const state = get();
    if (state.status !== "running") set({ currentStep: reachableCdnaStep(state, "analyze"), ...invalidatedRun() });
  },

  resetAll: () =>
    set({
      pendingSourceChecks: [],
      currentStep: "inputs",
      projectName: "",
      localFiles: [],
      driveFiles: [],
      expectedFileNames: [],
      referenceSeq: "",
      rounds: [defaultRound(0), defaultRound(1)],
      adaptive: true,
      filterStop: true,
      saveDna: false,
      useWasm: true,
      minMeanPhred: 20,
      minMeanPhredCds: 20,
      pseudocount: 0.5,
      pipelineMode: "multiplexed",
      estimatedReadLength: 150,
      previewResults: [],
      status: "idle",
      progress: null,
      perSourceBytes: {},
      startedAt: null,
      finishedAt: null,
      log: [],
      outcome: null,
      errorMessage: null,
    }),
}));

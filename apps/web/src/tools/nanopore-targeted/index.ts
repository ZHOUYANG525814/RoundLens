import { ScanLine } from "lucide-react";
import type { Tool } from "@/tools/types";
import { useTargetedNanoporeStore } from "@/state/useTargetedNanoporeStore";
import { InputsStep } from "./steps/InputsStep";
import { DesignStep } from "./steps/DesignStep";
import { RunStep } from "./steps/RunStep";
import { ResultsStep } from "./steps/ResultsStep";
import { initializeTargetedNanoporeWorker, terminateTargetedNanoporeWorker } from "@/worker/targetedNanoporeWorkerClient";
import { registerWorkerInitializer } from "@/lib/telemetry";

registerWorkerInitializer("nanopore-targeted", initializeTargetedNanoporeWorker);

export const nanoporeTool: Tool = {
  id: "nanopore-targeted",
  name: "RoundLens",
  shortName: "Nanopore",
  description: "Quality checks across the full amplified sequence and enrichment of selected codons relative to Round 0.",
  icon: ScanLine,
  steps: [
    { id: "inputs", label: "Inputs", blurb: "Rounds and read files", Component: InputsStep },
    { id: "design", label: "Design", blurb: "Coding sequence and targets", Component: DesignStep },
    { id: "analyze", label: "Analyze", blurb: "Review + run", Component: RunStep },
    { id: "results", label: "Results", blurb: "Enrichment and quality checks", Component: ResultsStep },
  ],
  useCurrentStep: () => useTargetedNanoporeStore((s) => s.currentStep),
  useSetStep: () => useTargetedNanoporeStore((s) => s.setStep as (id: string) => void),
  useRunStatus: () => useTargetedNanoporeStore((s) => s.runState.status),
  isRunning: () => useTargetedNanoporeStore.getState().runState.status === "running",
  dispose: () => {
    terminateTargetedNanoporeWorker();
    const store = useTargetedNanoporeStore.getState();
    if (store.runState.status === "running") {
      store.setRunState({ status: "cancelled", finishedAt: Date.now() });
      store.appendRunLog({ tag: "warning", msg: "Cancelled because the tool was closed." });
    }
  },
};

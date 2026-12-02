export const WORKFLOW_STEPS = ["inputs", "design", "analyze", "results"] as const;
export type WorkflowStep = typeof WORKFLOW_STEPS[number];

/** Land on the first page that still needs attention. Evaluate only the
 * prerequisites of the requested page, so a user can always go back to edit. */
export function reachableStep(
  requested: string,
  inputsValid: () => boolean,
  designValid: () => boolean,
  resultsReady: boolean,
): WorkflowStep {
  if (requested === "inputs" || !inputsValid()) return "inputs";
  if (requested === "design" || !designValid()) return "design";
  return requested === "results" && resultsReady ? "results" : "analyze";
}

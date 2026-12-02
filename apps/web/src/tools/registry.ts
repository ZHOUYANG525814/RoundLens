// Central tool registry. Every analysis pipeline that ships in the app
// exports a Tool from its module and is listed here. The header switcher
// (App.tsx) renders one entry per tool in this array.

import { Dna, ScanLine } from "lucide-react";
import type { ToolRegistration } from "./types";

export const tools: ReadonlyArray<ToolRegistration> = [
  {
    id: "cdna-display",
    name: "RoundLens",
    shortName: "Next-generation sequencing (NGS)",
    description:
      "Count peptides and compare their enrichment across selection rounds using short sequencing reads.",
    icon: Dna,
    load: () => import("./cdna-display").then((module) => module.cdnaDisplayTool),
  },
  {
    id: "nanopore-targeted",
    name: "RoundLens",
    shortName: "Nanopore",
    description:
      "Check full-length reads and compare target codons with their abundance in Round 0.",
    icon: ScanLine,
    load: () => import("./nanopore-targeted").then((module) => module.nanoporeTool),
  },
];
export const DEFAULT_TOOL_ID = "cdna-display";

export function toolById(id: string): ToolRegistration {
  return tools.find((t) => t.id === id) ?? tools[0]!;
}

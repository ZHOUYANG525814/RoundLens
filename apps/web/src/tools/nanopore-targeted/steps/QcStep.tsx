import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { TARGETED_USER_DEFAULTS, useTargetedNanoporeStore, type TargetedCallingSettings } from "@/state/useTargetedNanoporeStore";
import { displayNumberInput, readNumberInput } from "@/lib/numberInput";

type EditableKey = "minReadQ" | "minProtectedIdentity" | "minTargetBaseQ" | "minInputCountToScore" | "pseudocount";
export const TARGETED_QC_FIELDS: Array<{ key: EditableKey; label: string; min: number; max: number; step: number; description: string; consequence: string }> = [
  { key: "minReadQ", label: "Minimum read quality score", min: 0, max: 30, step: 1, description: "Uses the read quality score reported by Dorado in the qs:f tag. If the tag is absent, the score is calculated from the mean of the per-base error probabilities in the read file.", consequence: "Lower values rescue noisy reads but increase alignment and false target-call risk; higher values reduce throughput." },
  { key: "minProtectedIdentity", label: "Minimum protected identity", min: 0.8, max: 1, step: 0.01, description: "Identity outside researcher-defined target codons after the full-reference affine-gap alignment. Target codons are masked from this identity calculation.", consequence: "Lower values tolerate more background base-calling errors; values near 1 can discard real Nanopore reads or expose a wrong reference." },
  { key: "minTargetBaseQ", label: "Minimum target base quality score", min: 0, max: 40, step: 1, description: "All three projected bases of a target codon must meet this value. Failure affects that target only.", consequence: "Lower values retain more target calls but can convert base-caller errors into substitutions; higher values make codon calls more conservative." },
  { key: "minInputCountToScore", label: "Minimum Round 0 count for baseline support", min: 0, max: 100000, step: 1, description: "The minimum baseline count for a variant to contribute to the centering median and receive a variance, Z score, p-value and false discovery rate adjustment.", consequence: "Below-threshold rows retain their counts, reads per million, and raw and centered enrichment. Their variance and significance fields are blank." },
  { key: "pseudocount", label: "Enrichment pseudocount (reads per million)", min: Number.MIN_VALUE, max: 100, step: 0.5, description: "This value is added after counts are normalized to reads per million. Recommended values are 0.5 and 1.0. The variance calculation converts this value back to an equivalent read count for each library.", consequence: "Changing it mainly affects zero/low-count variants. The run records both the value and its unit." },
];

export function QcStep() {
  const s = useTargetedNanoporeStore();
  const combinationRequired = s.sites.length >= 2;
  const valid = targetedQcSettingsValid(s.settings);
  return <div className="space-y-6">
    <QcSettingsPanel />
    <div className="flex justify-between"><Button variant="outline" onClick={() => s.setStep("design")}>Back</Button><Button disabled={!valid} onClick={() => { s.setReportHaplotypes(combinationRequired); s.setQcLocked(true); s.setStep("analyze"); }}>Continue to Analyze</Button></div>
  </div>;
}

export function targetedQcSettingsValid(settings: TargetedCallingSettings): boolean {
  return TARGETED_QC_FIELDS.every(({ key, min, max }) =>
    Number.isFinite(settings[key]) && settings[key] >= min && settings[key] <= max &&
    (key !== "minInputCountToScore" || Number.isInteger(settings[key]))
  );
}

export function QcSettingsPanel() {
  const s = useTargetedNanoporeStore();
  const combinationRequired = s.sites.length >= 2;
  return <>
    <Card><CardHeader><CardTitle>Quality thresholds</CardTitle><CardDescription>Recommended defaults are marked, but every study-level value remains editable. Structural safeguards are versioned and fixed for reproducibility.</CardDescription></CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">{TARGETED_QC_FIELDS.map((field) => {
        const recommended = TARGETED_USER_DEFAULTS[field.key];
        const modified = s.settings[field.key] !== recommended;
        return <label key={field.key} className="space-y-2 rounded-md border p-3 text-sm">
          <span className="flex flex-wrap items-center justify-between gap-2 font-medium"><span>{field.label}</span><span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] text-primary">Recommended default: {recommended}</span></span>
          <Input disabled={s.runState.status === "running"} aria-label={field.label} type="number" min={field.min} max={field.max} step={field.step} value={displayNumberInput(s.settings[field.key])} onChange={(e) => s.setSettings({ [field.key]: readNumberInput(e.currentTarget) } as Partial<TargetedCallingSettings>)} />
          <p className="text-xs text-muted-foreground">{field.description}</p><p className="text-xs text-muted-foreground"><strong>Changing it:</strong> {field.consequence}</p>
          {modified && <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">Modified from the recommended default</span>}
        </label>;
      })}</CardContent>
    </Card>
    <Card><CardHeader><CardTitle>System-managed structural safeguards</CardTitle><CardDescription>Shown for auditability; these are not user-tunable because changing them alters coordinate and rescue semantics.</CardDescription></CardHeader><CardContent className="grid gap-2 text-xs sm:grid-cols-2">
      <Fixed label="Minimum reference coverage" value={`${s.settings.minReferenceCoverage * 100}%`} /><Fixed label="Minimum full-alignment identity" value={`${s.settings.minAlignmentIdentity * 100}%`} /><Fixed label="Maximum inserted or deleted bases in the protected region" value={`${s.settings.maxProtectedIndelBases} bases`} /><Fixed label="Partial rescue flanks" value="30 bases on each side" /><Fixed label="Concatemer screen" value="read length ≥ 1.5× reference" />
    </CardContent></Card>
    <details className="rounded-lg border bg-card p-4"><summary className="cursor-pointer text-sm font-medium">How reads and targets are filtered</summary><div className="mt-3 space-y-2 text-sm text-muted-foreground">
      <p>1. Globally poor, malformed, duplicate and concatemer/chimeric reads enter explicit, mutually exclusive drop buckets.</p>
      <p>2. One full-reference alignment projects each read. Target codons are masked only for protected-region identity—not from calling.</p>
      <p>3. An insertion or deletion overlapping a target prevents a call at that site. Other covered targets can still be counted individually.</p>
      <p>4. Complete target states receive Round 0-normalized raw enrichment, median-centered enrichment and, when the baseline count meets the threshold, count-derived variance, two-sided p-values and Benjamini–Hochberg false discovery rate adjustment.</p>
    </div></details>
    <label className="flex items-start gap-2 rounded-md border p-3 text-sm"><input className="mt-1" type="checkbox" disabled checked={combinationRequired} readOnly /><span><strong>Report target-combination enrichment</strong> <span className="ml-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] text-primary">{combinationRequired ? "Required for 2+ targets" : "Not applicable to one target"}</span><span className="mt-1 block text-xs text-muted-foreground">Concatenates target amino acids in confirmed target order. Counts combinations only for reads that pass all quality checks and have a call at every target.</span></span></label>
  </>;
}

function Fixed({ label, value }: { label: string; value: string }) { return <div className="flex justify-between gap-3 rounded bg-muted/40 px-3 py-2"><span className="text-muted-foreground">{label}</span><span className="font-mono">{value}</span></div>; }

import { useMemo, useState } from "react";
import { normalizeReference, translateDna } from "@cdna/core";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { targetedDesignErrors, useTargetedNanoporeStore } from "@/state/useTargetedNanoporeStore";
import { parseReferenceInput } from "@/lib/validation";
import { NANOPORE_INPUT_LIMITS } from "../inputValidation";
import { aminoAcidTargetLabel } from "../targetNaming";
import { displayNumberInput, readNumberInput } from "@/lib/numberInput";

export function DesignStep() {
  const s = useTargetedNanoporeStore();
  const [direct, setDirect] = useState("");
  const [directError, setDirectError] = useState<string | null>(null);
  const [invalidReference, setInvalidReference] = useState<{ text: string; error: string } | null>(null);
  const reference = normalizeReference(s.referenceSeq);
  const cdsEnd = s.cdsEnd;
  const codons = useMemo(() => {
    if (reference.length > NANOPORE_INPUT_LIMITS.maxReferenceBases ||
        !Number.isInteger(s.cdsStart) || !Number.isInteger(cdsEnd) ||
        s.cdsStart < 1 || cdsEnd > reference.length || cdsEnd < s.cdsStart) return [];
    const out: Array<{ aaPos: number; ntStart: number; dna: string; aa: string }> = [];
    for (let nt = s.cdsStart, aaPos = 1; nt + 2 <= cdsEnd; nt += 3, aaPos++) {
      const dna = reference.slice(nt - 1, nt + 2);
      out.push({ aaPos, ntStart: nt, dna, aa: /N/.test(dna) ? "?" : translateDna(dna) });
    }
    return out;
  }, [reference, s.cdsStart, cdsEnd]);
  const errors = targetedDesignErrors({ ...s, cdsEnd });

  const addDirect = () => {
    if (s.sites.length >= NANOPORE_INPUT_LIMITS.maxSites) {
      setDirectError(`Maximum reached: ${NANOPORE_INPUT_LIMITS.maxSites} target codons.`);
      return;
    }
    const values = direct.split(/[\s,;]+/).filter(Boolean);
    if (values.length === 0) {
      setDirectError("Enter at least one amino acid position (for example, AA:2) or nucleotide position (nt:4).");
      return;
    }
    const rejected: string[] = [];
    const selectedCoordinates = new Set(s.sites.map((site) => site.ntStart));
    for (const token of values) {
      const ntMode = /^nt:/i.test(token);
      const value = Number(token.replace(/^(?:aa|nt):/i, ""));
      if (!Number.isInteger(value) || value < 1) { rejected.push(token); continue; }
      const selected = ntMode ? codons.find((c) => c.ntStart === value) : codons.find((c) => c.aaPos === value);
      if (selected && selectedCoordinates.has(selected.ntStart)) continue;
      if (selected && selectedCoordinates.size >= NANOPORE_INPUT_LIMITS.maxSites) {
        rejected.push(`${token} (maximum ${NANOPORE_INPUT_LIMITS.maxSites})`);
      }
      else if (selected) {
        s.addSiteByNt(selected.ntStart);
        selectedCoordinates.add(selected.ntStart);
      }
      else rejected.push(token);
    }
    if (rejected.length > 0) {
      setDirectError(`Invalid target position for this coding sequence: ${rejected.join(", ")}.`);
    } else {
      setDirect("");
      setDirectError(null);
    }
  };

  return <div className="space-y-6">
    <Card><CardHeader><CardTitle>Reference and coding sequence</CardTitle><CardDescription>Paste the full amplified sequence (amplicon) in the coding orientation. If the coding sequence is on the reverse strand, paste the reverse complement of the entire amplicon.</CardDescription></CardHeader>
      <CardContent className="space-y-3"><Textarea translate="no" className="min-h-32 font-mono" placeholder="Amplicon reference (FASTA header optional)" value={invalidReference?.text ?? s.referenceSeq} onChange={(e) => {
        const text = e.target.value;
        const { sequence, error } = parseReferenceInput(text);
        setInvalidReference(error ? { text, error } : null);
        const shouldInitializeEnd = s.cdsEnd === 0 && s.referenceSeq.length === 0;
        s.setReferenceSeq(sequence);
        if (shouldInitializeEnd && sequence) s.setCds({ cdsEnd: sequence.length });
      }} />
      {invalidReference !== null && <p role="alert" className="text-xs text-destructive">{invalidReference.error}</p>}
      <p id="nanopore-coding-coordinates" className="text-sm text-muted-foreground">The coding sequence (CDS) is the part of the reference that encodes the amino acid sequence you are studying. Enter its first and last bases, counting from 1 at the start of the pasted reference. Both ends are included. For example, bases 4 through 12 cover three codons of three bases each.</p>
      <div className="grid grid-cols-2 gap-3"><label className="text-xs">Coding sequence start<Input aria-describedby="nanopore-coding-coordinates" type="number" min={1} max={reference.length || undefined} step={1} value={displayNumberInput(s.cdsStart)} onChange={(e) => s.setCds({ cdsStart: readNumberInput(e.currentTarget) })} /></label><label className="text-xs">Coding sequence end<Input aria-describedby="nanopore-coding-coordinates" type="number" min={1} max={reference.length || undefined} step={1} value={displayNumberInput(cdsEnd)} onChange={(e) => s.setCds({ cdsEnd: readNumberInput(e.currentTarget) })} /></label></div></CardContent></Card>

    <Card><CardHeader><CardTitle>Target codons</CardTitle><CardDescription>Select one or more codons. Distant targets can be linked when one read covers the full amplicon.</CardDescription></CardHeader>
      <CardContent className="space-y-3"><div className="space-y-3"><div><div className="flex gap-2"><Input aria-label="Direct target positions" value={direct} onChange={(e) => { setDirect(e.target.value); setDirectError(null); }} onKeyDown={(e) => { if (e.key === "Enter") addDirect(); }} placeholder="AA:1, AA:2 or nt:4"/><Button variant="outline" onClick={addDirect}>Add</Button></div>{directError && <p role="alert" className="mt-2 text-xs text-destructive">{directError}</p>}</div><div className="rounded-md border bg-muted/30 p-3 text-xs leading-5 text-muted-foreground"><strong className="text-foreground">How target positions are defined</strong><p className="mt-1">Choose the codons varied in your library. <code translate="no">AA:n</code> selects amino acid position n, counting the first codon of the coding sequence as 1. <code translate="no">nt:n</code> selects the codon whose first nucleotide is at position n in the full reference. If the coding sequence starts at base 4, <code translate="no">AA:1</code> and <code translate="no">nt:4</code> select the same codon.</p><p className="mt-1">The full reference determines read orientation and alignment. The software excludes the selected codons when measuring identity in the protected region. To report a linked combination, one read must pass all quality checks and cover every target with a callable codon.</p></div></div>
        <div className="max-h-56 overflow-auto rounded border p-2"><div className="flex flex-wrap gap-1">{codons.map((c) => { const active = s.sites.some((x) => x.ntStart === c.ntStart); const addBlocked = !active && s.sites.length >= NANOPORE_INPUT_LIMITS.maxSites; return <button key={c.ntStart} type="button" disabled={addBlocked} onClick={() => active ? s.removeSite(s.sites.find((x) => x.ntStart === c.ntStart)!.id) : s.addSiteByNt(c.ntStart)} className={`w-14 rounded border px-1 py-1 font-mono text-xs ${active ? "border-primary bg-primary text-primary-foreground" : addBlocked ? "cursor-not-allowed opacity-40" : "hover:bg-accent"}`} title={`Amino acid ${c.aaPos} · nucleotides ${c.ntStart}–${c.ntStart + 2} · ${c.dna}`}><span translate="no">{`${c.aa}${c.aaPos}`}</span></button>; })}</div></div>
        {s.sites.length >= NANOPORE_INPUT_LIMITS.maxSites && <p className="text-xs text-muted-foreground">Maximum reached: {NANOPORE_INPUT_LIMITS.maxSites} target codons. Remove one to select another.</p>}
        <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr><th>Target</th><th>Amino acid position</th><th>Reference bases</th><th>Codon / amino acid</th><th>Context (±3 amino acids)</th><th /></tr></thead><tbody>{s.sites.map((site) => { const c = codons.find((x) => x.ntStart === site.ntStart); const idx = c ? codons.indexOf(c) : -1; const target = c ? aminoAcidTargetLabel(reference, s.cdsStart, site.ntStart).name : "?"; return <tr key={site.id} className="border-t"><td translate="no" className="font-mono font-medium">{target}</td><td>{c?.aaPos ?? "?"}</td><td translate="no">{`${site.ntStart}-${site.ntStart + 2}`}</td><td translate="no" className="font-mono">{c ? `${c.dna}/${c.aa}` : "—"}</td><td translate="no" className="font-mono">{idx >= 0 ? codons.slice(Math.max(0, idx - 3), idx + 4).map((x) => x.aa).join("") : "—"}</td><td><button aria-label={`Remove target ${target}`} onClick={() => s.removeSite(site.id)}>×</button></td></tr>; })}</tbody></table></div>
      </CardContent></Card>
    {errors.length > 0 && <div className="rounded border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{errors.map((error) => <div key={error}>• {error}</div>)}</div>}
    <div className="flex justify-between"><Button variant="outline" onClick={() => s.setStep("inputs")}>Back</Button><Button disabled={errors.length > 0} onClick={() => s.setStep("analyze")}>Continue to Analyze</Button></div>
  </div>;
}

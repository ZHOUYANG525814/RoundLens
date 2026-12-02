import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, FileUp, X, Cloud } from "lucide-react";
import { DriveAuthProvider } from "@/adapters/DriveAuthProvider";
import { showDrivePicker } from "@/adapters/DrivePicker";
import type { CdnaRoundSource, DriveFileRef } from "@/state/useRunStore";
import { useRunStore } from "@/state/useRunStore";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  LIMITS,
  SINGLE_REFERENCE_ERROR,
  parseReferenceInput,
  peekFastq,
  sanitizeDna,
  sanitizeRoundName,
  validateDriveFastqRef,
  validateFastqFileSync,
  validatePrimer,
  validateReference,
  validateRoundName,
} from "@/lib/validation";
import { cdnaDesignErrors, cdnaPrimerErrors, cdnaSourceErrors } from "@/lib/cdnaRunValidation";
import { PreviewStep } from "./PreviewStep";

export function ConfigureStep() {
  const state = useRunStore();
  const {
    referenceSeq,
    setReferenceSeq,
    rounds,
    updateRound,
    pipelineMode,
    goPrev,
    goNext,
  } = state;

  const fastaInput = useRef<HTMLInputElement>(null);
  const referenceRevision = useRef(0);
  const [invalidReference, setInvalidReference] = useState<string | null>(null);
  const [fileMessage, setFileMessage] = useState<string | null>(null);
  const perRound = pipelineMode === "per-round";

  useEffect(() => () => { referenceRevision.current += 1; }, []);

  const applyReference = (text: string) => {
    setFileMessage(null);
    const sequence = parseReferenceInput(text);
    setInvalidReference(sequence === null ? text : null);
    setReferenceSeq(sequence ?? "");
  };

  const onFasta = async (file: File) => {
    const revision = ++referenceRevision.current;
    applyReference("");
    setFileMessage("Reading reference file…");
    try {
      const text = await file.text();
      if (revision === referenceRevision.current) applyReference(text);
    } catch {
      if (revision === referenceRevision.current) {
        setFileMessage("Could not read the reference file. Select it again or paste the sequence.");
      }
    }
  };

  const refError = invalidReference === null ? validateReference(referenceSeq) : SINGLE_REFERENCE_ERROR;
  // A page translator can wrap individual text nodes. Keep the count and
  // validation message in one string so updating it replaces the text safely.
  const referenceStatus = fileMessage ?? `${referenceSeq.length} ${referenceSeq.length === 1 ? "nucleotide" : "nucleotides"}${refError ? ` — ${refError}` : ""}`;
  const refValid = refError == null;
  const sourceErrors = cdnaSourceErrors(state);
  const previewReady = refValid && sourceErrors.length === 0 && cdnaPrimerErrors(state).length === 0;
  const errors = [...new Set([...sourceErrors, ...cdnaDesignErrors(state)])];

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Reference sequence</CardTitle>
          <CardDescription>
            Paste the reference strand of deoxyribonucleic acid (DNA) in the 5′ to 3′ direction.
            A FASTA record can include one header line beginning with &gt;. Only the bases A, C, G, T and N are kept.
            The coding sequence (CDS) is the stretch of DNA that encodes your peptide. Once the primers are
            aligned, choose the first and last bases you want RoundLens to translate for each round.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Textarea
            value={invalidReference ?? referenceSeq}
            onChange={(e) => {
              referenceRevision.current += 1;
              applyReference(e.target.value);
            }}
            placeholder="Paste sequence here (ACGTN only)…"
            className="font-mono text-xs min-h-[120px]"
            spellCheck={false}
          />
          <div className="flex items-center justify-between text-xs">
            <span className={refValid ? "text-muted-foreground" : "text-destructive"}>
              {referenceStatus}
            </span>
            <div>
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={() => fastaInput.current?.click()}
              >
                <FileUp className="mr-1.5 h-3.5 w-3.5" /> Load FASTA
              </Button>
              <input
                ref={fastaInput}
                type="file"
                accept=".fasta,.fa,.txt"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onFasta(f);
                  e.currentTarget.value = "";
                }}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="flex items-center gap-2">
              Rounds
              {perRound && (
                <Badge variant="outline" className="font-normal">
                  per-round mode · one or more technical shards per round
                </Badge>
              )}
            </CardTitle>
            <CardDescription>
              Confirm each primer pair. Round 0 is the unselected library by convention.
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {rounds.map((r, i) => (
            <div
              key={r.id}
              className="rounded-lg border bg-card p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Badge variant="outline" translate="no">{`#${i}`}</Badge>
                  <div>
                    <Input
                      value={r.name}
                      onChange={(e) =>
                        updateRound(r.id, { name: sanitizeRoundName(e.target.value) })
                      }
                      maxLength={LIMITS.ROUND_NAME_MAX}
                      className="h-8 w-44 font-mono text-xs"
                      aria-label="Round name"
                    />
                    {(() => {
                      const e = validateRoundName(r.name);
                      return e ? (
                        <p className="mt-0.5 text-[10px] text-destructive">{e}</p>
                      ) : null;
                    })()}
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <Label className="text-xs">Forward primer (5′ to 3′, including the barcode)</Label>
                  <Input
                    value={r.fwPrimer}
                    onChange={(e) =>
                      updateRound(r.id, {
                        fwPrimer: sanitizeDna(e.target.value, LIMITS.PRIMER_MAX),
                      })
                    }
                    maxLength={LIMITS.PRIMER_MAX}
                    className="mt-1 font-mono text-xs"
                    placeholder="e.g. AAACTTTAAGAAGGAGATATACAT"
                  />
                  {(() => {
                    const e = validatePrimer(r.fwPrimer, "Forward");
                    return e && r.fwPrimer.length > 0 ? (
                      <p className="mt-1 text-[10px] text-destructive">{e}</p>
                    ) : null;
                  })()}
                </div>
                <div>
                  <Label className="text-xs">Reverse primer (5′ to 3′, antisense strand)</Label>
                  <Input
                    value={r.rvPrimer}
                    onChange={(e) =>
                      updateRound(r.id, {
                        rvPrimer: sanitizeDna(e.target.value, LIMITS.PRIMER_MAX),
                      })
                    }
                    maxLength={LIMITS.PRIMER_MAX}
                    className="mt-1 font-mono text-xs"
                    placeholder="e.g. TTTCCACGCCGCCCCCCGTCCT"
                  />
                  {(() => {
                    const e = validatePrimer(r.rvPrimer, "Reverse");
                    return e && r.rvPrimer.length > 0 ? (
                      <p className="mt-1 text-[10px] text-destructive">{e}</p>
                    ) : null;
                  })()}
                </div>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      {previewReady && <PreviewStep embedded />}
      {errors.length > 0 && <ul className="space-y-1 text-sm text-destructive">
        {errors.map((error) => <li key={error}>{error}</li>)}
      </ul>}

      <div className="flex justify-between">
        <Button variant="ghost" onClick={goPrev}>
          <ArrowLeft className="mr-1.5 h-4 w-4" /> Back
        </Button>
        <Button
          size="lg"
          disabled={errors.length > 0}
          onClick={goNext}
        >
          Continue to Analyze <ArrowRight className="ml-1.5 h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;
const API_KEY = import.meta.env.VITE_GOOGLE_API_KEY as string | undefined;

export function RoundFilePicker({
  roundId,
  sources,
  onChange,
}: {
  roundId: string;
  sources: CdnaRoundSource[];
  onChange: (sources: CdnaRoundSource[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [drivePicking, setDrivePicking] = useState(false);
  const driveConfigured = !!(CLIENT_ID && API_KEY);
  const driveSignedIn = isDriveSignedIn();
  const actualCount = sources.filter((source) => source.file || source.driveRef).length;
  const atFileLimit = actualCount >= LIMITS.FASTQ_FILES_MAX;

  const attach = (
    incoming: Array<{ file: File | null; driveRef: DriveFileRef | null }>,
  ) => {
    const latest = useRunStore.getState().rounds.find((round) => round.id === roundId);
    if (!latest) return;
    const next = latest.sources.map((source) => ({ ...source }));
    const unmatched: typeof incoming = [];
    for (const source of incoming) {
      const name = source.file?.name ?? source.driveRef?.name ?? "";
      const exact = next.findIndex((slot) =>
        !slot.file && !slot.driveRef && slot.expectedFileName === name
      );
      if (exact >= 0) next[exact] = { ...next[exact]!, ...source };
      else unmatched.push(source);
    }
    for (const source of unmatched) {
      const empty = next.findIndex((slot) => !slot.file && !slot.driveRef);
      if (empty >= 0) next[empty] = { ...next[empty]!, ...source };
      else next.push({
        id: `source_${crypto.randomUUID()}`,
        ...source,
        expectedFileName: null,
      });
    }
    if (next.length > LIMITS.FASTQ_FILES_MAX) setWarning("The round file limit was reached. Excess selections were rejected.");
    onChange(next.slice(0, LIMITS.FASTQ_FILES_MAX));
  };

  const handleLocal = (files: File[]) => useRunStore.getState().withSourceCheck(async (current) => {
    setError(null);
    setWarning(null);
    const accepted: File[] = [];
    const issues: string[] = [];
    const remaining = Math.max(0, LIMITS.FASTQ_FILES_MAX - actualCount);
    for (const file of files) {
      if (accepted.length >= remaining) {
        issues.push(`${file.name}: round file limit is ${LIMITS.FASTQ_FILES_MAX.toLocaleString()}.`);
        continue;
      }
      const sync = validateFastqFileSync(file);
      if (!sync.ok) { issues.push(`${file.name}: ${sync.reason ?? "File rejected."}`); continue; }
      const peek = await peekFastq(file);
      if (!current()) return;
      if (!peek.ok && peek.level === "error") {
        issues.push(`${file.name}: ${peek.reason ?? "File rejected."}`);
        continue;
      }
      if (peek.level === "warning" && peek.reason) issues.push(`${file.name}: ${peek.reason}`);
      accepted.push(file);
    }
    if (issues.length) setWarning(issues.join(" "));
    if (accepted.length) attach(accepted.map((file) => ({ file, driveRef: null })));
  });

  const handleDrive = () => useRunStore.getState().withSourceCheck(async (current) => {
    setError(null);
    setWarning(null);
    if (!CLIENT_ID || !API_KEY) {
      setError("Drive isn't configured (missing OAuth client ID or API key).");
      return;
    }
    const auth = new DriveAuthProvider({ clientId: CLIENT_ID });
    if (!auth.isSignedIn()) {
      // Triggering OAuth here would reload the page. Send users back to
      // Inputs, where Drive authentication and file binding belong.
      setError(
        "You're not signed in to Google Drive yet — sign in from Inputs first, then pick the round file.",
      );
      return;
    }
    try {
      setDrivePicking(true);
      const token = await auth.getToken();
      const projectNumber = CLIENT_ID.split("-")[0]!;
      const picked = await showDrivePicker({
        oauthToken: token,
        apiKey: API_KEY,
        appId: projectNumber,
      });
      if (!current() || picked.length === 0) return;
      const accepted: DriveFileRef[] = [];
      const rejected: string[] = [];
      const remaining = Math.max(0, LIMITS.FASTQ_FILES_MAX - actualCount);
      for (const file of picked) {
        const check = validateDriveFastqRef(file);
        if (!check.ok) rejected.push(`${file.name || "(unnamed file)"}: ${check.reason}`);
        else if (accepted.length >= remaining) {
          rejected.push(`${file.name || "(unnamed file)"}: round file limit is ${LIMITS.FASTQ_FILES_MAX.toLocaleString()}.`);
        } else accepted.push({ id: file.id, name: file.name, sizeBytes: file.sizeBytes });
      }
      if (rejected.length) setWarning(rejected.join(" "));
      if (accepted.length) attach(accepted.map((driveRef) => ({ file: null, driveRef })));
    } catch (e) {
      setError(`Drive pick failed: ${(e as Error).message}`);
    } finally {
      setDrivePicking(false);
    }
  });

  return (
    <div className="rounded-md border bg-muted/30 p-3">
      <Label className="text-xs">Sequencing files for this round (FASTQ)</Label>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant={actualCount === 0 ? "default" : "outline"}
          size="sm"
          disabled={atFileLimit}
          onClick={() => inputRef.current?.click()}
        >
          <FileUp className="mr-1.5 h-3.5 w-3.5" />
          Add local files…
        </Button>
        {driveConfigured && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!driveSignedIn || drivePicking || atFileLimit}
            onClick={() => void handleDrive()}
            title={
              driveSignedIn
                ? "Select a sequencing file from Google Drive"
                : "Sign in from Inputs first to enable Drive picking"
            }
          >
            <Cloud className="mr-1.5 h-3.5 w-3.5" />
            {drivePicking ? "Opening…" : "Add Drive files…"}
          </Button>
        )}
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".fastq,.fq,.fastq.gz,.fq.gz"
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            if (files.length) void handleLocal(files);
            if (inputRef.current) inputRef.current.value = "";
          }}
        />
        {actualCount === 0 && (
          <span className="text-xs text-muted-foreground">
            {sources.some((source) => source.expectedFileName)
              ? "Expected file hint(s) below — select every shard"
              : "No shard bound"}
          </span>
        )}
        {atFileLimit && <span className="text-xs text-muted-foreground">Maximum reached: {LIMITS.FASTQ_FILES_MAX.toLocaleString()} shards for this round.</span>}
      </div>
      {sources.length > 0 && <div className="mt-2 space-y-1">
        {sources.map((source) => {
          const actual = source.file?.name ?? source.driveRef?.name ?? null;
          const mismatch = actual && source.expectedFileName && actual !== source.expectedFileName;
          return <div key={source.id} className="flex items-center justify-between gap-2 rounded bg-background px-2 py-1 text-xs">
            <span className="min-w-0 truncate font-mono">
              {source.driveRef ? <Cloud className="mr-1 inline-block h-3 w-3 text-primary" /> : null}
              {actual || source.expectedFileName
                ? <span translate="no">{actual ?? source.expectedFileName}</span>
                : <span>Unselected shard</span>}
              <span>{actual ? ` · ${source.file ? formatBytes(source.file.size) : source.driveRef?.sizeBytes != null ? formatBytes(source.driveRef.sizeBytes) : "size unknown"}` : " · select file"}</span>
              {mismatch && <span> · expected <span translate="no">{source.expectedFileName}</span></span>}
            </span>
            <Button aria-label={`Remove ${actual ?? source.expectedFileName ?? "unselected shard"}`} type="button" size="sm" variant="ghost" onClick={() => {
              onChange(sources.flatMap((item) => item.id !== source.id
                ? [item]
                : item.expectedFileName
                  ? [{ ...item, file: null, driveRef: null }]
                  : []));
            }}><X className="h-3.5 w-3.5" /></Button>
          </div>;
        })}
      </div>}
      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
      {warning && !error && <p className="mt-2 text-xs text-warning">{warning}</p>}
    </div>
  );
}

/** Lightweight check that runs every render — reads sessionStorage directly
 *  to avoid pulling the full DriveAuthProvider just to test "are we signed
 *  in". Mirrors DriveAuthProvider's internal cache key. */
function isDriveSignedIn(): boolean {
  if (typeof sessionStorage === "undefined") return false;
  const raw = sessionStorage.getItem("cdna_drive_token");
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as { token?: string; expiresAt?: number };
    return !!parsed.token && (parsed.expiresAt ?? 0) > Date.now();
  } catch {
    return false;
  }
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

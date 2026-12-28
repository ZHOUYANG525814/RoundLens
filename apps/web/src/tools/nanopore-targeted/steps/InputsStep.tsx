import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { TARGETED_USER_DEFAULTS, useTargetedNanoporeStore, targetedSourceErrors } from "@/state/useTargetedNanoporeStore";
import { DriveAuthProvider } from "@/adapters/DriveAuthProvider";
import { showDrivePicker } from "@/adapters/DrivePicker";
import { sanitizeProjectName } from "@/lib/validation";
import { NANOPORE_INPUT_LIMITS, peekNanoporeFastq, validateNanoporeDriveFile } from "../inputValidation";
import { buildNanoporeDemoRounds, NANOPORE_DEMO_REFERENCE, NANOPORE_DEMO_SITES } from "../demo";
import { parseLockedConfig } from "@/adapters/TargetedNanoporeExporter";

const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;
const API_KEY = import.meta.env.VITE_GOOGLE_API_KEY as string | undefined;
export function InputsStep() {
  const s = useTargetedNanoporeStore();
  const [driveError, setDriveError] = useState<string | null>(null);
  const [fileErrors, setFileErrors] = useState<string[]>([]);
  const [configMessage, setConfigMessage] = useState<{ tone: "success" | "warning" | "error"; text: string } | null>(null);
  const configInput = useRef<HTMLInputElement>(null);
  const errors = targetedSourceErrors(s);

  useEffect(() => () => useTargetedNanoporeStore.setState({ pendingSourceChecks: [] }), []);

  const pickDrive = (roundId: string) => s.withSourceCheck(async (active) => {
    setDriveError(null);
    if (!CLIENT_ID || !API_KEY) { setDriveError("Google Drive is not configured on this deployment."); return; }
    const auth = new DriveAuthProvider({ clientId: CLIENT_ID });
    if (!auth.isSignedIn()) {
      if (s.rounds.some(round => round.files.length) &&
          !window.confirm("Drive sign-in reloads this page. You will need to select your files again. Continue?")) return;
      DriveAuthProvider.setPendingAction("return_nanopore");
    }
    const token = await auth.getToken();
    if (!active()) return;
    const current = useTargetedNanoporeStore.getState();
    const picked = await showDrivePicker({ oauthToken: token, apiKey: API_KEY, appId: CLIENT_ID.split("-")[0]!, title: `Add read files to ${current.rounds.find((r) => r.id === roundId)?.round === 0 ? "Round 0" : "selected round"}` });
    if (!active()) return;
    const latest = useTargetedNanoporeStore.getState();
    const targetRound = latest.rounds.find((r) => r.id === roundId);
    if (!targetRound) return;
    const remaining = NANOPORE_INPUT_LIMITS.maxFilesPerRound -
      (targetRound?.files.filter((source) => source.file || source.driveRef).length ?? 0);
    const valid = picked.filter((file) => {
      const check = validateNanoporeDriveFile(file);
      if (!check.ok) setFileErrors((old) => [...old, `${file.name}: ${check.reason}`]);
      return check.ok;
    });
    const accepted = valid.slice(0, Math.max(0, remaining));
    if (valid.length > accepted.length) setFileErrors((old) => [...old, `Round file limit is ${NANOPORE_INPUT_LIMITS.maxFilesPerRound}; excess Drive selections were rejected.`]);
    const expected = targetRound?.files.flatMap((source) => !source.file && !source.driveRef && source.expectedFileName ? [source.expectedFileName] : []) ?? [];
    if (expected.length > 0 && accepted.some((file) => !expected.includes(file.name))) {
      setConfigMessage({ tone: "warning", text: "One or more filenames differ from the config hints. They were accepted because sequencing-file identity is not locked; verify the round assignment." });
    }
    if (targetRound && accepted.length) latest.addDriveFiles(roundId, accepted);
  }).catch((error: unknown) => setDriveError(error instanceof Error ? error.message : String(error)));

  const addLocal = (roundId: string, list: FileList | null) => s.withSourceCheck(async (active) => {
    if (!list) return;
    const accepted: File[] = [];
    const rejected: string[] = [];
    for (const file of Array.from(list)) {
      const check = await peekNanoporeFastq(file);
      if (!active()) return;
      if (check.ok) accepted.push(file);
      else rejected.push(`${file.name}: ${check.reason}`);
    }
    const targetRound = useTargetedNanoporeStore.getState().rounds.find((round) => round.id === roundId);
    if (!targetRound) return;
    const remaining = NANOPORE_INPUT_LIMITS.maxFilesPerRound - targetRound.files.filter((source) => source.file || source.driveRef).length;
    for (const file of accepted.splice(remaining)) {
      rejected.push(`${file.name}: round file limit is ${NANOPORE_INPUT_LIMITS.maxFilesPerRound}.`);
    }
    if (rejected.length) setFileErrors((old) => [...old, ...rejected]);
    const expected = targetRound?.files.flatMap((source) => !source.file && !source.driveRef && source.expectedFileName ? [source.expectedFileName] : []) ?? [];
    if (expected.length > 0 && accepted.some((file) => !expected.includes(file.name))) {
      setConfigMessage({ tone: "warning", text: "One or more filenames differ from the config hints. They were accepted because sequencing-file identity is not locked; verify the round assignment." });
    }
    if (accepted.length) s.addLocalFiles(roundId, accepted);
  });

  const importLockedConfig = (file: File | undefined) => s.withSourceCheck(async (active) => {
    if (!file) return;
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error("Project config exceeds the 2 MB safety limit.");
      const text = await file.text();
      if (!active()) return;
      const parsed = parseLockedConfig(text);
      s.loadLockedConfig(parsed);
      setFileErrors([]);
      setDriveError(null);
      setConfigMessage({
        tone: "success",
        text: "Project config imported. Filenames are hints only; reselect and verify every sequencing file before running.",
      });
    } catch (error) {
      setConfigMessage({ tone: "error", text: error instanceof Error ? error.message : String(error) });
    }
  });

  const loadDemo = () => {
    useTargetedNanoporeStore.setState({
      pendingSourceChecks: [], currentStep: "inputs", projectName: "Nanopore_targeted_demo",
      rounds: buildNanoporeDemoRounds(), referenceSeq: NANOPORE_DEMO_REFERENCE,
      cdsStart: 1, cdsEnd: NANOPORE_DEMO_REFERENCE.length, cdsStrand: "+",
      sites: NANOPORE_DEMO_SITES.map((site) => ({ ...site })),
      settings: { ...TARGETED_USER_DEFAULTS }, qcLocked: false, reportHaplotypes: true,
      runState: {
        status: "idle", error: null, outcome: null, startedAt: null, finishedAt: null,
        progress: null, perSourceBytes: {}, log: [],
      },
    });
    setFileErrors([]); setDriveError(null); setConfigMessage(null);
  };

  return <div className="space-y-6">
    <Card><CardHeader><div className="flex flex-wrap items-start justify-between gap-3"><div><CardTitle>Project and rounds</CardTitle><CardDescription>Use Round 0 for the baseline reads. Add sequencing files in FASTQ format, which stores each read and its base quality scores. Files assigned to the same round are combined.</CardDescription></div><div className="flex gap-2"><input ref={configInput} className="hidden" type="file" accept=".json,application/json" onChange={(event) => { void importLockedConfig(event.target.files?.[0]); event.target.value = ""; }} /><Button variant="outline" disabled={s.pendingSourceChecks.length > 0} onClick={() => configInput.current?.click()}>Import project config</Button><Button variant="secondary" disabled={s.pendingSourceChecks.length > 0} onClick={loadDemo}>Load demo</Button></div></div></CardHeader>
      <CardContent className="space-y-4">
        <Input placeholder="Project name" value={s.projectName} onChange={(e) => s.setProjectName(sanitizeProjectName(e.target.value))} />
        {s.rounds.map((round) => <div key={round.id} className="rounded-lg border p-3">
          <div className="mb-2 flex items-center justify-between"><strong>{`Round ${round.round}`}</strong>{round.round > 0 && s.rounds.length > 2 && <Button aria-label={`Remove round ${round.round}`} size="sm" variant="ghost" onClick={() => s.removeRound(round.id)}>Remove round</Button>}</div>
          <div className="flex flex-wrap gap-2">
            <label className="inline-flex h-8 cursor-pointer items-center rounded-md border px-3 text-xs font-medium hover:bg-accent">Add local reads<input className="hidden" type="file" multiple accept=".fastq,.fq,.fastqsanger,.fastq.gz,.fq.gz,.fastqsanger.gz" onChange={(e) => { void addLocal(round.id, e.target.files); e.target.value = ""; }} /></label>
            <Button size="sm" variant="outline" onClick={() => void pickDrive(round.id)}>Add from Google Drive</Button>
          </div>
          <div className="mt-2 space-y-1">{round.files.map((src) => {
            const actual = src.file?.name ?? src.driveRef?.name;
            const mismatch = actual && src.expectedFileName && actual !== src.expectedFileName;
            return <div key={src.id} className="flex items-center justify-between rounded bg-muted px-2 py-1 text-xs"><span><span translate="no">{actual ?? src.expectedFileName}</span> <span className="text-muted-foreground">({src.file ? "local" : src.driveRef ? "Drive" : "expected — select file"})</span>{mismatch ? <span className="ml-2 text-amber-700 dark:text-amber-400">expected: <span translate="no">{src.expectedFileName}</span></span> : null}</span><button aria-label={`Remove ${actual ?? src.expectedFileName ?? "unselected source"} from Round ${round.round}`} onClick={() => s.removeSource(round.id, src.id)}>×</button></div>;
          })}</div>
          {round.files.some((src) => src.expectedFileName) && <p className="mt-2 text-xs text-muted-foreground">Filename hints do not verify sequencing-file identity.</p>}
        </div>)}
        <Button variant="outline" disabled={s.rounds.length >= NANOPORE_INPUT_LIMITS.maxRounds} onClick={s.addRound}>Add next round</Button>
        {s.rounds.length >= NANOPORE_INPUT_LIMITS.maxRounds && <p className="text-xs text-muted-foreground">Maximum reached: {NANOPORE_INPUT_LIMITS.maxRounds} rounds.</p>}
        {driveError && <p className="text-sm text-destructive">{driveError}</p>}
        {configMessage && <p className={`rounded border p-2 text-xs ${configMessage.tone === "error" ? "border-destructive/40 text-destructive" : configMessage.tone === "warning" ? "border-amber-400/50 text-amber-700 dark:text-amber-400" : "border-emerald-500/40 text-emerald-700 dark:text-emerald-400"}`}>{configMessage.text}</p>}
        {fileErrors.length > 0 && <div className="rounded border border-destructive/40 bg-destructive/5 p-2 text-xs text-destructive"><div className="mb-1 flex justify-between"><strong>Rejected by input whitelist</strong><button aria-label="Clear rejected-file messages" onClick={() => setFileErrors([])}>clear</button></div>{fileErrors.map((error, i) => <div key={`${error}:${i}`}>• {error}</div>)}</div>}
        <p className="text-xs text-muted-foreground">Accepted: .fastq, .fq, .fastqsanger, .fastq.gz, .fq.gz, .fastqsanger.gz. Local files are checked at selection. Drive files are read during analysis.</p>
      </CardContent></Card>

    {errors.length > 0 && <div className="rounded border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{errors.map((e) => <div key={e}>• {e}</div>)}</div>}
    <div className="flex justify-end"><Button disabled={errors.length > 0} onClick={() => s.setStep("design")}>Continue to Design</Button></div>
  </div>;
}

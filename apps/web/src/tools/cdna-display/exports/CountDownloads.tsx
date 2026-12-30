import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { downloadBlob } from "@/adapters/BrowserExporter";
import { buildCountReport } from "@/adapters/CountReport";
import type { CountLevel } from "../viz/countStream";
import type { PipelineOutcome } from "@/worker/types";
import { removeFilteredCopies } from "@/worker/t6/workspace";
import { DISK_THRESHOLD, separateDna, tableFor, type Reply, type RequestData, type Selection } from "./countExport";

const fmt = (n: number) => n.toLocaleString("en-US");
type Finished = Extract<Reply, {type: "done"}>;

type Kind = Selection["kind"];
type Slots = Partial<Record<Kind, Finished>>;
const levels: CountLevel[] = ["Peptide", "DNA"];

export type DownloadOperation = "export" | "clear" | null;

export function CountDownloads({ outcome, base, disabled, recovered = false, operation, setOperation }: {
  operation: DownloadOperation; setOperation: (operation: DownloadOperation) => void;
  outcome: PipelineOutcome; base: string; disabled: boolean; recovered?: boolean;
}) {
  const rounds = outcome.roundNames;
  const [minimum, setMinimum] = useState({ Peptide: "0", DNA: "0" });
  const [checked, setChecked] = useState<number[]>([]);
  const busy = operation !== null;
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [results, setResults] = useState<Record<CountLevel, Slots>>({Peptide: {}, DNA: {}});
  const saved = outcome.partitioned;
  const dna = separateDna(outcome);
  const files = {Peptide: saved?.file, DNA: dna?.file};
  const onDisk = (level: CountLevel) => (files[level]?.size ?? 0) > DISK_THRESHOLD;
  const worker = useRef<Worker | null>(null);
  const cancelling = useRef(false);
  useEffect(() => () => {
    const current = worker.current;
    worker.current = null;
    if (current) {
      current.onmessage = ({data}: MessageEvent<Reply>) => {
        if (data.type !== "progress") current.terminate();
      };
      current.onerror = current.onmessageerror = () => current.terminate();
      current.postMessage("cancel");
    }
  }, []);

  const valid = (level: CountLevel) => /^\d+$/.test(minimum[level]) && Number.isSafeInteger(Number(minimum[level]));
  function setThreshold(level: CountLevel, value: string) {
    setMinimum(previous => ({...previous, [level]: value}));
    setResults(previous => ({...previous, [level]: {}}));
    setError("");
  }
  // Indices refer to the saved table, independent of click order or labels.
  const [earlier, later] = checked;
  const pairReady = earlier !== undefined && later !== undefined;
  function toggle(index: number) {
    // Changing the comparison never invalidates the unranked filtered files.
    setError("");
    setResults(previous => {
      const Peptide = {...previous.Peptide}, DNA = {...previous.DNA};
      delete Peptide.top;
      delete DNA.top;
      return {Peptide, DNA};
    });
    setChecked(indices => indices.includes(index) ? indices.filter(i => i !== index) :
      indices.length < 2 ? [...indices, index].sort((a, b) => a - b) : indices);
  }

  function start(level: CountLevel, kind: Kind) {
    const source = files[level];
    if (busy || disabled || worker.current || !valid(level) || !saved || !source) return;
    const threshold = Number(minimum[level]);
    let selection: Selection;
    let how = "Filtered_" + level;
    if (kind === "top") {
      if (!pairReady) return;
      selection = { kind, minimum: threshold, earlier, later };
      how += "_Top100_ratio_" + rounds[later] + "_vs_" + rounds[earlier];
    } else {
      selection = { kind, minimum: threshold };
    }
    setError("");
    setNotice("");
    const name = base.slice(0, 54) + "_" + how + "_all_gt" + threshold + ".csv";
    try {
      const request: RequestData = { source, folder: saved.folder,
        table: tableFor(outcome, level), selection, name };
      const task = new Worker(new URL("./countExport.worker.ts", import.meta.url), {type: "module"});
      cancelling.current = false;
      worker.current = task;
      setOperation("export");
      setProgress("Reading the full count table…");
      const finish = () => {
        task.terminate();
        worker.current = null;
        setOperation(null);
        setProgress("");
      };
      task.onmessage = ({ data }: MessageEvent<Reply>) => {
        if (worker.current !== task) return;
        if (data.type === "progress") {
          if (cancelling.current) return;
          setProgress(fmt(data.rows) + " of " + fmt(request.table.rows) + " rows checked");
          return;
        }
        finish();
        if (cancelling.current) setError("Export cancelled.");
        else if (data.type === "done") setResults(previous =>
          ({...previous, [level]: {...previous[level], [kind]: data}}));
        else setError(data.message);
      };
      task.onerror = task.onmessageerror = () => { finish(); setError("Could not prepare this table."); };
      task.postMessage(request);
    } catch (e) {
      worker.current?.terminate();
      worker.current = null;
      setOperation(null);
      setProgress("");
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  if (!saved) return null;
  const reports = levels.flatMap(level => [results[level].filtered, results[level].top])
    .flatMap(item => item ? [item.details] : []);
  function save(name: string, getFile: () => Blob) {
    setError("");
    try { downloadBlob(getFile(), name); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  const original = base + "_Counts.csv";
  const dnaName = base + "_DNA_Counts.csv";
  const reportName = base + "_Methods.docx";
  async function clearCopies() {
    if (!saved || busy || disabled || !window.confirm(
      "Wait for downloads to finish in all tabs. Delete all large filtered copies for this run? Full counts and recovery data will be kept."
    )) return;
    setOperation("clear");
    setError("");
    setNotice("");
    const deleted = new Set<string>();
    try {
      const removed = await removeFilteredCopies(saved.folder,
        [saved.file.name, ...(dna ? [dna.file.name] : [])], entry => deleted.add(entry));
      setNotice("Filtered copies removed: " + fmt(removed) + ". Full counts and recovery data kept.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      // A busy lock leaves all files intact. Partial failures invalidate
      // only the files actually removed here.
      if (deleted.size) setResults(previous => {
        const next = {...previous};
        for (const level of levels) {
          const file = previous[level].filtered?.file;
          if (!(file instanceof File) || !deleted.has(file.name)) continue;
          next[level] = {...previous[level]};
          delete next[level].filtered;
        }
        return next;
      });
      setOperation(null);
    }
  }
  function action(level: CountLevel, kind: Kind) {
    const result = results[level][kind];
    const label = "filtered " + level + (kind === "top" ? " Top 100" : "");
    return <div className="min-w-0 space-y-1">
      <Button type="button" size="sm" variant={result ? "default" : "outline"}
        disabled={!files[level] || !valid(level) || (kind === "top" && !pairReady)}
        onClick={() => result ? save(result.details.name, () => result.file) : start(level, kind)}>
        {result && <Download />}
        <span>{(result ? "Download " : "Prepare ") + label}</span>
      </Button>
      {result && <p role="status" className="text-xs tabular-nums text-muted-foreground">
        {fmt(result.details.written) + " of " + fmt(result.details.sourceRows) + " rows" +
          (kind === "top" ? " · " + fmt(result.details.passing) + " passed the filter" : "") +
          (!result.details.written ? " · Header only" : "")}
      </p>}
    </div>;
  }

  return <div className="space-y-4 text-sm">
    <div className="space-y-3">
      <strong>Full counts · CSV</strong>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 basis-60">
          <p>Peptide counts</p>
          <p translate="no" className="break-all text-xs text-muted-foreground">{original}</p>
        </div>
        <Button type="button" disabled={disabled} onClick={() => save(original, () => saved.file)}>
          <Download /><span>{dna ? "Download peptide counts" : recovered ? "Download recovered counts" : "Download counts"}</span>
        </Button>
      </div>
      {dna && <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 basis-60">
          <p>DNA counts with peptide labels</p>
          <p translate="no" className="break-all text-xs text-muted-foreground">{dnaName}</p>
        </div>
        <Button type="button" disabled={disabled} onClick={() => save(dnaName, () => dna.file)}>
          <Download /><span>Download DNA counts</span>
        </Button>
      </div>}
    </div>
    <fieldset disabled={busy || disabled} className="min-w-0 space-y-4 rounded-md border p-4">
      <legend className="px-1 font-semibold">Filtered tables</legend>
      <p className="text-muted-foreground">Each count must be strictly greater than the threshold in every round,
        even if the round is unchecked. Enter 0 to require a positive count.</p>
      {dna && <p className="text-muted-foreground">Peptide counts combine all DNA sequences for that peptide.
        The DNA filter checks each distinct coding sequence separately.</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        {levels.map(level => <div key={level} className="min-w-0 space-y-2">
          <label className="flex flex-wrap items-center gap-2 font-medium">
            {level} count &gt;
            <Input className="w-24" inputMode="numeric" value={files[level] ? minimum[level] : ""}
              disabled={!files[level]} aria-invalid={!valid(level)} onChange={e => setThreshold(level, e.target.value)} />
          </label>
          {!valid(level) && <p className="text-destructive">Enter a nonnegative whole number.</p>}
          {action(level, "filtered")}
        </div>)}
      </div>
      {levels.some(onDisk) && <div className="flex flex-wrap items-center gap-2">
        <span className="flex-1 basis-60 text-muted-foreground">Each large filtered table uses local storage.
          Clear old copies after downloading. Full counts and Top 100 stay available.</span>
        <Button type="button" size="sm" variant="outline" onClick={() => void clearCopies()}>
          Clear filtered copies
        </Button>
      </div>}
      {notice && <p role="status">{notice}</p>}
      {!files.DNA && <p className="text-muted-foreground">This run saved peptide counts only. To include DNA, run again with “Save DNA counts alongside peptide counts” selected.</p>}
      {rounds.length > 1 && <fieldset className="min-w-0 space-y-3 border-t pt-3">
        <legend className="pr-2 font-semibold">Top 100 after filtering</legend>
        <p className="text-muted-foreground">Select two rounds for ranking. Each share uses the full QC-passing total for its round.
          The later column is divided by the earlier column.</p>
        <div className="flex flex-wrap gap-2">
          {rounds.map((name, i) => {
            const selected = checked.includes(i);
            const locked = pairReady && !selected;
            return <label key={name} className={"flex min-w-0 items-center gap-2 rounded-md border px-3 py-2 " +
              (locked ? "opacity-50" : "cursor-pointer") + (selected ? " border-primary bg-muted" : "")}>
              <input type="checkbox" checked={selected} disabled={locked} onChange={() => toggle(i)} />
              <span translate="no" className="break-all font-mono">{name}</span>
            </label>;
          })}
        </div>
        <p aria-live="polite" className="break-all">{pairReady ?
          <span key="ratio">Normalized ratio · <strong translate="no">{rounds[later]}</strong> share ÷ <strong translate="no">{rounds[earlier]}</strong> share</span> :
          <span key="prompt">{checked.length + " of 2 rounds selected"}</span>}</p>
        <div className="grid gap-4 sm:grid-cols-2">{action("Peptide", "top")}{action("DNA", "top")}</div>
      </fieldset>}
    </fieldset>
    {operation === "clear" && <p role="status">Clearing filtered copies…</p>}
    {operation === "export" && <div className="flex items-center gap-3"><span role="status">{progress}</span>
      <Button type="button" variant="outline" onClick={() => {
        cancelling.current = true;
        setProgress("Cancelling export…");
        worker.current?.postMessage("cancel");
      }}>Cancel export</Button>
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1 basis-60">
        <strong>Methods and QC · Word</strong>
        <p className="text-muted-foreground">{"Run settings, read totals and QC losses. " +
          (reports.length ? "Includes the current settings for these tables." : "Prepare tables first to include their settings.")}</p>
        {reports.length > 0 && <ul className="mt-1 list-inside list-disc text-xs">
          {reports.map(({name, level, selection}) =>
            <li key={name}>{level + (selection.kind === "top" ? " · filtered Top 100" : " · filtered counts")}</li>)}
        </ul>}
      </div>
      <Button type="button" disabled={busy || disabled} variant="outline"
        onClick={() => save(reportName, () => buildCountReport(outcome, reports))}>
        <Download /> {recovered ? "Download recovered report" : "Download report"}
      </Button>
    </div>
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </div>;
}

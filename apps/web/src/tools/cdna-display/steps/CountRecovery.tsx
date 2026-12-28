import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { buildCountReport } from "@/adapters/CountReport";
import { downloadBlob } from "@/adapters/BrowserExporter";
import { resumeCounts } from "@/worker/cdnaWorkerClient";
import { listCounts, removeCounts } from "@/worker/t6/workspace";
import type { PipelineOutcome } from "@/worker/types";
import { useRunStore } from "@/state/useRunStore";

export async function clearSavedCounts(folder: string) {
  if (!window.confirm("Delete the saved counts and checkpoint on this device? Finish any downloads first.")) return false;
  await removeCounts(folder);
  return true;
}

// Recovered artifacts remain separate from the open design, which may
// describe unrelated sources and settings.
export function CountRecovery() {
  const [folders, setFolders] = useState<Awaited<ReturnType<typeof listCounts>>>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<PipelineOutcome>();
  const active = useRunStore(s => s.outcome?.partitioned?.folder);

  useEffect(() => {
    let mounted = true;
    listCounts().then(items => { if (mounted) setFolders(items); }).catch(() => {});
    return () => { mounted = false; };
  }, []);

  async function open(name: string, discard: boolean) {
    setBusy(true);
    setMessage("");
    try {
      if (discard) {
        if (await clearSavedCounts(name)) {
          setFolders(items => items.filter(item => item.name !== name));
          if (name === result?.partitioned?.folder) setResult(undefined);
        }
      } else {
        setResult(undefined);
        setMessage("Checking saved counts…");
        const outcome = await resumeCounts(name, (done, total) => setMessage(`Saved ${done}/${total} partitions`));
        setResult(outcome);
        setMessage("Verified. Download the CSV and report before clearing this workspace.");
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  const saved = folders.filter(item => item.name !== active);
  if (!saved.length) return null;
  return (
    <section className="space-y-3 rounded-lg border bg-card p-4 text-sm">
      <h3 className="font-semibold">Saved counts on this device</h3>
      <p className="text-muted-foreground">Resume or verify a previous run independently of the current inputs. Stay here until verification finishes.</p>
      {saved.map(({ name, label, ready }) => (
        <div className="flex flex-wrap items-center gap-2" key={name}>
          <span translate="no" className="mr-auto break-all">{label}</span>
          {ready && <Button size="sm" disabled={busy} onClick={() => void open(name, false)}>Resume and verify</Button>}
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void open(name, true)}>Clear saved counts</Button>
        </div>
      ))}
      <p role="status">{message}</p>
      {result?.partitioned && <div className="flex flex-wrap items-center gap-2">
        <span translate="no">{result.partitioned.folder.slice(-8)}</span>
        <Button onClick={() => downloadBlob(result.partitioned!.file, "RoundLens-counts.csv")}>Download recovered counts</Button>
        <Button variant="outline" onClick={() => {
          try {
            downloadBlob(buildCountReport(result), "RoundLens-recovered-Methods.docx");
          } catch (error) {
            setMessage(error instanceof Error ? error.message : String(error));
          }
        }}>Download recovered report</Button>
      </div>}
    </section>
  );
}

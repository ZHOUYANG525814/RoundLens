import { useState } from "react";
import { Download, FilePlus2, RotateCcw } from "lucide-react";
import { useRunStore } from "@/state/useRunStore";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { CountPanel } from "../viz/CountPanel";
import { clearSavedCounts } from "./CountRecovery";
import { downloadBlob, sanitizeFilename } from "@/adapters/BrowserExporter";

export function ResultsStep() {
  const { outcome, projectName, prepareRerun, resetAll } = useRunStore();
  const [error, setError] = useState("");
  const [clearing, setClearing] = useState(false);
  const result = outcome?.partitioned;
  if (!result) return <p role="status">Run counting to prepare the CSV.</p>;

  const filename = sanitizeFilename(projectName || "RoundLens") + "_Counts.csv";
  function download(file: File) {
    setError("");
    try {
      downloadBlob(file, filename);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function clear(folder: string) {
    setClearing(true);
    setError("");
    try {
      if (await clearSavedCounts(folder) && useRunStore.getState().outcome?.partitioned?.folder === folder) {
        prepareRerun();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setClearing(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <Card>
        <CardHeader>
          <CardTitle>Downloads</CardTitle>
          <CardDescription>One row per peptide, with integer counts in the configured round order.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-4">
            <code className="break-all text-sm" translate="no">{filename}</code>
            <Button disabled={clearing} onClick={() => download(result.file)}>
              <Download className="mr-1.5 h-4 w-4" /> Download counts
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            The CSV stays in browser storage until cleared or evicted. Wait for the download to finish before clearing it.
          </p>
          <Button variant="outline" disabled={clearing} onClick={() => void clear(result.folder)}>Clear saved counts</Button>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </CardContent>
      </Card>
      <CountPanel key={result.folder} outcome={outcome} file={result.file} />
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={clearing} onClick={prepareRerun}>
          <RotateCcw className="mr-1.5 h-4 w-4" /> Run again
        </Button>
        <Button variant="outline" disabled={clearing} onClick={resetAll}>
          <FilePlus2 className="mr-1.5 h-4 w-4" /> New run
        </Button>
      </div>
    </div>
  );
}

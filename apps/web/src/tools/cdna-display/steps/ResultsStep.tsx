import { CountDownloads, type DownloadOperation } from "../exports/CountDownloads";
import { useState } from "react";
import { FilePlus2, RotateCcw } from "lucide-react";
import { useRunStore } from "@/state/useRunStore";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { CountPanel } from "../viz/CountPanel";
import { clearSavedCounts } from "./CountRecovery";
import { sanitizeFilename } from "@/adapters/BrowserExporter";

export function ResultsStep() {
  const { outcome, projectName, prepareRerun, resetAll } = useRunStore();
  const [operation, setOperation] = useState<DownloadOperation>(null);
  const [error, setError] = useState("");
  const [clearing, setClearing] = useState(false);
  const result = outcome?.partitioned;
  if (!outcome || !result) return <p role="status">Run counting to prepare the CSV.</p>;

  const base = sanitizeFilename(projectName || "RoundLens");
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
          <CardDescription>Tables use the round order saved with this run.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <CountDownloads key={result.folder} outcome={outcome} base={base} disabled={clearing}
            operation={operation} setOperation={setOperation} />
          <p className="text-sm text-muted-foreground">
            Saved tables stay in browser storage until cleared or evicted. Finish all downloads before clearing them.
          </p>
          <Button variant="outline" disabled={clearing || !!operation} onClick={() => void clear(result.folder)}>Clear saved counts</Button>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </CardContent>
      </Card>
      <CountPanel key={result.folder} outcome={outcome} file={result.file} />
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={clearing || !!operation} onClick={prepareRerun}>
          <RotateCcw className="mr-1.5 h-4 w-4" /> Run again
        </Button>
        <Button variant="outline" disabled={clearing || !!operation} onClick={resetAll}>
          <FilePlus2 className="mr-1.5 h-4 w-4" /> New run
        </Button>
      </div>
    </div>
  );
}

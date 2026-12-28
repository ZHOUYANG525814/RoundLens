import { downloadBlob, sanitizeFilename } from "./BrowserExporter";
import { countStream } from "../tools/cdna-display/viz/countStream";
import type { CountSummary } from "../tools/cdna-display/viz/countSummary";

type SavePicker = (options: { suggestedName: string }) => Promise<{
  createWritable(): Promise<WritableStream<Uint8Array>>;
}>;

export async function downloadCounts(source: Blob | null, summary: CountSummary, project: string) {
  const gzip = typeof CompressionStream !== "undefined";
  const filename = sanitizeFilename(project || "cdna_run") + "_Counts.csv" + (gzip ? ".gz" : "");
  const picker = (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  // Ask while user activation is live. Small tables use the normal download
  // manager, as do browsers without a native streaming file destination.
  const handle = picker && source && source.size > 64 * 1024 * 1024
    ? await picker.call(window, { suggestedName: filename }) : null;
  const stream = countStream(source, summary);
  const output = gzip ? stream.pipeThrough(new CompressionStream("gzip")) : stream;
  if (handle) {
    const writable = await handle.createWritable();
    await output.pipeTo(writable);
  } else {
    const blob = await new Response(output, {
      headers: { "Content-Type": gzip ? "application/gzip" : "text/csv;charset=utf-8" },
    }).blob();
    downloadBlob(blob, filename);
  }
}

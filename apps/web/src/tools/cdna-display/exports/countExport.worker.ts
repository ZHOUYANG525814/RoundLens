import { isCountFolder } from "../../../worker/t6/workspace";
import { DISK_THRESHOLD, exportCounts, type Reply, type RequestData } from "./countExport";

const stop = new AbortController();
const send = (message: Reply) => self.postMessage(message);

async function prepare({ source, folder, table, selection, name }: RequestData) {
  if (!isCountFolder(folder)) throw Error("Invalid saved workspace.");
  return navigator.locks.request(folder, { ifAvailable: true }, async lock => {
    if (!lock) throw Error("Saved counts are in use. Try again when the other operation finishes.");
    const signal = stop.signal;
    const parts: string[] = [];
    const large = selection.kind === "filtered" && source.size > DISK_THRESHOLD;
    // Never write to the original. Keep a completed large file available for
    // repeated downloads until the user clears the copies or workspace.
    const dir = large ? await (await navigator.storage.getDirectory()).getDirectoryHandle(folder) : null;
    const entry = "filtered-" + crypto.randomUUID() + ".csv";
    let handle: FileSystemFileHandle | undefined;
    let output: FileSystemWritableFileStream | undefined;
    try {
      if (dir) {
        handle = await dir.getFileHandle(entry, { create: true });
        output = await handle.createWritable();
      }
      const details = await exportCounts(source, table, selection, name, async chunk => {
        if (output) await output.write(chunk);
        else parts.push(chunk);
      }, signal, rows => send({type: "progress", rows}));
      signal.throwIfAborted();
      if (output) await output.close();
      const file = handle ? await handle.getFile() : new Blob(parts, {type: "text/csv;charset=utf-8"});
      signal.throwIfAborted();
      send({type: "done", file, details});
    } catch (e) {
      if (output) await output.abort().catch(() => {});
      if (dir && handle) await dir.removeEntry(entry).catch(() => {});
      throw e;
    }
  });
}
self.onmessage = ({ data }: MessageEvent<RequestData | "cancel">) => {
  if (data === "cancel") { stop.abort(); return; }
  prepare(data).catch(e => send({ type: "error", message: stop.signal.aborted ? "Export cancelled." :
    e instanceof DOMException && e.name === "QuotaExceededError" ? "Insufficient local storage for this export." :
    e instanceof Error ? e.message : String(e) }));
};

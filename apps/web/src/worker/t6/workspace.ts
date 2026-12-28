// Keep standalone t6 and other RoundLens storage outside this namespace.
export function isCountFolder(name: string) {
  return /^rl-ngs-t6-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(name);
}

export async function removeCounts(name: string) {
  if (!isCountFolder(name)) throw new Error("Invalid workspace.");
  await navigator.locks.request(name, { ifAvailable: true }, async lock => {
    if (!lock) throw new Error("This workspace is in use.");
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(name, { recursive: true });
  });
}

export async function listCounts() {
  if (!navigator.storage?.getDirectory) return [];
  const root = await navigator.storage.getDirectory();
  const folders: { name: string; label: string; ready: boolean }[] = [];
  for await (const [name, handle] of root.entries()) {
    if (!isCountFolder(name) || !(handle instanceof FileSystemDirectoryHandle)) continue;
    const id = name.slice(-8);
    try {
      const file = await (await handle.getFileHandle("state.json")).getFile();
      // Only a display hint. The worker checks the sealed metadata and
      // verifies every committed block before allowing a download.
      const { stats, next } = JSON.parse(JSON.parse(await file.text()).body);
      const label = [new Date(file.lastModified).toLocaleString(), stats.samples.join(", "),
        next + "/" + stats.partitions + " partitions", id].join(" · ");
      folders.push({ name, label, ready: true });
    } catch {
      folders.push({ name, label: id + " · No readable checkpoint. Rerun from the original inputs.", ready: false });
    }
  }
  return folders;
}

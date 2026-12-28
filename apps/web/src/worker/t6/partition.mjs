import { MASK, Table, mix, decodeInto } from './codec.mjs';
function decimal(out, p, n) {
  let end = p;
  do {
    out[end++] = 48 + (n % 10);
    n = Math.floor(n / 10);
  } while (n);
  for (let i = p, j = end - 1; i < j; i++, j--) {
    const t = out[i]; out[i] = out[j]; out[j] = t;
  }
  return end;
}
const CHUNK = 1024 * 1024;
async function reduce({ folder, id, w, s, bytes, records, events, limit, parts, extents, fileId, fileBytes }, emit) {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
  const handle = await (await dir.getFileHandle('p' + fileId)).createSyncAccessHandle();
  const key = new Uint32Array(w), sums = new Array(s).fill(0);
  let total = 0, nrec = 0, table;
  try {
    table = new Table(w, s, records, limit);
    if (handle.getSize() !== fileBytes || bytes % 4 || !extents.length) throw Error('Segment size mismatch');
    const buf = new Uint32Array(Math.min(bytes / 4, 262144));
    let got = 0, n = 0, pos = 0, extent = 0;
    const word = () => {
      if (pos === n) {
        const at = extents[extent++], size = extents[extent++];
        if (!Number.isSafeInteger(at) || !Number.isSafeInteger(size) || at < 0 || size <= 0 || size % 4 ||
          size > buf.byteLength || got + size > bytes || at + size > fileBytes) throw Error('Truncated segment extent');
        let b = 0;
        while (b < size) {
          const r = handle.read(new Uint8Array(buf.buffer, b, size - b), { at: at + b });
          if (!r) throw Error('Short segment read');
          b += r;
        }
        got += size; n = size / 4; pos = 0;
      }
      return buf[pos++];
    };
    while (got < bytes || pos < n) {
      const a = word(), b = word();
      const c = (a >>> 30) | (((b >>> 30) & 1) << 2);
      key[0] = a & MASK; key[1] = b & MASK;
      for (let j = 2; j < w; j++)key[j] = word();
      const weight = (b >>> 31) ? word() : 1;
      const h = mix(key, 0, w);
      if ((h & (parts - 1)) !== id || !key[0]) throw Error('Partition mismatch');
      table.add(key, c, weight, h);
      total += weight; sums[c] += weight; nrec++;
    }
    if (extent !== extents.length) throw Error("Extra segment extent");
  } finally { handle.close(); }
  if (nrec !== records || total !== events) throw Error('Record total mismatch');
  const index = table.sorted();
  const rowLimit = 6 * w + 11 * s + 1;
  if (rowLimit > CHUNK) throw Error('Row exceeds output chunk limit');
  const buffer = rows => new Uint8Array(Math.min(CHUNK, rows * rowLimit));
  let out = buffer(index.length);
  async function flush() {
    await emit(id, out.subarray(0, p));
  }
  const exported = new Array(s).fill(0);
  let p = 0;
  for (let r = 0; r < index.length; r++) {
    if (p + rowLimit > out.length) {
      await flush();
      out = buffer(index.length - r);
      p = 0;
    }
    const i = index[r];
    p = decodeInto(table.keys, i * w, w, out, p);
    for (let j = 0; j < s; j++) {
      out[p++] = 44;
      const value = table.cols[i * s + j];
      p = decimal(out, p, value);
      exported[j] += value;
    }
    out[p++] = 10;
  }
  if (exported.some((n, j) => n !== sums[j])) throw Error('Export conservation failed');
  if (p) await flush();
  return { type: 'done', id, rows: table.n, sums };
}
// A worker owns at most one partition. Hold the next block until the
// coordinator has written the previous one and acknowledged it.
let waiting;
self.onmessage = async ({ data }) => {
  if (waiting) {
    const { id, resolve, reject } = waiting;
    waiting = null;
    if (data.type === "ack" && data.id === id) resolve();
    else reject(Error("Invalid output acknowledgement"));
    return;
  }
  try {
    const result = await reduce(data, (id, part) => new Promise((resolve, reject) => {
      waiting = { id, resolve, reject };
      self.postMessage({ type: "chunk", id, part }, [part.buffer]);
    }));
    self.postMessage(result);
  } catch (e) {
    self.postMessage({ error: e.message || String(e) });
  }
};

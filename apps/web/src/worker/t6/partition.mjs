import { decodeDna, dnaBytes } from "./dna.mjs";
import { MASK, Table, mix, decodeInto, equal } from './codec.mjs';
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
async function reduce({ folder, id, w, dnaWidth = 0, s, bytes, records, events, limit, parts, extents, checksums, fileId, fileBytes }, emit) {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
  const handle = await (await dir.getFileHandle('p' + fileId)).createSyncAccessHandle();
  const width = w + dnaWidth;
  const key = new Uint32Array(width), sums = new Array(s).fill(0);
  let total = 0, nrec = 0, table;
  try {
    table = new Table(width, s, records, limit);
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
        if (dnaWidth && mix(buf, 0, size / 4) !== checksums[extent / 2 - 1])
          throw Error("Damaged DNA partition. Rerun with the original inputs.");
        got += size; n = size / 4; pos = 0;
      }
      return buf[pos++];
    };
    while (got < bytes || pos < n) {
      const a = word(), b = word();
      const c = (a >>> 30) | (((b >>> 30) & 1) << 2);
      key[0] = a & MASK; key[1] = b & MASK;
      for (let j = 2; j < w; j++)key[j] = word();
      if (dnaWidth) {
        const head = word();
        const used = Math.ceil(dnaBytes(head) / 4);
        if (used > dnaWidth) throw Error("Overlong DNA payload");
        key[w] = head;
        for (let j = 1; j < used; j++) key[w + j] = word();
        key.fill(0, w + used);
      }
      const weight = (b >>> 31) ? word() : 1;
      const h = mix(key, 0, w);
      if ((h & (parts - 1)) !== id || !key[0]) throw Error('Partition mismatch');
      table.add(key, c, weight, dnaWidth ? mix(key, 0, width) : h);
      total += weight; sums[c] += weight; nrec++;
    }
    if (extent !== extents.length) throw Error("Extra segment extent");
  } finally { handle.close(); }
  if (nrec !== records || total !== events) throw Error('Record total mismatch');
  const index = table.sorted();
  if (dnaWidth) return emitPaired(table, index, w, sums, id, emit);
  const rowLimit = 6 * w + 11 * s + 1;
  if (rowLimit > CHUNK) throw Error('Row exceeds output chunk limit');
  const buffer = rows => new Uint8Array(Math.min(CHUNK, rows * rowLimit));
  let out = buffer(index.length);
  async function flush() {
    await emit(id, out.subarray(0, p), "peptide");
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
    const result = await reduce(data, (id, part, channel) => new Promise((resolve, reject) => {
      waiting = { id, resolve, reject };
      self.postMessage({ type: "chunk", id, part, channel }, [part.buffer]);
    }));
    self.postMessage(result);
  } catch (e) {
    self.postMessage({ error: e.message || String(e) });
  }
};

// Sorted keys start with the full peptide. Fold contiguous variants into
// the original peptide row without retaining a second table in memory.
async function emitPaired(table, index, w, sums, id, emit) {
  const { keys, cols, s, w: width } = table;
  const group = new Uint32Array(s);
  const dnaTotals = new Array(s).fill(0), peptideTotals = new Array(s).fill(0);
  const rowLimit = 192 + 1 + 6 * w + 11 * s + 1;
  const allocate = () => new Uint8Array(Math.min(CHUNK, index.length * rowLimit));
  let dna = allocate(), peptide = allocate();
  let d = 0, p = 0, rows = 0;
  for (let r = 0; r < index.length; r++) {
    const i = index[r], at = i * width;
    if (d + rowLimit > dna.length) {
      await emit(id, dna.subarray(0, d), "dna");
      dna = allocate();
      d = 0;
    }
    const n = dnaBytes(keys[at + w]);
    const payload = new Uint8Array(keys.buffer, keys.byteOffset + 4 * (at + w), n);
    const raw = decodeDna(payload);
    for (let j = 0; j < raw.length; j++) dna[d++] = raw.charCodeAt(j);
    dna[d++] = 44;
    const start = d;
    d = decodeInto(keys, at, w, dna, d);
    if ((d - start) * 3 !== raw.length) throw Error("Paired length mismatch");
    for (let j = 0; j < s; j++) {
      const value = cols[i * s + j];
      if (group[j] + value > 0xffffffff) throw Error("Count exceeds uint32");
      group[j] += value;
      dnaTotals[j] += value;
      dna[d++] = 44;
      d = decimal(dna, d, value);
    }
    dna[d++] = 10;
    if (r + 1 < index.length && equal(keys, at, keys, index[r + 1] * width, w)) continue;
    if (p + rowLimit > peptide.length) {
      await emit(id, peptide.subarray(0, p), "peptide");
      peptide = allocate();
      p = 0;
    }
    p = decodeInto(keys, at, w, peptide, p);
    for (let j = 0; j < s; j++) {
      peptide[p++] = 44;
      p = decimal(peptide, p, group[j]);
      peptideTotals[j] += group[j];
    }
    peptide[p++] = 10;
    group.fill(0);
    rows++;
  }
  if (sums.some((n, j) => dnaTotals[j] !== n || peptideTotals[j] !== n))
    throw Error("Paired export totals differ");
  if (d) await emit(id, dna.subarray(0, d), "dna");
  if (p) await emit(id, peptide.subarray(0, p), "peptide");
  return { type: "done", id, rows, dnaRows: index.length, sums };
}

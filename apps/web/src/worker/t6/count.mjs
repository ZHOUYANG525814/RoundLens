// t6 single-pass OPFS coordinator, adapted to RoundLens' accepted-read stream.
// Keep browser storage and nested workers outside the isomorphic core.
import { layout, PARTS, encode, mix, Combiner, writeAll } from "./codec.mjs";
// Bundle the small reducer with the coordinator so finishing a long scan
// doesn't require a fresh network request for worker code.
import PartitionWorker from "./partition.mjs?worker&inline";
import { encodeDna, dnaBytes, dnaWords } from "./dna.mjs";
import { isCountFolder } from "./workspace";

const BATCH = 16, CHUNK = 1 << 20;
const protocol = "roundlens-fastq-t6/v2";
const pairedProtocol = "roundlens-fastq-t6/v3";
const previousProtocol = "roundlens-fastq-t6/v1";
const text = new TextEncoder();

function header(cfg, dna = false) {
  const names = cfg.samples;
  const columns = ['Peptide_Seq', ...names.map(n => 'Count_' + n)];
  if (dna) columns.unshift('DNA_Seq');
  return text.encode(columns.join(',') + '\n');
}
async function handle(d, name, create = true) {
  return (await d.getFileHandle(name, { create })).createSyncAccessHandle();
}
function task(port, params) {
  function wait() {
    return new Promise(resolve => {
      port.onmessage = ({ data }) => resolve(data);
      port.onerror = e => resolve({ error: e.message || 'Partition worker failed' });
      port.onmessageerror = () => resolve({ error: 'Invalid worker response' });
    });
  }
  let next = wait();
  port.postMessage(params);
  return async write => {
    for (; ;) {
      const m = await next;
      if (m.error) throw Error(m.error);
      if (m.id !== params.id) throw Error('Misrouted partition');
      if (m.type === 'done') return m;
      if (m.type !== 'chunk' || !(m.part instanceof Uint8Array) || !m.part.byteLength || m.part.byteLength > CHUNK)
        throw Error('Invalid CSV chunk');

      if (m.channel !== "peptide" && !(params.dnaWidth && m.channel === "dna"))
        throw Error("Invalid output channel");
      await write(m.part, m.channel);
      next = wait();
      port.postMessage({ type: 'ack', id: m.id });
    }
  };
}
const MiB = 1048576;
function pow2(n) { return 2 ** Math.max(0, Math.ceil(Math.log2(Math.max(1, n)))); }
function schedule(segments, w, s, workers) {
  const records = Math.max(...segments.map(x => x.records));
  const slots = pow2(Math.max(16, records) / .7);
  const need = 4 * (slots + Math.floor(.70 * slots) * (s + w + 1)) + records * 4 + 2 * MiB;
  while (workers > 1 && need * workers > 128 * MiB) workers /= 2;
  return workers;
}

async function ingest(d, stats, w, consume) {
  const { samples, length, partitions: parts } = stats;
  const bins = Array.from({ length: parts / 4 }, (_, i) => ({ id: i, fd: null, at: 0 }));
  // Four files per checkpoint group, one per possible concurrent reader.
  const seg = Array.from({ length: parts }, (_, i) => ({
    id: i, bin: bins[(i >> 4) * 4 + (i & 3)], extents: [], bytes: 0, records: 0, events: 0, n: 0, a: new Uint32Array(8192)
  }));
  const width = w + (stats.paired ? dnaWords(length) : 0);
  const key = new Uint32Array(width);
  const peptideKey = key.subarray(0, w);
  const payload = new Uint8Array(key.buffer, w * 4);
  const sums = Array(samples.length).fill(0), s = samples.length;
  let packed = 0;
  function flush(b) {
    if (!b.n) return;
    const bin = b.bin;
    b.extents.push(bin.at, b.n * 4);
    // The partition id protects only the peptide prefix. Check the entire
    // stored extent, including DNA payloads and counts, before reducing it.
    if (stats.paired) (b.checksums ??= []).push(mix(b.a, 0, b.n));
    bin.at = writeAll(bin.fd, b.a.subarray(0, b.n), bin.at);
    b.bytes += b.n * 4; b.n = 0;
  }
  // Each word carries 6 residues (30 bits). Store the three-bit round
  // index and a run-length flag in the spare bits of the first two words.
  function put(id, keys, idx, c, count) {
    const b = seg[id];
    const extra = stats.paired ? Math.ceil(dnaBytes(keys[idx + w]) / 4) : 0;
    if (extra) b.dnaWidth = Math.max(b.dnaWidth ?? 0, extra);
    if (b.n + w + extra + 1 > b.a.length) flush(b);
    const v = b.a;
    v[b.n++] = keys[idx] | ((c & 3) << 30);
    v[b.n++] = keys[idx + 1] | ((c >>> 2) << 30) | (count > 1 ? 0x80000000 : 0);
    for (let j = 2; j < w + extra; j++) v[b.n++] = keys[idx + j];
    if (count > 1) v[b.n++] = count;
    b.records++; b.events += count; packed += 4 * (w + extra + (count > 1 ? 1 : 0));
    if (packed > stats.segmentBudget) throw Error('Insufficient quota for temporary partitions');
  }

  const hot = new Combiner(width, 65536, put, parts - 1);
  try {
    for (const b of bins) b.fd = await handle(d, "p" + b.id);
    // Synchronous writes apply backpressure to the existing FASTQ reader.
    stats.qc = await consume((c, peptide, dna) => {
      if (!Number.isInteger(c) || c < 0 || c >= s) throw Error("Invalid round index");
      encode(peptide, peptideKey, length);
      if (stats.paired) {
        if (dna?.length !== peptide.length * 3) throw Error("Invalid paired coding length");
        encodeDna(dna, payload);
      }
      // Route by peptide only. All of its distinct DNA rows stay together,
      // and the peptide-only output retains the exact original ordering.
      hot.add(key, c, mix(key, 0, w));
      sums[c]++;
    });
    for (const [i, name] of samples.entries()) {
      if (!sums[i]) throw Error("Run rejected: zero effective coverage for " + name);
      if (sums[i] !== stats.qc.rounds[name]?.passed_qc) throw Error("QC totals differ for " + name);
    }
    hot.finish();
    for (const b of seg) flush(b);
    for (const bin of bins) bin.fd.flush();
  } finally {
    for (const bin of bins) bin.fd?.close();
  }
  if (seg.reduce((v, x) => v + x.bytes, 0) !== packed) throw Error("Segment length mismatch");
  stats.counts = sums;
  stats.segmentsBytes = packed;
  return seg.map(({ id, records, events, bytes, bin, extents, dnaWidth, checksums }) =>
    ({ id, records, events, bytes, fileId: bin.id, fileBytes: bin.at, extents, dnaWidth, checksums }));
}
async function digest(buf) {
  const h = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(h), n => n.toString(16).padStart(2, '0')).join('');
}
async function persist(d, name, data) {
  const body = JSON.stringify(data);
  const sealed = JSON.stringify({ body, sha: await digest(text.encode(body)) });
  const output = await (await d.getFileHandle(name, { create: true })).createWritable();
  try { await output.write(sealed); await output.close(); }
  catch (e) { await output.abort().catch(() => { }); throw e; }
}
async function restore(d, name) {
  const { body, sha } = JSON.parse(await (await (await d.getFileHandle(name)).getFile()).text());
  if (typeof body !== 'string' || await digest(text.encode(body)) !== sha) throw Error('Damaged checkpoint metadata');
  return JSON.parse(body);
}
async function verifyPrefix(fd, state) {
  if (fd.getSize() < state.size) throw Error('Truncated checkpoint CSV');
  let at = 0;
  for (const [len, hash] of state.blocks) {
    if (!Number.isInteger(len) || len <= 0 || len > CHUNK) throw Error('Invalid checkpoint length');
    const bytes = new Uint8Array(len);
    let n = 0;
    while (n < len) {
      const got = fd.read(bytes.subarray(n), { at: at + n });
      if (!got) throw Error('Short checkpoint read');
      n += got;
    }
    if (await digest(bytes) !== hash) throw Error('Damaged checkpoint CSV');
    at += len;
  }
  if (at !== state.size) throw Error('Checkpoint length mismatch');
  if (fd.getSize() > at) fd.truncate(at);
}
async function quota() {
  const { quota, usage } = await navigator.storage.estimate();
  if (!(quota > usage)) throw Error('No available origin quota');
  return quota - usage;
}
async function discard(d, from, to) {
  for (let j = from / 4; j < to / 4; j++) {
    try { await d.removeEntry('p' + j); } catch (e) { if (e.name !== 'NotFoundError') throw e; }
  }
}

async function aggregate(d, state, segments, resume, progress) {
  const { stats, folder, check } = state;
  const { samples, counts, partitions } = stats;
  const w = layout(stats.length, samples), s = samples.length;
  const maxWorkers = navigator.hardwareConcurrency >= 4 ? 4 : 2;
  const widest = Math.max(...segments.map(b => b.dnaWidth ?? 0));
  const workers = schedule(segments, w + widest, s, maxWorkers);
  const dna = state.dna;
  let dnaFd;
  const pool = [];
  const fd = await handle(d, "counts.csv", !resume);
  try {
    if (dna) dnaFd = await handle(d, "dna.csv", !resume);
    if (resume) {
      await verifyPrefix(fd, state);
      if (dna) await verifyPrefix(dnaFd, dna);
      await discard(d, 0, state.next);
    }
    let headroom = state.next === partitions ? Infinity : await quota();
    async function write(block, channel = "peptide") {
      const dest = channel === "dna" ? dna : state;
      const stream = channel === "dna" ? dnaFd : fd;
      if (block.byteLength > headroom) throw Error("Insufficient local output quota. Free space and resume.");
      dest.size = writeAll(stream, block, dest.size);
      headroom -= block.byteLength;
      dest.blocks.push([block.byteLength, await digest(block)]);
    }
    if (!resume) {
      await write(header(stats));
      if (dna) {
        await write(header(stats, true), "dna");
        dnaFd.flush();
      }
      fd.flush();
      await persist(d, "segments.json", { folder, segments, schema: state.schema, dnaSchema: dna?.schema });
      await persist(d, "state.json", state);
    }
    if (state.next < partitions) {
      for (let i = 0; i < workers; i++) {
        pool.push(new PartitionWorker());
      }
    }
    progress(state.next, partitions);
    for (let i = state.next; i < partitions; i += workers) {
      const batch = segments.slice(i, i + workers);
      // Siblings in a batch use separate physical files. Drain their
      // bounded chunks in partition order, regardless of completion order.
      const jobs = batch.map((b, j) => b.records ? task(pool[j], {
        ...b, folder, w, s, parts: partitions,
        limit: Math.floor(128 * MiB / workers),
      }) : null);
      for (const job of jobs) {
        if (!job) continue;
        const r = await job(write);
        stats.rows += r.rows;
        if (dna) {
          if (!Number.isSafeInteger(r.dnaRows) || r.dnaRows < r.rows) throw Error("Invalid DNA row count");
          dna.rows += r.dnaRows;
        }
        for (let c = 0; c < s; c++) check[c] += r.sums[c];
      }
      const end = i + batch.length;
      if (end % BATCH === 0) {
        if (end === partitions && check.some((x, j) => x !== counts[j])) throw Error("Sample sums differ");
        if (dna) {
          dnaFd.flush();
          if (dnaFd.getSize() !== dna.size) throw Error("DNA output size mismatch");
        }
        fd.flush();
        if (fd.getSize() !== state.size) throw Error("Output size mismatch");
        state.next = end;
        // Never release a segment until its output and checkpoint are durable.
        await persist(d, "state.json", state);
        await discard(d, end - BATCH, end);
        if (end < partitions) headroom = await quota();
        progress(end, partitions);
      }
    }
  } finally {
    for (const worker of pool) worker.terminate();
    try { dnaFd?.close(); } finally { fd.close(); }
  }
  if (check.some((x, j) => x !== counts[j] || x !== stats.qc.rounds[samples[j]]?.passed_qc))
    throw Error("Final count totals differ from QC");
  const file = await (await d.getFileHandle("counts.csv")).getFile();
  if (file.size !== state.size) throw Error("Closed output size mismatch");
  const pairedFile = dna ? await (await d.getFileHandle("dna.csv")).getFile() : null;
  if (dna && (pairedFile.size !== dna.size || dna.rows < stats.rows ||
      dna.rows > counts.reduce((a, b) => a + b, 0))) throw Error("Invalid DNA output");
  const qc = stats.qc;
  const counting = {
    protocol: state.protocol, partitions, rows: stats.rows, samples, counts, bytes: file.size,
    packed_bytes: stats.segmentsBytes, resumes: state.resumes, order: "partition, then peptide"
  };
  if (dna) counting.dna = { rows: dna.rows, bytes: dna.size };
  return {
    partitioned: { file, folder, ...(dna ? { dna: { file: pairedFile, rows: dna.rows } } : {}) }, csvBlob: null,
    runStatsJson: JSON.stringify({ ...qc, counting }, null, 2),
    globalUnassigned: qc.global_unassigned, unassignedBreakdown: qc.unassigned_breakdown,
    statsByRound: qc.rounds, roundNames: samples, libraryMedianEnrich: {}, hitCounts: [],
  };
}

export async function runCounts(options, progress) {
  if (!navigator.storage?.getDirectory || !navigator.locks || !self.FileSystemFileHandle?.prototype.createSyncAccessHandle)
    throw Error("t6 counting requires browser local storage (OPFS) and Web Locks.");
  if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) throw Error("Little-endian browser required");
  const resume = "folder" in options;
  const folder = resume ? options.folder : "rl-ngs-t6-" + crypto.randomUUID();
  if (!isCountFolder(folder)) throw Error("Invalid workspace");
  const root = await navigator.storage.getDirectory();
  return navigator.locks.request(folder, { ifAvailable: true }, async lock => {
    if (!lock) throw Error("Workspace is in use by another tab");
    if (resume) {
      const d = await root.getDirectoryHandle(folder);
      const state = await restore(d, "state.json");
      const manifest = await restore(d, "segments.json");
      const { stats, next, check } = state;
      const { segments } = manifest;
      if (state.folder !== folder || manifest.folder !== folder || ![protocol, previousProtocol, pairedProtocol].includes(state.protocol) ||
        state.schema !== new TextDecoder().decode(header(stats)) || manifest.schema !== state.schema ||
        ![256, 512, 1024, 2048].includes(stats.partitions) || stats.partitions !== segments.length ||
        !Number.isInteger(next) || next % BATCH || next < 0 || next > stats.partitions ||
        check.length !== stats.samples.length || stats.counts.length !== check.length ||
        segments.some((b, index) => b.id !== index))
        throw Error("Invalid checkpoint");
      const paired = state.protocol === pairedProtocol;
      if (paired !== Boolean(stats.paired) || paired !== Boolean(state.dna) ||
          (paired && (manifest.dnaSchema !== state.dna.schema ||
            state.dna.schema !== new TextDecoder().decode(header(stats, true)) ||
            !Number.isSafeInteger(state.dna.rows) || state.dna.rows < stats.rows ||
            !Number.isSafeInteger(state.dna.size) || state.dna.size < header(stats, true).length)) ||
          segments.some(b => paired && b.records
            ? !Number.isInteger(b.dnaWidth) || b.dnaWidth < 1 || b.dnaWidth > dnaWords(stats.length) ||
              !Array.isArray(b.checksums) || b.checksums.length * 2 !== b.extents.length
            : b.dnaWidth !== undefined))
        throw Error("Invalid paired checkpoint");
      if (check.some((n, i) => !Number.isSafeInteger(n) || n < 0 || n > stats.counts[i]) ||
          !Number.isSafeInteger(stats.rows) || stats.rows < 0)
        throw Error("Invalid checkpoint totals");
      // v1 used the same CSV and partition layout. Drop its optional display
      // data in memory. A new checkpoint is committed only after verification.
      delete stats.summary;
      delete stats.zeros;
      if (!paired) state.protocol = protocol;
      state.resumes++;
      return aggregate(d, state, segments, true, progress);
    }

    const { samples, length, inputBytes, consume, paired = false } = options;
    const w = layout(length, samples);
    // Compressed byte sizes are only a scheduling hint. Enforce the
    // actual space and table budgets during ingestion and aggregation.
    const partitions = Math.min(2048, Math.max(PARTS, pow2(inputBytes / (128 * MiB))));
    const stats = { samples, length, partitions, paired, rows: 0, segmentBudget: (await quota()) * .86 };
    const d = await root.getDirectoryHandle(folder, { create: true });
    let segments;
    try {
      segments = await ingest(d, stats, w, consume);
    } catch (e) {
      // A partial input scan cannot be resumed.
      await root.removeEntry(folder, { recursive: true }).catch(() => { });
      throw e;
    }
    const state = {
      protocol: paired ? pairedProtocol : protocol, folder, stats, next: 0, resumes: 0, size: 0,
      schema: new TextDecoder().decode(header(stats)), check: samples.map(() => 0), blocks: []
    };
    if (paired) state.dna = {
      schema: new TextDecoder().decode(header(stats, true)), size: 0, rows: 0, blocks: []
    };
    return aggregate(d, state, segments, false, progress);
  });
}

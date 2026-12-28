export const MASK = 0x3fffffff;
export const PARTS = 256;
export function layout(length, samples) {
  if (!Number.isInteger(length) || length < 1 || length > 64) throw Error('Key limit must be 1–64.');
  if (!Array.isArray(samples) || samples.length < 1 || samples.length > 8 ||
    samples.some(x => !(/^[A-Za-z0-9_-]{1,50}$/).test(x)) || new Set(samples).size !== samples.length)
    throw Error('Need 1–8 unique sample names (letters, digits, hyphens or underscores).');
  return Math.max(2, Math.ceil(length / 6));
}
export function mix(words, base, width) {
  let h = 0x811c9dc5;
  for (let i = 0; i < width; i++) h = Math.imul(h ^ words[base + i], 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
export function equal(a, i, b, j, w) {
  for (let k = 0; k < w; k++) if (a[i + k] !== b[j + k]) return false;
  return true;
}
// RoundLens peptide keys include retained stops. Zero terminates the
// key, 1 is '*' and 2..27 are A..Z, preserving lexical order for ties.
export function encode(peptide, key, limit) {
  if (!peptide.length || peptide.length > limit) throw Error("Empty or overlength peptide.");
  key.fill(0);
  for (let i = 0; i < peptide.length; i++) {
    const c = peptide.charCodeAt(i);
    if (c !== 42 && (c < 65 || c > 90)) throw Error("Invalid peptide.");
    key[Math.floor(i / 6)] |= (c === 42 ? 1 : c - 63) << (25 - (i % 6) * 5);
  }
}
export function decodeInto(a, i, w, bytes, off) {
  for (let k = 0; k < w; k++) {
    const x = a[i + k];
    for (let j = 25; j >= 0; j -= 5) {
      const c = (x >>> j) & 31;
      if (!c) return off;
      if (c > 27) throw Error('Invalid packed peptide');
      bytes[off++] = c === 1 ? 42 : 63 + c;
    }
  }
  return off;
}
export function writeAll(handle, view, at) {
  let n = 0;
  while (n < view.byteLength) {
    const got = handle.write(new Uint8Array(view.buffer, view.byteOffset + n, view.byteLength - n), { at: at + n });
    if (!(got > 0)) throw Error('Short local write');
    n += got;
  }
  return at + n;
}
export class Combiner {
  constructor(width, slots, put, mask = 255) {
    this.partitionMask = mask;
    if (slots < 1 || slots > 1048576 || (slots & (slots - 1))) throw Error('Invalid cache size');
    this.w = width; this.mask = slots - 1; this.put = put;
    this.keys = new Uint32Array(width * slots);
    this.freq = new Uint32Array(slots);
    this.tags = new Uint8Array(slots);
    this.parts = new Uint16Array(slots);
  }
  add(key, c, h) {
    const i = (h ^ Math.imul(c, 0x9e3779b1)) & this.mask;
    const n = this.freq[i], p = i * this.w;
    if (n) {
      if (this.tags[i] === c && n < 0xffffffff && equal(key, 0, this.keys, p, this.w)) {
        this.freq[i] = n + 1; return;
      }
      this.put(this.parts[i], this.keys, p, this.tags[i], n);
    }
    this.freq[i] = 1; this.tags[i] = c; this.parts[i] = h & this.partitionMask;
    this.keys.set(key, p);
  }
  finish() {
    for (let i = 0; i < this.freq.length; i++)if (this.freq[i])
      this.put(this.parts[i], this.keys, i * this.w, this.tags[i], this.freq[i]);
    this.freq.fill(0);
  }
}
function probeHash(h) {
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}
export class Table {
  constructor(w, s, estimate, capBytes) {
    this.w = w; this.s = s; this.n = 0; this.budget = capBytes;
    const maxSlots = 2 ** Math.floor(Math.log2(capBytes / (4 + 2.8 * (w + s + 1))));
    this.allocate(Math.max(16, Math.min(estimate, Math.floor(.69 * maxSlots), 1468006)));
  }
  allocate(want) {
    const slots = 2 ** Math.ceil(Math.log2(want / 0.70)), cap = Math.floor(slots * 0.70);
    const bytes = slots * 4 + cap * (this.s + this.w + 1) * 4;
    if (bytes > this.budget) throw Error('Partition memory limit exceeded. This run cannot be completed within the table budget.');
    const ki = this.keys, co = this.cols;
    this.tab = new Uint32Array(slots);
    this.cap = cap; this.mask = slots - 1;
    this.keys = new Uint32Array(cap * this.w);
    this.cols = new Uint32Array(cap * this.s);
    if (ki) {
      this.keys.set(ki); this.cols.set(co);
      for (let i = 0; i < this.n; i++) {
        let p = probeHash(mix(ki, i * this.w, this.w)) & this.mask;
        while (this.tab[p]) p = (p + 1) & this.mask;
        this.tab[p] = i + 1;
      }
    }
  }
  add(key, c, n, h) {
    if (!Number.isInteger(n) || n < 1 || n > 0xffffffff || !Number.isInteger(c) || c < 0 || c >= this.s) throw Error('Bad event');
    let p = probeHash(h) & this.mask, id;
    while ((id = this.tab[p])) {
      if (equal(this.keys, (id - 1) * this.w, key, 0, this.w)) {
        const off = (id - 1) * this.s + c, v = this.cols[off] + n;
        if (v > 0xffffffff) throw Error('Count exceeds uint32');
        this.cols[off] = v; return;
      }
      p = (p + 1) & this.mask;
    }
    if (this.n === this.cap) {
      this.allocate(this.n + 1);
      return this.add(key, c, n, h);
    }
    const i = this.n++;
    this.tab[p] = i + 1;
    this.keys.set(key, i * this.w);
    this.cols[i * this.s + c] = n;
  }
  sorted() {
    let ix = new Uint32Array(this.n);
    for (let i = 0; i < ix.length; i++) ix[i] = i;
    const w = this.w, a = this.keys, n = ix.length;
    if (n >= 4096 && w === 2) {
      let scratch = new Uint32Array(n);
      const bins = new Uint32Array(1024);
      for (let j = w - 1; j >= 0; j--) {
        for (let shift = 0; shift < 30; shift += 10) {
          bins.fill(0);
          for (let i = 0; i < n; i++) bins[(a[2 * i + j] >>> shift) & 1023]++;
          let offset = 0;
          for (let b = 0; b < bins.length; b++) {
            const size = bins[b]; bins[b] = offset; offset += size;
          }
          for (let i = 0; i < n; i++) {
            const id = ix[i], bucket = (a[2 * id + j] >>> shift) & 1023;
            scratch[bins[bucket]++] = id;
          }
          const next = ix; ix = scratch; scratch = next;
        }
      }
      return ix;
    }
    return ix.sort((i, j) => {
      for (let k = 0; k < w; k++) {
        const d = a[i * w + k] - a[j * w + k];
        if (d) return d;
      }
      return 0;
    });
  }
}

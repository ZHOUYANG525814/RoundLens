// Store exactly the accepted coding string. Never infer it from a peptide.
// Byte 0 stores the original length. Byte 1 selects packed or literal bytes.
// Four bases per byte, high bits first. Length distinguishes trailing A's.
const alphabet = "ACGT";
const limit = 192;
const literals = /^[ACGTRYSWKMBDHVNacgtryswkmbdhvn]+$/;
export function encodeDna(s, target) {
  if (typeof s !== "string" || !s.length || s.length > limit || !literals.test(s))
    throw Error("Expected 1–192 DNA symbols.");
  const literal = /[^ACGT]/.test(s);
  const size = 2 + (literal ? s.length : Math.ceil(s.length / 4));
  const bytes = target ?? new Uint8Array(size);
  if (bytes.length < size) throw Error("Short DNA buffer");
  if (target) bytes.fill(0);
  bytes[0] = s.length;
  bytes[1] = Number(literal);
  for (let i = 0; i < s.length; i++) {
    if (literal) bytes[2 + i] = s.charCodeAt(i);
    else bytes[2 + (i >> 2)] |= alphabet.indexOf(s[i]) << (6 - 2 * (i & 3));
  }
  return target ? size : bytes;
}
export function decodeDna(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 3) throw Error("Short key");
  const [n, mode] = bytes;
  if (!n || n > limit || mode > 1 || bytes.length !== 2 + (mode ? n : Math.ceil(n / 4)))
    throw Error("Invalid key header");
  if (mode) {
    const s = String.fromCharCode(...bytes.subarray(2));
    if (!literals.test(s) || !/[^ACGT]/.test(s)) throw Error("Invalid literal");
    return s;
  }
  if (n % 4 && (bytes.at(-1) & ((1 << (2 * (4 - n % 4))) - 1))) throw Error("Invalid padding");
  let s = "";
  for (let i = 0; i < n; i++) s += alphabet[(bytes[2 + (i >> 2)] >> (6 - 2 * (i & 3))) & 3];
  return s;
}

// The first two bytes sit in the low half of the first payload word
// on the little-endian hosts supported by t6.
export function dnaBytes(word) {
  const n = word & 255, mode = (word >>> 8) & 255;
  if (!n || n > limit || n % 3 || mode > 1) throw Error("Invalid DNA partition header");
  return 2 + (mode ? n : Math.ceil(n / 4));
}
export function dnaWords(length) {
  // Reserve the worst case only in the bounded cache, not on disk.
  return Math.ceil((2 + length * 3) / 4);
}

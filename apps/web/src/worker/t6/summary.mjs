const LIMIT = 10;
const bounds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
for (let n = 10; n <= 1e8; n *= 10)bounds.push(2 * n, 5 * n, 10 * n);
bounds.push(0xffffffff);
const labels = bounds.map((v, i) => i < 10 ? String(v) : i === bounds.length - 1 ? '>1000000000' : (bounds[i - 1] + 1) + '–' + v);
function bin(v) {
  if (v <= 10) return v - 1;
  let lo = 10, hi = bounds.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (v > bounds[mid]) lo = mid + 1; else hi = mid;
  }
  return lo;
}
export function startSummary(samples, totals) {
  return {
    samples, totals, labels, top: [], tied: 0,
    columns: samples.map(() => ({ unique: 0, singletons: 0, hist: Array(labels.length).fill(0) })),
  };
}
export function addPositive(column, value) {
  column.unique++;
  if (value === 1) column.singletons++;
  column.hist[bin(value)]++;
}
const last = r => r.counts[r.counts.length - 1];
const countAt = (rows, n) => rows.reduce((a, r) => a + Number(last(r) === n), 0);
const decoder = new TextDecoder();
export function offerSorted(summary, cols, offset, s, bytes, begin, end) {
  const n = cols[offset + s - 1], rows = summary.top;
  if (!n) return;
  const floor = rows.length === LIMIT ? last(rows[LIMIT - 1]) : 0;
  if (n <= floor) { if (n === floor) summary.tied++; return; }
  let at = rows.length;
  while (at && last(rows[at - 1]) < n) at--;
  rows.splice(at, 0, { id: decoder.decode(bytes.subarray(begin, end)), counts: Array.from(cols.subarray(offset, offset + s)) });
  if (rows.length > LIMIT) rows.pop();
  if (rows.length === LIMIT && floor !== last(rows[LIMIT - 1])) summary.tied = countAt(rows, last(rows[LIMIT - 1]));
}
function mergeTop(dst, src) {
  const ranked = dst.top.concat(src.top).sort((a, b) => last(b) - last(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (ranked.length >= LIMIT) {
    const floor = last(ranked[LIMIT - 1]);
    let ties = 0;
    for (const group of [dst, src]) {
      ties += group.top.length === LIMIT && last(group.top[LIMIT - 1]) === floor
        ? group.tied : countAt(group.top, floor);
    }
    dst.tied = ties;
    ranked.length = LIMIT;
  }
  dst.top = ranked;
}
export function mergeSummary(dst, src) {
  for (let j = 0; j < dst.columns.length; j++) {
    const d = dst.columns[j], p = src.columns[j];
    d.unique += p.unique; d.singletons += p.singletons;
    for (let k = 0; k < labels.length; k++)d.hist[k] += p.hist[k];
  }
  if (src.top.length) mergeTop(dst, src);
}
const sum = values => values.reduce((a, b) => a + b, 0);
export function checkSummary(s, stats) {
  if (!s || s.columns.length !== stats.samples.length ||
    s.columns.some(({ hist, unique, singletons }, i) => hist.length !== labels.length ||
      singletons !== hist[0] || sum(hist) !== unique || unique > stats.counts[i] || s.totals[i] !== stats.counts[i]) ||
    sum(s.columns.map(c => c.unique)) + stats.zeros !== stats.rows * s.columns.length)
    throw Error('Invalid count distribution');
  if (s.top.length !== Math.min(LIMIT, s.columns.at(-1).unique)) throw Error('Invalid display rows');
}

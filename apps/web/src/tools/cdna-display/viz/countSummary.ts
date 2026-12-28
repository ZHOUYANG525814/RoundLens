// Small output-only reduction over final integer rows. Neither the input
// records nor arrays sized by the number of distinct keys are retained.
export interface CountRow { id: string; counts: number[] }
export interface CountColumn { total: number; unique: number; singletons: number; hist: number[] }
export interface CountSummary {
  samples: string[];
  rows: number;
  columns: CountColumn[];
  labels: string[];
  top: CountRow[];
  /** Number of rows at the last displayed count when there are ten rows. */
  tied: number;
}

const limit = 10;
const upper = Array.from({ length: 10 }, (_, index) => index + 1);
for (let scale = 10; scale <= 1e14; scale *= 10) upper.push(2 * scale, 5 * scale, 10 * scale);
upper.push(Number.MAX_SAFE_INTEGER);
const labels = upper.map((n, i) => i < 10 ? String(n)
  : i === upper.length - 1 ? ">" + upper[i - 1] : (upper[i - 1]! + 1) + "–" + n);

function bucket(n: number): number {
  if (n <= 10) return n - 1;
  let lo = 10, hi = upper.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (n > upper[mid]!) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function createCountSummary(samples: readonly string[], includeTop = true) {
  if (!samples.length || new Set(samples).size !== samples.length) throw new Error("Invalid result columns.");
  const summary: CountSummary = {
    samples: [...samples], labels: [...labels], rows: 0, top: [], tied: 0,
    columns: samples.map(() => ({ total: 0, unique: 0, singletons: 0, hist: upper.map(() => 0) })),
  };
  const { columns, top } = summary;
  const last = samples.length - 1;
  function accept(id: string, counts: ArrayLike<number>) {
    if (!id || counts.length !== columns.length) throw new Error("Incomplete count row.");
    for (let i = 0; i <= last; i++) {
      const n = counts[i]!;
      if (n === 0) continue;
      const c = columns[i]!;
      if (n < 0 || !Number.isSafeInteger(n) || !Number.isSafeInteger(c.total + n)) {
        throw new Error("Invalid or out-of-range integer in the count table.");
      }
      c.total += n;
      c.unique++;
      if (n === 1) c.singletons++;
      const b = bucket(n);
      c.hist[b] = c.hist[b]! + 1;
    }
    summary.rows++;
    if (!includeTop) return;
    const n = counts[last]!;
    if (!n) return;
    // The existing file is in a different order. Compare the full key on
    // every cutoff tie and count dropped ties without retaining their IDs.
    const floor = top[limit - 1]?.counts[last] ?? 0;
    if (n < floor) return;
    if (n === floor) {
      summary.tied++;
      if (id >= top[limit - 1]!.id) return;
    }
    let pos = top.length;
    while (pos) {
      const prev = top[pos - 1]!;
      const v = prev.counts[last]!;
      if (v > n || (v === n && prev.id <= id)) break;
      pos--;
    }
    top.splice(pos, 0, { id, counts: Array.from(counts) });
    if (top.length > limit) top.pop();
    const next = top[limit - 1]?.counts[last] ?? 0;
    if (floor !== next) summary.tied = top.filter(x => x.counts[last] === next).length;
  }
  function finish(rows: number, totals: number[]): CountSummary {
    if (summary.rows !== rows || columns.length !== totals.length ||
        columns.some((c, i) => c.total !== totals[i] || c.singletons !== c.hist[0] ||
          c.hist.reduce((a, b) => a + b, 0) !== c.unique)) {
      throw new Error("The count summary does not match the completed table.");
    }
    return summary;
  }
  return { accept, finish };
}

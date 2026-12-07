// Dynamic time warping (DTW) for multichannel series.
//
// Each series is an array of rows. Each row is an array of numbers (one per channel).
// The cost of a match between two rows is their Euclidean distance.
// A Sakoe-Chiba band limits how far the warp can move from the diagonal.
// The result is the total cost divided by the length of the longer series,
// so that the distance does not depend on the number of points.

function rowDistance(a, b) {
  let sum = 0;
  for (let k = 0; k < a.length; k++) {
    const d = a[k] - b[k];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

/**
 * @param {ArrayLike<number>[]} a
 * @param {ArrayLike<number>[]} b
 * @param {object} [opts]
 * @param {number} [opts.band=0.2]   band width as a fraction of the longer length
 * @param {number} [opts.cutoff=Infinity]  stop early when every cell of a row is above this (normalized)
 * @returns {number} normalized DTW distance (Infinity if stopped early)
 */
export function dtw(a, b, opts = {}) {
  const n = a.length;
  const m = b.length;
  if (n === 0 || m === 0) return Infinity;
  const longest = Math.max(n, m);
  const w = Math.max(Math.abs(n - m), Math.ceil((opts.band ?? 0.2) * longest));
  const cutoff = (opts.cutoff ?? Infinity) * longest;

  let prev = new Float64Array(m + 1).fill(Infinity);
  let curr = new Float64Array(m + 1).fill(Infinity);
  prev[0] = 0;

  for (let i = 1; i <= n; i++) {
    curr.fill(Infinity);
    const jStart = Math.max(1, Math.round((i * m) / n) - w);
    const jEnd = Math.min(m, Math.round((i * m) / n) + w);
    let rowMin = Infinity;
    for (let j = jStart; j <= jEnd; j++) {
      const cost = rowDistance(a[i - 1], b[j - 1]);
      const best = Math.min(prev[j], curr[j - 1], prev[j - 1]);
      curr[j] = cost + best;
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > cutoff) return Infinity;
    [prev, curr] = [curr, prev];
  }
  return prev[m] / longest;
}

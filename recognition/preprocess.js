// Preprocessing for gesture windows.
//
// A "sample" is one motion reading from the phone:
//   { t, ax, ay, az, gx, gy, gz }
// t  = time in milliseconds
// a* = linear acceleration without gravity, in m/s², device axes
// g* = rotation rate in deg/s, device axes (gx = beta, gy = gamma, gz = alpha)
//
// All values are in the frame of the phone, not the frame of the room.
// As a result, the angle of the wrist does not change the data.
//
// This module has no browser dependencies, so Node tests can import it.

export const CHANNELS = ["ax", "ay", "az", "gx", "gy", "gz"];

export const DEFAULT_PREPROCESS = {
  points: 40,          // every window is resampled to this many points
  accelScale: 10,      // m/s² that maps to 1.0
  gyroScale: 300,      // deg/s that maps to 1.0
  gyroWeight: 1.0,     // extra weight for the gyroscope channels
  trimThreshold: 0.08, // energy (in scaled units) below which start/end samples are "quiet"
};

/** Energy of one sample in scaled units. */
export function sampleEnergy(s, opts = DEFAULT_PREPROCESS) {
  const a = Math.hypot(s.ax, s.ay, s.az) / opts.accelScale;
  const g = Math.hypot(s.gx, s.gy, s.gz) / opts.gyroScale;
  return a + g;
}

/** Remove quiet samples at the start and the end of a window. */
export function trimQuiet(samples, opts = DEFAULT_PREPROCESS) {
  let start = 0;
  let end = samples.length - 1;
  while (start < end && sampleEnergy(samples[start], opts) < opts.trimThreshold) start++;
  while (end > start && sampleEnergy(samples[end], opts) < opts.trimThreshold) end--;
  // keep one quiet sample on each side, so the motion starts and ends at rest
  return samples.slice(Math.max(0, start - 1), Math.min(samples.length, end + 2));
}

/** Resample a window to `points` evenly spaced samples (linear interpolation over time). */
export function resample(samples, points) {
  if (samples.length === 0) throw new Error("resample: empty window");
  if (samples.length === 1) return Array.from({ length: points }, () => ({ ...samples[0] }));
  const t0 = samples[0].t;
  const t1 = samples[samples.length - 1].t;
  const out = [];
  let j = 0;
  for (let i = 0; i < points; i++) {
    const t = t0 + ((t1 - t0) * i) / (points - 1);
    while (j < samples.length - 2 && samples[j + 1].t < t) j++;
    const a = samples[j];
    const b = samples[j + 1];
    const span = b.t - a.t;
    const f = span > 0 ? Math.min(1, Math.max(0, (t - a.t) / span)) : 0;
    const s = { t };
    for (const c of CHANNELS) s[c] = a[c] + (b[c] - a[c]) * f;
    out.push(s);
  }
  return out;
}

/**
 * Turn a raw window into the vector series that the recognizer compares.
 * Returns an array of `points` Float64Array(6) rows.
 */
export function toFeatures(samples, opts = {}) {
  const o = { ...DEFAULT_PREPROCESS, ...opts };
  const trimmed = trimQuiet(samples, o);
  const rs = resample(trimmed, o.points);
  return rs.map((s) => {
    const row = new Float64Array(6);
    row[0] = s.ax / o.accelScale;
    row[1] = s.ay / o.accelScale;
    row[2] = s.az / o.accelScale;
    row[3] = (s.gx / o.gyroScale) * o.gyroWeight;
    row[4] = (s.gy / o.gyroScale) * o.gyroWeight;
    row[5] = (s.gz / o.gyroScale) * o.gyroWeight;
    return row;
  });
}

/** Simple facts about a window, used to reject windows that are too short or too still. */
export function windowStats(samples, opts = DEFAULT_PREPROCESS) {
  if (samples.length < 2) return { durationMs: 0, peakEnergy: 0, count: samples.length };
  let peak = 0;
  for (const s of samples) peak = Math.max(peak, sampleEnergy(s, opts));
  return {
    durationMs: samples[samples.length - 1].t - samples[0].t,
    peakEnergy: peak,
    count: samples.length,
  };
}

/**
 * Gravity filter for phones that give only accelerationIncludingGravity.
 * It tracks gravity with a low-pass filter and subtracts it (a high-pass filter).
 * Returns a stateful function: (x, y, z) => [lx, ly, lz].
 */
export function createGravityFilter(alpha = 0.9) {
  let g = null;
  return (x, y, z) => {
    if (g === null) g = [x, y, z];
    else {
      g[0] = alpha * g[0] + (1 - alpha) * x;
      g[1] = alpha * g[1] + (1 - alpha) * y;
      g[2] = alpha * g[2] + (1 - alpha) * z;
    }
    return [x - g[0], y - g[1], z - g[2]];
  };
}

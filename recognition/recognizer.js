// DTW k-nearest-neighbor gesture recognizer.
//
// The interface is small, so that a different method (for example a CNN) can replace it:
//
//   const r = createRecognizer(options);
//   r.train(examples);            // examples: [{ gesture, samples }]
//   r.classify(samples);          // => { gesture, confidence, distance, scores, reason }
//
// `gesture` is null when the window is rejected. `reason` then says why.
//
// Confidence (0..1) combines two parts:
//   closeness  how near the best match is, compared to the normal spread of that gesture
//   margin     how much nearer the best gesture is than the second-best gesture

import { dtw } from "./dtw.js";
import { toFeatures, windowStats, DEFAULT_PREPROCESS } from "./preprocess.js";

export const DEFAULT_RECOGNIZER = {
  k: 3,                 // nearest examples per gesture that are averaged
  band: 0.2,            // DTW band as a fraction of the length
  minDurationMs: 120,   // shorter windows are rejected
  maxDurationMs: 4000,  // longer windows are rejected
  minPeakEnergy: 0.25,  // windows with less movement are rejected
  preprocess: DEFAULT_PREPROCESS,
};

function median(values) {
  if (values.length === 0) return NaN;
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

function meanOfSmallest(values, k) {
  const v = [...values].sort((a, b) => a - b).slice(0, Math.max(1, k));
  return v.reduce((s, x) => s + x, 0) / v.length;
}

export function createRecognizer(options = {}) {
  const opts = {
    ...DEFAULT_RECOGNIZER,
    ...options,
    preprocess: { ...DEFAULT_PREPROCESS, ...(options.preprocess || {}) },
  };
  let templates = []; // { gesture, features }
  let spread = {};    // gesture -> typical distance between examples of the same gesture

  function distancesByGesture(features, skip = null) {
    const byGesture = {};
    for (const t of templates) {
      if (t === skip) continue;
      const d = dtw(features, t.features, { band: opts.band });
      (byGesture[t.gesture] ||= []).push(d);
    }
    const scores = {};
    for (const [g, list] of Object.entries(byGesture)) scores[g] = meanOfSmallest(list, opts.k);
    return scores;
  }

  function train(examples) {
    templates = examples
      .filter((e) => e.samples && e.samples.length >= 2)
      .map((e) => ({ gesture: e.gesture, features: toFeatures(e.samples, opts.preprocess) }));
    // Spread: for each example, the distance to its nearest neighbor of the same gesture.
    const nn = {};
    for (const t of templates) {
      let best = Infinity;
      for (const u of templates) {
        if (u === t || u.gesture !== t.gesture) continue;
        best = Math.min(best, dtw(t.features, u.features, { band: opts.band }));
      }
      if (Number.isFinite(best)) (nn[t.gesture] ||= []).push(best);
    }
    spread = {};
    for (const [g, list] of Object.entries(nn)) spread[g] = median(list);
  }

  function scoreFeatures(features, skip = null) {
    const scores = distancesByGesture(features, skip);
    const ranked = Object.entries(scores).sort((a, b) => a[1] - b[1]);
    if (ranked.length === 0) {
      return { gesture: null, confidence: 0, distance: Infinity, scores, reason: "untrained" };
    }
    const [bestGesture, d1] = ranked[0];
    const d2 = ranked.length > 1 ? ranked[1][1] : Infinity;
    // A gesture with only one example has no spread. Use the mean spread of the others.
    const known = Object.values(spread).filter(Number.isFinite);
    const r = spread[bestGesture] ?? (known.length ? median(known) : d1);
    // 1 when the match is as near as a normal example; falls to 0 at twice the normal spread.
    const closeness = d1 <= r ? 1 : Math.sqrt(Math.max(0, Math.min(1, 2 - d1 / r)));
    const margin = Number.isFinite(d2) && d2 > 0 ? Math.max(0, (d2 - d1) / d2) : 1;
    // A margin of 0.5 or more (the best match is twice as near) counts as full separation.
    const separation = Math.min(1, margin / 0.5);
    const confidence = closeness * separation;
    return { gesture: bestGesture, confidence, distance: d1, scores, reason: null };
  }

  function classify(samples) {
    const stats = windowStats(samples, opts.preprocess);
    if (stats.count < 2 || stats.durationMs < opts.minDurationMs) {
      return { gesture: null, confidence: 0, distance: Infinity, scores: {}, reason: "too_short", stats };
    }
    if (stats.durationMs > opts.maxDurationMs) {
      return { gesture: null, confidence: 0, distance: Infinity, scores: {}, reason: "too_long", stats };
    }
    if (stats.peakEnergy < opts.minPeakEnergy) {
      return { gesture: null, confidence: 0, distance: Infinity, scores: {}, reason: "no_motion", stats };
    }
    const result = scoreFeatures(toFeatures(samples, opts.preprocess));
    return { ...result, stats };
  }

  /**
   * Leave-one-out self-test: classify each training example against all the others.
   * Returns { accuracy, total, correct, confusion }.
   */
  function selfTest() {
    let correct = 0;
    const confusion = {};
    for (const t of templates) {
      const res = scoreFeatures(t.features, t);
      const got = res.gesture ?? "none";
      confusion[t.gesture] ||= {};
      confusion[t.gesture][got] = (confusion[t.gesture][got] || 0) + 1;
      if (got === t.gesture) correct++;
    }
    return { accuracy: templates.length ? correct / templates.length : 0, total: templates.length, correct, confusion };
  }

  return {
    train,
    classify,
    selfTest,
    get gestures() {
      return [...new Set(templates.map((t) => t.gesture))];
    },
    get size() {
      return templates.length;
    },
    options: opts,
  };
}

// Tests for the recognition code. Run: npm test
//
// The tests read every *.json file in tests/fixtures/. Each file has the same
// format as a training export from the phone page:
//   { format: "gesture-training", examples: [{ gesture, samples }], negatives?: [...] }

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

import { dtw } from "../recognition/dtw.js";
import { resample, toFeatures, trimQuiet, createGravityFilter } from "../recognition/preprocess.js";
import { createRecognizer } from "../recognition/recognizer.js";

const fixtureDir = new URL("./fixtures/", import.meta.url);
const fixtureFiles = readdirSync(fixtureDir).filter((f) => f.endsWith(".json"));
const fixtures = fixtureFiles.map((f) => ({ file: f, data: JSON.parse(readFileSync(new URL(f, fixtureDir), "utf8")) }));

// Default threshold from the configuration file.
const recognitionConfig = JSON.parse(readFileSync(new URL("../config/recognition.json", import.meta.url), "utf8"));
const THRESHOLD = recognitionConfig.minConfidence;

function series(values) {
  return values.map((v) => [v]);
}

test("dtw: identical series have distance 0", () => {
  const a = series([0, 1, 2, 3, 2, 1, 0]);
  assert.equal(dtw(a, a), 0);
});

test("dtw: distance is symmetric", () => {
  const a = series([0, 1, 3, 1, 0, 0, 0]);
  const b = series([0, 0, 1, 2, 3, 1, 0]);
  assert.ok(Math.abs(dtw(a, b) - dtw(b, a)) < 1e-9);
});

test("dtw: a time shift costs less than a different shape", () => {
  const base = series([0, 0, 1, 3, 1, 0, 0, 0, 0, 0]);
  const shifted = series([0, 0, 0, 0, 1, 3, 1, 0, 0, 0]);
  const other = series([0, 0, -1, -3, -1, 0, 0, 0, 0, 0]);
  assert.ok(dtw(base, shifted, { band: 0.3 }) < dtw(base, other, { band: 0.3 }));
});

test("preprocess: resample gives the requested length and keeps the end points", () => {
  const s = [0, 10, 25, 40].map((t, i) => ({ t, ax: i, ay: 0, az: 0, gx: 0, gy: 0, gz: 0 }));
  const r = resample(s, 7);
  assert.equal(r.length, 7);
  assert.equal(r[0].ax, 0);
  assert.equal(r[6].ax, 3);
});

test("preprocess: trimQuiet removes still samples at both ends", () => {
  const still = { ax: 0, ay: 0, az: 0, gx: 0, gy: 0, gz: 0 };
  const move = { ax: 8, ay: 0, az: 0, gx: 0, gy: 0, gz: 200 };
  const s = [still, still, still, move, move, still, still, still].map((v, i) => ({ t: i * 16, ...v }));
  const out = trimQuiet(s);
  assert.equal(out.length, 4); // one quiet sample on each side of the two moving samples
});

test("preprocess: the gravity filter removes a constant gravity vector in any phone angle", () => {
  for (const g of [[0, 0, 9.81], [0, 9.81, 0], [6.9, 0, 6.9]]) {
    const f = createGravityFilter(0.9);
    let out;
    for (let i = 0; i < 200; i++) out = f(...g);
    for (const v of out) assert.ok(Math.abs(v) < 1e-3, `left ${v} for gravity ${g}`);
  }
});

test("preprocess: features have a fixed shape", () => {
  const ex = fixtures[0].data.examples[0];
  const f = toFeatures(ex.samples);
  assert.equal(f.length, 40);
  assert.equal(f[0].length, 6);
});

test("recognizer: rejects windows that are too short or have no motion", () => {
  const r = createRecognizer();
  r.train(fixtures[0].data.examples);
  const still = Array.from({ length: 40 }, (_, i) => ({ t: i * 16, ax: 0.01, ay: 0, az: 0, gx: 0.5, gy: 0, gz: 0 }));
  assert.equal(r.classify(still).reason, "no_motion");
  assert.equal(r.classify(still.slice(0, 3)).reason, "too_short");
});

test("recognizer: untrained recognizer returns no gesture", () => {
  const r = createRecognizer();
  r.train([]);
  const ex = fixtures[0].data.examples[0];
  const res = r.classify(ex.samples);
  assert.equal(res.gesture, null);
  assert.equal(res.reason, "untrained");
});

for (const { file, data } of fixtures) {
  const gestures = [...new Set(data.examples.map((e) => e.gesture))];

  test(`${file}: leave-one-out accuracy is at least 90%`, () => {
    const r = createRecognizer();
    r.train(data.examples);
    const st = r.selfTest();
    assert.ok(st.accuracy >= 0.9, `accuracy ${st.accuracy.toFixed(3)}, confusion ${JSON.stringify(st.confusion)}`);
  });

  test(`${file}: held-out examples pass the confidence threshold`, () => {
    // Train on the first 20 examples of each gesture and test on the rest.
    const train = [];
    const holdout = [];
    for (const g of gestures) {
      const list = data.examples.filter((e) => e.gesture === g);
      train.push(...list.slice(0, 20));
      holdout.push(...list.slice(20));
    }
    if (holdout.length === 0) return;
    const r = createRecognizer();
    r.train(train);
    let accepted = 0;
    let wrongAccepted = 0;
    for (const e of holdout) {
      const res = r.classify(e.samples);
      if (res.confidence >= THRESHOLD) {
        if (res.gesture === e.gesture) accepted++;
        else wrongAccepted++;
      }
    }
    assert.equal(wrongAccepted, 0, "a wrong gesture passed the threshold");
    assert.ok(accepted / holdout.length >= 0.8, `only ${accepted}/${holdout.length} passed the threshold`);
  });

  test(`${file}: flick_left and flick_right are never confused`, () => {
    if (!gestures.includes("flick_left") || !gestures.includes("flick_right")) return;
    const r = createRecognizer();
    r.train(data.examples);
    const st = r.selfTest();
    assert.equal(st.confusion.flick_left?.flick_right ?? 0, 0);
    assert.equal(st.confusion.flick_right?.flick_left ?? 0, 0);
  });

  test(`${file}: most random movements stay below the threshold`, () => {
    const negatives = data.negatives || [];
    if (negatives.length === 0) return;
    const r = createRecognizer();
    r.train(data.examples);
    let triggered = 0;
    for (const e of negatives) {
      const res = r.classify(e.samples);
      assert.ok(Number.isFinite(res.confidence), `confidence is ${res.confidence}`);
      if (res.gesture && res.confidence >= THRESHOLD) triggered++;
    }
    assert.ok(triggered / negatives.length <= 0.1, `${triggered}/${negatives.length} random movements passed the threshold`);
  });
}

test("synthetic.json: a custom gesture does not make the built-in gestures worse", () => {
  const data = fixtures.find((f) => f.file === "synthetic.json")?.data;
  if (!data) return;
  const builtIn = ["circle", "flick_right", "flick_left", "twist"];
  const four = createRecognizer();
  four.train(data.examples.filter((e) => builtIn.includes(e.gesture)));
  const five = createRecognizer();
  five.train(data.examples);
  assert.ok(five.gestures.includes("zigzag"), "the fixture has the custom gesture");
  const correct = (r, g) => r.selfTest().confusion[g]?.[g] ?? 0;
  for (const g of builtIn) {
    assert.ok(correct(five, g) >= correct(four, g) - 1, `${g}: ${correct(four, g)} correct with 4 gestures, ${correct(five, g)} with 5`);
  }
  assert.ok(five.selfTest().accuracy >= 0.9);
});


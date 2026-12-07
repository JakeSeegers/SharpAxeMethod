// Make synthetic gesture recordings for the recognition tests.
//
// Run:  node tools/make-fixtures.mjs
// Output: tests/fixtures/synthetic.json
//
// These recordings are not real phone data. They model a phone held like a
// TV remote (screen up, top pointing forward), sampled at about 60 Hz, with
// random speed, size, noise, and a small random tilt of the axes.
// Real recordings exported from the phone page go in tests/fixtures/ too
// (see tests/fixtures/README.md). The tests read every file there.

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Small seeded random generator (mulberry32), so the fixture file is stable.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(rand) {
  const u = Math.max(1e-9, rand());
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// Rotation matrix for a small random tilt (the phone is never held the same way twice).
function tiltMatrix(rand, maxDeg) {
  const r = (d) => (d * Math.PI) / 180;
  const ax = r((rand() * 2 - 1) * maxDeg);
  const ay = r((rand() * 2 - 1) * maxDeg);
  const az = r((rand() * 2 - 1) * maxDeg);
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(ax), Math.sin(ax), Math.cos(ay), Math.sin(ay), Math.cos(az), Math.sin(az)];
  return [
    [cy * cz, -cy * sz, sy],
    [sx * sy * cz + cx * sz, -sx * sy * sz + cx * cz, -sx * cy],
    [-cx * sy * cz + sx * sz, cx * sy * sz + sx * cz, cx * cy],
  ];
}

function apply(m, v) {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

// Each shape gets the phase p in [0, 1] and returns [accel xyz (m/s²), gyro xyz (deg/s)].
const SHAPES = {
  // Draw a circle with the top of the phone: pitch (gx) and yaw (gz) move 90° out of phase.
  circle: (p, A) => {
    const w = 2 * Math.PI * p;
    const env = Math.sin(Math.PI * p) ** 0.5;
    return [
      [-A.acc * Math.sin(w) * env, 0.2 * A.acc * Math.sin(2 * w) * env, -A.acc * Math.cos(w) * env],
      [A.gyro * Math.cos(w) * env, 0, -A.gyro * Math.sin(w) * env],
    ];
  },
  // Flick the top of the phone to the right: a fast yaw pulse, then a smaller return.
  flick_right: (p, A) => {
    const pulse = Math.sin(2 * Math.PI * p) * Math.exp(-3 * p);
    return [
      [A.acc * 1.6 * pulse, 0, 0],
      [0, 0.15 * A.gyro * pulse, -A.gyro * 1.6 * pulse],
    ];
  },
  flick_left: (p, A) => {
    const pulse = Math.sin(2 * Math.PI * p) * Math.exp(-3 * p);
    return [
      [-A.acc * 1.6 * pulse, 0, 0],
      [0, -0.15 * A.gyro * pulse, A.gyro * 1.6 * pulse],
    ];
  },
  // A custom gesture: a zigzag (yaw left-right-left-right, two full cycles).
  zigzag: (p, A) => {
    const w = 4 * Math.PI * p;
    return [
      [A.acc * Math.sin(w), 0.2 * A.acc * Math.cos(w), 0],
      [0, 0, -A.gyro * 1.2 * Math.sin(w)],
    ];
  },
  // Roll the wrist and back: rotation around the long axis of the phone (gy).
  twist: (p, A) => {
    const roll = Math.sin(2 * Math.PI * p);
    return [
      [0.1 * A.acc * roll, 0, 0.15 * A.acc * Math.abs(roll)],
      [0, A.gyro * 1.8 * roll, 0],
    ];
  },
};

// Random movement that is not a gesture: smooth noise on all axes.
function randomMotion(rand, n) {
  const out = [];
  const state = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 6; c++) state[c] = 0.85 * state[c] + 0.15 * gauss(rand) * (c < 3 ? 12 : 400);
    out.push([...state]);
  }
  return out;
}

function record(rand, values, durationMs, hz) {
  const n = values.length;
  const samples = [];
  let t = 1000 + Math.floor(rand() * 1000);
  // quiet lead-in and lead-out, like a real press of the hold area
  const lead = 4 + Math.floor(rand() * 6);
  const tail = 4 + Math.floor(rand() * 6);
  const dt = 1000 / hz;
  const quiet = () => [gauss(rand) * 0.05, gauss(rand) * 0.05, gauss(rand) * 0.05, gauss(rand) * 1, gauss(rand) * 1, gauss(rand) * 1];
  const rows = [...Array.from({ length: lead }, quiet), ...values, ...Array.from({ length: tail }, quiet)];
  for (const r of rows) {
    samples.push({
      t: Math.round(t * 10) / 10,
      ax: +r[0].toFixed(2), ay: +r[1].toFixed(2), az: +r[2].toFixed(2),
      gx: +r[3].toFixed(1), gy: +r[4].toFixed(1), gz: +r[5].toFixed(1),
    });
    t += dt * (0.9 + 0.2 * rand()); // jitter in sample timing
  }
  void n; void durationMs;
  return samples;
}

export function makeExample(rand, gesture) {
  const hz = 50 + rand() * 20;
  if (gesture === "random") {
    const durationMs = 400 + rand() * 900;
    const n = Math.round((durationMs / 1000) * hz);
    return record(rand, randomMotion(rand, n), durationMs, hz);
  }
  const durationMs = gesture === "circle" || gesture === "zigzag" ? 700 + rand() * 600 : 250 + rand() * 250;
  const n = Math.max(8, Math.round((durationMs / 1000) * hz));
  const A = { acc: 6 + rand() * 6, gyro: 200 + rand() * 200 };
  const m = tiltMatrix(rand, 15);
  const values = [];
  for (let i = 0; i < n; i++) {
    // uneven speed: the user speeds up and slows down inside one gesture
    const lin = i / (n - 1);
    const p = Math.min(1, Math.max(0, lin + 0.06 * Math.sin(2 * Math.PI * lin) * (rand() * 2 - 1)));
    const [acc, gyro] = SHAPES[gesture](p, A);
    const a = apply(m, acc).map((v) => v + gauss(rand) * 0.4);
    const g = apply(m, gyro).map((v) => v + gauss(rand) * 8);
    values.push([...a, ...g]);
  }
  return record(rand, values, durationMs, hz);
}

export function makeFixtures(seed = 42, perGesture = 25, randomCount = 30) {
  const rand = rng(seed);
  const examples = [];
  for (const g of Object.keys(SHAPES)) {
    for (let i = 0; i < perGesture; i++) examples.push({ gesture: g, samples: makeExample(rand, g) });
  }
  const negatives = [];
  for (let i = 0; i < randomCount; i++) negatives.push({ gesture: "random", samples: makeExample(rand, "random") });
  return {
    format: "gesture-training",
    version: 1,
    source: "synthetic (tools/make-fixtures.mjs, seed " + seed + ")",
    examples,
    negatives,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = new URL("../tests/fixtures/synthetic.json", import.meta.url);
  writeFileSync(out, JSON.stringify(makeFixtures()));
  console.log("Wrote", fileURLToPath(out));
}

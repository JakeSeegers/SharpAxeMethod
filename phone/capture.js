// Motion capture on the phone (DeviceMotionEvent).
//
// Each sample: { t, ax, ay, az, gx, gy, gz }
//   a* = linear acceleration WITHOUT gravity (m/s²), phone axes
//   g* = rotation rate (deg/s), phone axes: gx = beta (x), gy = gamma (y), gz = alpha (z)
// Phone axes move with the phone, so the angle of the wrist does not change the data.
//
// Capture code knows nothing about recognition or the relay.

import { createGravityFilter } from "../recognition/preprocess.js";

/**
 * Ask for motion permission. On iOS this MUST run directly in a tap handler,
 * before any other await. Returns "granted", "denied" or "unsupported".
 */
export async function requestMotionPermission() {
  if (typeof DeviceMotionEvent === "undefined") return "unsupported";
  if (typeof DeviceMotionEvent.requestPermission === "function") {
    try {
      return (await DeviceMotionEvent.requestPermission()) === "granted" ? "granted" : "denied";
    } catch {
      return "denied";
    }
  }
  return "granted";
}

export function createCapture({ onRate } = {}) {
  let running = false;
  let recording = null; // array of samples while the hold area is pressed
  let maxSamples = 600;
  let gravityFilter = null;
  const info = { usesGravityFilter: false, hasGyro: null, rateHz: 0, reportedIntervalMs: null };
  let count = 0;
  let rateTimer = null;

  function onMotion(e) {
    let ax, ay, az;
    const lin = e.acceleration;
    if (lin && lin.x !== null && lin.x !== undefined) {
      ax = lin.x; ay = lin.y; az = lin.z;
      info.usesGravityFilter = false;
    } else if (e.accelerationIncludingGravity && e.accelerationIncludingGravity.x !== null) {
      // Some phones give only acceleration with gravity. Remove gravity with a filter.
      gravityFilter ||= createGravityFilter(0.9);
      const g = e.accelerationIncludingGravity;
      [ax, ay, az] = gravityFilter(g.x, g.y, g.z);
      info.usesGravityFilter = true;
    } else return;
    const r = e.rotationRate;
    const hasGyro = !!r && r.alpha !== null && r.alpha !== undefined;
    info.hasGyro = hasGyro;
    if (e.interval) info.reportedIntervalMs = e.interval;
    count++;
    if (recording && recording.length < maxSamples) {
      recording.push({
        t: e.timeStamp || performance.now(),
        ax: +ax.toFixed(3), ay: +ay.toFixed(3), az: +az.toFixed(3),
        gx: hasGyro ? +r.beta.toFixed(2) : 0,
        gy: hasGyro ? +r.gamma.toFixed(2) : 0,
        gz: hasGyro ? +r.alpha.toFixed(2) : 0,
      });
    }
  }

  return {
    info,
    get running() {
      return running;
    },
    start() {
      if (running) return;
      running = true;
      window.addEventListener("devicemotion", onMotion);
      // Measure the rate that the phone actually delivers, once per second.
      rateTimer = setInterval(() => {
        info.rateHz = count;
        count = 0;
        onRate?.(info);
      }, 1000);
    },
    stop() {
      running = false;
      window.removeEventListener("devicemotion", onMotion);
      clearInterval(rateTimer);
      recording = null;
    },
    /** Start a new gesture window. maxMs limits the length. */
    begin(maxMs = 5000) {
      maxSamples = Math.max(50, Math.ceil((maxMs / 1000) * Math.max(info.rateHz, 60) * 1.5));
      recording = [];
    },
    /** End the window and return its samples. */
    end() {
      const out = recording || [];
      recording = null;
      return out;
    },
  };
}

// keepScreenAwake moved to shared/wake.js (the display page uses it too).
export { keepScreenAwake } from "../shared/wake.js";

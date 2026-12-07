// Phone page: capture -> recognition -> relay.
// Each part is in its own module, so that one can be replaced without the others.

import { createCapture, requestMotionPermission, keepScreenAwake } from "./capture.js";
import { feedback, unlockAudio, vibrationSupported } from "./feedback.js";
import { createRecognizer } from "../recognition/recognizer.js";
import { connectRelay, isValidRoom, GESTURE_NAMES, relayKind } from "../shared/relay.js";
import * as store from "../shared/store.js";
import { $, el, toast, setPill, choose, download, pickFile } from "../shared/ui.js";
import { mountCloudPanel } from "../shared/cloud-ui.js";

const LABELS = { circle: "Circle", flick_right: "Flick right", flick_left: "Flick left", twist: "Twist" };
const params = new URLSearchParams(location.search);

// ---------- configuration and saved data ----------

const defaults = await fetch("../config/recognition.json").then((r) => r.json());

function getSettings() {
  return { minConfidence: defaults.minConfidence, cooldownMs: defaults.cooldownMs, ...(store.load("settings") || {}) };
}

function getTraining() {
  const t = store.load("training");
  return t && Array.isArray(t.examples) ? t : { format: "gesture-training", version: 1, examples: [] };
}

function saveTraining(t) {
  if (!store.save("training", t)) toast("The browser storage is full. Export your examples, then delete some.", "error", 8000);
  retrain();
  cloudUi.refresh();
}

const recognizer = createRecognizer({ ...defaults.recognizer, preprocess: defaults.preprocess });
function retrain() {
  recognizer.train(getTraining().examples);
  $("#selfTestOut").hidden = true; // an old self-test result is no longer true
  renderTraining();
}

// ---------- state ----------

const capture = createCapture({ onRate: renderSensorInfo });
let relay = null;
let wake = null;
let mode = "use"; // "use" | "train"
let trainGesture = GESTURE_NAMES[0];
let cooldownUntil = 0;
let pressed = false;

// ---------- connection ----------

const relayPill = $("#relayPill");
const peerPill = $("#peerPill");

function onRelayStatus(status, detail) {
  const kind = relayKind() === "local" ? " (local test)" : "";
  if (status === "connected") setPill(relayPill, "ok", "Relay connected" + kind);
  else if (status === "connecting") setPill(relayPill, "warn", "Connecting…");
  else if (status === "error") setPill(relayPill, "error", "Relay error");
  else setPill(relayPill, "idle", "Not connected");
  if (status === "error" && detail) toast("Relay: " + detail, "error", 6000);
}

function onPeers(roles) {
  const n = roles.filter((r) => r === "display").length;
  setPill(peerPill, n ? "ok" : "warn", n ? "Display connected" : "Display: not found");
}

async function connect(room) {
  relay?.close();
  setPill(peerPill, "warn", "Display: waiting…");
  relay = await connectRelay({ room, role: "phone", onStatus: onRelayStatus, onPeers });
}

// ---------- start / end ----------

$("#roomInput").value = params.get("room") || store.getSetting("lastRoom", "");

$("#startBtn").addEventListener("click", async () => {
  unlockAudio(); // must run in the tap
  const perm = await requestMotionPermission(); // iOS: must be the first await in the tap
  const room = $("#roomInput").value.trim();
  if (!isValidRoom(room)) return toast("Type the room code from the display page (8 or more letters and digits).", "warn");
  if (perm === "unsupported") toast("This browser gives no motion data. Only the test buttons work.", "warn", 6000);
  else if (perm === "denied") return toast("Motion permission was refused. On iOS, close the tab, open the page again, and select Allow.", "error", 8000);
  store.setSetting("lastRoom", room);
  if (perm === "granted") capture.start();
  wake = keepScreenAwake(renderSensorInfo);
  $("#joinPanel").hidden = true;
  $("#mainPanel").hidden = false;
  if (params.get("room") !== room) history.replaceState(null, "", "?room=" + encodeURIComponent(room) + (params.has("debug") ? "&debug=1" : ""));
  try {
    await connect(room);
  } catch (e) {
    toast("Could not connect: " + e.message, "error", 6000);
  }
});

$("#endBtn").addEventListener("click", async () => {
  // Save to the cloud at the end of the session (only if the cloud is unlocked).
  if (cloudUi.cloud.unlocked) await cloudUi.saveAll();
  else toast("Session ended. Your data is in this browser. Unlock the cloud to back it up.", "info", 5000);
  capture.stop();
  wake?.release();
  relay?.close();
  relay = null;
  $("#mainPanel").hidden = true;
  $("#joinPanel").hidden = false;
  renderSensorInfo();
});

// ---------- sensor info ----------

let wakeState = null;
function renderSensorInfo(arg) {
  if (typeof arg === "boolean" || arg === null) wakeState = arg;
  const i = capture.info;
  const parts = [];
  if (!capture.running) parts.push("Sensors: not started");
  else {
    parts.push(`Sample rate: ${i.rateHz} Hz` + (i.reportedIntervalMs ? ` (phone reports ${Math.round(1000 / i.reportedIntervalMs)} Hz)` : ""));
    if (i.hasGyro === false) parts.push("no gyroscope data");
    if (i.usesGravityFilter) parts.push("gravity removed by filter");
  }
  parts.push(wakeState === true ? "screen stays on" : wakeState === false ? "screen can turn off" : "");
  parts.push(vibrationSupported ? "vibration" : "flash + sound");
  $("#sensorInfo").textContent = parts.filter(Boolean).join(" · ");
}

// ---------- mode tabs and gesture buttons ----------

function setMode(m) {
  mode = m;
  $("#tabUse").setAttribute("aria-selected", m === "use");
  $("#tabTrain").setAttribute("aria-selected", m === "train");
  $("#trainBar").hidden = m !== "train";
  $("#holdArea").classList.toggle("training", m === "train");
  $("#holdLabel").textContent = m === "train" ? `Hold to record: ${LABELS[trainGesture]}` : "Hold to gesture";
}
$("#tabUse").addEventListener("click", () => setMode("use"));
$("#tabTrain").addEventListener("click", () => setMode("train"));

const gestureButtons = {};
for (const g of GESTURE_NAMES) {
  const count = el("span", { class: "count" }, "0");
  const b = el("button", { "aria-pressed": g === trainGesture, onclick: () => {
    trainGesture = g;
    for (const [k, btn] of Object.entries(gestureButtons)) btn.setAttribute("aria-pressed", k === g);
    setMode("train");
  } }, LABELS[g], count);
  gestureButtons[g] = b;
  b._count = count;
  $("#gestureButtons").append(b);
}
$("#targetCount").textContent = defaults.training.targetPerGesture;

function renderTraining() {
  const ex = getTraining().examples;
  const target = defaults.training.targetPerGesture;
  const counts = Object.fromEntries(GESTURE_NAMES.map((g) => [g, ex.filter((e) => e.gesture === g).length]));
  for (const g of GESTURE_NAMES) {
    gestureButtons[g]._count.textContent = `${counts[g]}/${target}`;
    gestureButtons[g]._count.classList.toggle("done", counts[g] >= target);
  }
  const at = store.updatedAt("training");
  $("#trainingSummary").textContent =
    `${ex.length} examples: ` + GESTURE_NAMES.map((g) => `${LABELS[g]} ${counts[g]}`).join(", ") +
    (at ? `. Last change: ${new Date(at).toLocaleString()}.` : ".");
}

// ---------- the hold area ----------

const hold = $("#holdArea");

function pressStart(ev) {
  ev.preventDefault();
  if (pressed) return;
  if (!capture.running) {
    toast("No motion data. Select Start first (or use the test buttons).", "warn");
    return;
  }
  pressed = true;
  hold.setPointerCapture?.(ev.pointerId);
  hold.classList.add("active");
  capture.begin(defaults.recognizer.maxDurationMs + 1000);
  feedback("start");
}

function pressEnd(ev) {
  ev?.preventDefault();
  if (!pressed) return;
  pressed = false;
  hold.classList.remove("active");
  const samples = capture.end();
  if (mode === "train") recordExample(samples);
  else recognize(samples);
}

hold.addEventListener("pointerdown", pressStart);
hold.addEventListener("pointerup", pressEnd);
hold.addEventListener("pointercancel", pressEnd);
hold.addEventListener("lostpointercapture", pressEnd);
hold.addEventListener("contextmenu", (e) => e.preventDefault());

function showResult(html) {
  $("#lastResult").innerHTML = html;
}

const REASONS = {
  too_short: "too short",
  too_long: "too long",
  no_motion: "not enough movement",
  untrained: "no training examples yet (open Train)",
};

async function recognize(samples) {
  const now = Date.now();
  if (now < cooldownUntil) {
    showResult("Ignored (cooldown).");
    return;
  }
  const settings = getSettings();
  const res = recognizer.classify(samples);
  const pct = Math.round(res.confidence * 100);
  if (!res.gesture || res.confidence < settings.minConfidence) {
    feedback("reject");
    const why = res.reason ? REASONS[res.reason] || res.reason : `best match ${LABELS[res.gesture] || res.gesture} at ${pct}% (below ${Math.round(settings.minConfidence * 100)}%)`;
    showResult(`No gesture: ${why}.`);
    return;
  }
  cooldownUntil = now + settings.cooldownMs;
  hold.classList.add("cooldown");
  setTimeout(() => hold.classList.remove("cooldown"), settings.cooldownMs);
  await sendGesture(res.gesture, res.confidence);
}

async function sendGesture(gesture, confidence) {
  const event = { gesture, confidence: +confidence.toFixed(3), time: Date.now(), source: "phone" };
  const ok = relay ? await relay.send(event) : false;
  feedback(ok ? "ok" : "reject");
  showResult(`<strong>${LABELS[gesture] || gesture}</strong> · ${Math.round(confidence * 100)}%` + (ok ? "" : "<br><span class='small'>Not sent: no relay connection.</span>"));
}

function recordExample(samples) {
  const res = recognizer.classify(samples); // only to use the same rejection rules
  if (res.reason === "too_short" || res.reason === "no_motion" || res.reason === "too_long") {
    feedback("reject");
    showResult(`Example not saved: ${REASONS[res.reason]}.`);
    return;
  }
  const t = getTraining();
  const t0 = samples[0].t;
  t.examples.push({ gesture: trainGesture, time: new Date().toISOString(), samples: samples.map((s) => ({ ...s, t: +(s.t - t0).toFixed(1) })) });
  saveTraining(t);
  feedback("ok");
  const n = t.examples.filter((e) => e.gesture === trainGesture).length;
  showResult(`Saved example ${n} of <strong>${LABELS[trainGesture]}</strong>.`);
}

// ---------- training data tools ----------

$("#deleteLastBtn").addEventListener("click", () => {
  const t = getTraining();
  if (!t.examples.length) return toast("There are no examples.", "info");
  const last = t.examples.pop();
  saveTraining(t);
  toast(`Deleted the last example (${LABELS[last.gesture] || last.gesture}).`, "ok");
});

$("#selfTestBtn").addEventListener("click", () => {
  const st = recognizer.selfTest();
  const out = $("#selfTestOut");
  out.hidden = false;
  if (!st.total) {
    out.textContent = "No examples yet.";
    return;
  }
  const lines = [`Each example compared to all the others: ${st.correct}/${st.total} correct (${Math.round(st.accuracy * 100)}%).`];
  for (const [g, row] of Object.entries(st.confusion)) {
    const wrong = Object.entries(row).filter(([k]) => k !== g).map(([k, v]) => `${v}× as ${LABELS[k] || k}`);
    if (wrong.length) lines.push(`${LABELS[g] || g}: ${wrong.join(", ")}`);
  }
  if (lines.length === 1) lines.push("No mistakes.");
  out.textContent = lines.join("\n");
});

$("#exportBtn").addEventListener("click", () => {
  const t = getTraining();
  download(`gesture-training-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(t), "application/json");
});

$("#importBtn").addEventListener("click", async () => {
  const f = await pickFile(".json,application/json");
  if (!f) return;
  let data;
  try {
    data = JSON.parse(f.text);
    if (!Array.isArray(data.examples)) throw new Error("no examples list");
    data.examples = data.examples.filter((e) => typeof e.gesture === "string" && Array.isArray(e.samples) && e.samples.length > 1);
  } catch (e) {
    return toast("This file is not a training export: " + e.message, "error", 6000);
  }
  const have = getTraining().examples.length;
  let how = "replace";
  if (have) {
    how = await choose({
      title: "Import training examples",
      message: `The file has ${data.examples.length} examples. This browser has ${have}.`,
      choices: [{ label: "Add to my examples", value: "add" }, { label: "Replace my examples", value: "replace", primary: true }],
    });
    if (!how) return;
  }
  const t = getTraining();
  t.examples = how === "add" ? [...t.examples, ...data.examples] : data.examples;
  saveTraining(t);
  toast(`Imported ${data.examples.length} examples.`, "ok");
});

$("#clearBtn").addEventListener("click", async () => {
  const ok = await choose({
    title: "Clear all examples?",
    message: "This deletes every training example in this browser. A cloud copy and exported files stay.",
    choices: [{ label: "Clear all", value: true }],
  });
  if (!ok) return;
  saveTraining({ format: "gesture-training", version: 1, examples: [] });
  toast("All examples cleared.", "ok");
});

// ---------- settings ----------

function renderSettings() {
  const s = getSettings();
  $("#thresholdInput").value = s.minConfidence;
  $("#thresholdValue").textContent = Math.round(s.minConfidence * 100) + "%";
  $("#cooldownInput").value = s.cooldownMs;
}
$("#thresholdInput").addEventListener("input", (e) => {
  store.save("settings", { ...getSettings(), minConfidence: Number(e.target.value) });
  renderSettings();
  cloudUi.refresh();
});
$("#cooldownInput").addEventListener("change", (e) => {
  const v = Math.max(0, Math.min(5000, Number(e.target.value) || 0));
  store.save("settings", { ...getSettings(), cooldownMs: v });
  renderSettings();
  cloudUi.refresh();
});
$("#resetSettingsBtn").addEventListener("click", () => {
  store.save("settings", { minConfidence: defaults.minConfidence, cooldownMs: defaults.cooldownMs });
  renderSettings();
  cloudUi.refresh();
});

// ---------- cloud save ----------

const cloudUi = mountCloudPanel($("#cloudPanel"), [
  {
    key: "training",
    file: "training.json",
    label: "Training examples",
    serialize: (d) => JSON.stringify(d),
    deserialize: (t) => JSON.parse(t),
    onLoaded: () => retrain(),
  },
  {
    key: "settings",
    file: "settings.json",
    label: "Recognition settings",
    serialize: (d) => JSON.stringify(d),
    deserialize: (t) => JSON.parse(t),
    onLoaded: () => renderSettings(),
  },
]);

// ---------- test buttons (?debug=1) ----------

if (params.has("debug")) {
  $("#debugPanel").hidden = false;
  for (const g of GESTURE_NAMES) {
    $("#debugButtons").append(el("button", { onclick: () => sendGesture(g, 0.99) }, LABELS[g]));
  }
}

// ---------- first render ----------

retrain();
renderSettings();
renderSensorInfo();
setMode("use");

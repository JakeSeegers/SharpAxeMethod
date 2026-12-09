// Phone page: capture -> recognition -> relay.
// Each part is in its own module, so that one can be replaced without the others.

import { createCapture, requestMotionPermission, keepScreenAwake } from "./capture.js";
import { feedback, unlockAudio, vibrationSupported } from "./feedback.js";
import { createRecognizer } from "../recognition/recognizer.js";
import { connectRelay, isValidRoom, DEFAULT_GESTURES, relayKind } from "../shared/relay.js";
import { makeEventId } from "../shared/delivery.js";
import { gestureId, labelFromId } from "../shared/names.js";
import * as store from "../shared/store.js";
import { $, el, toast, setPill, choose, askText, download, pickFile } from "../shared/ui.js";
import { mountCloudPanel } from "../shared/cloud-ui.js";
import { statusText } from "../shared/relay-status.js";
import { openActionEditor } from "../display/action-editor.js";
import { renderShelf } from "../shared/shelf-view.js";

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

/**
 * The gesture list: the training data keeps it ("gestures"), so that export,
 * import and cloud save move it with the examples. A gesture that has examples
 * but is not in the list (for example from an older file) is added.
 */
function getGestures(t = getTraining()) {
  const list = Array.isArray(t.gestures) && t.gestures.length ? [...t.gestures] : DEFAULT_GESTURES.map((g) => ({ ...g }));
  for (const e of t.examples) if (!list.some((g) => g.id === e.gesture)) list.push({ id: e.gesture, label: labelFromId(e.gesture) });
  return list;
}

function label(id) {
  return getGestures().find((g) => g.id === id)?.label || labelFromId(id);
}

function saveTraining(t) {
  if (!store.save("training", t)) toast("The browser storage is full. Export your examples, then delete some.", "error", 8000);
  retrain();
  sendPhoneInfo(); // a new or renamed gesture shows in Sharp Axe at once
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
let mode = "use"; // "use" | "train" | "shelf"
let trainGesture = getGestures()[0]?.id ?? null;
const recent = {}; // gesture id -> last results of new examples (true = recognized as itself)
let cooldownUntil = 0;
let pressed = false;

// ---------- connection ----------

const relayPill = $("#relayPill");
const peerPill = $("#peerPill");

let warnedSlow = false;
function onRelayStatus(status, detail) {
  const t = statusText(status, detail, relayKind());
  setPill(relayPill, t.state, t.text);
  relayPill.title = t.title || "";
  if (status === "connected") warnedSlow = false;
  if (t.warn && !warnedSlow) {
    warnedSlow = true;
    toast(t.warn, "error", 10000);
  }
}
relayPill.addEventListener("click", () => relay?.reconnect());

// ---------- Sharp Axe on the computer: what each gesture does ----------

let receivers = []; // names of the connected parts: "Sharp Axe", "Display page", "Zotero extension"
const infos = new Map(); // name -> { name, commands, zotero, phone, actions? }

/** Tell the computer this phone's gesture names, so new gestures show in the list at once. */
function sendPhoneInfo() {
  relay?.sendInfo({ name: "Phone", commands: getGestures().map((g) => ({ gesture: g.id, label: g.label, action: "" })) });
}

function onPeers(roles, peers = []) {
  const list = peers.length ? peers.filter((p) => p.role === "display") : roles.filter((r) => r === "display").map(() => ({ name: "" }));
  // A receiver with no name runs an old version (from before names were sent).
  const before = receivers;
  receivers = list.map((p) => p.name || "a receiver with an old version (reload it)");
  for (const name of [...infos.keys()]) if (!receivers.includes(name)) infos.delete(name);
  if (receivers.some((r) => !before.includes(r))) sendPhoneInfo();
  if (mode === "shelf" && receivers.includes("Zotero extension") !== before.includes("Zotero extension")) askShelf();
  if (homeHere() && !before.includes("Sharp Axe")) relay?.sendApp({ type: "now_get" });
  if (!homeHere()) now = null;
  renderNow();
  setPill(peerPill, receivers.length ? "ok" : "warn", receivers.length ? `Connected to ${receivers.join(", ")}` : "Receiver: not found");
  renderReceiver();
}

function onInfo(info) {
  if (info.name === "Phone") return; // another phone
  infos.set(info.name, info);
  renderReceiver();
}

/** The part that keeps the one list: Sharp Axe, or the display page without it. */
const listKeeper = () => infos.get("Sharp Axe") || infos.get("Display page") || null;

/** The phone's own commands (gesture -> command), from the one list. */
const phoneCommands = () => listKeeper()?.phone || {};

function renderReceiver() {
  const list = $("#receiverList");
  const help = $("#receiverHelp");
  list.replaceChildren();
  if (!relay) {
    $("#receiverTitle").textContent = "What your gestures do";
    help.textContent = "";
    return;
  }
  if (!receivers.length) {
    $("#receiverTitle").textContent = "Sharp Axe not found";
    help.innerHTML = 'Open <b>Sharp Axe</b> on your computer. If the phone is not paired, select <b>✋ Gestures</b> there and scan the QR code. <a href="../gestures/">How gestures work</a>';
    return;
  }
  $("#receiverTitle").textContent = "What your gestures do";
  const home = infos.get("Sharp Axe");
  const display = infos.get("Display page");
  const zotero = infos.get("Zotero extension");
  const keeper = listKeeper();
  // One row per gesture: the one list first, then the display page's profile action.
  const text = new Map();
  for (const c of [...(zotero && !keeper ? zotero.commands : []), ...(display?.commands || []).map((c) => ({ ...c, action: c.action && home ? `Display page: ${c.action}` : c.action })), ...(home?.commands || [])]) {
    if (c.action || !text.has(c.gesture)) text.set(c.gesture, { label: c.label, action: c.action });
  }
  const mine = getGestures();
  const ids = [...new Set([...mine.map((g) => g.id), ...text.keys()])];
  const editable = !!keeper?.actions;
  for (const g of ids) {
    const t = text.get(g);
    const li = el("li", { class: t?.action ? "" : "none" },
      el("span", { class: "g" }, mine.find((x) => x.id === g)?.label || t?.label || labelFromId(g)),
      el("span", { class: "a" }, t?.action || "nothing"),
      editable ? el("button", { class: "quiet small edit", onclick: () => editGesture(g) }, "Edit") : "");
    list.append(li);
  }
  const untrained = ids.filter((g) => text.get(g)?.action && !mine.some((x) => x.id === g));
  help.textContent = !keeper && !zotero ? "Waiting for the gesture list…"
    : !editable ? "To change what a gesture does, open Sharp Axe on your computer."
    : untrained.length ? `Not on this phone yet: ${untrained.map((g) => text.get(g).label).join(", ")}. Add and train them in the Train tab.` : "";
}

/** Change what a gesture does, for the whole system. Sharp Axe on the computer saves it. */
async function editGesture(g) {
  const keeper = listKeeper();
  if (!keeper?.actions) return toast("Open Sharp Axe on your computer to change gestures.", "warn");
  const r = await openActionEditor({ title: label(g), action: keeper.actions[g] ?? null, moduleActions: {} });
  if (!r) return;
  const sent = await relay?.sendApp({ type: "map_set", gesture: g, action: r.action });
  toast(sent ? "Saved. Sharp Axe updates the list." : "Not saved: no connection. Try again.", sent ? "ok" : "error");
}

// Results of the last gesture: a receiver says what it did ("Saved to Zotero: …").
const results = new Map(); // event id -> [result]
let lastSent = null; // { id, head, delivery }

function onResult(r) {
  const list = results.get(r.id) || [];
  list.push(r);
  results.set(r.id, list);
  if (results.size > 30) results.delete(results.keys().next().value);
  if (lastSent?.id === r.id) {
    renderLastSent();
    if (r.ok === false) feedback("reject");
  }
}

function renderLastSent() {
  if (!lastSent) return;
  const outcome = (results.get(lastSent.id) || [])
    .map((r) => `<span class="outcome ${r.ok ? "ok" : "bad"}">${escapeHtml((r.name ? r.name + ": " : "") + r.text)}</span>`)
    .join("");
  showResult(`${lastSent.head}<br><span class='small'>${lastSent.delivery}</span>${outcome}`);
}

async function connect(room) {
  relay?.close();
  setPill(peerPill, "warn", "Receiver: waiting…");
  relay = await connectRelay({ room, role: "phone", name: "Phone", onStatus: onRelayStatus, onPeers, onInfo, onResult, onApp });
  sendPhoneInfo();
  renderReceiver();
}

// ---------- start / end ----------

$("#roomInput").value = params.get("room") || store.getSetting("lastRoom", "");

// A session stays active after a reload (until End session), so the page
// connects again by itself. Where motion permission needs a tap (iOS), the
// page shows a Resume button.
async function startSession({ tap }) {
  if (tap) unlockAudio(); // must run in the tap
  const perm = await requestMotionPermission(); // iOS: must be the first await in the tap
  if (!tap && perm === "denied") return false; // the caller shows the Resume button
  const room = $("#roomInput").value.trim();
  if (!isValidRoom(room)) return toast("Type the room code from the display page (8 or more letters and digits).", "warn");
  if (perm === "unsupported") toast("This browser gives no motion data. Only the test buttons work.", "warn", 6000);
  else if (perm === "denied") return toast("Motion permission was refused. On iOS, close the tab, open the page again, and select Allow.", "error", 8000);
  store.setSetting("lastRoom", room);
  store.setSetting("activeSession", room);
  if (perm === "granted") capture.start();
  wake?.release();
  wake = keepScreenAwake(renderSensorInfo);
  $("#joinPanel").hidden = true;
  $("#mainPanel").hidden = false;
  if (params.get("room") !== room) history.replaceState(null, "", "?room=" + encodeURIComponent(room) + (params.has("debug") ? "&debug=1" : ""));
  try {
    await connect(room);
  } catch (e) {
    toast("Could not connect: " + e.message, "error", 6000);
  }
  return true;
}

$("#startBtn").addEventListener("click", () => startSession({ tap: true }));

async function resumeSession() {
  const active = store.getSetting("activeSession", "");
  const urlRoom = params.get("room");
  if (!isValidRoom(active) || (urlRoom && urlRoom !== active)) return;
  $("#roomInput").value = active;
  const started = await startSession({ tap: false });
  if (!started) {
    $("#startBtn").textContent = "Resume session";
    toast("Select Resume session to continue.", "info", 5000);
  }
}

$("#endBtn").addEventListener("click", async () => {
  // Save to the cloud at the end of the session (only if the cloud is unlocked).
  if (cloudUi.cloud.unlocked) await cloudUi.saveAll();
  else toast("Session ended. Your data is in this browser. Unlock the cloud to back it up.", "info", 5000);
  store.setSetting("activeSession", "");
  $("#startBtn").textContent = "Start";
  capture.stop();
  wake?.release();
  relay?.close();
  relay = null;
  receivers = [];
  infos.clear();
  now = null;
  renderReceiver();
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
  $("#tabShelf").setAttribute("aria-selected", m === "shelf");
  $("#trainBar").hidden = m !== "train";
  $("#receiverPanel").hidden = m !== "use";
  renderNow();
  $("#shelfPanel").hidden = m !== "shelf";
  if (m === "shelf") askShelf();
  $("#holdArea").classList.toggle("training", m === "train");
  $("#holdArea").classList.toggle("small", m === "shelf"); // the shelf comes first; gestures still work
  $("#holdLabel").textContent = m === "train" ? (trainGesture ? `Hold to record: ${label(trainGesture)}` : "Add a gesture first") : "Hold to gesture";
}
$("#tabUse").addEventListener("click", () => setMode("use"));
$("#tabTrain").addEventListener("click", () => setMode("train"));
$("#tabShelf").addEventListener("click", () => setMode("shelf"));

// ---------- the bookshelf (kept by the Zotero extension on the computer) ----------

let shelfQuery = "";
let shelfWait = 0;
const zoteroHere = () => receivers.includes("Zotero extension");

function askShelf() {
  showShelf(store.getSetting("shelfCache", null));
  if (!relay) return;
  if (!zoteroHere()) return;
  $("#shelfNote").textContent = "Loading…";
  relay.sendApp({ type: "shelf_get", query: shelfQuery });
  clearTimeout(shelfWait);
  shelfWait = setTimeout(() => {
    if ($("#shelfNote").textContent === "Loading…") $("#shelfNote").textContent = "No answer from the Zotero extension. Update it to version 0.17 or later, then select Refresh.";
  }, 8000);
}

function showShelf(data) {
  const note = $("#shelfNote");
  if (!zoteroHere()) {
    note.textContent = data
      ? `The Zotero extension is not connected. This is the copy from ${new Date(data.at || 0).toLocaleString()}. Open Chrome on your computer to update it.`
      : "The Zotero extension is not connected. Open Chrome on your computer (with the extension) to see your bookshelf.";
  } else note.textContent = data?.query ? `Search: ${data.query}` : "";
  if (!data) return $("#shelfBox").replaceChildren();
  renderShelf($("#shelfBox"), data, {
    open: (url) => window.open(url, "_blank", "noopener"),
    openThere: zoteroHere() ? (url) => shelfAction(url, "open_computer") : null,
    action: shelfAction,
    task: (title, url, opts = {}) => sendToHome({ type: "task_add", text: opts.plainTask ? title : `Read: ${title}`, url, plain: true }),
    summarize: data.ai ? summarize : null,
  });
}

function shelfAction(url, op) {
  if (!relay || !zoteroHere()) return toast("The Zotero extension is not connected.", "warn");
  relay.sendApp({ type: "shelf_action", url, op, query: shelfQuery });
  if (op === "open_computer") toast("Opened on your computer.", "ok");
  if (op === "save_zotero") toast("Saving to Zotero on your computer…", "info", 6000);
}

// ---------- "Now": the current Sharp Axe task and the focus timer ----------

let now = null; // { task, open, timer: { running, left, total } }
let nowAt = 0;
const homeHere = () => receivers.includes("Sharp Axe");

function renderNow() {
  const show = mode === "use" && !!relay;
  $("#nowPanel").hidden = !show || !homeHere();
  $("#nowAbsent").hidden = !show || homeHere();
  if ($("#nowPanel").hidden) return;
  if (!now) {
    $("#nowTask").textContent = "Loading…";
    return;
  }
  $("#nowTask").textContent = now.task ? now.task.text : "No open task. Add one below.";
  $("#nowMore").textContent = now.open > 1 ? `${now.open - 1} more after this one` : "";
  $("#nowComplete").disabled = !now.task;
  $("#nowNext").disabled = now.open < 2;
  $("#nowSteps").hidden = !now.ai || !now.task;
  $("#smartAddBtn").hidden = !now.ai;
  renderNowTimer();
}

function renderNowTimer() {
  if (!now) return;
  const t = now.timer;
  const left = t.running ? Math.max(0, t.left - (Date.now() - nowAt) / 1000) : t.left;
  const s = Math.ceil(left);
  $("#nowTimer").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  $("#nowTimer").classList.toggle("running", t.running);
  $("#nowTimerBtn").textContent = t.running ? "Pause timer" : t.left > 0 && t.left < t.total ? "Resume timer" : "Start timer";
}
setInterval(() => now?.timer.running && !$("#nowPanel").hidden && renderNowTimer(), 1000);

function sendToHome(message) {
  if (!relay || !homeHere()) {
    toast("Open Sharp Axe on your computer first.", "warn");
    return false;
  }
  relay.sendApp(message);
  return true;
}

$("#nowComplete").addEventListener("click", () => sendToHome({ type: "do", command: "complete_task" }));
$("#nowNext").addEventListener("click", () => sendToHome({ type: "do", command: "next_task" }));
$("#nowTimerBtn").addEventListener("click", () => sendToHome({ type: "do", command: "timer_toggle" }));
$("#addTaskForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = $("#addTaskInput").value.trim();
  if (!text) return;
  if (sendToHome({ type: "task_add", text })) $("#addTaskInput").value = "";
});

// ---------- Claude (through the Zotero extension, which keeps the key) ----------

const aiWaiting = new Map(); // request id -> resolve

/** Ask the extension for a summary of a page. */
function summarize(url, title) {
  if (!relay || !zoteroHere()) return Promise.resolve({ ok: false, error: "The Zotero extension is not connected." });
  const id = makeEventId();
  return new Promise((resolve) => {
    aiWaiting.set(id, resolve);
    setTimeout(() => aiWaiting.delete(id) && resolve({ ok: false, error: "no answer in 90 seconds" }), 90000);
    relay.sendApp({ type: "ai", kind: "summary", id, input: { url, title } });
  });
}

$("#nowSteps").addEventListener("click", () => {
  if (sendToHome({ type: "do", command: "break_down" })) toast("Asking Claude for steps…", "info");
});
$("#smartAddBtn").addEventListener("click", () => {
  const text = $("#addTaskInput").value.trim();
  if (!text) return toast("Write the to-do first, then select ✨.", "warn");
  if (sendToHome({ type: "task_add", text, smart: true })) {
    $("#addTaskInput").value = "";
    toast("Claude is reading the to-do…", "info");
  }
});

function onApp(m) {
  if (m.type === "ai_result") {
    aiWaiting.get(m.id)?.(m);
    aiWaiting.delete(m.id);
  } else if (m.type === "now") {
    now = m;
    nowAt = Date.now();
    renderNow();
  } else if (m.type === "done") {
    toast(m.text, m.ok ? "ok" : "warn");
  } else if (m.type === "timer_done") {
    feedback("alarm");
    toast(m.text, "ok", 10000);
    showResult(`<strong>⏰ ${escapeHtml(m.text)}</strong>`);
  } else if (m.type === "shelf") {
    if (m.message) toast(m.message, m.ok === false ? "warn" : "ok", 6000);
    const data = { ...m, at: Date.now() };
    delete data.type;
    delete data.message;
    delete data.ok;
    if (!data.query) store.setSetting("shelfCache", data); // keep the plain shelf, not a search
    if ((data.query || "") !== shelfQuery) return; // an old answer
    showShelf(data);
    if (m.message) $("#shelfNote").textContent = m.message;
  }
}

let shelfTimer = 0;
$("#shelfSearch").addEventListener("input", (e) => {
  clearTimeout(shelfTimer);
  shelfTimer = setTimeout(() => { shelfQuery = e.target.value.trim(); askShelf(); }, 400);
});
$("#shelfRefresh").addEventListener("click", askShelf);

$("#targetCount").textContent = defaults.training.targetPerGesture;

function selectGesture(id) {
  trainGesture = id;
  renderTraining();
  setMode("train");
}

function renderTraining() {
  const t = getTraining();
  const gestures = getGestures(t);
  if (!gestures.some((g) => g.id === trainGesture)) trainGesture = gestures[0]?.id ?? null;
  const target = defaults.training.targetPerGesture;
  const counts = Object.fromEntries(gestures.map((g) => [g.id, t.examples.filter((e) => e.gesture === g.id).length]));
  $("#gestureButtons").replaceChildren(
    ...gestures.map((g) =>
      el("button", { "aria-pressed": g.id === trainGesture, onclick: () => selectGesture(g.id) },
        g.label, el("span", { class: "count" + (counts[g.id] >= target ? " done" : "") }, `${counts[g.id]}/${target}`)))
  );
  $("#gestureTools").hidden = !trainGesture;
  // Warning: new examples of this gesture are often recognized as another gesture.
  const r = recent[trainGesture] || [];
  const confused = r.filter((x) => x !== true);
  if (r.length >= 5 && confused.length / r.length >= 0.3) {
    const other = mostCommon(confused);
    $("#similarWarn").textContent = `${label(trainGesture)} is often recognized as ${label(other)} (${confused.length} of the last ${r.length} examples). Make the two movements more different, or record more examples of both.`;
    $("#similarWarn").hidden = false;
  } else $("#similarWarn").hidden = true;
  const at = store.updatedAt("training");
  $("#trainingSummary").textContent =
    `${t.examples.length} examples: ` + gestures.map((g) => `${g.label} ${counts[g.id]}`).join(", ") +
    (at ? `. Last change: ${new Date(at).toLocaleString()}.` : ".");
  if (mode === "train") $("#holdLabel").textContent = trainGesture ? `Hold to record: ${label(trainGesture)}` : "Add a gesture first";
  renderDebugButtons();
  renderReceiver();
}

function mostCommon(list) {
  const n = {};
  for (const x of list) n[x] = (n[x] || 0) + 1;
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0][0];
}

$("#addGestureBtn").addEventListener("click", async () => {
  const name = await askText({ title: "Add gesture", message: "Name of the new gesture:", placeholder: "For example Zigzag", ok: "Add" });
  if (!name || !name.trim()) return;
  const id = gestureId(name);
  if (!id) return toast("Use letters or digits in the name.", "warn");
  const t = getTraining();
  const gestures = getGestures(t);
  if (gestures.some((g) => g.id === id)) return toast(`A gesture with the id "${id}" already exists.`, "warn");
  t.gestures = [...gestures, { id, label: name.trim().slice(0, 40) }];
  trainGesture = id;
  saveTraining(t);
  setMode("train");
  toast(`Added "${name.trim()}". Record ${defaults.training.targetPerGesture} examples. Then give it an action on the display page.`, "ok", 6000);
});

$("#renameGestureBtn").addEventListener("click", async () => {
  if (!trainGesture) return;
  const name = await askText({ title: "Rename gesture", message: "New name:", value: label(trainGesture), ok: "Rename" });
  if (!name || !name.trim()) return;
  const t = getTraining();
  t.gestures = getGestures(t).map((g) => (g.id === trainGesture ? { ...g, label: name.trim().slice(0, 40) } : g));
  saveTraining(t);
  toast("Renamed. The id stays the same, so the display page keeps its action.", "ok", 5000);
});

$("#deleteGestureBtn").addEventListener("click", async () => {
  if (!trainGesture) return;
  const t = getTraining();
  const n = t.examples.filter((e) => e.gesture === trainGesture).length;
  const ok = await choose({
    title: `Delete "${label(trainGesture)}"?`,
    message: `This deletes the gesture and its ${n} examples from this phone.`,
    choices: [{ label: "Delete", value: true }],
  });
  if (!ok) return;
  t.gestures = getGestures(t).filter((g) => g.id !== trainGesture);
  t.examples = t.examples.filter((e) => e.gesture !== trainGesture);
  delete recent[trainGesture];
  trainGesture = t.gestures[0]?.id ?? null;
  saveTraining(t);
});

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
    const why = res.reason ? REASONS[res.reason] || res.reason : `best match ${label(res.gesture)} at ${pct}% (below ${Math.round(settings.minConfidence * 100)}%)`;
    showResult(`No gesture: ${why}.`);
    return;
  }
  cooldownUntil = now + settings.cooldownMs;
  hold.classList.add("cooldown");
  setTimeout(() => hold.classList.remove("cooldown"), settings.cooldownMs);
  await sendGesture(res.gesture, res.confidence);
}

const NOT_DELIVERED = {
  not_connected: "no relay connection",
  no_confirmation: "the display did not confirm it",
  queue_full: "too many gestures waited",
  closed: "the session ended",
};

async function sendGesture(gesture, confidence) {
  const id = makeEventId();
  const event = { id, gesture, confidence: +confidence.toFixed(3), time: Date.now(), source: "phone", label: label(gesture) };
  const head = `<strong>${escapeHtml(label(gesture))}</strong> · ${Math.round(confidence * 100)}%`;
  if (phoneCommands()[gesture] === "open_shelf") {
    // A command for the phone itself: nothing to send.
    feedback("ok");
    lastSent = null;
    setMode("shelf");
    return showResult(head + "<br><span class='small'>Phone: opened the bookshelf.</span>");
  }
  if (!relay) {
    feedback("reject");
    return showResult(head + "<br><span class='small'>Not sent: no relay connection.</span>");
  }
  lastSent = { id, head, delivery: relay.status === "connected" ? "Sending…" : "Waiting for the connection…" };
  renderLastSent();
  const r = await relay.send(event);
  if (lastSent?.id !== id) return; // a newer gesture is shown
  if (r.delivered) {
    feedback("ok");
    lastSent.delivery = `Delivered${r.tries > 1 ? ` (after ${r.tries} tries)` : ""}.`;
  } else {
    feedback("reject");
    lastSent.delivery = `Not delivered: ${NOT_DELIVERED[r.reason] || r.reason}.`;
  }
  renderLastSent();
}

function recordExample(samples) {
  if (!trainGesture) return toast("Add a gesture first.", "warn");
  // Classify before saving: the same rejection rules, and a check for similar gestures.
  const res = recognizer.classify(samples);
  if (res.reason === "too_short" || res.reason === "no_motion" || res.reason === "too_long") {
    feedback("reject");
    showResult(`Example not saved: ${REASONS[res.reason]}.`);
    return;
  }
  const t = getTraining();
  if (!Array.isArray(t.gestures)) t.gestures = getGestures(t);
  const have = t.examples.filter((e) => e.gesture === trainGesture).length;
  let note = "";
  if (have >= 5 && res.gesture) {
    const ok = res.gesture === trainGesture;
    (recent[trainGesture] ||= []).push(ok ? true : res.gesture);
    if (recent[trainGesture].length > 10) recent[trainGesture].shift();
    if (!ok) note = `<br><span class="small">This example looked more like ${escapeHtml(label(res.gesture))}.</span>`;
  }
  const t0 = samples[0].t;
  t.examples.push({ gesture: trainGesture, time: new Date().toISOString(), samples: samples.map((s) => ({ ...s, t: +(s.t - t0).toFixed(1) })) });
  saveTraining(t);
  feedback("ok");
  const n = t.examples.filter((e) => e.gesture === trainGesture).length;
  showResult(`Saved example ${n} of <strong>${escapeHtml(label(trainGesture))}</strong>.` + note);
}

// ---------- training data tools ----------

$("#deleteLastBtn").addEventListener("click", () => {
  const t = getTraining();
  if (!t.examples.length) return toast("There are no examples.", "info");
  const last = t.examples.pop();
  saveTraining(t);
  toast(`Deleted the last example (${label(last.gesture)}).`, "ok");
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
    const wrong = Object.entries(row).filter(([k]) => k !== g).map(([k, v]) => `${v}× as ${label(k)}`);
    if (wrong.length) lines.push(`${label(g)}: ${wrong.join(", ")}`);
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
  const mine = getGestures(t);
  const theirs = getGestures({ gestures: data.gestures, examples: data.examples });
  t.examples = how === "add" ? [...t.examples, ...data.examples] : data.examples;
  t.gestures = how === "add" ? [...mine, ...theirs.filter((g) => !mine.some((m) => m.id === g.id))] : theirs;
  saveTraining(t);
  toast(`Imported ${data.examples.length} examples.`, "ok");
});

$("#clearBtn").addEventListener("click", async () => {
  const ok = await choose({
    title: "Clear all examples?",
    message: "This deletes every training example in this browser. Your gesture list stays. A cloud copy and exported files stay.",
    choices: [{ label: "Clear all", value: true }],
  });
  if (!ok) return;
  saveTraining({ format: "gesture-training", version: 1, gestures: getGestures(), examples: [] });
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

function renderDebugButtons() {
  if (!params.has("debug")) return;
  $("#debugPanel").hidden = false;
  $("#debugButtons").replaceChildren(...getGestures().map((g) => el("button", { onclick: () => sendGesture(g.id, 0.99) }, g.label)));
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// ---------- first render ----------

retrain();
renderSettings();
renderSensorInfo();
setMode("use");
resumeSession();

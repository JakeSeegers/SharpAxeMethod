// Display page: pairing, gesture events -> profile -> action, undo, log, cloud save.
//
// All input goes through one function, handleGesture(event). The phone page is
// the first source. A watch or a webcam can be added later: it only has to send
// the same event ({ gesture, confidence, time, source }) through the relay,
// or call handleGesture() directly from inside this page.

import qrcode from "../vendor/qrcode.mjs";
import { connectRelay, makeRoomCode, relayKind } from "../shared/relay.js";
import * as store from "../shared/store.js";
import { $, el, toast, setPill, download, pickFile } from "../shared/ui.js";
import { mountCloudPanel } from "../shared/cloud-ui.js";
import { getLog, addEntry, markUndone, clearLog, logToCsv, csvToLog } from "./log.js";

const MODULES = {
  panels: () => import("./actions/panels.js"),
  flashcards: () => import("./actions/flashcards.js"),
  timer: () => import("./actions/timer.js"),
};
const GESTURE_LABELS = { circle: "Circle", flick_right: "Flick right", flick_left: "Flick left", twist: "Twist" };
const label = (g) => GESTURE_LABELS[g] || g;

// ---------- profiles ----------

const repoProfiles = await fetch("../config/profiles.json").then((r) => r.json());

function validateProfiles(p) {
  if (!p || !Array.isArray(p.profiles) || !p.profiles.length) throw new Error("The file needs a non-empty \"profiles\" list.");
  for (const pr of p.profiles) {
    if (!pr.id || !pr.label) throw new Error("Each profile needs an id and a label.");
    if (!MODULES[pr.module]) throw new Error(`Profile "${pr.id}": unknown module "${pr.module}". Use one of: ${Object.keys(MODULES).join(", ")}.`);
    if (typeof pr.gestures !== "object") throw new Error(`Profile "${pr.id}" needs a "gestures" map.`);
  }
  return p;
}

function getProfiles() {
  try {
    return validateProfiles(store.load("profiles") || repoProfiles);
  } catch {
    return repoProfiles;
  }
}

let profile = null;
let mod = null;
let undoStack = [];

async function activateProfile(id) {
  const all = getProfiles().profiles;
  profile = all.find((p) => p.id === id) || all[0];
  store.setSetting("activeProfile", profile.id);
  mod?.destroy?.();
  undoStack = [];
  const stage = $("#stage");
  stage.replaceChildren();
  const m = await MODULES[profile.module]();
  mod = await m.create(stage, { toast, alarm, onDataChange: () => cloudUi.refresh() });
  mod.run = (action, source) => runAction(action, source);
  renderProfilePicker();
  renderMapping();
}

function renderProfilePicker() {
  $("#profileSelect").replaceChildren(
    ...getProfiles().profiles.map((p) => el("option", { value: p.id, selected: p.id === profile?.id }, p.label))
  );
}
$("#profileSelect").addEventListener("change", (e) => activateProfile(e.target.value));

function actionLabel(name) {
  if (name === "undo") return "Undo";
  return mod?.actions[name]?.label || name;
}

function renderMapping() {
  const KEY_NAMES = { " ": "Space", ArrowRight: "→", ArrowLeft: "←", ArrowUp: "↑", ArrowDown: "↓", Backspace: "⌫" };
  const keysFor = (a) => Object.entries(profile.keys || {}).filter(([, v]) => v === a).map(([k]) => KEY_NAMES[k] || k);
  const rows = Object.entries(profile.gestures).map(([g, a]) =>
    el("tr", {}, el("td", {}, label(g)), el("td", {}, actionLabel(a), " ", ...keysFor(a).map((k) => el("kbd", {}, k))))
  );
  $("#mapping").replaceChildren(el("table", { class: "mapping-table" }, el("tbody", {}, rows)));
}

// ---------- actions and undo ----------

/**
 * Do one action of the active profile.
 * action: a name ("next") or an object ({ type: "select", index: 2 }).
 * Returns true if something happened.
 */
function runAction(action, source, logId = null) {
  const name = typeof action === "string" ? action : action.type;
  const def = mod?.actions[name];
  if (name === "undo" || def?.undo) return undo();
  if (!def?.run) return false;
  undoStack.push({ state: mod.getState(), logId, name });
  if (undoStack.length > 100) undoStack.shift();
  def.run(action);
  mod.render();
  return true;
}

function undo() {
  const last = undoStack.pop();
  if (!last) {
    toast("Nothing to undo.", "info", 1500);
    return false;
  }
  mod.setState(last.state);
  if (last.logId) {
    markUndone(last.logId);
    renderLog();
    cloudUi.refresh();
  }
  return true;
}

$("#undoBtn").addEventListener("click", () => undo());

// Keyboard: the keys of the active profile. Typing in a field is not affected.
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest?.("input, textarea, select, [contenteditable]")) return;
  if (e.key === " " && e.target.closest?.("button")) return; // Space on a button clicks it
  const action = profile?.keys?.[e.key];
  if (!action) return;
  e.preventDefault();
  runAction(action, "keyboard");
});

// ---------- gesture events ----------

let overlayTimer = null;
function showOverlay(text, conf, none = false) {
  const o = $("#overlay");
  o.className = "overlay" + (none ? " none" : "");
  o.replaceChildren(text, conf !== null ? el("span", { class: "conf" }, Math.round(conf * 100) + "%") : "");
  o.hidden = false;
  clearTimeout(overlayTimer);
  overlayTimer = setTimeout(() => (o.hidden = true), 1000);
}

export function handleGesture(event) {
  if (!profile || !mod) return;
  const action = profile.gestures[event.gesture] || "";
  const logId = addEntry({ ...event, profile: profile.id, action });
  if (!action) {
    showOverlay(`${label(event.gesture)}: no action in ${profile.label}`, event.confidence, true);
  } else {
    showOverlay(`${label(event.gesture)} → ${actionLabel(action)}`, event.confidence);
    runAction(action, event.source, logId);
  }
  renderLog();
  cloudUi.refresh();
}
window.handleGesture = handleGesture; // for future in-page sources and for tests

// ---------- log ----------

function renderLog() {
  const log = getLog();
  $("#logSummary").textContent = `${log.length} gesture events. ${log.filter((e) => e.undone).length} undone.`;
  $("#logList").replaceChildren(
    ...log.slice(-30).reverse().map((e) =>
      el("li", { class: e.undone ? "undone" : "" },
        `${new Date(e.time).toLocaleTimeString()} ${label(e.gesture)} ${Math.round(e.confidence * 100)}% → ${e.action || "none"} (${e.profile})`)
    )
  );
}
$("#logCsvBtn").addEventListener("click", () => download(`gesture-log-${new Date().toISOString().slice(0, 10)}.csv`, logToCsv(), "text/csv"));
$("#logClearBtn").addEventListener("click", () => {
  if (!confirm("Clear the gesture log in this browser? Download it first if you want to keep it.")) return;
  clearLog();
  renderLog();
  cloudUi.refresh();
});

// ---------- profiles file ----------

$("#profilesImportBtn").addEventListener("click", async () => {
  const f = await pickFile(".json,application/json");
  if (!f) return;
  try {
    const p = validateProfiles(JSON.parse(f.text));
    store.save("profiles", p);
    await activateProfile(profile?.id);
    cloudUi.refresh();
    toast(`Loaded ${p.profiles.length} profiles.`, "ok");
  } catch (e) {
    toast("Profiles not loaded: " + e.message, "error", 7000);
  }
});
$("#profilesExportBtn").addEventListener("click", () => download("profiles.json", JSON.stringify(getProfiles(), null, 2), "application/json"));
$("#profilesResetBtn").addEventListener("click", async () => {
  store.save("profiles", repoProfiles);
  await activateProfile(profile?.id);
  cloudUi.refresh();
  toast("Using config/profiles.json from the repository.", "ok");
});

// ---------- alarm (timer) ----------

function alarm() {
  showOverlay("Time is up", null, true);
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.35, 0.7].forEach((t) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 660;
      g.gain.setValueAtTime(0.2, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.3);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t);
      o.stop(ctx.currentTime + t + 0.3);
    });
  } catch {
    /* no sound */
  }
}

// ---------- pairing and relay ----------

let relay = null;
let room = null;

function phoneUrl() {
  return new URL("../phone/?room=" + encodeURIComponent(room), location.href).href;
}

function renderQr() {
  const qr = qrcode(0, "M");
  qr.addData(phoneUrl());
  qr.make();
  $("#qr").innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  $("#roomCode").textContent = room;
}

function onRelayStatus(status, detail) {
  const kind = relayKind() === "local" ? " (local test)" : "";
  if (status === "connected") setPill($("#relayPill"), "ok", "Relay connected" + kind);
  else if (status === "connecting") setPill($("#relayPill"), "warn", "Relay connecting…");
  else if (status === "error") setPill($("#relayPill"), "error", "Relay error");
  else setPill($("#relayPill"), "idle", "Relay closed");
  if (status === "error" && detail) toast("Relay: " + detail, "error", 6000);
}

function onPeers(roles) {
  const n = roles.filter((r) => r === "phone").length;
  setPill($("#phonePill"), n ? "ok" : "warn", n ? "Phone connected" : "Phone: not connected");
  // Hide the QR code when a phone is connected; a button shows it again.
  $("#pairBox").hidden = n > 0;
  $("#togglePairBtn").hidden = n === 0;
}

$("#togglePairBtn").addEventListener("click", () => {
  $("#pairBox").hidden = !$("#pairBox").hidden;
});

async function openRoom() {
  relay?.close();
  room = makeRoomCode();
  renderQr();
  setPill($("#phonePill"), "warn", "Phone: not connected");
  try {
    relay = await connectRelay({ room, role: "display", onGesture: handleGesture, onStatus: onRelayStatus, onPeers });
  } catch (e) {
    toast("Could not connect the relay: " + e.message, "error", 7000);
  }
}

$("#newRoomBtn").addEventListener("click", openRoom);
$("#copyLinkBtn").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(phoneUrl());
    toast("Phone link copied.", "ok");
  } catch {
    toast(phoneUrl(), "info", 8000);
  }
});

// ---------- cloud save ----------

const cloudUi = mountCloudPanel($("#cloudPanel"), [
  {
    key: "log",
    file: "log.csv",
    label: "Gesture log",
    serialize: (d) => logToCsv(d),
    deserialize: (t) => csvToLog(t),
    onLoaded: () => renderLog(),
  },
  {
    key: "profiles",
    file: "profiles.json",
    label: "Action profiles",
    serialize: (d) => JSON.stringify(d, null, 2),
    deserialize: (t) => validateProfiles(JSON.parse(t)),
    onLoaded: () => activateProfile(profile?.id),
  },
  {
    key: "decks",
    file: "decks.json",
    label: "Flashcard decks",
    serialize: (d) => JSON.stringify(d),
    deserialize: (t) => JSON.parse(t),
    onLoaded: () => mod?.reload?.(),
  },
]);

$("#endBtn").addEventListener("click", async () => {
  if (cloudUi.cloud.unlocked) await cloudUi.saveAll();
  else toast("Your data is in this browser. Unlock the cloud to back it up.", "info", 5000);
});

// ---------- start ----------

if (!store.load("profiles")) store.save("profiles", repoProfiles, store.DEFAULT_TIME);
await activateProfile(store.getSetting("activeProfile", "panels"));
renderLog();
openRoom();

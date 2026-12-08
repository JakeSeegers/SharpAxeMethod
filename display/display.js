// Display page: pairing, gesture events -> profile -> action, undo, log, cloud save.
//
// All input goes through one function, handleGesture(event). The phone page is
// the first source. A watch or a webcam can be added later: it only has to send
// the same event ({ gesture, confidence, time, source }) through the relay,
// or call handleGesture() directly from inside this page.

import qrcode from "../vendor/qrcode.mjs";
import { connectRelay, makeRoomCode, relayKind, isValidRoom, DEFAULT_GESTURES } from "../shared/relay.js";
import { keepScreenAwake } from "../shared/wake.js";
import { statusText } from "../shared/relay-status.js";
import * as store from "../shared/store.js";
import { $, el, toast, setPill, download, pickFile, choose, askText } from "../shared/ui.js";
import { mountCloudPanel } from "../shared/cloud-ui.js";
import { getLog, addEntry, markUndone, clearLog, logToCsv, csvToLog } from "./log.js";
import { createRunner } from "./action-runner.js";
import { openActionEditor, keyName } from "./action-editor.js";
import { describeAction, labelFromId, gestureId, normalizeAction } from "./custom-actions.js";
import { NAMES, STORAGE_KEY, knownGestures, rememberGesture, gestureLabel, getActions, setAction, whereRuns, zoteroCommands, phoneCommands, rememberPhoneGestures } from "../shared/gesture-map.js";
import { linkZotero } from "../shared/zotero-link.js";

const MODULES = {
  panels: () => import("./actions/panels.js"),
  flashcards: () => import("./actions/flashcards.js"),
  timer: () => import("./actions/timer.js"),
  custom: () => import("./actions/custom.js"),
};
const MODULE_LABELS = { panels: "Panels", flashcards: "Flashcards", timer: "Timer", custom: "Custom (no built-in screen)" };

// ---------- gesture names and the one gesture list ----------
// Names come from the phone (custom gestures), the built-in list, or the id.
// The one list (shared/gesture-map.js) is for the whole system and every profile.
// A gesture with no entry there uses the action of the active profile.

const label = gestureLabel;

/** What a gesture does now: its entry in the one list, or else the action of the active profile. */
function gestureAction(g) {
  return getActions()[g] ?? profile?.gestures[g];
}

// ---------- profiles ----------

const repoProfiles = await fetch("../config/profiles.json").then((r) => r.json());

function validateProfiles(p) {
  if (!p || !Array.isArray(p.profiles) || !p.profiles.length) throw new Error("The file needs a non-empty \"profiles\" list.");
  const ids = new Set();
  for (const pr of p.profiles) {
    if (!pr.id || !pr.label) throw new Error("Each profile needs an id and a label.");
    if (ids.has(pr.id)) throw new Error(`Two profiles have the id "${pr.id}".`);
    ids.add(pr.id);
    if (!MODULES[pr.module]) throw new Error(`Profile "${pr.id}": unknown module "${pr.module}". Use one of: ${Object.keys(MODULES).join(", ")}.`);
    if (!pr.gestures || typeof pr.gestures !== "object" || Array.isArray(pr.gestures)) throw new Error(`Profile "${pr.id}" needs a "gestures" map.`);
    if (pr.keys !== undefined && (typeof pr.keys !== "object" || Array.isArray(pr.keys))) throw new Error(`Profile "${pr.id}": "keys" must be a map.`);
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

function saveProfiles(p) {
  store.save("profiles", validateProfiles(p));
  cloudUi.refresh();
}

/** Change the active profile with a function, save, and show the result. */
function updateProfile(fn) {
  const all = structuredClone(getProfiles());
  const pr = all.profiles.find((x) => x.id === profile.id);
  fn(pr);
  saveProfiles(all);
  profile = pr;
  renderMapping();
  mod?.render?.();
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
  mod = await m.create(stage, {
    toast,
    alarm,
    onDataChange: () => cloudUi.refresh(),
    profile: () => profile,
    label,
    describe: (a) => describeAction(a, mod?.actions || {}),
    runGesture: (g) => runAction(gestureAction(g), "mouse", null, { gesture: g, label: label(g), source: "mouse" }),
  });
  mod.run = (action, source) => runAction(action, source);
  renderProfilePicker();
  renderMapping();
}

async function switchProfile(to) {
  const list = getProfiles().profiles;
  const i = list.findIndex((p) => p.id === profile.id);
  let target = to;
  if (to === "next") target = list[(i + 1) % list.length].id;
  else if (to === "previous") target = list[(i - 1 + list.length) % list.length].id;
  if (!list.some((p) => p.id === target)) return toast(`There is no profile "${to}".`, "warn");
  await activateProfile(target);
  showOverlay(`Profile: ${profile.label}`, null);
}

function renderProfilePicker() {
  $("#profileSelect").replaceChildren(
    ...getProfiles().profiles.map((p) => el("option", { value: p.id, selected: p.id === profile?.id }, p.label))
  );
}
$("#profileSelect").addEventListener("change", (e) => activateProfile(e.target.value));

// Profile management

function uniqueId(base, list) {
  let id = gestureId(base) || "profile";
  let n = 2;
  while (list.some((p) => p.id === id)) id = `${gestureId(base) || "profile"}_${n++}`;
  return id;
}

$("#newProfileBtn").addEventListener("click", async () => {
  const module = await choose({
    title: "New profile",
    message: "What kind of profile? A custom profile has no built-in screen. Use general actions (messages, counters, webhooks, …) in it.",
    choices: Object.entries(MODULE_LABELS).map(([value, lbl]) => ({ label: lbl, value, primary: value === "custom" })),
  });
  if (!module) return;
  const name = await askText({ title: "New profile", message: "Name of the new profile:", value: module === "custom" ? "My profile" : MODULE_LABELS[module] });
  if (!name) return;
  const all = structuredClone(getProfiles());
  const id = uniqueId(name, all.profiles);
  all.profiles.push({ id, label: name.trim(), module, gestures: {}, keys: {} });
  saveProfiles(all);
  await activateProfile(id);
  toast(`Profile "${name}" made. Select Edit next to a gesture to give it an action.`, "ok", 5000);
});

$("#duplicateProfileBtn").addEventListener("click", async () => {
  const name = await askText({ title: "Duplicate profile", message: "Name of the copy:", value: profile.label + " (copy)" });
  if (!name) return;
  const all = structuredClone(getProfiles());
  const copy = { ...structuredClone(profile), id: uniqueId(name, all.profiles), label: name.trim() };
  all.profiles.push(copy);
  saveProfiles(all);
  await activateProfile(copy.id);
});

$("#renameProfileBtn").addEventListener("click", async () => {
  const name = await askText({ title: "Rename profile", message: "New name of the profile:", value: profile.label });
  if (!name) return;
  updateProfile((p) => (p.label = name.trim()));
  renderProfilePicker();
});

$("#deleteProfileBtn").addEventListener("click", async () => {
  const all = structuredClone(getProfiles());
  if (all.profiles.length < 2) return toast("You cannot delete the last profile.", "warn");
  const ok = await choose({ title: `Delete "${profile.label}"?`, message: "The profile and its gesture map are deleted.", choices: [{ label: "Delete", value: true }] });
  if (!ok) return;
  all.profiles = all.profiles.filter((p) => p.id !== profile.id);
  saveProfiles(all);
  await activateProfile(all.profiles[0].id);
});

// ---------- the mapping table ----------

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function renderMapping() {
  const keys = profile.keys || {};
  const keysFor = (a) => (a ? Object.entries(keys).filter(([, v]) => same(v, a)).map(([k]) => keyName(k)) : []);
  // Gestures of this profile first, then other gestures that the page knows.
  const ids = [...new Set([...Object.keys(profile.gestures), ...Object.keys(knownGestures())])];
  const rows = ids.map((g) => {
    const a = gestureAction(g);
    const everywhere = g in getActions();
    return el("tr", { class: a ? "" : "unmapped" },
      el("td", {}, label(g)),
      el("td", {}, a ? describeAction(a, mod?.actions || {}) : el("span", { class: "muted" }, "no action"),
        everywhere ? el("span", { class: "muted" }, " (all profiles)") : "", " ", ...keysFor(a).map((k) => el("kbd", {}, k))),
      el("td", {}, el("button", { class: "quiet small", onclick: () => editGesture(g) }, "Edit")));
  });
  // Keys that have an action that no gesture has.
  const gestureActions = Object.values(profile.gestures);
  const keyOnly = Object.entries(keys).filter(([, a]) => !gestureActions.some((x) => same(x, a)));
  for (const [k, a] of keyOnly) {
    rows.push(el("tr", {},
      el("td", {}, el("kbd", {}, keyName(k))),
      el("td", {}, describeAction(a, mod?.actions || {})),
      el("td", {}, el("button", { class: "quiet small", onclick: () => editKey(k) }, "Edit"))));
  }
  $("#mapping").replaceChildren(el("table", { class: "mapping-table" }, el("tbody", {}, rows)));
  announce();
}

async function editGesture(g) {
  const inList = g in getActions();
  const own = profile.gestures[g] ?? null;
  const oldKey = !inList && own ? Object.keys(profile.keys || {}).find((k) => same(profile.keys[k], own)) ?? null : null;
  const r = await openActionEditor({ title: `${label(g)} (${g})`, action: gestureAction(g) ?? null, key: inList ? undefined : oldKey, moduleActions: mod?.actions || {} });
  if (!r) return;
  // The one list (all profiles): a gesture that is in it, and Sharp Axe / Zotero actions (they are not profile actions).
  // "Remove action" takes it out of the list: the profile's own action then works again.
  const where = whereRuns(r.action, mod?.actions || {});
  if (inList || where === "zotero" || where === "home") {
    setAction(g, r.action);
    renderMapping();
    return;
  }
  updateProfile((p) => {
    p.keys ||= {};
    if (oldKey) delete p.keys[oldKey];
    if (r.action === null) delete p.gestures[g];
    else {
      p.gestures[g] = r.action;
      if (r.key) p.keys[r.key] = r.action;
    }
  });
}

async function editKey(k) {
  const r = await openActionEditor({ title: `Key ${keyName(k)}`, action: profile.keys[k], key: k, moduleActions: mod?.actions || {} });
  if (!r) return;
  updateProfile((p) => {
    delete p.keys[k];
    if (r.action !== null && r.key) p.keys[r.key] = r.action;
  });
}

$("#addKeyBtn").addEventListener("click", async () => {
  const r = await openActionEditor({ title: "New keyboard key", action: null, key: null, moduleActions: mod?.actions || {} });
  if (!r || r.action === null) return;
  if (!r.key) return toast("Press a key in the key field first.", "warn");
  updateProfile((p) => {
    p.keys ||= {};
    p.keys[r.key] = r.action;
  });
});

// ---------- counters and secrets ----------

const getCounters = () => store.load("counters", {});
function setCounters(c) {
  store.save("counters", c);
  renderCounters();
  cloudUi.refresh();
}
function renderCounters() {
  const c = getCounters();
  const entries = Object.entries(c);
  $("#counters").hidden = entries.length === 0;
  $("#counters").replaceChildren(
    ...entries.map(([name, v]) => el("span", { class: "counter" }, el("span", { class: "small muted" }, name), el("strong", {}, String(v)))),
    entries.length ? el("button", { class: "quiet small", onclick: () => {
      if (confirm("Delete all counters?")) setCounters({});
    } }, "Clear") : null
  );
}

const getSecrets = () => store.load("secrets", {});
function renderSecrets() {
  const s = getSecrets();
  $("#secretList").replaceChildren(
    ...Object.keys(s).map((name) => el("li", { class: "row" },
      el("code", {}, `{{secret.${name}}}`),
      el("button", { class: "quiet small", onclick: async () => {
        const v = await askText({ title: "Change secret", message: `New value for ${name}:`, secret: true });
        if (v === null) return;
        store.save("secrets", { ...getSecrets(), [name]: v });
        renderSecrets();
      } }, "Change"),
      el("button", { class: "quiet small", onclick: () => {
        const next = { ...getSecrets() };
        delete next[name];
        store.save("secrets", next);
        renderSecrets();
      } }, "Delete")))
  );
}
$("#addSecretBtn").addEventListener("click", async () => {
  const name = gestureId((await askText({ title: "Add secret", message: "Name of the secret (letters, digits, _):", placeholder: "For example ifttt_key" })) || "");
  if (!name) return;
  const value = await askText({ title: "Add secret", message: `Value for ${name}:`, secret: true });
  if (value === null) return;
  store.save("secrets", { ...getSecrets(), [name]: value });
  renderSecrets();
});

// ---------- actions and undo ----------

const runner = createRunner({
  module: () => mod,
  profile: () => profile,
  switchProfile,
  relay: () => relay,
  counters: getCounters,
  setCounters,
  secrets: getSecrets,
  message: showMessage,
  toast,
  undo: () => undo(),
});

/** Do one action (any profile form). logId links it to a log entry for undo. */
async function runAction(action, source, logId = null, event = null) {
  if (action === null || action === undefined) return;
  const restore = await runner.run(action, event || { source });
  if (restore) {
    undoStack.push({ restore, logId });
    if (undoStack.length > 100) undoStack.shift();
  }
}

function undo() {
  const last = undoStack.pop();
  if (!last) {
    toast("Nothing to undo.", "info", 1500);
    return false;
  }
  last.restore();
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
  if (document.querySelector("dialog[open]")) return;
  if (e.target.closest?.("input, textarea, select, [contenteditable]")) return;
  if (e.key === " " && e.target.closest?.("button")) return; // Space on a button clicks it
  const action = profile?.keys?.[e.key];
  if (action === undefined) return;
  e.preventDefault();
  runAction(action, "keyboard", null, { source: "keyboard", gesture: "", label: keyName(e.key) });
});

// ---------- gesture events ----------

let overlayTimer = null;
function showOverlay(text, conf, none = false) {
  const o = $("#overlay");
  o.className = "overlay" + (none ? " none" : "");
  o.replaceChildren(text, conf !== null && conf !== undefined ? el("span", { class: "conf" }, Math.round(conf * 100) + "%") : "");
  o.hidden = false;
  clearTimeout(overlayTimer);
  overlayTimer = setTimeout(() => (o.hidden = true), 1000);
}

let messageTimer = null;
function showMessage(text, seconds = 3) {
  const m = $("#message");
  m.textContent = text;
  m.hidden = false;
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => (m.hidden = true), Math.min(600, Math.max(0.5, seconds)) * 1000);
}
$("#message").addEventListener("click", () => ($("#message").hidden = true));

export function handleGesture(event) {
  if (!profile || !mod) return;
  if (rememberGesture(event.gesture, event.label)) renderMapping();
  const ev = { ...event, label: label(event.gesture) };
  const action = gestureAction(event.gesture);
  const text = action ? describeAction(action, mod.actions) : "";
  const logId = addEntry({ ...event, profile: profile.id, action: text });
  const where = whereRuns(action, mod.actions);
  const inList = event.gesture in getActions();
  // Tell the phone what happened (it shows this under "Delivered").
  const tell = (ok, t) => event.id && relay?.sendResult({ id: event.id, ok, name: DISPLAY_NAME, text: t });
  if (!action) {
    showOverlay(`${ev.label}: no action. Choose one in Sharp Axe: Gestures, or with Edit here.`, event.confidence, true);
    if (!homeHere) tell(false, `no action for this gesture in ${profile.label}`);
  } else if (where === "zotero") {
    showOverlay(`${ev.label} → ${text}`, event.confidence); // the extension does it and answers
    if (!zoteroHere) tell(false, "the Zotero extension is not connected. Open Sharp Axe in the Chrome that has the extension.");
  } else if (where === "phone") {
    showOverlay(`${ev.label} → ${text}`, event.confidence); // the phone did it itself
  } else if (where === "home") {
    showOverlay(`${ev.label} → ${text}`, event.confidence); // the Sharp Axe page does it and answers
    if (!homeHere) tell(false, "open the Sharp Axe page to do this.");
  } else if (where === "any" && inList && homeHere) {
    showOverlay(`${ev.label} → ${text}`, event.confidence); // the Sharp Axe page does it once, for all
  } else {
    showOverlay(`${ev.label} → ${text}`, event.confidence);
    runAction(action, event.source, logId, ev);
    tell(true, `${text} (${profile.label})`);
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
    saveProfiles(p);
    await activateProfile(profile?.id);
    toast(`Loaded ${p.profiles.length} profiles.`, "ok");
  } catch (e) {
    toast("Profiles not loaded: " + e.message, "error", 7000);
  }
});
$("#profilesExportBtn").addEventListener("click", () => download("profiles.json", JSON.stringify(getProfiles(), null, 2), "application/json"));
$("#profilesResetBtn").addEventListener("click", async () => {
  const ok = await choose({
    title: "Use the repository profiles?",
    message: "This replaces all your profiles in this browser with config/profiles.json. Download your profiles first to keep them.",
    choices: [{ label: "Replace", value: true }],
  });
  if (!ok) return;
  saveProfiles(repoProfiles);
  await activateProfile(profile?.id);
  toast("Using config/profiles.json from the repository.", "ok");
});

// ---------- alarm (timer) ----------

function alarm() {
  showOverlay("Time is up", null, true);
  runner.run({ type: "sound", frequency: 660, ms: 300, repeat: 3 });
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

let warnedSlow = false;
function onRelayStatus(status, detail) {
  const t = statusText(status, detail, relayKind());
  setPill($("#relayPill"), t.state, t.text);
  $("#relayPill").title = t.title || "";
  if (status === "connected") warnedSlow = false;
  if (t.warn && !warnedSlow) {
    warnedSlow = true;
    toast(t.warn, "error", 10000);
  }
}

const DISPLAY_NAME = "Display page";

let zoteroHere = false; // the Zotero extension is in this room
let homeHere = false; // the main Sharp Axe page is in this room

/**
 * Send this page's name and its gesture list. With the Sharp Axe page in the room, it lists
 * the one list, and this page lists only the gestures that use a profile action.
 * The Zotero extension takes its commands from "zotero".
 */
function announce() {
  if (!relay || !profile || !mod) return;
  const all = getActions();
  const commands = Object.entries(knownGestures())
    .filter(([g]) => !(homeHere && g in all))
    .map(([gesture, lbl]) => {
      const action = gestureAction(gesture);
      return { gesture, label: lbl, action: action ? describeAction(action, mod.actions) : "" };
    });
  // Without the Sharp Axe page, this page gives the phone the list to edit.
  relay.sendInfo({ name: DISPLAY_NAME, commands, zotero: zoteroCommands(all), phone: phoneCommands(all), ...(homeHere ? {} : { actions: all }) });
}

let phonesBefore = 0;
function onPeers(roles, peers = []) {
  const n = roles.filter((r) => r === "phone").length;
  const zotero = peers.some((p) => p.name === NAMES.zotero);
  const home = peers.some((p) => p.name === NAMES.home);
  const changed = n > phonesBefore || (zotero && !zoteroHere) || home !== homeHere;
  zoteroHere = zotero;
  homeHere = home;
  if (changed) announce(); // a phone, the extension or the Sharp Axe page came or went: send the list
  setPill($("#zoteroPill"), zotero ? "ok" : "idle", zotero ? "Zotero ✓" : "Zotero: not connected");
  setPill($("#homePill"), home ? "ok" : "idle", home ? "Sharp Axe ✓" : "Sharp Axe: closed");
  phonesBefore = n;
  setPill($("#phonePill"), n ? "ok" : "warn", n ? "Phone ✓" : "Phone: not connected");
  // Hide the QR code when a phone is connected; a button shows it again.
  $("#pairBox").hidden = n > 0;
  $("#togglePairBtn").hidden = n === 0;
}

$("#togglePairBtn").addEventListener("click", () => {
  $("#pairBox").hidden = !$("#pairBox").hidden;
});

// The room code stays the same after a reload, so a phone that is already
// paired connects again by itself. "New room code" makes a new one.
async function openRoom({ fresh = false } = {}) {
  relay?.close();
  const saved = store.getSetting("displayRoom", "");
  room = !fresh && isValidRoom(saved) ? saved : makeRoomCode();
  store.setSetting("displayRoom", room);
  renderQr();
  linkZotero(room); // the Zotero extension joins this room by itself
  setPill($("#phonePill"), "warn", "Phone: not connected");
  try {
    relay = await connectRelay({ room, role: "display", name: DISPLAY_NAME, onGesture: handleGesture,
      onInfo: (i) => i.name === "Phone" && rememberPhoneGestures(i) && renderMapping(),
      // A change from the phone. The Sharp Axe page applies it when it is open.
      onApp: (m) => m.type === "map_set" && !homeHere && /^[a-z][a-z0-9_]{0,31}$/.test(m.gesture) && (setAction(m.gesture, m.action ?? null), renderMapping()),
      onStatus: (s, d) => {
      onRelayStatus(s, d);
      if (s === "connected") announce();
    }, onPeers });
  } catch (e) {
    toast("Could not connect the relay: " + e.message, "error", 7000);
  }
}

$("#newRoomBtn").addEventListener("click", async () => {
  const ok = await choose({
    title: "Make a new room code?",
    message: "The phone must then scan the new QR code, or type the new code.",
    choices: [{ label: "New room code", value: true, primary: true }],
  });
  if (ok) openRoom({ fresh: true });
});
$("#relayPill").addEventListener("click", () => relay?.reconnect());
$("#copyLinkBtn").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(phoneUrl());
    toast("Phone link copied.", "ok");
  } catch {
    toast(phoneUrl(), "info", 8000);
  }
});

// ---------- cloud save ----------
// Secrets are never saved to the cloud.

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
  {
    key: "counters",
    file: "counters.json",
    label: "Counters",
    serialize: (d) => JSON.stringify(d),
    deserialize: (t) => JSON.parse(t),
    onLoaded: () => renderCounters(),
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
renderCounters();
renderSecrets();
openRoom();
// Keep the PC screen on while this page is visible (a sleeping PC drops the connection).
keepScreenAwake();

// The one list or the room changed in another tab (the main Sharp Axe page).
window.addEventListener("storage", (e) => {
  if (e.key === STORAGE_KEY) renderMapping();
  if (e.key === "gesture.setting.displayRoom" && isValidRoom(store.getSetting("displayRoom", "")) && store.getSetting("displayRoom", "") !== room) openRoom();
});

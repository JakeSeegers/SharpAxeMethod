// The main Sharp Axe page as the home of the gesture system.
//
// - Joins the Sharp Axe room by itself (the same room as the display page on this computer).
// - Links the Zotero Chrome extension to the room, with no code to type.
// - Does the "Sharp Axe app" actions and the general actions (message, speak, webhook, ...).
// - The Gestures panel: pair the phone (one QR code), see what is connected, and choose
//   what each gesture does, for the whole system.
//
// The to-do app is a classic script in index.html. Its functions and state (state, timer,
// triageList, completeTask, goTo, ...) are globals, so this module can call them.

import qrcode from "../vendor/qrcode.mjs";
import { connectRelay, makeRoomCode, isValidRoom, relayKind } from "./relay.js";
import { statusText } from "./relay-status.js";
import * as store from "./store.js";
import { el } from "./ui.js";
import { openActionEditor } from "../display/action-editor.js";
import { createRunner } from "../display/action-runner.js";
import { describeAction } from "../display/custom-actions.js";
import { NAMES, STORAGE_KEY, knownGestures, rememberGesture, gestureLabel, getActions, setAction, whereRuns, listInfo, addDefaultsOnce, rememberPhoneGestures } from "./gesture-map.js";
import { linkZotero, askZotero } from "./zotero-link.js";
import { renderShelf } from "./shelf-view.js";

const ROOM_KEY = "displayRoom"; // shared with the display page (same site, same browser)

let relay = null;
let room = null;
let status = "connecting";
let peers = []; // [{ role, name }]
let displayInfo = null; // the display page's list (its profile actions)
let zotero = { installed: false };

const say = (text, kind = "success") => (typeof window.toast === "function" ? window.toast(text, kind) : console.log(text));
const has = (name) => peers.some((p) => p.name === name);
const phones = () => peers.filter((p) => p.role === "phone").length;

// ---------- Sharp Axe app actions ----------

/** Do one Sharp Axe command. Returns { ok, text } for the phone. */
function runSharpAxe(command) {
  try {
    switch (command) {
      case "complete_task": {
        const t = triageList()[0];
        if (!t) return { ok: false, text: "There is no open task." };
        return completeTask(t) ? { ok: true, text: `Done: “${t.text}”` } : { ok: false, text: `“${t.text}” waits on another task.` };
      }
      case "next_task": {
        const list = triageList();
        if (list.length < 2) return { ok: false, text: "There is no next task." };
        moveInOrder(list[0].id, list.length - 1);
        return { ok: true, text: `Now: “${triageList()[0].text}”` };
      }
      case "timer_toggle":
        toggleTimer();
        return { ok: true, text: timer.running ? "Focus timer started" : "Focus timer paused" };
      case "timer_reset":
        resetTimer();
        return { ok: true, text: "Focus timer reset" };
      case "next_step":
      case "previous_step":
        goTo(state.phase + (command === "next_step" ? 1 : -1));
        return { ok: true, text: `Step: ${PHASES[state.phase].title}` };
      case "open_focus": {
        goTo(PHASES.findIndex((p) => p.id === "triage"));
        const t = triageList()[0];
        return { ok: true, text: t ? `Focus: “${t.text}”` : "Focus step" };
      }
      case "open_home":
        openHome();
        return { ok: true, text: "Home list" };
      default:
        return { ok: false, text: `Unknown Sharp Axe command "${command}".` };
    }
  } catch (e) {
    return { ok: false, text: `Sharp Axe could not do this: ${e.message}` };
  }
}

const runner = createRunner({
  module: () => null,
  profile: () => null,
  switchProfile: async () => {},
  relay: () => relay,
  counters: () => store.load("counters", {}),
  setCounters: (c) => store.save("counters", c),
  secrets: () => store.load("secrets", {}),
  message: (text) => say(text),
  toast: (text, kind) => say(text, kind === "error" || kind === "warn" ? "error" : "success"),
  undo: () => {},
  sharpaxe: () => {}, // Sharp Axe commands are done in onGesture (they send a result)
});

// ---------- gestures from the phone ----------

function result(event, ok, text) {
  if (event.id) relay?.sendResult({ id: event.id, ok, name: NAMES.home, text });
}

function onGesture(event) {
  if (rememberGesture(event.gesture, event.label)) renderPanel();
  const action = getActions()[event.gesture];
  if (!action) {
    // The display page's profile can have an action for it. Without the display page: say so.
    if (!has(NAMES.display)) result(event, false, "no action for this gesture. Choose one in Sharp Axe: Gestures.");
    return;
  }
  const where = whereRuns(action);
  if (where === "home") {
    const r = runSharpAxe(action.command ?? action);
    say(r.text, r.ok ? "success" : "error"); // also visible here, when the step is not on the screen
    result(event, r.ok, r.text);
  } else if (where === "any") {
    runner.run(action, { ...event, label: gestureLabel(event.gesture) });
    result(event, true, describeAction(action, {}));
  } else if (where === "display" && !has(NAMES.display)) {
    result(event, false, "this action is on the display page, and it is not open.");
  }
  // "zotero": the extension does it and answers. "display": the display page does it. "phone": the phone did it.
}

/** Send the phone (and the extension) the one gesture list. */
function announce() {
  relay?.sendInfo({ name: NAMES.home, ...listInfo() });
}

// ---------- the phone sees and changes the to-dos ----------

const PHONE_COMMANDS = new Set(["complete_task", "next_task", "timer_toggle", "timer_reset"]);

/** Add a to-do. "plain" text is not read for #tags and !importance (a page title). */
function makeTask(text, { details = "", plain = false } = {}) {
  text = String(text || "").trim().slice(0, 300);
  if (!text) return null;
  const t = addTask(plain ? "x" : text);
  if (!t) return null;
  if (plain) t.text = text;
  if (details) t.details = String(details).slice(0, 2000);
  saveState();
  render();
  return t;
}

/** What the phone shows in its "Now" card. */
function nowState() {
  const list = triageList();
  const t = list[0];
  return {
    type: "now",
    task: t ? { id: t.id, text: t.text } : null,
    open: list.length,
    timer: { running: timer.running, left: Math.max(0, Math.round(timer.left)), total: timer.total },
  };
}

let lastNow = "";
function sendNow(force = false) {
  if (!relay || !phones()) return;
  const s = nowState();
  // While the timer runs, the phone counts down by itself: send only real changes.
  const key = JSON.stringify({ ...s, timer: { ...s.timer, left: s.timer.running ? 0 : s.timer.left } });
  if (!force && key === lastNow) return;
  lastNow = key;
  relay.sendApp(s);
}

let wasRunning = false;
setInterval(() => {
  if (typeof timer === "undefined") return;
  if (wasRunning && !timer.running && timer.left <= 0) relay?.sendApp({ type: "timer_done", text: "Focus timer finished. Stand up, stretch, then keep going or take a break." });
  wasRunning = timer.running;
  sendNow();
}, 1000);

/** A message from the phone. */
function onApp(m) {
  if (m.type === "map_set" && /^[a-z][a-z0-9_]{0,31}$/.test(m.gesture)) {
    setAction(m.gesture, m.action ?? null); // announces the new list
    say(`${gestureLabel(m.gesture)}: changed on the phone.`);
  } else if (m.type === "now_get") {
    sendNow(true);
  } else if (m.type === "do" && PHONE_COMMANDS.has(m.command)) {
    const r = runSharpAxe(m.command);
    say(r.text, r.ok ? "success" : "error");
    relay?.sendApp({ type: "done", ok: r.ok, text: r.text });
    sendNow(true);
  } else if (m.type === "task_add") {
    const t = makeTask(m.text, { details: m.url || "", plain: !!m.plain });
    const text = t ? `Added to-do: “${t.text}”` : "Not added: the text is empty.";
    say(text, t ? "success" : "error");
    relay?.sendApp({ type: "done", ok: !!t, text });
    sendNow(true);
  }
}

// ---------- connection ----------

async function connect({ fresh = false } = {}) {
  connecting = true;
  relay?.close();
  const saved = store.getSetting(ROOM_KEY, "");
  room = !fresh && isValidRoom(saved) ? saved : makeRoomCode();
  store.setSetting(ROOM_KEY, room);
  peers = [];
  renderPanel();
  linkZotero(room).then((z) => {
    zotero = z;
    // The first time: useful Zotero choices in an empty list.
    if (z.installed && addDefaultsOnce()) say("Gestures: Circle saves to Zotero, Flick right adds to the reading shelf, Flick left opens the bookshelf. Change them in ✋ Gestures.");
    renderStatus();
  });
  try {
    relay = await connectRelay({
      room,
      role: "display", // the phone looks for receivers with the role "display"
      name: NAMES.home,
      onGesture,
      onStatus: (s, d) => {
        status = s;
        renderStatus(d);
        if (s === "connected") announce();
      },
      onPeers: (_roles, list) => {
        const before = peers;
        peers = list;
        const joined = list.some((p) => !before.some((b) => b.role === p.role && b.name === p.name));
        if (joined) announce(); // a phone, the display page or the extension joined
        if (joined) sendNow(true); // a phone: the current task and the timer
        if (!has(NAMES.display)) displayInfo = null;
        renderStatus();
        renderPanel();
      },
      onInfo: (i) => {
        if (i.name === NAMES.display) {
          displayInfo = i;
          renderPanel();
        }
        // The phone's gesture names: new gestures show in the list before their first use.
        if (i.name === "Phone" && rememberPhoneGestures(i)) {
          renderPanel();
          announce();
        }
      },
      onApp,
    });
  } catch (e) {
    say("Gestures: could not connect the relay: " + e.message, "error");
  }
}

// The list changed in another tab (the display page) or in this page.
window.addEventListener("storage", (e) => {
  if (e.key === STORAGE_KEY) {
    announce();
    renderPanel();
  }
  if (e.key === "gesture.setting." + ROOM_KEY && store.getSetting(ROOM_KEY, "") !== room) connect();
});
window.addEventListener("gesture-map-changed", () => {
  announce();
  renderPanel();
});

// ---------- the Gestures panel ----------

const css = el("link", { rel: "stylesheet", href: new URL("./home-gestures.css", import.meta.url).href });
document.head.append(css, el("link", { rel: "stylesheet", href: new URL("./shelf.css", import.meta.url).href }));

const pills = {
  relay: el("span", { class: "sa-pill", "data-state": "warn" }, "Connecting…"),
  phone: el("span", { class: "sa-pill" }, "Phone"),
  display: el("span", { class: "sa-pill" }, "Display page"),
  zotero: el("span", { class: "sa-pill" }, "Zotero"),
};
const qrBox = el("div", { class: "sa-qr", "aria-label": "QR code for the phone" });
const roomText = el("code", {});
const pairBox = el("details", { class: "sa-pair" },
  el("summary", {}, "Pair your phone"),
  el("div", { class: "sa-pair-body" },
    qrBox,
    el("div", {},
      el("p", {}, "Scan this code with your phone camera, then select ", el("b", {}, "Start"), ". You do this once: after that the phone connects by itself."),
      el("p", { class: "sa-muted" }, "Room code: ", roomText),
      el("p", {},
        el("button", { type: "button", onclick: () => navigator.clipboard?.writeText(phoneUrl()).then(() => say("Phone link copied.")) }, "Copy phone link"), " ",
        el("button", { type: "button", onclick: () => confirm("Make a new room code? The phone must then scan the new code.") && connect({ fresh: true }) }, "New room code")))));
const listBody = el("tbody", {});
const panel = el("dialog", { id: "saGestures", "aria-label": "Gestures" },
  el("div", { class: "sa-head" },
    el("h2", {}, "✋ Gestures"),
    el("button", { type: "button", class: "sa-close", "aria-label": "Close", onclick: () => panel.close() }, "✕")),
  el("p", { class: "sa-pills" }, pills.relay, pills.phone, pills.display, pills.zotero),
  pairBox,
  el("h3", {}, "What each gesture does"),
  el("p", { class: "sa-muted" }, "One list for everything: Sharp Axe, the display page and Zotero. A choice works everywhere, in every display profile. New gestures: add and train them on the phone (Train tab)."),
  el("table", { class: "sa-list" }, listBody),
  el("p", { class: "sa-muted" },
    el("a", { href: "display/", target: "_blank" }, "Open the display page"), " (an extra screen: panels, flashcards, timer) · ",
    el("a", { href: "gestures/", target: "_blank" }, "How gestures work")));
document.body.append(panel);

function phoneUrl() {
  return new URL("phone/?room=" + encodeURIComponent(room), location.href).href;
}

function setPill(p, state, text, title = "") {
  p.dataset.state = state;
  p.textContent = text;
  p.title = title;
}

let connecting = false;
function renderStatus(detail) {
  if (!connecting) return;
  const t = statusText(status, detail || {}, relayKind());
  setPill(pills.relay, t.state, t.text, t.title || "");
  const n = phones();
  setPill(pills.phone, n ? "ok" : "warn", n ? "Phone ✓" : "Phone: not connected");
  setPill(pills.display, has(NAMES.display) ? "ok" : "idle", has(NAMES.display) ? "Display page ✓" : "Display page: closed");
  const zHere = has(NAMES.zotero);
  setPill(pills.zotero, zHere ? "ok" : zotero.installed ? "warn" : "idle",
    zHere ? "Zotero ✓" : zotero.installed ? (zotero.enabled === false ? "Zotero: gestures off" : "Zotero: connecting…") : "Zotero: not in this Chrome",
    zotero.installed ? `Zotero extension ${zotero.version || ""}` : "Install the Zotero extension in this Chrome to save pages with gestures.");
  // The button in the top bar shows the phone status.
  const btn = document.querySelector("a.gesture-link");
  if (btn) btn.dataset.state = n ? "ok" : "";
  pairBox.open = n === 0;
}

function renderPanel() {
  if (!room) return;
  roomText.textContent = room;
  const qr = qrcode(0, "M");
  qr.addData(phoneUrl());
  qr.make();
  qrBox.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  const all = getActions();
  const fromDisplay = new Map((displayInfo?.commands || []).map((c) => [c.gesture, c.action]));
  listBody.replaceChildren(...Object.keys(knownGestures()).map((g) => {
    const a = all[g];
    const text = a ? describeAction(a, {}) : fromDisplay.get(g) ? `Display page: ${fromDisplay.get(g)}` : "nothing";
    return el("tr", { class: a ? "" : "sa-none" },
      el("td", {}, gestureLabel(g)),
      el("td", {}, text),
      el("td", {}, el("button", { type: "button", onclick: () => edit(g) }, "Edit")));
  }));
  renderStatus();
}

async function edit(g) {
  const r = await openActionEditor({ title: gestureLabel(g), action: getActions()[g] ?? null, moduleActions: {} });
  if (!r) return;
  setAction(g, r.action);
}

// The ✋ Gestures button opens the panel (without this module it links to the help page).
document.querySelector("a.gesture-link")?.addEventListener("click", (e) => {
  e.preventDefault();
  renderPanel();
  panel.showModal();
});

// ---------- the bookshelf (from the Zotero extension on this computer) ----------

const shelfBox = el("div", { class: "shelf-box" });
const shelfNote = el("p", { class: "sa-muted" });
const shelfSearch = el("input", { type: "search", placeholder: "Search the shelf and your Zotero library", class: "sa-search" });
const shelfPanel = el("dialog", { id: "saShelf", "aria-label": "Bookshelf" },
  el("div", { class: "sa-head" },
    el("h2", {}, "📚 Bookshelf"),
    el("button", { type: "button", class: "sa-close", "aria-label": "Close", onclick: () => shelfPanel.close() }, "✕")),
  shelfSearch, shelfNote, shelfBox);
document.body.append(shelfPanel);

let shelfData = null;
async function loadShelf(query = shelfSearch.value.trim()) {
  const r = await askZotero("sharpaxe:shelf", { query });
  if (!r.installed) {
    shelfData = null;
    shelfNote.textContent = "The bookshelf is kept by the Zotero extension. Install it in this Chrome to see your reading shelf and your Zotero library here.";
    shelfBox.replaceChildren();
    return;
  }
  if (!r.ok) {
    shelfNote.textContent = r.error === "Unknown message" ? "Update the Zotero extension (version 0.17 or later) to see the bookshelf here." : r.error || "The extension did not answer.";
    return;
  }
  shelfNote.textContent = "";
  shelfData = r.data;
  drawShelf();
}
function drawShelf() {
  renderShelf(shelfBox, shelfData, {
    open: (url) => window.open(url, "_blank", "noopener"),
    action: async (url, op) => {
      if (op === "save_zotero") shelfNote.textContent = "Saving to Zotero… (the page opens in a background tab)";
      const r = await askZotero("sharpaxe:shelfAction", { url, op });
      await loadShelf();
      if (op === "save_zotero") {
        shelfNote.textContent = r.text || r.error || "";
        say(r.text || r.error || "Not saved.", r.ok ? "success" : "error");
      }
    },
    task: (title, url) => {
      const t = makeTask(`Read: ${title}`, { details: url, plain: true });
      if (t) say(`Added to-do: “${t.text}”`);
    },
  });
}
let searchTimer = 0;
shelfSearch.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadShelf(), 300);
});

// A "📚 Bookshelf" button next to "✋ Gestures" in the top bar.
const gestureBtn = document.querySelector("a.gesture-link");
if (gestureBtn) {
  const shelfBtn = el("a", { class: gestureBtn.className.replace("gesture-link", "shelf-link"), href: "#", title: "Your reading shelf and your Zotero library" },
    el("span", { "aria-hidden": "true" }, "📚"), el("span", { class: "shelf-link-text" }, "Bookshelf"));
  shelfBtn.addEventListener("click", (e) => {
    e.preventDefault();
    renderShelf(shelfBox, shelfData, { open: () => {}, action: () => {} });
    shelfPanel.showModal();
    loadShelf();
  });
  gestureBtn.before(shelfBtn);
}

window.sharpAxeGestures = { runSharpAxe, open: () => panel.showModal(), get room() { return room; } }; // for tests

// Only one Sharp Axe tab joins the room: two tabs would do each gesture twice.
// The lock is free again when that tab closes, and the next open tab takes over.
if (navigator.locks?.request) {
  setPill(pills.relay, "idle", "Gestures run in another Sharp Axe tab");
  room = store.getSetting(ROOM_KEY, "") || null;
  renderPanel();
  navigator.locks.request("sharp-axe-gesture-home", () => new Promise(() => connect()));
} else {
  connect();
}

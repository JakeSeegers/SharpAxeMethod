// The one gesture list of Sharp Axe: what each gesture does, for the whole system.
//
// It is kept in this browser (localStorage), so the main Sharp Axe page and the display page
// on this computer share it. The phone gets a copy through the relay and can change it.
// A display-page profile action is used only for a gesture that has no entry here.
//
// Where an action runs:
//   "zotero"   the Zotero Chrome extension      { type: "zotero", command }
//   "home"     the main Sharp Axe page          { type: "sharpaxe", command }
//   "display"  the display page (profile actions: panels, flashcards, timer)
//   "any"      general actions (message, speak, webhook, ...): the Sharp Axe page if it is
//              open, else the display page

import * as store from "./store.js";
import { DEFAULT_GESTURES } from "./relay.js";
import { labelFromId } from "./names.js";
import { normalizeAction, describeAction } from "../display/custom-actions.js";

export const NAMES = { home: "Sharp Axe", display: "Display page", zotero: "Zotero extension" };
const KEY = "gestureActions";
export const STORAGE_KEY = "gesture.setting." + KEY; // for "storage" events from other tabs

export function knownGestures() {
  const base = Object.fromEntries(DEFAULT_GESTURES.map((g) => [g.id, g.label]));
  return { ...base, ...store.getSetting("knownGestures", {}) };
}

/** Remember a gesture name from the phone. Returns true if the list changed. */
export function rememberGesture(id, lbl) {
  const known = store.getSetting("knownGestures", {});
  const next = lbl || known[id] || labelFromId(id);
  if (known[id] === next) return false;
  store.setSetting("knownGestures", { ...known, [id]: next });
  return true;
}

export const gestureLabel = (g) => knownGestures()[g] || labelFromId(g);

/** gesture -> action. Moves the older Zotero-only list in on first use. */
export function getActions() {
  let all = store.getSetting(KEY, null);
  if (!all) {
    all = {};
    for (const [g, c] of Object.entries(store.getSetting("zoteroGestures", {}))) all[g] = { type: "zotero", command: c };
    store.setSetting(KEY, all);
  }
  return all;
}

/** Set (or with null, remove) the action of one gesture. */
export function setAction(gesture, action) {
  const all = { ...getActions() };
  if (action === null || action === undefined) delete all[gesture];
  else all[gesture] = action;
  store.setSetting(KEY, all);
  window.dispatchEvent(new CustomEvent("gesture-map-changed"));
}

/** Where an action runs: "zotero", "home", "display" or "any". */
export function whereRuns(action, moduleActions = {}) {
  const n = normalizeAction(action, moduleActions);
  if (!n) return "";
  if (n.type === "zotero") return "zotero";
  if (n.type === "phone") return "phone";
  if (n.type === "sharpaxe") return "home";
  if (n.type === "module" || n.type === "sequence" || n.type === "undo" || n.type === "profile") return "display";
  return "any";
}

function commandsOf(type, all) {
  const out = {};
  for (const [g, a] of Object.entries(all)) {
    const n = normalizeAction(a, {});
    if (n?.type === type) out[g] = n.command;
  }
  return out;
}

/** The Zotero commands of the list, for the extension: gesture -> command id. */
export const zoteroCommands = (all = getActions()) => commandsOf("zotero", all);

/** The phone's own commands of the list: gesture -> command id. */
export const phoneCommands = (all = getActions()) => commandsOf("phone", all);

/** Everything the other parts need about the list, for an "info" message. */
export function listInfo(all = getActions()) {
  return { commands: listForPhone(all), zotero: zoteroCommands(all), phone: phoneCommands(all), actions: all };
}

/**
 * The first time the Zotero extension links, fill an empty list with useful choices.
 * Returns true if it did.
 */
export function addDefaultsOnce() {
  if (store.getSetting("gestureDefaultsAdded", false)) return false;
  store.setSetting("gestureDefaultsAdded", true);
  const all = getActions();
  if (Object.keys(all).length) return false;
  store.setSetting(KEY, {
    circle: { type: "zotero", command: "save_zotero" },
    flick_right: { type: "zotero", command: "read_later" },
    flick_left: { type: "zotero", command: "open_shelf" },
  });
  window.dispatchEvent(new CustomEvent("gesture-map-changed"));
  return true;
}

/** Remember the gesture names that a phone sent ({ commands: [{ gesture, label }] }). Returns true if new. */
export function rememberPhoneGestures(info) {
  let changed = false;
  for (const c of info?.commands || []) changed = rememberGesture(c.gesture, c.label) || changed;
  return changed;
}

/** The list for the phone: [{ gesture, label, action }] for gestures with an entry. */
export function listForPhone(all = getActions()) {
  return Object.entries(all).map(([gesture, a]) => ({ gesture, label: gestureLabel(gesture), action: describeAction(a, {}) }));
}

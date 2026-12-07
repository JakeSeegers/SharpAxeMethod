// Gesture log on the display page. Kept in browser storage ("log").
// Each entry: { id, time, gesture, confidence, source, profile, action, undone }

import * as store from "../shared/store.js";
import { toCsv, parseCsv } from "../shared/csv.js";

export const LOG_COLUMNS = ["id", "time", "gesture", "confidence", "source", "profile", "action", "undone"];

export function getLog() {
  return store.load("log", []);
}

function write(entries) {
  if (!store.save("log", entries)) console.warn("Log not saved: storage is full");
}

export function addEntry(e) {
  const entry = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    time: new Date(e.time || Date.now()).toISOString(),
    gesture: e.gesture,
    confidence: e.confidence,
    source: e.source || "",
    profile: e.profile,
    action: e.action || "",
    undone: false,
  };
  const log = getLog();
  log.push(entry);
  write(log);
  return entry.id;
}

export function markUndone(id) {
  const log = getLog();
  const e = log.find((x) => x.id === id);
  if (!e) return;
  e.undone = true;
  write(log);
}

export function clearLog() {
  write([]);
}

export function logToCsv(entries = getLog()) {
  return toCsv(entries, LOG_COLUMNS);
}

export function csvToLog(text) {
  return parseCsv(text).map((r) => ({
    ...r,
    confidence: r.confidence === "" ? null : Number(r.confidence),
    undone: r.undone === "true",
  }));
}

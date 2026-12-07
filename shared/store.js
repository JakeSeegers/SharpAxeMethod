// Browser storage. This is the main working copy of all data.
// The cloud (Supabase) is only the backup and the sync point.
//
// Every key starts with "gesture." so that it stays separate from the
// to-do app, which uses the same origin.
// Each value is stored with the time of its last change (updatedAt, ISO text).

const PREFIX = "gesture.";

/** Change time for built-in defaults (sample deck, repository profiles). Never a real change. */
export const DEFAULT_TIME = "1970-01-01T00:00:00.000Z";

function raw(key) {
  try {
    return JSON.parse(localStorage.getItem(PREFIX + key));
  } catch {
    return null;
  }
}

/** Read a value. Returns `fallback` when there is no value. */
export function load(key, fallback = null) {
  const r = raw(key);
  return r && "data" in r ? r.data : fallback;
}

/** Time of the last change of a value (ISO text), or null. */
export function updatedAt(key) {
  return raw(key)?.updatedAt ?? null;
}

/**
 * Write a value. `when` is the change time; give it only when you copy a value
 * from Drive, so that the two copies keep the same date.
 * Returns false if the browser refused to store it (for example, storage is full).
 */
export function save(key, data, when = new Date().toISOString()) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify({ updatedAt: when, data }));
    return true;
  } catch (e) {
    console.error("Storage write failed", key, e);
    return false;
  }
}

export function remove(key) {
  localStorage.removeItem(PREFIX + key);
}

// Small settings that do not need a date (for example the active profile).
export function getSetting(key, fallback = null) {
  try {
    const v = localStorage.getItem(PREFIX + "setting." + key);
    return v === null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}

export function setSetting(key, value) {
  try {
    localStorage.setItem(PREFIX + "setting." + key, JSON.stringify(value));
  } catch (e) {
    console.error("Setting write failed", key, e);
  }
}

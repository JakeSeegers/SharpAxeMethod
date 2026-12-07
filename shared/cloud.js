// Cloud save with Supabase and one passphrase (see supabase/setup.sql).
//
// Browser storage stays the main working copy. The cloud is the backup and the
// sync point between devices. The pages work without the cloud.
//
// The passphrase stays in this tab (sessionStorage). If the user selects
// "Remember on this device", it stays in localStorage.

import { getSupabase, supabaseConfigured } from "./supabase.js";

const PASS_KEY = "gesture.cloudPassphrase";

export class CloudError extends Error {
  /** kind: "wrong" | "no_passphrase" | "exists" | "invalid" | "network" | "other" */
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

function toCloudError(error) {
  const code = error?.code;
  const msg = error?.message || String(error);
  if (code === "28P01") return new CloudError("wrong", "Wrong passphrase.");
  if (code === "P0002") return new CloudError("no_passphrase", "No passphrase is set yet. Set one first.");
  if (code === "23505") return new CloudError("exists", "A passphrase is already set. Type it to unlock.");
  if (code === "22023") return new CloudError("invalid", msg);
  if (code === "PGRST202" || /Could not find the function/i.test(msg)) {
    return new CloudError("other", "The cloud tables are not set up. Run supabase/setup.sql in the Supabase SQL editor.");
  }
  if (/fetch|network|Failed to/i.test(msg)) return new CloudError("network", "No connection to the cloud.");
  return new CloudError("other", "Cloud error: " + msg);
}

/**
 * @param {object} [opts]
 * @param {(state: string, detail?: string) => void} [opts.onState]
 *   states: "unavailable" | "checking" | "no_passphrase" | "locked" | "unlocked"
 */
export function createCloud(opts = {}) {
  const onState = opts.onState || (() => {});
  let passphrase = sessionStorage.getItem(PASS_KEY) || localStorage.getItem(PASS_KEY) || null;
  let state = "checking";

  function setState(s, detail) {
    state = s;
    onState(s, detail);
  }

  async function rpc(fn, args) {
    const sb = await getSupabase();
    let res;
    try {
      res = await sb.rpc(fn, args);
    } catch (e) {
      throw toCloudError(e);
    }
    if (res.error) {
      const err = toCloudError(res.error);
      if (err.kind === "wrong") forget("locked");
      if (err.kind === "no_passphrase") forget("no_passphrase");
      throw err;
    }
    return res.data;
  }

  function forget(nextState) {
    passphrase = null;
    sessionStorage.removeItem(PASS_KEY);
    localStorage.removeItem(PASS_KEY);
    setState(nextState);
  }

  function keep(p, remember) {
    passphrase = p;
    sessionStorage.setItem(PASS_KEY, p);
    if (remember) localStorage.setItem(PASS_KEY, p);
    else localStorage.removeItem(PASS_KEY);
  }

  const ready = (async () => {
    if (!supabaseConfigured()) {
      setState("unavailable", "Supabase is not configured.");
      return;
    }
    try {
      const has = await rpc("gesture_has_passphrase", {});
      if (!has) setState("no_passphrase");
      else if (passphrase) setState("unlocked");
      else setState("locked");
    } catch (e) {
      setState("unavailable", e.message);
    }
  })();

  async function unlock(p, remember = false) {
    await rpc("gesture_check", { p_passphrase: p });
    keep(p, remember);
    setState("unlocked");
  }

  async function setPassphrase(p, remember = false) {
    if (!p || p.length < 16) throw new CloudError("invalid", "The passphrase must have at least 16 characters.");
    await rpc("gesture_set_passphrase", { p_passphrase: p });
    keep(p, remember);
    setState("unlocked");
  }

  function lock() {
    forget("locked");
  }

  function need() {
    if (!passphrase) throw new CloudError("wrong", "The cloud is locked. Type your passphrase to unlock it.");
    return passphrase;
  }

  /** Change time of a cloud file (ISO text), or null. */
  async function info(name) {
    return (await rpc("gesture_info", { p_passphrase: need(), p_name: name })) ?? null;
  }

  /** Returns { text, updatedAt } or null. */
  async function load(name) {
    const rows = await rpc("gesture_load", { p_passphrase: need(), p_name: name });
    const r = Array.isArray(rows) ? rows[0] : rows;
    return r ? { text: r.content, updatedAt: r.updated_at } : null;
  }

  async function save(name, text, updatedAt) {
    await rpc("gesture_save", { p_passphrase: need(), p_name: name, p_content: text, p_updated_at: updatedAt });
  }

  return {
    ready,
    unlock,
    setPassphrase,
    lock,
    info,
    load,
    save,
    get state() {
      return state;
    },
    get unlocked() {
      return state === "unlocked" && !!passphrase;
    },
  };
}

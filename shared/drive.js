// Google Drive access with Google Identity Services (token model). No server.
//
// Scopes: drive.file (files that this app made) and drive.appdata (the hidden app folder).
// The access token lives about one hour. The token stays in this tab only (sessionStorage).
// When it expires, the user must sign in again before the next save.
//
// Files:
//   space "appData"  -> the hidden appDataFolder
//   space "visible"  -> a visible folder that the app makes (CONFIG.driveFolderName)
// Each file has appProperties.updatedAt: the change time of the data inside it.

import { CONFIG } from "./config.js";

const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const TOKEN_KEY = "gesture.driveToken";

export class DriveError extends Error {
  /** kind: "signin" (no valid token), "refused" (Google or an admin blocked access), "network", "other" */
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

export const REFUSED_MESSAGE =
  "Google Drive refused access. A school or work account can block this app. " +
  "The page continues to work, and your data stays in this browser.";

let gisPromise = null;
function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!gisPromise) {
    gisPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        gisPromise = null;
        reject(new DriveError("network", "Could not load Google sign-in."));
      };
      document.head.append(s);
    });
  }
  return gisPromise;
}

/**
 * @param {object} [opts]
 * @param {(state: string, detail?: string) => void} [opts.onState]
 *   states: "unavailable" | "signed_out" | "signed_in" | "expired" | "refused"
 */
export function createDrive(opts = {}) {
  const onState = opts.onState || (() => {});
  let token = null;
  let expiresAt = 0;
  let tokenClient = null;
  let pending = null; // { resolve, reject } for the current sign-in
  let folderId = null;
  let state = "signed_out";

  function setState(s, detail) {
    state = s;
    onState(s, detail);
  }

  try {
    const saved = JSON.parse(sessionStorage.getItem(TOKEN_KEY));
    if (saved && saved.expiresAt > Date.now() + 60_000) {
      token = saved.token;
      expiresAt = saved.expiresAt;
    }
  } catch {
    /* no saved token */
  }

  const ready = location.protocol === "file:"
    ? Promise.reject(new DriveError("other", "Google sign-in does not work from a file. Open the page from its web address."))
    : loadGis().then(() => {
        tokenClient = google.accounts.oauth2.initTokenClient({
          client_id: CONFIG.googleClientId,
          scope: CONFIG.googleScopes.join(" "),
          callback: (resp) => {
            const p = pending;
            pending = null;
            if (resp.error) {
              const refused = /access_denied|admin_policy|org_internal|unauthorized_client|invalid_client/i.test(resp.error);
              setState(refused ? "refused" : "signed_out", resp.error);
              p?.reject(new DriveError(refused ? "refused" : "signin", refused ? REFUSED_MESSAGE : "Sign-in did not finish: " + resp.error));
              return;
            }
            const granted = google.accounts.oauth2.hasGrantedAllScopes(resp, ...CONFIG.googleScopes);
            if (!granted) {
              setState("refused", "scopes");
              p?.reject(new DriveError("refused", "Google Drive access was not given. " + REFUSED_MESSAGE));
              return;
            }
            token = resp.access_token;
            expiresAt = Date.now() + (Number(resp.expires_in) || 3600) * 1000;
            sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token, expiresAt }));
            setState("signed_in");
            p?.resolve();
          },
          error_callback: (err) => {
            const p = pending;
            pending = null;
            setState(token ? "expired" : "signed_out", err?.type);
            p?.reject(new DriveError("signin", err?.type === "popup_failed_to_open"
              ? "The sign-in window did not open. Allow pop-ups for this site."
              : "Sign-in was closed before it finished."));
          },
        });
      });
  ready.then(
    () => setState(tokenValid() ? "signed_in" : "signed_out"),
    (e) => setState("unavailable", e.message)
  );

  function tokenValid() {
    return !!token && Date.now() < expiresAt - 60_000;
  }

  /**
   * Sign in. Call this directly from a click handler (the browser blocks pop-ups otherwise).
   * Do not await anything before you call it.
   */
  function signIn() {
    if (!tokenClient) {
      return ready.then(() => {
        throw new DriveError("signin", "Google sign-in was not ready. Select the button again.");
      });
    }
    return new Promise((resolve, reject) => {
      pending = { resolve, reject };
      tokenClient.requestAccessToken({ prompt: token ? "" : "consent" });
    });
  }

  /** Sign in only if the token is missing or old. Call from a click handler. */
  function ensureSignedIn() {
    return tokenValid() ? Promise.resolve() : signIn();
  }

  function signOut() {
    if (token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(token, () => {});
    token = null;
    expiresAt = 0;
    folderId = null;
    sessionStorage.removeItem(TOKEN_KEY);
    setState("signed_out");
  }

  async function api(url, init = {}) {
    if (!tokenValid()) {
      if (token) setState("expired");
      throw new DriveError("signin", "Your Google sign-in has expired. Sign in again to save.");
    }
    let res;
    try {
      res = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: "Bearer " + token } });
    } catch {
      throw new DriveError("network", "No connection to Google Drive.");
    }
    if (res.status === 401) {
      token = null;
      sessionStorage.removeItem(TOKEN_KEY);
      setState("expired");
      throw new DriveError("signin", "Your Google sign-in has expired. Sign in again to save.");
    }
    if (res.status === 403) {
      const body = await res.text();
      if (/rateLimit|userRateLimitExceeded/i.test(body)) throw new DriveError("other", "Google Drive is busy. Try again in a minute.");
      setState("refused");
      throw new DriveError("refused", REFUSED_MESSAGE);
    }
    if (!res.ok) throw new DriveError("other", `Google Drive error ${res.status}.`);
    return res;
  }

  const q = (s) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

  async function visibleFolder() {
    if (folderId) return folderId;
    const name = CONFIG.driveFolderName;
    const query = `name='${q(name)}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
    const res = await api(`${API}/files?q=${encodeURIComponent(query)}&fields=files(id)&spaces=drive`);
    const { files } = await res.json();
    if (files.length) return (folderId = files[0].id);
    const created = await api(`${API}/files?fields=id`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder" }),
    });
    return (folderId = (await created.json()).id);
  }

  /** Find a file. Returns { id, modifiedTime, updatedAt } or null. */
  async function find(name, space) {
    let query = `name='${q(name)}' and trashed=false`;
    let spaces = "drive";
    if (space === "appData") spaces = "appDataFolder";
    else query += ` and '${await visibleFolder()}' in parents`;
    const res = await api(
      `${API}/files?q=${encodeURIComponent(query)}&spaces=${spaces}&fields=files(id,modifiedTime,appProperties)&orderBy=modifiedTime desc`
    );
    const { files } = await res.json();
    if (!files.length) return null;
    const f = files[0];
    return { id: f.id, modifiedTime: f.modifiedTime, updatedAt: f.appProperties?.updatedAt || f.modifiedTime };
  }

  /** Write text to a file (create it or replace it). */
  async function write(name, space, text, mimeType, updatedAt) {
    const existing = await find(name, space);
    const meta = { name, mimeType, appProperties: { updatedAt } };
    if (!existing) meta.parents = [space === "appData" ? "appDataFolder" : await visibleFolder()];
    const boundary = "gesture" + Math.random().toString(36).slice(2);
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(existing ? { appProperties: meta.appProperties, mimeType } : meta)}\r\n` +
      `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n${text}\r\n--${boundary}--`;
    const url = existing
      ? `${UPLOAD}/files/${existing.id}?uploadType=multipart&fields=id,modifiedTime`
      : `${UPLOAD}/files?uploadType=multipart&fields=id,modifiedTime`;
    await api(url, {
      method: existing ? "PATCH" : "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body,
    });
  }

  /** Read a file. Returns { text, updatedAt } or null. */
  async function read(name, space) {
    const f = await find(name, space);
    if (!f) return null;
    const res = await api(`${API}/files/${f.id}?alt=media`);
    return { text: await res.text(), updatedAt: f.updatedAt };
  }

  return {
    ready,
    signIn,
    ensureSignedIn,
    signOut,
    tokenValid,
    find,
    read,
    write,
    get state() {
      return state;
    },
  };
}

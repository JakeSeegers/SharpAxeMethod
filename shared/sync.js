// Save and load one data set between browser storage and the cloud.
//
// A data set is:
//   { key, file, label, serialize(data) => text, deserialize(text) => data, onLoaded?(data) }
//   key   browser storage key (shared/store.js)
//   file  cloud file name (lowercase letters, digits, . _ -)
//
// When the two copies are different, the user sees both dates and picks one.
// The setting "sync.<key>" keeps the change time of the last copy that both sides had.

import * as store from "./store.js";
import { choose, formatDate } from "./ui.js";

const same = (a, b) => !!a && !!b && Date.parse(a) === Date.parse(b);
const lastSynced = (ds) => store.getSetting("sync." + ds.key);
const markSynced = (ds, at) => store.setSetting("sync." + ds.key, at);

async function askWhich(ds, browserAt, cloudAt) {
  return choose({
    title: `${ds.label}: two different copies`,
    message: [`Browser copy: ${formatDate(browserAt)}`, `Cloud copy: ${formatDate(cloudAt)}`, "Which copy do you want to keep?"],
    choices: [
      { label: "Keep the browser copy", value: "browser" },
      { label: "Keep the cloud copy", value: "cloud", primary: true },
    ],
  });
}

async function upload(cloud, ds, data, at) {
  await cloud.save(ds.file, ds.serialize(data), at);
  markSynced(ds, at);
}

async function useCloudCopy(cloud, ds, remote) {
  const r = remote || (await cloud.load(ds.file));
  if (!r) return;
  const data = ds.deserialize(r.text);
  store.save(ds.key, data, r.updatedAt);
  markSynced(ds, r.updatedAt);
  await ds.onLoaded?.(data);
}

/**
 * Save the browser copy to the cloud.
 * quiet: true -> never show a dialog; return "conflict" if the copies disagree.
 * Returns "saved" | "nothing" | "unchanged" | "conflict" | "cancelled" | "loaded".
 */
export async function saveDataset(cloud, ds, { quiet = false } = {}) {
  const data = store.load(ds.key);
  const at = store.updatedAt(ds.key);
  if (data === null || !at) return "nothing";
  const cloudAt = await cloud.info(ds.file);
  if (same(cloudAt, at)) {
    markSynced(ds, at);
    return "unchanged";
  }
  // The cloud copy changed since the last sync (for example on another device).
  if (cloudAt && !same(cloudAt, lastSynced(ds))) {
    if (quiet) return "conflict";
    const pick = await askWhich(ds, at, cloudAt);
    if (pick === "cloud") {
      await useCloudCopy(cloud, ds);
      return "loaded";
    }
    if (pick !== "browser") return "cancelled";
  }
  await upload(cloud, ds, data, at);
  return "saved";
}

/**
 * Load the cloud copy into the browser.
 * Returns "loaded" | "none" | "unchanged" | "cancelled" | "saved".
 */
export async function loadDataset(cloud, ds) {
  const remote = await cloud.load(ds.file);
  if (!remote) return "none";
  const at = store.updatedAt(ds.key);
  // A built-in default (DEFAULT_TIME) is not a change of the user: load over it without a question.
  const hasLocal = store.load(ds.key) !== null && at && at !== store.DEFAULT_TIME;
  if (hasLocal && same(at, remote.updatedAt)) return "unchanged";
  if (hasLocal) {
    const pick = await askWhich(ds, at, remote.updatedAt);
    if (pick === "browser") {
      await upload(cloud, ds, store.load(ds.key), at);
      return "saved";
    }
    if (pick !== "cloud") return "cancelled";
  }
  await useCloudCopy(cloud, ds, remote);
  return "loaded";
}

/** True when the browser copy has changes that the cloud does not have. */
export function hasUnsavedChanges(ds) {
  const at = store.updatedAt(ds.key);
  return !!at && at !== store.DEFAULT_TIME && !same(at, lastSynced(ds));
}

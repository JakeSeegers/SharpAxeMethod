// The "Cloud save" panel, shared by the phone page and the display page.

import { createCloud } from "./cloud.js";
import { saveDataset, loadDataset, hasUnsavedChanges } from "./sync.js";
import { el, setPill, toast } from "./ui.js";

const STATE_TEXT = {
  checking: "Cloud: checking…",
  unavailable: "Cloud: not available",
  no_passphrase: "Cloud: no passphrase set",
  locked: "Cloud: locked",
  unlocked: "Cloud: unlocked",
};

/**
 * @param {HTMLElement} root   an empty element
 * @param {object[]} datasets  see shared/sync.js
 * @returns {{ cloud, saveAll(opts?): Promise<boolean>, loadAll(): Promise<void>, refresh(): void }}
 */
export function mountCloudPanel(root, datasets) {
  const pill = el("span", { class: "pill" });
  const detail = el("p", { class: "small muted" });
  const unsaved = el("p", { class: "small" });
  const pass = el("input", { type: "password", autocomplete: "current-password", placeholder: "Passphrase (16 or more characters)", minlength: "16" });
  const pass2 = el("input", { type: "password", autocomplete: "new-password", placeholder: "Type the passphrase again" });
  const remember = el("input", { type: "checkbox" });
  const unlockBtn = el("button", { type: "submit", class: "primary" }, "Unlock");
  const lockBtn = el("button", { type: "button" }, "Lock");
  const saveBtn = el("button", { type: "button", class: "primary" }, "Save to cloud");
  const loadBtn = el("button", { type: "button" }, "Load from cloud");

  const form = el(
    "form",
    { class: "stack" },
    pass,
    pass2,
    el("label", { class: "check" }, remember, " Remember on this device"),
    el("div", { class: "row" }, unlockBtn)
  );
  const actions = el("div", { class: "row" }, saveBtn, loadBtn, lockBtn);
  root.append(el("div", { class: "row" }, pill), detail, form, actions, unsaved);

  const cloud = createCloud({ onState: render });

  function render(state, info) {
    setPill(pill, state === "unlocked" ? "ok" : state === "unavailable" ? "error" : "warn", STATE_TEXT[state] || state);
    detail.textContent =
      state === "unavailable" ? (info || "") + " The page works with browser storage only." :
      state === "no_passphrase" ? "Set a passphrase for your cloud save. Use 5 or more random words. You need it on every device." :
      state === "locked" ? "Type your passphrase to save or load." : "";
    const open = state === "unlocked";
    form.hidden = !(state === "locked" || state === "no_passphrase");
    pass2.hidden = state !== "no_passphrase";
    unlockBtn.textContent = state === "no_passphrase" ? "Set passphrase" : "Unlock";
    actions.hidden = !open;
    refresh();
  }

  function refresh() {
    const names = datasets.filter(hasUnsavedChanges).map((d) => d.label);
    unsaved.textContent = names.length ? "Not saved to the cloud yet: " + names.join(", ") : "";
  }

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    unlockBtn.disabled = true;
    try {
      if (cloud.state === "no_passphrase") {
        if (pass.value !== pass2.value) throw new Error("The two passphrases are different.");
        await cloud.setPassphrase(pass.value, remember.checked);
        toast("Passphrase set. The cloud is unlocked.", "ok");
      } else {
        await cloud.unlock(pass.value, remember.checked);
        toast("Cloud unlocked.", "ok");
      }
      pass.value = pass2.value = "";
    } catch (e) {
      toast(e.message, "error", 5000);
    } finally {
      unlockBtn.disabled = false;
    }
  });

  lockBtn.addEventListener("click", () => cloud.lock());

  async function saveAll({ quiet = false } = {}) {
    if (!cloud.unlocked) {
      if (!quiet) toast("Unlock the cloud first. Your data stays in this browser.", "warn");
      return false;
    }
    const results = [];
    try {
      for (const ds of datasets) results.push([ds.label, await saveDataset(cloud, ds, { quiet })]);
    } catch (e) {
      if (!quiet) toast(e.message + " Your data stays in this browser.", "error", 6000);
      refresh();
      return false;
    }
    refresh();
    if (!quiet) {
      const saved = results.filter(([, r]) => r === "saved").map(([l]) => l);
      const conflicts = results.filter(([, r]) => r === "conflict" || r === "cancelled").map(([l]) => l);
      toast(saved.length ? "Saved to the cloud: " + saved.join(", ") : "The cloud already has the newest data.", "ok");
      if (conflicts.length) toast("Not saved: " + conflicts.join(", "), "warn");
    }
    return results.every(([, r]) => r !== "conflict" && r !== "cancelled");
  }

  async function loadAll() {
    if (!cloud.unlocked) return toast("Unlock the cloud first.", "warn");
    try {
      const loaded = [];
      for (const ds of datasets) if ((await loadDataset(cloud, ds)) === "loaded") loaded.push(ds.label);
      toast(loaded.length ? "Loaded from the cloud: " + loaded.join(", ") : "Nothing new in the cloud.", "ok");
    } catch (e) {
      toast(e.message, "error", 6000);
    }
    refresh();
  }

  saveBtn.addEventListener("click", async () => {
    saveBtn.disabled = true;
    await saveAll();
    saveBtn.disabled = false;
  });
  loadBtn.addEventListener("click", async () => {
    loadBtn.disabled = true;
    await loadAll();
    loadBtn.disabled = false;
  });

  // Best effort: when the page goes to the background, save quietly.
  // A dialog is never shown here; a conflict waits for the next manual save.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && cloud.unlocked && datasets.some(hasUnsavedChanges)) saveAll({ quiet: true });
  });

  return { cloud, saveAll, loadAll, refresh };
}

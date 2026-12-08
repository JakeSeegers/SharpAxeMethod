// Small UI helpers shared by the phone page and the display page.

export const $ = (sel, root = document) => root.querySelector(sel);

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, "");
    else if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

let toastBox;
/** Show a short message. kind: info | ok | warn | error */
export function toast(message, kind = "info", ms = 3500) {
  if (!toastBox) {
    toastBox = el("div", { class: "toasts", role: "status", "aria-live": "polite" });
    document.body.append(toastBox);
  }
  const t = el("div", { class: "toast toast-" + kind }, message);
  toastBox.append(t);
  setTimeout(() => t.remove(), ms);
}

/**
 * Ask the user to pick one choice. Resolves with the value of the choice,
 * or null if the user closes the dialog.
 * choices: [{ label, value, primary? }]
 */
export function choose({ title, message, choices }) {
  return new Promise((resolve) => {
    const dlg = el("dialog", { class: "dialog" });
    const done = (v) => {
      dlg.close();
      dlg.remove();
      resolve(v);
    };
    dlg.append(
      el("h2", {}, title),
      ...(Array.isArray(message) ? message : [message]).map((m) => el("p", {}, m)),
      el(
        "div",
        { class: "dialog-buttons" },
        choices.map((c) => el("button", { class: c.primary ? "primary" : "", onclick: () => done(c.value) }, c.label)),
        el("button", { class: "quiet", onclick: () => done(null) }, "Cancel")
      )
    );
    dlg.addEventListener("cancel", () => done(null));
    document.body.append(dlg);
    dlg.showModal();
  });
}

/**
 * Ask the user for a line of text in a dialog on the page. Use this and not
 * window.prompt(): some phone browsers block prompt() or never show it.
 * Resolves with the text, or null if the user cancels.
 */
export function askText({ title, message = "", value = "", placeholder = "", ok = "OK", secret = false }) {
  return new Promise((resolve) => {
    const dlg = el("dialog", { class: "dialog" });
    const input = el("input", { type: secret ? "password" : "text", value, placeholder, autocomplete: "off", autocapitalize: "off", spellcheck: "false" });
    let result = null;
    const form = el("form", { method: "dialog", class: "stack", onsubmit: (e) => { e.preventDefault(); result = input.value; dlg.close(); } },
      el("h2", {}, title),
      message ? el("p", {}, message) : null,
      input,
      el("div", { class: "dialog-buttons" },
        el("button", { type: "submit", class: "primary" }, ok),
        el("button", { type: "button", class: "quiet", onclick: () => dlg.close() }, "Cancel")));
    dlg.append(form);
    dlg.addEventListener("close", () => { dlg.remove(); resolve(result); });
    document.body.append(dlg);
    dlg.showModal();
    input.focus();
    input.select();
  });
}

/** Set a status pill: <span class="pill" data-state="..."> */
export function setPill(node, state, text) {
  node.dataset.state = state;
  node.textContent = text;
}

export function formatDate(iso) {
  if (!iso) return "no date";
  const d = new Date(iso);
  return isNaN(d) ? iso : d.toLocaleString();
}

/** Save text as a file download. */
export function download(filename, text, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = el("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Ask for a file and return its text. */
export function pickFile(accept) {
  return new Promise((resolve) => {
    const input = el("input", { type: "file", accept });
    input.addEventListener("change", async () => {
      const f = input.files?.[0];
      resolve(f ? { name: f.name, text: await f.text() } : null);
    });
    input.click();
  });
}

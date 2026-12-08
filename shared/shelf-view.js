// The bookshelf view, shared by the main Sharp Axe page and the phone.
// The data comes from the Zotero extension, which keeps the reading shelf and the Zotero key:
//   { shelf: [{ url, title, site, read, addedAt, readAt }],
//     items: [{ key, title, authors, year, url, web, type }],   (the Zotero library: recent, or a search)
//     query, itemsError, at }
// No browser storage and no network here: the page gives the data and does the actions.

import { el } from "./ui.js";

const host = (url) => {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "";
  }
};

function book({ title, sub, read, buttons }) {
  return el("li", { class: "shelf-book" + (read ? " read" : "") },
    el("div", { class: "shelf-text" }, el("span", { class: "shelf-title" }, title || "(no title)"), sub ? el("span", { class: "shelf-sub" }, sub) : ""),
    el("div", { class: "shelf-buttons" }, ...buttons));
}

function section(title, list, empty) {
  return el("section", { class: "shelf-section" },
    el("h3", {}, title, list.length ? el("span", { class: "shelf-count" }, ` (${list.length})`) : ""),
    list.length ? el("ul", { class: "shelf-list" }, ...list) : el("p", { class: "shelf-empty" }, empty));
}

/**
 * @param {HTMLElement} box
 * @param {object|null} data  see above
 * @param {object} o
 * @param {(url: string) => void} o.open          open a page (on this device)
 * @param {(url: string) => void} [o.openThere]   open a page on the computer (the phone only)
 * @param {(url: string, op: "read"|"unread"|"remove"|"save_zotero") => void} o.action
 * @param {(title: string, url: string) => void} [o.task]   make a Sharp Axe to-do from a book
 */
export function renderShelf(box, data, o) {
  if (!data) {
    box.replaceChildren(el("p", { class: "shelf-empty" }, "Loading the bookshelf…"));
    return;
  }
  const btn = (label, fn, cls = "") => el("button", { type: "button", class: cls, onclick: fn }, label);
  const openButtons = (url) => [
    btn(o.openThere ? "Open here" : "Open", () => o.open(url), "primary"),
    o.openThere ? btn("On computer", () => o.openThere(url)) : "",
  ];
  const q = (data.query || "").toLowerCase();
  const shelf = (data.shelf || []).filter((b) => !q || `${b.title} ${b.site} ${b.url}`.toLowerCase().includes(q));
  const toRead = shelf.filter((b) => !b.read).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  const read = shelf.filter((b) => b.read).sort((a, b) => (b.readAt || 0) - (a.readAt || 0));
  const shelfBook = (b) => book({
    title: b.title, sub: b.site || host(b.url), read: b.read,
    buttons: [...openButtons(b.url),
      btn(b.read ? "Not read" : "Read ✓", () => o.action(b.url, b.read ? "unread" : "read")),
      btn("Save to Zotero", () => o.action(b.url, "save_zotero")),
      o.task ? btn("Make a task", () => o.task(b.title || b.url, b.url)) : "",
      btn("Remove", () => o.action(b.url, "remove"), "quiet")],
  });
  const items = (data.items || []).map((it) => book({
    title: it.title, sub: [it.authors, it.year].filter(Boolean).join(", "),
    buttons: [it.url ? openButtons(it.url) : "", it.web ? btn("In Zotero", () => o.open(it.web)) : "",
      o.task ? btn("Make a task", () => o.task(it.title, it.url || it.web || "")) : ""].flat(),
  }));
  box.replaceChildren(
    section("To read", toRead.map(shelfBook), q ? "No match." : "Nothing to read. Add pages with a gesture, or with the extension."),
    section("Read", read.map(shelfBook), q ? "No match." : "Pages you mark as read go here."),
    section(q ? "Zotero library: search" : "Zotero library: recently added", items,
      data.itemsError ? `The Zotero library could not be loaded: ${data.itemsError}` : q ? "No match in your Zotero library." : "No items yet."),
  );
}

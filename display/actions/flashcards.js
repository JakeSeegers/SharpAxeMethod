// Flashcards profile: flip, "knew it", "did not know it", back.
// Decks load from a JSON or CSV file. The decks are kept in browser storage ("decks").
//
// Deck JSON:  { "name": "My deck", "cards": [ { "front": "...", "back": "..." } ] }
//             (a plain array of cards also works)
// Deck CSV:   a header line with the columns front,back (question,answer also works)

import { el, pickFile } from "../../shared/ui.js";
import { parseCsv } from "../../shared/csv.js";
import * as store from "../../shared/store.js";

export function parseDeck(name, text) {
  const trimmed = text.trim();
  let cards;
  let deckName = name.replace(/\.(json|csv)$/i, "");
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const d = JSON.parse(trimmed);
    cards = Array.isArray(d) ? d : d.cards;
    if (!Array.isArray(d) && d.name) deckName = d.name;
  } else {
    cards = parseCsv(text).map((r) => ({ front: r.front ?? r.question ?? r.Front ?? "", back: r.back ?? r.answer ?? r.Back ?? "" }));
  }
  if (!Array.isArray(cards)) throw new Error("No cards found.");
  cards = cards.map((c) => ({ front: String(c.front ?? "").trim(), back: String(c.back ?? "").trim() })).filter((c) => c.front);
  if (!cards.length) throw new Error("No cards found. A card needs a front.");
  return { name: deckName, cards };
}

function newSession(deck) {
  return { queue: deck.cards.map((_, i) => i), pos: 0, flipped: false, known: [], unknown: [], round: 1 };
}

export async function create(root, ctx) {
  let decks = store.load("decks");
  if (!decks || !decks.decks || !Object.keys(decks.decks).length) {
    const sample = await fetch("../decks/sample.json").then((r) => r.json());
    decks = { active: sample.name, decks: { [sample.name]: sample.cards } };
    store.save("decks", decks, store.DEFAULT_TIME);
  }
  let deck = null;
  let state = null;

  const picker = el("select", { "aria-label": "Deck" });
  const loadBtn = el("button", {}, "Load deck (JSON or CSV)");
  const card = el("div", { class: "card", tabindex: "-1" });
  const progress = el("p", { class: "muted small" });
  const buttons = el("div", { class: "row" });
  root.append(el("div", { class: "row" }, el("h2", {}, "Flashcards"), picker, loadBtn), progress, card, buttons);

  function useDeck(name) {
    const cards = decks.decks[name];
    if (!cards) return;
    deck = { name, cards };
    if (decks.active !== name) {
      decks.active = name;
      store.save("decks", decks);
      ctx.onDataChange?.();
    }
    state = newSession(deck);
    render();
  }

  function renderPicker() {
    picker.replaceChildren(...Object.keys(decks.decks).map((n) => el("option", { value: n, selected: n === decks.active }, `${n} (${decks.decks[n].length})`)));
  }

  picker.addEventListener("change", () => useDeck(picker.value));
  loadBtn.addEventListener("click", async () => {
    const f = await pickFile(".json,.csv,application/json,text/csv");
    if (!f) return;
    try {
      const d = parseDeck(f.name, f.text);
      decks.decks[d.name] = d.cards;
      decks.active = d.name;
      store.save("decks", decks);
      ctx.onDataChange?.();
      renderPicker();
      useDeck(d.name);
      ctx.toast(`Loaded "${d.name}" with ${d.cards.length} cards.`, "ok");
    } catch (e) {
      ctx.toast("Could not read the deck: " + e.message, "error", 6000);
    }
  });

  function render() {
    renderPicker();
    if (!deck) return;
    const done = state.pos >= state.queue.length;
    progress.textContent = `${deck.name} · round ${state.round} · card ${Math.min(state.pos + 1, state.queue.length)} of ${state.queue.length} · knew ${state.known.length} · did not know ${state.unknown.length}`;
    if (done) {
      card.className = "card done";
      card.replaceChildren(
        el("p", { class: "card-label" }, "Round complete"),
        el("p", { class: "card-text" }, `Knew it: ${state.known.length}. Did not know it: ${state.unknown.length}.`),
        el("div", { class: "row" },
          state.unknown.length ? el("button", { class: "primary", onclick: () => api.run({ type: "review" }, "mouse") }, "Review the cards that I did not know") : null,
          el("button", { onclick: () => api.run({ type: "restart" }, "mouse") }, "Start the deck again"))
      );
    } else {
      const c = deck.cards[state.queue[state.pos]];
      card.className = "card" + (state.flipped ? " flipped" : "");
      card.replaceChildren(
        el("p", { class: "card-label" }, state.flipped ? "Back" : "Front"),
        el("p", { class: "card-text" }, state.flipped ? c.back : c.front)
      );
    }
    buttons.replaceChildren(
      ...["flip", "unknown", "knew", "back"].map((a) => el("button", { disabled: done && a !== "back", onclick: () => api.run(a, "mouse") }, actions[a].label))
    );
  }

  const step = (key) => {
    if (state.pos >= state.queue.length) return;
    const idx = state.queue[state.pos];
    state = { ...state, [key]: [...state[key], idx], pos: state.pos + 1, flipped: false };
  };

  const actions = {
    flip: { label: "Flip", run: () => (state = { ...state, flipped: !state.flipped }) },
    knew: { label: "Knew it", run: () => step("known") },
    unknown: { label: "Did not know it", run: () => step("unknown") },
    back: { label: "Back", undo: true },
    review: { label: "Review", hidden: true, run: () => (state = { queue: [...state.unknown], pos: 0, flipped: false, known: [], unknown: [], round: state.round + 1 }) },
    restart: { label: "Restart", hidden: true, run: () => (state = newSession(deck)) },
  };

  const api = {
    actions,
    getState: () => structuredClone(state),
    setState: (s) => {
      state = s;
      render();
    },
    render,
    run: null,
    /** Called after decks are loaded from the cloud. */
    reload() {
      decks = store.load("decks") || decks;
      useDeck(decks.decks[decks.active] ? decks.active : Object.keys(decks.decks)[0]);
    },
  };
  useDeck(decks.decks[decks.active] ? decks.active : Object.keys(decks.decks)[0]);
  return api;
}

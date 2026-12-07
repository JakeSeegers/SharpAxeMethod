// Custom profile: no built-in screen. It shows one button for each gesture of
// the profile, so every action also works with the mouse. Use general actions
// (messages, counters, webhooks, sequences, ...) in its mapping.

import { el } from "../../shared/ui.js";

export function create(root, ctx) {
  const box = el("div", { class: "custom-grid" });
  const title = el("h2", {});
  const note = el("p", { class: "muted small" }, "Select Edit next to a gesture (left) to choose its action. Select a button to do the action with the mouse.");
  root.append(title, note, box);

  function render() {
    const p = ctx.profile();
    title.textContent = p.label;
    const entries = Object.entries(p.gestures || {});
    box.replaceChildren(
      ...(entries.length
        ? entries.map(([g, a]) =>
            el("button", { class: "custom-button", onclick: () => ctx.runGesture(g) },
              el("strong", {}, ctx.label(g)), el("span", { class: "small muted" }, ctx.describe(a))))
        : [el("p", { class: "muted" }, "This profile has no gestures yet.")])
    );
  }

  render();
  return {
    actions: {},
    getState: () => null,
    setState: () => render(),
    render,
  };
}

// Panels profile: open and close sections, move between sections.
// Content comes from content/panels.json.

import { el } from "../../shared/ui.js";

export async function create(root) {
  const content = await fetch("../content/panels.json").then((r) => r.json());
  const sections = content.sections || [];
  let state = { index: 0, open: false };

  const list = el("div", { class: "panels" });
  root.append(el("h2", {}, content.title || "Panels"), list);

  function render() {
    list.replaceChildren(
      ...sections.map((s, i) => {
        const current = i === state.index;
        const open = current && state.open;
        return el(
          "section",
          { class: "panel-item" + (current ? " current" : "") },
          el("button", {
            class: "panel-head",
            "aria-expanded": open,
            onclick: () => {
              // Mouse: select a section, or open/close the selected one.
              if (state.index === i) api.run("toggle", "mouse");
              else api.run({ type: "select", index: i }, "mouse");
            },
          }, (open ? "▾ " : "▸ ") + s.title),
          open ? el("div", { class: "panel-body" }, s.body) : null
        );
      })
    );
    list.querySelector(".current")?.scrollIntoView({ block: "nearest" });
  }

  const actions = {
    toggle: { label: "Open / close", run: () => (state = { ...state, open: !state.open }) },
    next: { label: "Next section", run: () => (state = { index: Math.min(sections.length - 1, state.index + 1), open: state.open }) },
    prev: { label: "Previous section", run: () => (state = { index: Math.max(0, state.index - 1), open: state.open }) },
    select: { label: "Select", hidden: true, run: (a) => (state = { index: a.index, open: false }) },
  };

  const api = {
    actions,
    getState: () => ({ ...state }),
    setState: (s) => {
      state = { ...s };
      render();
    },
    render,
    run: null, // set by the display page
  };
  render();
  return api;
}

// Timer profile: start, pause, add 5 minutes, reset.

import { el } from "../../shared/ui.js";
import * as store from "../../shared/store.js";

const DEFAULT_MINUTES = 25;

export function create(root, ctx) {
  const minutes = store.getSetting("timerMinutes", DEFAULT_MINUTES);
  let state = { durationMs: minutes * 60_000, remainingMs: minutes * 60_000, runningSince: null };
  let tick = null;
  let rang = false;

  const face = el("div", { class: "timer-face", role: "timer", "aria-live": "off" });
  const note = el("p", { class: "muted" });
  const minutesInput = el("input", { type: "number", min: "1", max: "180", value: String(minutes), "aria-label": "Minutes" });
  const buttons = el("div", { class: "row" });
  root.append(
    el("h2", {}, "Timer"),
    face,
    note,
    buttons,
    el("label", { class: "row small" }, "Length after reset (minutes):", minutesInput)
  );

  minutesInput.addEventListener("change", () => {
    const m = Math.max(1, Math.min(180, Number(minutesInput.value) || DEFAULT_MINUTES));
    minutesInput.value = m;
    store.setSetting("timerMinutes", m);
  });

  const remaining = () => (state.runningSince ? state.remainingMs - (Date.now() - state.runningSince) : state.remainingMs);

  function render() {
    const ms = Math.max(0, remaining());
    const total = Math.ceil(ms / 1000);
    face.textContent = `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
    face.classList.toggle("running", !!state.runningSince);
    face.classList.toggle("finished", ms <= 0);
    note.textContent = ms <= 0 ? "Time is up." : state.runningSince ? "Running" : "Paused";
    buttons.replaceChildren(
      el("button", { class: "primary", onclick: () => api.run("toggle", "mouse") }, state.runningSince ? "Pause" : "Start"),
      el("button", { onclick: () => api.run("add5", "mouse") }, "+5 minutes"),
      el("button", { onclick: () => api.run("reset", "mouse") }, "Reset")
    );
    if (ms <= 0 && state.runningSince && !rang) {
      rang = true;
      ctx.alarm?.();
    }
  }

  function setTicking() {
    clearInterval(tick);
    tick = state.runningSince ? setInterval(render, 250) : null;
  }

  const actions = {
    toggle: {
      label: "Start / pause",
      run: () => {
        if (state.runningSince) state = { ...state, remainingMs: Math.max(0, remaining()), runningSince: null };
        else if (remaining() > 0) state = { ...state, runningSince: Date.now() };
        setTicking();
      },
    },
    add5: {
      label: "+5 minutes",
      run: () => {
        rang = false;
        state = state.runningSince
          ? { ...state, remainingMs: Math.max(0, remaining()) + 300_000, runningSince: Date.now() }
          : { ...state, remainingMs: Math.max(0, state.remainingMs) + 300_000 };
      },
    },
    reset: {
      label: "Reset",
      run: () => {
        rang = false;
        const d = store.getSetting("timerMinutes", DEFAULT_MINUTES) * 60_000;
        state = { durationMs: d, remainingMs: d, runningSince: null };
        setTicking();
      },
    },
  };

  const api = {
    actions,
    // Undo restores the remaining time. A running timer comes back running from that time.
    getState: () => ({ ...state, remainingMs: Math.max(0, remaining()), runningSince: state.runningSince ? Date.now() : null }),
    setState: (s) => {
      state = { ...s, runningSince: s.runningSince ? Date.now() : null };
      rang = remaining() <= 0;
      setTicking();
      render();
    },
    render,
    run: null,
    destroy: () => clearInterval(tick),
  };
  render();
  return api;
}

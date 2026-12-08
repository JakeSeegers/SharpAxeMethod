// Runs actions on the display page: module actions and general actions.
// Each run returns an undo function when the action can be undone
// (module actions and counters). Web requests, speech and links cannot be undone.

import { normalizeAction, fillTemplate, bodyMode, applyCounter, describeAction } from "./custom-actions.js";

/**
 * ctx = {
 *   module(): the active profile module ({ actions, getState, setState, render })
 *   profile(): the active profile object
 *   switchProfile(to): Promise   to = profile id, "next" or "previous"
 *   relay(): the relay connection or null
 *   counters(): object, setCounters(obj)
 *   secrets(): object
 *   message(text, seconds), toast(text, kind)
 *   undo(): undo the last action
 * }
 */
export function createRunner(ctx) {
  let audio = null;

  function vars(event) {
    const t = event?.time ? new Date(event.time) : new Date();
    return {
      gesture: event?.gesture ?? "",
      label: event?.label ?? "",
      confidence: event?.confidence ?? "",
      time: t.toISOString(),
      timestamp: t.getTime(),
      profile: ctx.profile()?.id ?? "",
      source: event?.source ?? "",
    };
  }

  function fill(text, event, mode) {
    return fillTemplate(text, { vars: vars(event), counters: ctx.counters(), secrets: ctx.secrets() }, mode);
  }

  function parseJsonTemplate(text, event) {
    const filled = fill(text, event, "json");
    try {
      return JSON.parse(filled);
    } catch {
      return filled; // not JSON: send the text
    }
  }

  function tone(freq, ms, delay = 0) {
    try {
      audio ||= new (window.AudioContext || window.webkitAudioContext)();
      const o = audio.createOscillator();
      const g = audio.createGain();
      const t0 = audio.currentTime + delay;
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.2, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + ms / 1000);
      o.connect(g).connect(audio.destination);
      o.start(t0);
      o.stop(t0 + ms / 1000);
    } catch {
      /* no sound */
    }
  }

  async function webhook(a, event) {
    const method = a.method || "POST";
    const url = fill(a.url, event, "url");
    const init = { method, mode: a.noCors ? "no-cors" : "cors" };
    if (method !== "GET" && method !== "DELETE" && a.body) {
      init.body = fill(a.body, event, bodyMode(a.contentType));
      if (!a.noCors) init.headers = { "Content-Type": a.contentType || "application/json" };
    }
    if (!a.noCors && a.headers && String(a.headers).trim()) {
      init.headers = { ...(init.headers || {}), ...JSON.parse(fill(a.headers, event, "json")) };
    }
    try {
      const res = await fetch(url, init);
      if (!a.noCors && !res.ok) ctx.toast(`Webhook answered ${res.status}.`, "warn");
    } catch {
      ctx.toast("Webhook failed. The service can block browser requests (try no-cors) or the network blocks it.", "error", 6000);
    }
  }

  /** Run one action. Returns an undo function or null. */
  async function run(action, event = null) {
    const mod = ctx.module();
    const a = normalizeAction(action, mod?.actions || {});
    if (!a) return null;
    switch (a.type) {
      case "module": {
        const def = mod?.actions[a.name];
        if (def?.undo) {
          ctx.undo();
          return null;
        }
        if (!def?.run) {
          ctx.toast(`"${a.name}" is not an action of the profile ${ctx.profile()?.label}.`, "warn");
          return null;
        }
        const state = mod.getState();
        def.run(a.args || a);
        mod.render();
        return () => mod.setState(state);
      }
      case "sequence": {
        const undos = [];
        for (const step of a.actions) {
          if (step.type === "undo") {
            ctx.undo();
            continue;
          }
          const u = await run(step, event);
          if (u) undos.push(u);
        }
        return undos.length ? () => undos.reverse().forEach((u) => u()) : null;
      }
      case "undo":
        ctx.undo();
        return null;
      case "none":
      case "phone": // the phone does this one itself
      case "zotero": // the Zotero extension does this one
        return null;
      case "sharpaxe": // the main Sharp Axe page does this one (ctx.sharpaxe exists only there)
        ctx.sharpaxe?.(a.command, event);
        return null;
      case "message":
        ctx.message(fill(a.text, event), Number(a.seconds) || 3);
        return null;
      case "speak": {
        if (!("speechSynthesis" in window)) {
          ctx.toast("This browser cannot speak.", "warn");
          return null;
        }
        const u = new SpeechSynthesisUtterance(fill(a.text, event));
        u.rate = Math.min(2, Math.max(0.5, Number(a.rate) || 1));
        if (a.lang) u.lang = a.lang;
        speechSynthesis.speak(u);
        return null;
      }
      case "sound": {
        const times = Math.min(10, Math.max(1, Number(a.repeat) || 1));
        const ms = Math.min(3000, Math.max(30, Number(a.ms) || 200));
        for (let i = 0; i < times; i++) tone(Number(a.frequency) || 660, ms, (i * (ms + 120)) / 1000);
        return null;
      }
      case "counter": {
        const before = ctx.counters();
        ctx.setCounters(applyCounter(before, a));
        return () => ctx.setCounters(before);
      }
      case "profile":
        await ctx.switchProfile(a.to);
        return null; // a profile switch clears the undo list
      case "webhook":
        webhook(a, event); // do not wait: the next action does not depend on the answer
        return null;
      case "open": {
        const w = window.open(fill(a.url, event, "url"), a.target || "gesture-link");
        if (!w) ctx.toast("The browser blocked the new tab. Allow pop-ups for this site.", "warn", 6000);
        return null;
      }
      case "app": {
        const bc = new BroadcastChannel(a.channel);
        bc.postMessage(parseJsonTemplate(a.message, event));
        bc.close();
        return null;
      }
      case "room": {
        const r = ctx.relay();
        if (!r?.broadcast) ctx.toast("No relay connection.", "warn");
        else await r.broadcast(a.event || "action", parseJsonTemplate(a.message, event));
        return null;
      }
      case "notify": {
        if (!("Notification" in window)) ctx.toast("This browser has no notifications.", "warn");
        else if (Notification.permission !== "granted") ctx.toast("Notifications are not allowed. Allow them in the action editor.", "warn", 6000);
        else new Notification(fill(a.title, event), { body: fill(a.body, event) });
        return null;
      }
      case "copy":
        try {
          await navigator.clipboard.writeText(fill(a.text, event));
        } catch {
          ctx.toast("The browser did not allow the copy. Click the page one time, then try again.", "warn");
        }
        return null;
      case "wait":
        await new Promise((r) => setTimeout(r, Math.min(60_000, Math.max(0, Number(a.ms) || 0))));
        return null;
      default:
        ctx.toast(`Unknown action type "${a.type}".`, "warn");
        return null;
    }
  }

  return { run, describe: (a) => describeAction(a, ctx.module()?.actions || {}) };
}

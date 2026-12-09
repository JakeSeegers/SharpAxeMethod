// General actions: actions that work in every profile.
//
// In a profile, the value for a gesture (or a key) can be:
//   "next"                                  a name: an action of the profile module, or a general action without settings ("undo")
//   { "type": "speak", "text": "Next card" } an object: a general action with settings
//   [ action, action, ... ]                 a list: a sequence, done in order
//
// Text settings can use placeholders. See fillTemplate().
//
// This file has no browser code at the top level, so Node tests can import it.

// Commands of the Zotero Chrome extension. The extension does them when it is in the same room.
export const ZOTERO_COMMANDS = {
  save_zotero: "Save this page to Zotero",
  read_later: "Add this page to the reading shelf",
  mark_read: "Mark this page as read",
  open_shelf: "Open the bookshelf",
  open_zotero: "Open the Zotero web library",
};

// Actions of the main Sharp Axe page. The Sharp Axe page does them when it is open.
export const SHARPAXE_COMMANDS = {
  complete_task: "Complete the current task",
  next_task: "Skip to the next task",
  timer_toggle: "Start / pause the focus timer",
  timer_reset: "Reset the focus timer",
  next_step: "Next step",
  previous_step: "Previous step",
  open_focus: "Open the focus step (triage)",
  open_home: "Open the home list",
  break_down: "Break the current task into steps (Claude)",
};

// Actions the phone does itself.
export const PHONE_COMMANDS = {
  open_shelf: "Open the bookshelf on the phone",
};

export const ACTION_TYPES = {
  undo: { label: "Undo", fields: [] },
  none: { label: "Do nothing", fields: [] },
  message: {
    label: "Show a message",
    fields: [
      { key: "text", label: "Text", type: "textarea", required: true },
      { key: "seconds", label: "Seconds on screen", type: "number", default: 3 },
    ],
  },
  speak: {
    label: "Speak text",
    fields: [
      { key: "text", label: "Text", type: "text", required: true },
      { key: "rate", label: "Speed (0.5–2)", type: "number", default: 1 },
      { key: "lang", label: "Language (for example en-US)", type: "text" },
    ],
  },
  sound: {
    label: "Play a sound",
    fields: [
      { key: "frequency", label: "Pitch (Hz)", type: "number", default: 660 },
      { key: "ms", label: "Length (ms)", type: "number", default: 200 },
      { key: "repeat", label: "Times", type: "number", default: 1 },
    ],
  },
  counter: {
    label: "Counter",
    fields: [
      { key: "name", label: "Counter name", type: "text", required: true, default: "reps" },
      { key: "op", label: "Operation", type: "select", options: ["add", "subtract", "set", "reset"], default: "add" },
      { key: "amount", label: "Amount", type: "number", default: 1 },
    ],
  },
  profile: {
    label: "Switch profile",
    fields: [{ key: "to", label: "Profile id, or next / previous", type: "text", required: true, default: "next" }],
  },
  webhook: {
    label: "Webhook (send a web request)",
    fields: [
      { key: "url", label: "URL", type: "text", required: true },
      { key: "method", label: "Method", type: "select", options: ["POST", "GET", "PUT", "PATCH", "DELETE"], default: "POST" },
      { key: "contentType", label: "Body type", type: "select", options: ["application/json", "text/plain", "application/x-www-form-urlencoded"], default: "application/json" },
      { key: "body", label: "Body", type: "textarea", default: '{ "gesture": "{{gesture}}", "confidence": {{confidence}}, "time": "{{time}}" }' },
      { key: "headers", label: "Extra headers (JSON object)", type: "textarea" },
      { key: "noCors", label: "Send without reading the answer (no-cors). Use this for services that block browsers (for example IFTTT).", type: "checkbox", default: false },
    ],
  },
  open: {
    label: "Open a link",
    fields: [
      { key: "url", label: "URL", type: "text", required: true },
      { key: "target", label: "Window name (the same name reuses one tab)", type: "text", default: "gesture-link" },
    ],
  },
  app: {
    label: "Message to an app on this site",
    fields: [
      { key: "channel", label: "Channel name", type: "text", required: true, default: "sharp-axe" },
      { key: "message", label: "Message (JSON)", type: "textarea", default: '{ "gesture": "{{gesture}}" }' },
    ],
  },
  room: {
    label: "Message to the relay room",
    fields: [
      { key: "event", label: "Event name", type: "text", required: true, default: "action" },
      { key: "message", label: "Message (JSON)", type: "textarea", default: '{ "gesture": "{{gesture}}" }' },
    ],
  },
  notify: {
    label: "Notification",
    fields: [
      { key: "title", label: "Title", type: "text", required: true },
      { key: "body", label: "Text", type: "text" },
    ],
  },
  copy: { label: "Copy text", fields: [{ key: "text", label: "Text", type: "textarea", required: true }] },
  sharpaxe: {
    label: "Sharp Axe app",
    fields: [{ key: "command", label: "Command", type: "select", options: Object.keys(SHARPAXE_COMMANDS), labels: SHARPAXE_COMMANDS, default: "complete_task" }],
  },
  phone: {
    label: "Phone",
    fields: [{ key: "command", label: "Command", type: "select", options: Object.keys(PHONE_COMMANDS), labels: PHONE_COMMANDS, default: "open_shelf" }],
  },
  zotero: {
    label: "Zotero extension (Chrome)",
    fields: [{ key: "command", label: "Command", type: "select", options: Object.keys(ZOTERO_COMMANDS), labels: ZOTERO_COMMANDS, default: "save_zotero" }],
  },
  wait: { label: "Wait (in a sequence)", fields: [{ key: "ms", label: "Milliseconds", type: "number", default: 500 }] },
};

/**
 * Bring an action from a profile into one form:
 *   { type: "module", name, args? }  an action of the profile module (args: its settings)
 *   { type: "sequence", actions: [...] }
 *   { type: <general type>, ...settings }
 * Returns null for an empty action.
 */
export function normalizeAction(a, moduleActions = {}) {
  if (a === null || a === undefined || a === "") return null;
  if (Array.isArray(a)) return { type: "sequence", actions: a.map((x) => normalizeAction(x, moduleActions)).filter(Boolean) };
  if (typeof a === "string") {
    if (moduleActions[a]) return { type: "module", name: a };
    if (ACTION_TYPES[a]) return withDefaults({ type: a });
    return { type: "module", name: a }; // unknown name: the page reports it when it runs
  }
  if (typeof a === "object") {
    if (a.type === "sequence") return { type: "sequence", actions: (a.actions || []).map((x) => normalizeAction(x, moduleActions)).filter(Boolean) };
    if (a.type === "module") return { type: "module", name: String(a.name || ""), args: a.args };
    // An object whose type is a module action (for example { type: "select", index: 2 }).
    if (moduleActions[a.type] && !ACTION_TYPES[a.type]) return { type: "module", name: a.type, args: a };
    return withDefaults(a);
  }
  return null;
}

function withDefaults(a) {
  const def = ACTION_TYPES[a.type];
  if (!def) return { ...a };
  const out = { ...a };
  for (const f of def.fields) if (out[f.key] === undefined && f.default !== undefined) out[f.key] = f.default;
  return out;
}

/** Problems with an action, as text. An empty list means that the action is valid. */
export function validateAction(a, moduleActions = {}) {
  const n = normalizeAction(a, moduleActions);
  if (!n) return [];
  if (n.type === "sequence") return n.actions.flatMap((x, i) => validateAction(x, moduleActions).map((p) => `step ${i + 1}: ${p}`));
  if (n.type === "module") return moduleActions[n.name] ? [] : [`"${n.name}" is not an action of this profile`];
  const def = ACTION_TYPES[n.type];
  if (!def) return [`unknown action type "${n.type}"`];
  const problems = [];
  for (const f of def.fields) {
    const v = n[f.key];
    if (f.required && (v === undefined || v === null || String(v).trim() === "")) problems.push(`"${f.label}" is empty`);
    if (f.type === "select" && v !== undefined && !f.options.includes(v)) problems.push(`"${f.label}" must be one of ${f.options.join(", ")}`);
    if (f.type === "number" && v !== undefined && v !== "" && !Number.isFinite(Number(v))) problems.push(`"${f.label}" must be a number`);
  }
  if (n.type === "webhook" || n.type === "open") {
    if (n.url && !/^https?:\/\//i.test(n.url.replace(/\{\{[^}]*\}\}/g, "x"))) problems.push("the URL must start with https:// or http://");
  }
  if (n.type === "webhook" && n.headers && String(n.headers).trim()) {
    try {
      const h = JSON.parse(n.headers);
      if (typeof h !== "object" || Array.isArray(h)) problems.push("extra headers must be a JSON object");
    } catch {
      problems.push("extra headers are not valid JSON");
    }
  }
  return problems;
}

/** Short human text for an action, for the mapping table and the overlay. */
export function describeAction(a, moduleActions = {}) {
  const n = normalizeAction(a, moduleActions);
  if (!n) return "No action";
  switch (n.type) {
    case "module": return moduleActions[n.name]?.label || n.name;
    case "sequence": return n.actions.map((x) => describeAction(x, moduleActions)).join(" → ") || "Empty sequence";
    case "message": return `Show “${short(n.text)}”`;
    case "speak": return `Speak “${short(n.text)}”`;
    case "sound": return "Sound";
    case "counter": return n.op === "reset" ? `Reset ${n.name}` : n.op === "set" ? `${n.name} = ${n.amount}` : `${n.name} ${n.op === "subtract" ? "−" : "+"}${n.amount}`;
    case "profile": return `Switch profile (${n.to})`;
    case "webhook": return `Webhook ${n.method} ${hostOf(n.url)}`;
    case "open": return `Open ${hostOf(n.url)}`;
    case "app": return `Message to app “${n.channel}”`;
    case "room": return `Room message “${n.event}”`;
    case "notify": return `Notify “${short(n.title)}”`;
    case "copy": return "Copy text";
    case "wait": return `Wait ${n.ms} ms`;
    case "zotero": return `Zotero: ${ZOTERO_COMMANDS[n.command] || n.command}`;
    case "sharpaxe": return `Sharp Axe: ${SHARPAXE_COMMANDS[n.command] || n.command}`;
    case "phone": return `Phone: ${PHONE_COMMANDS[n.command] || n.command}`;
    default: return ACTION_TYPES[n.type]?.label || n.type;
  }
}

function short(s, max = 24) {
  s = String(s ?? "");
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

function hostOf(url) {
  try {
    return new URL(String(url).replace(/\{\{[^}]*\}\}/g, "x")).host;
  } catch {
    return short(url, 30);
  }
}

/**
 * Replace placeholders in text.
 *   {{gesture}} {{label}} {{confidence}} {{time}} {{timestamp}} {{profile}} {{source}}
 *   {{counter.NAME}}  value of a counter
 *   {{secret.NAME}}   value from the Secrets panel (never stored in the repository or the cloud)
 * mode: "text" (as is), "url" (URL-encoded), "json" (escaped for a JSON string)
 * An unknown placeholder becomes empty text.
 */
export function fillTemplate(text, ctx, mode = "text") {
  return String(text ?? "").replace(/\{\{\s*([a-zA-Z_]+)(?:\.([A-Za-z0-9_-]+))?\s*\}\}/g, (_, key, sub) => {
    let v;
    if (key === "counter") v = ctx.counters?.[sub] ?? 0;
    else if (key === "secret") v = ctx.secrets?.[sub] ?? "";
    else v = ctx.vars?.[key] ?? "";
    v = String(v);
    if (mode === "url") return encodeURIComponent(v);
    if (mode === "json") return JSON.stringify(v).slice(1, -1);
    return v;
  });
}

/** Template mode for the body of a webhook. */
export function bodyMode(contentType) {
  if (/json/i.test(contentType || "")) return "json";
  if (/urlencoded/i.test(contentType || "")) return "url";
  return "text";
}

/** Apply a counter action to a counters object. Returns a new object. */
export function applyCounter(counters, a) {
  const out = { ...counters };
  const cur = Number(out[a.name]) || 0;
  const amount = Number(a.amount);
  const n = Number.isFinite(amount) ? amount : 1;
  if (a.op === "reset") out[a.name] = 0;
  else if (a.op === "set") out[a.name] = n;
  else if (a.op === "subtract") out[a.name] = cur - n;
  else out[a.name] = cur + n;
  return out;
}

export { gestureId, labelFromId } from "../shared/names.js";

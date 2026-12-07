// Relay: sends gesture events between the pages of one room.
//
// Every input source (the phone page now; a watch or a webcam later) sends the
// same event format through this module:
//
//   { gesture: "circle", confidence: 0.91, time: 1733580000000, source: "phone", label?: "Circle" }
//
// Only gesture events go through the relay. Raw sensor data never does.
//
// connectRelay() picks the Supabase Realtime Broadcast relay when CONFIG has a
// Supabase URL and key. Otherwise it uses a local relay (BroadcastChannel) that
// works only between tabs of one browser. The local relay is for development.

import { CONFIG } from "./config.js";
import { getSupabase, supabaseConfigured } from "./supabase.js";

/** The built-in gestures. On the phone you can rename them, delete them, and add your own. */
export const DEFAULT_GESTURES = [
  { id: "circle", label: "Circle" },
  { id: "flick_right", label: "Flick right" },
  { id: "flick_left", label: "Flick left" },
  { id: "twist", label: "Twist" },
];
export const GESTURE_NAMES = DEFAULT_GESTURES.map((g) => g.id);
const NAME_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;
const ROOM_PATTERN = /^[A-Za-z0-9]{8,32}$/;

/** Make a random room code with no characters that look the same (0/O, 1/l/I). */
export function makeRoomCode(length = CONFIG.roomCodeLength) {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  // 256 is not a multiple of the alphabet length; reject high bytes to keep it uniform.
  let out = "";
  let i = 0;
  while (out.length < length) {
    if (i >= bytes.length) {
      crypto.getRandomValues(bytes);
      i = 0;
    }
    const b = bytes[i++];
    if (b < 256 - (256 % alphabet.length)) out += alphabet[b % alphabet.length];
  }
  return out;
}

export function isValidRoom(room) {
  return typeof room === "string" && ROOM_PATTERN.test(room);
}

/** Check and clean an event that came from the relay. Returns null if it is not valid. */
export function cleanEvent(e) {
  if (!e || typeof e !== "object") return null;
  if (typeof e.gesture !== "string" || !NAME_PATTERN.test(e.gesture)) return null;
  const confidence = Number(e.confidence);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) return null;
  const time = Number(e.time);
  return {
    gesture: e.gesture,
    confidence,
    time: Number.isFinite(time) ? time : Date.now(),
    source: typeof e.source === "string" && NAME_PATTERN.test(e.source) ? e.source : "unknown",
    // Optional readable name, for custom gestures (plain text, at most 40 characters).
    label: typeof e.label === "string" ? e.label.replace(/[\u0000-\u001f]/g, "").slice(0, 40) : undefined,
  };
}

export function relayKind() {
  return supabaseConfigured() ? "supabase" : "local";
}

/**
 * Connect to a room.
 * @param {object} p
 * @param {string} p.room
 * @param {string} p.role         "phone" or "display" (or a future source name)
 * @param {(e: object) => void} [p.onGesture]
 * @param {(status: string, detail?: string) => void} [p.onStatus]  connecting | connected | error | closed
 * @param {(roles: string[]) => void} [p.onPeers]  roles of the OTHER pages in the room
 * @returns {Promise<{ kind: string, send(e: object): Promise<boolean>, broadcast(event: string, payload: any): Promise<boolean>, close(): void }>}
 *   send() sends a gesture event. broadcast() sends any other message to the room
 *   (for clients outside these pages; the gesture pages ignore it).
 */
export async function connectRelay(p) {
  if (!isValidRoom(p.room)) throw new Error("Room code is not valid");
  const handlers = {
    onGesture: (e) => {
      const c = cleanEvent(e);
      if (c) p.onGesture?.(c);
    },
    onStatus: p.onStatus || (() => {}),
    onPeers: p.onPeers || (() => {}),
  };
  return relayKind() === "supabase" ? connectSupabase(p, handlers) : connectLocal(p, handlers);
}

async function connectSupabase({ room, role }, h) {
  h.onStatus("connecting");
  let client;
  try {
    client = await getSupabase();
  } catch (e) {
    h.onStatus("error", e.message);
    throw e;
  }
  const me = role + "-" + makeRoomCode(6);
  const channel = client.channel("gesture-room-" + room, {
    config: { broadcast: { self: false, ack: false }, presence: { key: me } },
  });

  channel.on("broadcast", { event: "gesture" }, ({ payload }) => h.onGesture(payload));
  channel.on("presence", { event: "sync" }, () => {
    const state = channel.presenceState();
    const roles = [];
    for (const [key, metas] of Object.entries(state)) {
      if (key === me) continue;
      for (const m of metas) roles.push(m.role);
    }
    h.onPeers(roles);
  });

  channel.subscribe(async (status, err) => {
    if (status === "SUBSCRIBED") {
      h.onStatus("connected");
      try {
        await channel.track({ role, since: Date.now() });
      } catch (e) {
        console.warn("Presence track failed", e);
      }
    } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
      h.onStatus("error", err?.message || status);
    } else if (status === "CLOSED") {
      h.onStatus("closed");
    }
  });

  return {
    kind: "supabase",
    async send(e) {
      try {
        const r = await channel.send({ type: "broadcast", event: "gesture", payload: e });
        return r === "ok";
      } catch (err) {
        console.warn("Send failed", err);
        return false;
      }
    },
    async broadcast(event, payload) {
      if (event === "gesture" || !/^[a-z][a-z0-9_-]{0,31}$/i.test(event)) return false;
      try {
        return (await channel.send({ type: "broadcast", event, payload })) === "ok";
      } catch {
        return false;
      }
    },
    close() {
      client.removeChannel(channel);
    },
  };
}

function connectLocal({ room, role }, h) {
  const bc = new BroadcastChannel("gesture-room-" + room);
  const me = role + "-" + makeRoomCode(6);
  const seen = new Map(); // id -> { role, at }
  let lastPeers = "";

  function reportPeers() {
    const now = Date.now();
    for (const [id, v] of seen) if (now - v.at > 5000) seen.delete(id);
    const roles = [...seen.values()].map((v) => v.role);
    const key = roles.sort().join(",");
    if (key !== lastPeers) {
      lastPeers = key;
      h.onPeers(roles);
    }
  }

  bc.onmessage = ({ data }) => {
    if (!data || data.from === me) return;
    if (data.type === "hello") {
      seen.set(data.from, { role: data.role, at: Date.now() });
      reportPeers();
    } else if (data.type === "bye") {
      seen.delete(data.from);
      reportPeers();
    } else if (data.type === "gesture") h.onGesture(data.payload);
  };
  const hello = () => bc.postMessage({ type: "hello", from: me, role });
  hello();
  const timer = setInterval(() => {
    hello();
    reportPeers();
  }, 2000);
  h.onStatus("connected", "local test relay");

  return Promise.resolve({
    kind: "local",
    async send(e) {
      bc.postMessage({ type: "gesture", from: me, payload: e });
      return true;
    },
    async broadcast(event, payload) {
      if (event === "gesture") return false;
      bc.postMessage({ type: "message", event, from: me, payload });
      return true;
    },
    close() {
      clearInterval(timer);
      bc.postMessage({ type: "bye", from: me });
      bc.close();
      h.onStatus("closed");
    },
  });
}

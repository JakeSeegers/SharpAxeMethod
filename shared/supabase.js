// One Supabase client per page, loaded only when it is needed.

import { CONFIG } from "./config.js";

let clientPromise = null;
const heartbeatListeners = new Set();

/** Listen to the Realtime keep-alive results: "sent", "ok", "error", "timeout", "disconnected". */
export function onHeartbeat(fn) {
  heartbeatListeners.add(fn);
  return () => heartbeatListeners.delete(fn);
}

export function supabaseConfigured() {
  return !!(CONFIG.supabaseUrl && CONFIG.supabasePublishableKey);
}

export function getSupabase() {
  if (!supabaseConfigured()) return Promise.reject(new Error("Supabase is not configured in shared/config.js."));
  if (!clientPromise) {
    clientPromise = import(CONFIG.supabaseModuleUrl)
      .then(({ createClient }) =>
        createClient(CONFIG.supabaseUrl, CONFIG.supabasePublishableKey, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
          realtime: {
            params: { eventsPerSecond: 20 },
            // Send the keep-alive signal from a Web Worker. Browsers slow down
            // timers in hidden tabs, and without this the server closes the connection.
            worker: true,
            heartbeatIntervalMs: 15000,
          },
        })
      )
      .then((client) => {
        client.realtime.onHeartbeat?.((status) => heartbeatListeners.forEach((fn) => fn(status)));
        return client;
      })
      .catch((e) => {
        clientPromise = null;
        throw new Error("Could not load the Supabase library. Examine the network connection. (" + e.message + ")");
      });
  }
  return clientPromise;
}

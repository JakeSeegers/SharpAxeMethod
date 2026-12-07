// One Supabase client per page, loaded only when it is needed.

import { CONFIG } from "./config.js";

let clientPromise = null;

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
          realtime: { params: { eventsPerSecond: 20 } },
        })
      )
      .catch((e) => {
        clientPromise = null;
        throw new Error("Could not load the Supabase library. Examine the network connection. (" + e.message + ")");
      });
  }
  return clientPromise;
}

// Site configuration. Only public values go here.
//
// The Supabase publishable key is made for client code. It is not a secret.
// NEVER put a Supabase secret key or service_role key in this repository.

export const CONFIG = {
  // Supabase: Realtime Broadcast (the live relay) and cloud save (supabase/setup.sql).
  // Leave supabaseUrl empty to use the local test relay (tabs in one browser only).
  supabaseUrl: "https://lnjvvveiigxtewpbbymy.supabase.co",
  supabasePublishableKey: "sb_publishable_qruFmKNIBAw_g8z1sVmB1Q__h1-LOF2",
  supabaseModuleUrl: "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm",

  // Pairing
  roomCodeLength: 10,

  // The Zotero Chrome extension (ohm-zotero-chrome). Its id is fixed by the "key" in its manifest.
  // Sharp Axe pages send it the room, so it links by itself.
  zoteroExtensionId: "dmenjgpmckpaadlondkojomokapceaeb",
};

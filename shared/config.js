// Site configuration. Only public values go here.
//
// - The Supabase publishable key is made for client code. It is not a secret.
//   NEVER put a Supabase secret key or service_role key in this repository.
// - The Google OAuth client ID is not a secret. NEVER put a client secret here.

export const CONFIG = {
  // Supabase Realtime Broadcast (the relay between the phone and the display page).
  // Leave supabaseUrl empty to use the local test relay (tabs in one browser only).
  supabaseUrl: "https://lnjvvveiigxtewpbbymy.supabase.co",
  supabasePublishableKey: "sb_publishable_qruFmKNIBAw_g8z1sVmB1Q__h1-LOF2",
  supabaseModuleUrl: "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm",

  // Google Drive (save and load between sessions and devices).
  googleClientId: "385038647439-jm00vq7mcubi0tu44g5pjdca80t8koto.apps.googleusercontent.com",
  googleScopes: [
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/drive.appdata",
  ],
  driveFolderName: "Gesture Study",

  // Pairing
  roomCodeLength: 10,
};

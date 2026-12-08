// Link the Zotero Chrome extension to this room, with no code to type.
// Works in Chrome on the computer where the extension is installed: the extension
// lets pages of this site send it a message (externally_connectable in its manifest).

import { CONFIG } from "./config.js";

/**
 * Tell the extension the room. Resolves to { installed, ok, version } (installed false
 * when the extension is not in this browser).
 */
export function linkZotero(room) {
  return new Promise((resolve) => {
    const rt = window.chrome?.runtime;
    if (!rt?.sendMessage || !CONFIG.zoteroExtensionId) return resolve({ installed: false });
    try {
      rt.sendMessage(CONFIG.zoteroExtensionId, { type: "sharpaxe:link", room }, (resp) => {
        if (rt.lastError || !resp) return resolve({ installed: false });
        resolve({ installed: true, ...resp });
      });
    } catch {
      resolve({ installed: false });
    }
  });
}

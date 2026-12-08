// Talk to the Zotero Chrome extension from a Sharp Axe page on the same computer, with no code
// to type. The extension lets pages of this site send it messages (externally_connectable).
//   sharpaxe:link          { room }               join this room
//   sharpaxe:shelf         { query? }             the reading shelf and the Zotero library
//   sharpaxe:shelfAction   { url, op }            read | unread | remove

import { CONFIG } from "./config.js";

/** Send one message. Resolves to the answer, or { installed: false } without the extension. */
export function askZotero(type, data = {}) {
  return new Promise((resolve) => {
    const rt = window.chrome?.runtime;
    if (!rt?.sendMessage || !CONFIG.zoteroExtensionId) return resolve({ installed: false });
    try {
      rt.sendMessage(CONFIG.zoteroExtensionId, { type, ...data }, (resp) => {
        if (rt.lastError || !resp) return resolve({ installed: false });
        resolve({ installed: true, ...resp });
      });
    } catch {
      resolve({ installed: false });
    }
  });
}

/** Tell the extension the room. Resolves to { installed, ok, version, enabled }. */
export const linkZotero = (room) => askZotero("sharpaxe:link", { room });

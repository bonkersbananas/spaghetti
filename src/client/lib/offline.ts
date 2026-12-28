import { clearPersistedQueries } from "./persist";

/** The service worker's caches of what came from the server or a share (src/sw/sw.js, lib/share.ts). */
const DEVICE_CACHES = ["sg-photos", "sg-share"];
/** What the device remembers of the workspace: the palette's recent items (lib/recent.ts) and searches (lib/search.ts). */
// sg-now-height: how tall the phone Journal's Now block was (routes/_app/journal.tsx); the next person's differs.
const REMEMBERED_KEYS = ["sg-recent-items", "sg-recent-searches", "sg-now-height"];

/**
 * Forgets what was kept of the workspace on this device: the offline copy, the photos, a share on its way and the
 * recent lists. Signing out calls it, and so does a session the server ended: the next person to use this device
 * sees none of it. Work not yet sent (the outbox, drafts being typed) stays, to be sent by whoever signs in.
 */
export async function clearOfflineData() {
  await clearPersistedQueries();
  for (const key of REMEMBERED_KEYS) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Private mode: nothing was remembered.
    }
  }
  // How tall the blocks that come late were (ui/HeldPlace.tsx), as sg-now-height.
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith("sg-height-")) localStorage.removeItem(key);
  } catch {
    // Private mode: nothing was remembered.
  }
  for (const name of DEVICE_CACHES) {
    try {
      await caches.delete(name);
    } catch {
      // No Cache Storage here (or a private window): nothing was kept.
    }
  }
}

import { useSyncExternalStore } from "react";

/**
 * Whether the server can be reached, as best we can tell. `navigator.onLine`
 * only knows about the network card, not about a dead hotspot, so a failed
 * request counts too, and while "offline" a quiet probe waits for the
 * server to come back. The app shows this in one place (OfflineNotice).
 */
let online = typeof navigator === "undefined" ? true : navigator.onLine;
const listeners = new Set<() => void>();
let probe: ReturnType<typeof setTimeout> | undefined;
let probes = 0;
/** Bumped whenever the state flips: a probe sent before that no longer says anything. */
let generation = 0;
/** When the app last came back, and whether the spell it was online for was short (see `isFlapping`). */
let onlineAt = 0;
let offlineAt = 0;
/** The spell online before the latest drop was short. */
let flapping = false;
/** The app is back after a short spell online and a short spell offline: a connection that comes and goes. */
let flappingBack = false;
/** A probe that hasn't been answered by now counts as failed (a connection that drops silently never answers). */
const PROBE_TIMEOUT_MS = 5000;
/** Online for this long counts as really back: the next time it fails, the probing starts over at 1 s. */
const STABLE_MS = 30_000;
/**
 * When the probe asks, counted from going offline: quickly at first, because a request that failed with the network
 * fine (one lost answer) is the usual case and shouldn't leave the app read-only for long; then every 8 s, so that a
 * really dropped connection costs one small request now and then, not a stream of them.
 */
const PROBE_MS = [1000, 3000, 8000];

function set(next: boolean) {
  if (next === online) return;
  online = next;
  generation += 1;
  if (online) {
    onlineAt = Date.now();
    flappingBack = flapping && onlineAt - offlineAt < STABLE_MS;
  } else {
    offlineAt = Date.now();
    // A connection that comes and goes (Wi-Fi where small requests get through and big ones don't) must not be
    // probed from the start each time: the probing keeps slowing down until it has been back for a while.
    flapping = onlineAt > 0 && Date.now() - onlineAt < STABLE_MS;
    if (!flapping) probes = 0;
  }
  clearTimeout(probe);
  if (!online) scheduleProbe();
  for (const listener of listeners) listener();
}

function scheduleProbe() {
  const asked = generation;
  probe = setTimeout(
    async () => {
      try {
        const response = await fetch("/api/health", {
          cache: "no-store",
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        });
        // The state has flipped since it was sent (another request answered, another failed): this says nothing now,
        // and the chain that started with the newer flip is the one that goes on.
        if (asked !== generation) return;
        if (response.ok) return set(true);
      } catch {
        if (asked !== generation) return;
      }
      if (!online) scheduleProbe();
    },
    PROBE_MS[Math.min(probes++, PROBE_MS.length - 1)],
  );
}

/** A request got an answer from the server (any status). */
export const reportReachable = () => {
  // A response that finished just after the browser lost its network was already on its way.
  if (navigator.onLine) set(true);
};
/** A request failed before it reached the server. */
export const reportUnreachable = () => {
  // Requests the browser cancels as the page goes away (a reload, a swipe off a phone) fail too, but that isn't the
  // connection: counting them blocked the taps flushed on pagehide ("Waiting for the connection") and lost them.
  if (!leaving) set(false);
};

let leaving = false;

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    leaving = true;
  });
  // A page restored from the back/forward cache is live again.
  window.addEventListener("pageshow", () => {
    leaving = false;
  });
  window.addEventListener("online", () => set(true));
  window.addEventListener("offline", () => set(false));
  if (!online) scheduleProbe();
}

export const isOnline = () => online;

/**
 * Whether the app has just come back after a short spell online followed by a short spell offline: a connection that
 * comes and goes. After a long spell offline it is false, so what waited can start over at once.
 */
export const isFlapping = () => flappingBack;

export function subscribeConnection(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useOnline() {
  return useSyncExternalStore(subscribeConnection, isOnline, () => true);
}

import { sanitizeCached } from "@shared/sanitize-cache";
import { trimCache } from "@shared/trim-cache";
import type { Query, QueryClient } from "@tanstack/react-query";
import { dehydrate, useQueryClient } from "@tanstack/react-query";
import type { PersistedClient, Persister } from "@tanstack/react-query-persist-client";
import { useCallback, useSyncExternalStore } from "react";
import { appVersion } from "./app-version";
import { openStore } from "./idb";
import { rememberedUser } from "./queries";
import { subscribeToSeen } from "./seen-store";

/**
 * What Spaghetti last saw, kept on the device so it can still be read with no
 * connection. The TanStack Query cache is saved to IndexedDB (a store of its
 * own, apart from the outbox) and put back on the next visit. It only fills
 * the screen until the network answers: every restored query is refetched
 * at once, and `fetchedAt` remembers when each one last came from the server
 * (not when it was last edited here), so the offline strip never calls old
 * data current.
 *
 * Only the roots listed here are kept. A new screen that should open offline
 * adds its query's first key to `PERSISTED_ROOTS`.
 */
export const PERSISTED_ROOTS = [
  "items",
  "wishlists",
  "scout",
  "tags",
  "people",
  "journal",
  "insights",
  "week",
  "facets",
  "search",
  "what-worked",
  "spools",
  "recipes",
  "twists",
  "printer",
  "upkeep",
  "shopping",
  "comments",
  "agents",
  "link-preview",
  // What the Worker can do: what it gates ("Match prices", the week's picks) is there with the list, not a beat after.
  "features",
] as const;
/** The roots that are "what you saw" (the offline strip dates them); tags and people are support data. */
const SEEN_ROOTS = ["items", "journal", "search"];

/**
 * Older copies are dropped, not misread: the key is the build's own entry script, so every deploy starts from the
 * server's data again (the cache only fills the screen until the network answers, and a shape change can never
 * slip past a forgotten bump). The "2" is for changes to how the copy itself is stored.
 */
const CACHE_VERSION = `2:${appVersion()}`;
/** Forget what was seen this long ago. */
export const MAX_AGE = 7 * 24 * 60 * 60 * 1000;
/** How many of each kept besides the item lists (which hold every item already): the most recently fetched. */
const LIMITS = {
  "items-detail": 40,
  "journal-list": 12,
  "journal-summary": 48,
  insights: 3,
  week: 6,
  search: 10,
  "what-worked": 20,
};
/** A rough ceiling on what is written (JSON characters). Past it, the oldest item pages go first. */
const MAX_BYTES = 3_000_000;

interface StoredCache {
  key: "client";
  /** Whose data this is: another person signing in on this device never sees it. */
  userId: string;
  client: PersistedClient;
  /** queryHash → when the server last answered it. */
  fetchedAt: Record<string, number>;
}

const store = openStore<StoredCache>("spaghetti-cache", "queries", "key");

const fetchedAt = new Map<string, number>();
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};

/** Called by the query cache whenever a query's data arrives from the server. */
export function recordFetch(query: { queryHash: string }) {
  fetchedAt.set(query.queryHash, Date.now());
  changed();
}

/**
 * Which queries are saved: any under the listed roots that hold data. Not only
 * the successful ones: a refetch that fails (every one does offline) sets the
 * status to "error" but keeps the data, and dropping it here would wipe the
 * saved copy the next time the cache is written.
 */
export function shouldPersist(query: Query) {
  return query.state.data != null && (PERSISTED_ROOTS as readonly unknown[]).includes(query.queryKey[0]);
}

/** Writes go one after another, so a sign-out's clear can't be overtaken by a save. */
let queue: Promise<unknown> = Promise.resolve();
const enqueue = <T>(job: () => Promise<T>): Promise<T> => {
  const run = queue.then(job, job);
  queue = run.catch(() => undefined);
  return run;
};

/**
 * Resolves when the browser has nothing to do (or after 0.6 s). Trimming the cache measures it with JSON.stringify and
 * the write clones it: tens of milliseconds on a phone, and the throttled save lands wherever the clock says, so a
 * tap that changed the screen would wait for it. The snapshot is already taken; only the work waits.
 */
const idle = () =>
  new Promise<void>((resolve) => {
    if ("requestIdleCallback" in window) requestIdleCallback(() => resolve(), { timeout: 600 });
    else setTimeout(resolve, 500);
  });

/**
 * The snapshot written as the page was hidden or left. A page that is going gets no idle moment, and a save that waits
 * for one (or behind another write) is lost with it: a list that arrived a moment before a reload or a lost signal
 * would open offline as it was one visit earlier. This one starts its write at once, and any older save still
 * waiting is dropped, so it can't land over it.
 */
let last: PersistedClient | null = null;

/**
 * Called once with the app's query client: when the page hides, the cache is written as it is, at once.
 */
export function saveWhenLeaving(queryClient: QueryClient) {
  const snapshot = (): PersistedClient => ({
    buster: CACHE_VERSION,
    timestamp: Date.now(),
    clientState: dehydrate(queryClient, persistOptions.dehydrateOptions),
  });
  const leave = () => {
    // Before what was kept is back in the cache, it would be overwritten by an empty one; a page that was hidden
    // has written already (a reload fires both events: once per hide).
    if (!restored || last || cleared()) return;
    last = snapshot();
    void save(last).catch(() => undefined);
  };
  addEventListener("pagehide", leave);
  // Shown again: what changed while it was hidden (a live refresh) is saved too, as the hidden page left it dropped.
  // A page back from the back/forward cache is shown with no visibilitychange, so pageshow does the same.
  const shown = () => {
    if (!last) return;
    last = null;
    void persister.persistClient(snapshot());
  };
  addEventListener("visibilitychange", () => (document.visibilityState === "hidden" ? leave() : shown()));
  addEventListener("pageshow", (event: PageTransitionEvent) => {
    if (event.persisted) shown();
  });
}

/** The newest snapshot waiting for an idle moment, and the save that will write it (older ones are dropped). */
let waiting: { client: PersistedClient; done: Promise<void> } | null = null;

async function save(client: PersistedClient) {
  if (cleared()) return;
  if (last && client !== last) return;
  const user = rememberedUser();
  if (!user) return store.clear();
  const trimmed = trimCache(client, fetchedAt, { limits: LIMITS, maxBytes: MAX_BYTES });
  if (!trimmed) return;
  const hashes = new Set(trimmed.clientState.queries.map((q) => q.queryHash));
  await store.put({
    key: "client",
    userId: user.id,
    client: trimmed,
    fetchedAt: Object.fromEntries([...fetchedAt].filter(([hash]) => hashes.has(hash))),
  });
}

let restored = false;

/**
 * Who the saved copy was cleared for, until a person signs in (or another does). A page that clears it and then
 * reloads (the error screen's Reload) hides on the way out, and must not write back the cache that is in memory:
 * it is the very data that crashed it.
 */
let clearedFor: { user: string | null } | null = null;
const cleared = () => !!clearedFor && clearedFor.user === (rememberedUser()?.id ?? null);

export const persister: Persister = {
  persistClient: (client) => {
    // A save already waiting for idle takes the newer snapshot instead of queueing another behind it, so a burst
    // of cache events is one write and a sign-out's clear never waits behind a backlog.
    if (waiting) {
      waiting.client = client;
      return waiting.done;
    }
    const entry = { client, done: Promise.resolve() };
    waiting = entry;
    entry.done = enqueue(async () => {
      await idle();
      waiting = null;
      await save(entry.client);
    }).catch(() => undefined);
    return entry.done;
  },
  restoreClient: () =>
    enqueue(async () => {
      const stored = await store.get("client");
      const user = rememberedUser();
      if (!stored || !user || stored.userId !== user.id) {
        if (stored) await store.clear();
        return undefined;
      }
      for (const [hash, time] of Object.entries(stored.fetchedAt)) {
        if (!fetchedAt.has(hash)) fetchedAt.set(hash, time);
      }
      changed();
      return sanitizeCached(stored.client);
    })
      .catch(() => undefined)
      .finally(() => {
        restored = true;
      }),
  // The library asks for this itself when the stored copy is expired or from another build: saving carries on.
  removeClient: () => wipe(),
};

export const persistOptions = {
  persister,
  maxAge: MAX_AGE,
  buster: CACHE_VERSION,
  dehydrateOptions: { shouldDehydrateQuery: shouldPersist },
};

/** Forgets everything kept for offline reading. Signing out calls it, like the photo cache. */
export function clearPersistedQueries(): Promise<void> {
  clearedFor = { user: rememberedUser()?.id ?? null };
  return wipe();
}

function wipe(): Promise<void> {
  fetchedAt.clear();
  changed();
  return enqueue(() => store.clear()).catch(() => undefined);
}

/** Restored data is stale by definition: ask the server again for everything that is on screen or comes next. */
export function refetchRestored(queryClient: QueryClient) {
  void queryClient.invalidateQueries({
    predicate: (query) => (PERSISTED_ROOTS as readonly unknown[]).includes(query.queryKey[0]),
  });
}

/**
 * When the oldest item data on screen last came from the server, or null when
 * nothing on screen is data. Optimistic edits don't move it: only the server's
 * answer does, which is what lets the offline strip stay honest.
 */
export function useLastSeen(): number | null {
  const queryClient = useQueryClient();
  const cache = queryClient.getQueryCache();
  // Only the events that can move it, and never in the middle of another component's commit (subscribeToSeen, #60).
  const subscribe = useCallback(
    (listener: () => void) => {
      const seen = subscribeToSeen(cache, SEEN_ROOTS, listener);
      listeners.add(seen.notify);
      return () => {
        listeners.delete(seen.notify);
        seen.unsubscribe();
      };
    },
    [cache],
  );
  // A string snapshot is stable across renders when nothing moved.
  const snapshot = useSyncExternalStore(
    subscribe,
    () => {
      let oldest: number | null = null;
      for (const query of cache.findAll({ type: "active" })) {
        if (!SEEN_ROOTS.includes(query.queryKey[0] as string) || query.state.data == null) continue;
        const time = fetchedAt.get(query.queryHash) ?? query.state.dataUpdatedAt;
        if (oldest === null || time < oldest) oldest = time;
      }
      return oldest === null ? "" : String(oldest);
    },
    () => "",
  );
  return snapshot ? Number(snapshot) : null;
}

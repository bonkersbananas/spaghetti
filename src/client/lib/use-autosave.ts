import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SaveState } from "@/components/ui/SaveStatus";
import { ApiError, wasAnswered } from "./api";
import { isOnline, subscribeConnection } from "./connection";
import { pendingKey, sendPending } from "./pending-key";
import { keepUnsent, unsent } from "./unsent";

const RETRY_MS = [2000, 5000, 10_000, 30_000];
/** `saved` after a save with no answer: equal to no value. */
const UNSAVED = { "\u0000unsaved": true };

/**
 * Saves `value` a moment after it stops changing, with no save button.
 * Returns the state for <SaveStatus>. Failed saves retry on their own; a
 * change still waiting is sent when the component unmounts or the page hides.
 */
export function useAutosave<T>(
  value: T,
  save: (value: T) => Promise<void>,
  {
    delay = 600,
    from,
    keepAs,
    flushRef,
  }: {
    delay?: number;
    /** Set to the function that sends what is waiting at once and resolves when that send has settled (for what must come after). */
    flushRef?: { current: (() => Promise<void>) | null };
    /** What the server has when the field opens, if that isn't `value` (text kept from an earlier visit is unsent). */
    from?: T;
    /** A name to keep an unsent change under on this device, until it is saved (see lib/unsent.ts). */
    keepAs?: string;
  } = {},
): SaveState {
  const [state, setState] = useState<SaveState>("idle");
  const saved = useRef(from ?? value);
  const latest = useRef(value);
  const saveRef = useRef(save);
  saveRef.current = save;
  latest.current = value;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const attempt = useRef(0);
  const mounted = useRef(true);

  const dirty = () => JSON.stringify(latest.current) !== JSON.stringify(saved.current);
  // A change not yet saved is also on the device: a page killed in the background (a phone, no signal) loses nothing.
  const keepRef = useRef(keepAs);
  keepRef.current = keepAs;
  const remember = () => {
    if (keepRef.current) keepUnsent(keepRef.current, dirty() ? latest.current : undefined);
  };

  // One save at a time: a second request sent while the first is still on its way can reach the server first,
  // and the older text would then win. The next one starts when the one in flight has settled.
  const running = useRef<Promise<void> | null>(null);
  /** Stops the wait for the connection of a field that has gone. */
  const wakeOnline = useRef<(() => void) | undefined>(undefined);

  const flush = useRef((): Promise<void> => {
    clearTimeout(timer.current);
    wakeOnline.current?.();
    wakeOnline.current = undefined;
    if (running.current) return running.current;
    if (!dirty()) return Promise.resolve();
    // Typed during a save that went through, with the screen gone: sent once the save has settled.
    let again = false;
    const run = (async () => {
      const sending = latest.current;
      // No connection: it is kept on this device (see `remember`) and sent when the connection returns.
      if (!isOnline()) {
        if (mounted.current) setState("waiting");
        // A field that is gone (the person moved on) no longer hears the connection come back: it listens on its own
        // until then, rather than leave the words for the slowest retry below.
        if (!mounted.current) {
          wakeOnline.current = subscribeConnection(() => {
            if (isOnline()) void flush.current();
          });
        }
        timer.current = setTimeout(() => void flush.current(), RETRY_MS[RETRY_MS.length - 1]);
        return;
      }
      if (mounted.current) setState("saving");
      try {
        await saveRef.current(sending);
        saved.current = sending;
        attempt.current = 0;
        remember();
        if (dirty()) {
          // Typed since: a mounted field waits for a pause in the typing, one that is gone sends at once.
          if (mounted.current) timer.current = setTimeout(() => void flush.current(), delay);
          else again = true;
        } else if (mounted.current) setState("saved");
      } catch (error) {
        // No answer: what the server has is unknown, so the value is sent even if it is changed back to the old one.
        if (!wasAnswered(error)) saved.current = UNSAVED as T;
        // A request the server answered with a refusal won't succeed by repeating it, and nobody is left to see it.
        if (!mounted.current && error instanceof ApiError && error.status < 500 && error.status !== 429) return;
        if (mounted.current) setState(isOnline() ? "error" : "waiting");
        const wait = RETRY_MS[Math.min(attempt.current, RETRY_MS.length - 1)];
        attempt.current += 1;
        // Also after the screen is gone: what was typed there is only in this closure, so it keeps trying.
        timer.current = setTimeout(() => void flush.current(), wait);
      }
    })().finally(() => {
      running.current = null;
      if (again) void flush.current();
    });
    running.current = run;
    return run;
  });

  if (flushRef) flushRef.current = () => flush.current();
  // biome-ignore lint/correctness/useExhaustiveDependencies: value is the trigger; the rest lives in refs.
  useEffect(() => {
    remember();
    if (!dirty()) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush.current(), delay);
  }, [value, delay]);

  useEffect(() => {
    mounted.current = true;
    const onHide = () => void flush.current();
    window.addEventListener("pagehide", onHide);
    // Words that waited for the connection go the moment it is back.
    const stop = subscribeConnection(() => {
      if (isOnline()) {
        attempt.current = 0;
        void flush.current();
      }
    });
    return () => {
      stop();
      mounted.current = false;
      window.removeEventListener("pagehide", onHide);
      void flush.current();
    };
  }, []);

  return state;
}

/**
 * Keeps a field that autosaves in step with the server's copy of it: when
 * the server's value changes (the other person edited it, or what was kept on
 * the device has just been replaced by a fresh answer), the field follows,
 * unless the person has typed something of their own since.
 */
export function useFollowServer(
  server: string,
  local: string,
  setLocal: (value: string) => void,
  onFollow?: (value: string) => void,
) {
  const seen = useRef(server);
  const latest = useRef({ server, local, setLocal, onFollow });
  latest.current = { server, local, setLocal, onFollow };
  useEffect(() => {
    if (server === seen.current) return;
    if (local === seen.current) {
      setLocal(server);
      onFollow?.(server);
    }
    seen.current = server;
  }, [server, local, setLocal, onFollow]);
  /**
   * `sent` was found to be on the server already, from an earlier send whose answer was lost: the server's copy is
   * the newer one. The field follows it now if it still shows `sent`, and the next copy of the server's if not yet.
   */
  const rebase = useCallback((sent: string) => {
    const now = latest.current;
    seen.current = sent;
    if (now.local !== sent || now.server === sent) return;
    seen.current = now.server;
    now.setLocal(now.server);
    now.onFollow?.(now.server);
  }, []);
  /**
   * A send of this field got no answer: what the server has is unknown, so the next copy that comes (the words that
   * landed, say) isn't taken over what the field shows (typed back to the old words, still to be sent).
   */
  const unknown = useCallback(() => {
    seen.current = UNKNOWN_TEXT;
  }, []);
  return useMemo(() => Object.assign(rebase, { unknown }), [rebase, unknown]);
}

/** `seen` after a send with no answer: equal to no text. */
const UNKNOWN_TEXT = "\u0000unknown";

/** What the server has after a send with no answer: unknown, equal to no value, so the next save sends the field. */
const UNKNOWN = { "\u0000unknown": true };
const unknownFor = <T>(changes: Partial<T>) =>
  Object.fromEntries(Object.keys(changes).map((key) => [key, UNKNOWN])) as Partial<T>;

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * A form of fields that autosave and follow the server, for a screen with
 * several (a spool, the printer's setup). Each field is its own:
 *
 * - a field the person has typed in keeps their text when the server's copy
 *   changes under it (the other person's edit);
 * - every other field takes the server's new value;
 * - a save sends only the fields changed here, never the ones beside them,
 *   which the other person may have edited meanwhile and would be undone.
 *
 * `server` is the current server copy (from the query); `save` gets just the
 * changed fields. Returns the form's value, a function to change some fields
 * (or compute the change from the current value), and the save state.
 */
export function useLiveFields<T extends Record<string, unknown>>(
  server: T,
  /**
   * Sends the changes, under `key` if it can (the same on every retry of these changes and their send after a
   * reload: lib/pending-key.ts). Resolving with `{ replayed: true }` says an earlier send of them had landed.
   */
  save: (changes: Partial<T>, options: { key: string }) => Promise<{ replayed?: boolean } | undefined | void>,
  {
    delay,
    hold = false,
    keepAs,
  }: {
    /** How long after the last change a save goes (`useAutosave`'s default otherwise). */
    delay?: number;
    /** Keep what is typed here without saving it (a print being finished with no connection waits for its button). */
    hold?: boolean;
    /** A name to keep the fields typed here and not yet saved under, on this device (lib/unsent.ts). */
    keepAs?: string;
  } = {},
) {
  // What an earlier visit left unsent (the page died before the save went through): back in the fields, to be saved.
  const [left] = useState(() => (keepAs ? unsent<Partial<T>>(keepAs) : undefined));
  const [value, setValue] = useState<T>(left ? { ...server, ...left } : server);
  const latest = useRef(value);
  latest.current = value;
  // What the server is known to have (as far as this screen has seen or sent), and what it showed last time.
  const known = useRef<T>(server);
  const seen = useRef<T>(server);
  const serverRef = useRef(server);
  serverRef.current = server;

  const follow = useCallback((next: T) => {
    const followed: Partial<T> = {};
    for (const key of Object.keys(next) as Array<keyof T>) {
      if (same(next[key], seen.current[key])) continue;
      // Untouched here since it last matched the server: follow. Otherwise it is the person's own text.
      if (same(latest.current[key], seen.current[key])) followed[key] = next[key];
    }
    seen.current = next;
    if (!Object.keys(followed).length) return;
    known.current = { ...known.current, ...followed };
    setValue((current) => ({ ...current, ...followed }));
  }, []);
  useEffect(() => follow(server), [server, follow]);

  const change = useCallback((next: Partial<T> | ((current: T) => Partial<T>)) => {
    setValue((current) => ({ ...current, ...(typeof next === "function" ? next(current) : next) }));
  }, []);

  // Only the fields changed here are kept, never the ones beside them (the other person may have edited those).
  const remember = () => {
    // Held text is kept too: a page killed while offline (before the finish button, before the connection is back)
    // would lose it. A finish that carries it away clears it itself (EditAttempt).
    if (!keepAs) return;
    const changed: Partial<T> = {};
    for (const key of Object.keys(latest.current) as Array<keyof T>) {
      if (!same(latest.current[key], known.current[key])) changed[key] = latest.current[key];
    }
    keepUnsent(keepAs, Object.keys(changed).length ? changed : undefined);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: value is the trigger; the rest lives in refs.
  useEffect(remember, [value]);

  const saveRef = useRef(save);
  saveRef.current = save;
  const keys = useRef(pendingKey(keepAs));
  // While held, autosave keeps seeing what it saw last, so nothing is sent until the hold ends.
  // Text kept from an earlier visit isn't "seen" yet: the hold ends with it still to send.
  const held = useRef(left ? server : value);
  if (!hold) held.current = value;
  const flushRef = useRef<(() => Promise<void>) | null>(null);
  const saveState = useAutosave(
    hold ? held.current : value,
    async (sending) => {
      const changes: Partial<T> = {};
      for (const key of Object.keys(sending) as Array<keyof T>) {
        if (!same(sending[key], known.current[key])) changes[key] = sending[key];
      }
      // Nothing left to send (changed back to what the server has): the change is over, and so is its key.
      if (!Object.keys(changes).length) return keys.current.done();
      let answer: Awaited<ReturnType<typeof save>>;
      try {
        answer = await sendPending(keys.current, changes, (key) => saveRef.current(changes, { key }));
      } catch (error) {
        // No answer: the server may have these values now, or the old ones. Whatever the fields say next is sent,
        // even changed back to the old values.
        if (!wasAnswered(error)) {
          known.current = { ...known.current, ...unknownFor(changes) };
          // Nor is the next copy of the server's taken over these fields: it may be the words that landed, and the
          // field may have been changed back since.
          seen.current = { ...seen.current, ...unknownFor(changes) };
        }
        throw error;
      }
      known.current = { ...known.current, ...changes };
      remember();
      // These changes had landed before, and the server's copy may have moved on since: fields still showing them
      // take the server's (now, and from the next copy that comes).
      if (answer && answer.replayed) {
        seen.current = { ...seen.current, ...changes };
        follow(serverRef.current);
      }
    },
    { ...(delay === undefined ? {} : { delay }), from: server, flushRef },
  );
  /** Sends what is waiting now; resolves once that send has settled (it may have failed: ask the server). */
  const flush = useCallback(() => flushRef.current?.() ?? Promise.resolve(), []);
  return { value, change, saveState, flush };
}

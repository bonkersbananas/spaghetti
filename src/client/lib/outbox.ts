import type { Attempt, AttemptResponse, Item, ItemResponse, ItemStage, Photo, PhotoResponse } from "@shared/api";
import type { AttemptSettings } from "@shared/attempts";
import { IDEMPOTENCY_KEY_HEADER, REPLAYED_HEADER } from "@shared/idempotency";
import { keepCaptureWords, MAX_KEPT_NOTE, MAX_TITLE } from "@shared/item-words";
import { isOutcome, type Outcome } from "@shared/outcomes";
import type { AttemptPart } from "@shared/parts";
import type { FileKind } from "@shared/slicing/types.ts";
import { useSyncExternalStore } from "react";
import { ApiError, api, notifyReplay } from "./api";
import { isFlapping, isOnline, reportReachable, reportUnreachable, subscribeConnection } from "./connection";
import { openStore } from "./idb";
import type { ProcessedPhoto } from "./images";
import { setPreview } from "./previews";

/** A photo waiting to reach the server: the original until it is resized, then its variants. */
export interface PendingPhoto {
  id: string;
  /** Its place in the item; left out, it goes after the photos already there. */
  position?: number;
  file?: Blob;
  processed?: ProcessedPhoto;
  /** The print attempt it belongs to, if any. */
  attemptId?: string;
  /**
   * The Idempotency-Key its upload goes with, the same on every retry: one whose first send landed while its answer
   * was lost is answered from memory, and doesn't bring back a photo deleted since. A new one after an Undo.
   */
  sendKey?: string;
}

/** A print attempt waiting to reach the server. Its photos wait behind it. */
export interface PendingAttempt {
  id: string;
  outcome: Outcome | null;
  printedAt: number;
  note: string;
  failureTags: string[];
  successNotes: string[];
  settings: AttemptSettings;
  /** What it printed of the build's parts. */
  parts?: AttemptPart[];
  /** What its first send carried (see `createAttempt`). */
  sent?: Omit<PendingAttempt, "sent">;
  createdBy: string;
  createdAt: number;
}

/**
 * A slicer file waiting to reach the server, behind its attempt: what the
 * browser read from it, its plate's picture, and its bytes (left out when
 * over MAX_SLICER_FILE_BYTES).
 */
export interface PendingFile {
  id: string;
  attemptId: string;
  name: string;
  size: number;
  file?: Blob;
  thumb?: Blob;
  plate: number;
  plateCount: number;
  slicer?: string;
  prefill: AttemptSettings;
  /** The object names on the plate (for parts). */
  objects?: string[];
  /** "model": an .stl or plain .3mf, sliced by lib/slicing/jobs.ts, which sends its slice once this is saved. */
  kind?: FileKind;
  queuedAt: number;
  /** Its upload was started, so the server may have it. */
  sent?: boolean;
}

/** A delete, or the Undo of one (`back`), of something the server has or may have: `/items/<id>`, `/photos/<id>`… */
export interface Ask {
  path: string;
  back: boolean;
  /** The Idempotency-Key of every try, so that one sent again isn't done again after what the other person did since. */
  key: string;
  /** When it was asked for: an old delete isn't carried out any more (STALE_MS in lib/outbox-late.ts). */
  at: number;
  /** It was sent, or is being sent: it may have landed. */
  tried?: boolean;
  /** Something of this device whose first save was never confirmed: nobody else knows it, so its delete always goes. */
  mine?: boolean;
  /** What waited in the thing deleted: put back if it turns out to stay. */
  kept?: Partial<OutboxEntry>;
  /** What the restore needs beside its path (`?file=`). */
  query?: string;
}

export type PendingAttemptChanges = Partial<
  Pick<PendingAttempt, "outcome" | "printedAt" | "note" | "failureTags" | "successNotes" | "settings" | "parts">
>;

/** What a delete took out of the queue, for its Undo (`restore`). */
export interface Removed {
  itemId: string;
  path: string;
  /** The server has it, or may have it. */
  asked: boolean;
  mine: boolean;
  kept: Partial<OutboxEntry>;
  query?: string;
}

/**
 * A print finished on this device while the server was out of reach: the
 * outcome, when it came off the bed, and the note and tags that go with it.
 * The server fills what is still empty and keeps someone else's outcome.
 */
export interface PendingFinish {
  attemptId: string;
  outcome: Outcome;
  finishedAt: number;
  note: string;
  failureTags: string[];
  successNotes: string[];
}

/** Everything still to send for one item. Kept in IndexedDB until the server has it. */
export interface OutboxEntry {
  itemId: string;
  /**
   * Deletes and Undos, in the order they were asked for (`ask`): each goes before anything else of what it is about, and
   * until it is answered. An entry with nothing else is an item deleted here.
   */
  asks?: Ask[];
  /** Present until the item exists on the server. */
  create?: {
    title: string | null;
    note: string;
    createdAt: number;
    createdBy: string;
    stage?: ItemStage;
    /** The twist a build prints (a build made from a twist). */
    twistId?: string;
    /** The title came with a share (the page's own), not from the person: a draft may replace it. Typing one clears this. */
    titleShared?: boolean;
    /** Its tags (decision 0100), picked in the capture sheet or on its page while it waits. */
    tags?: string[];
    /** Suggested tags dismissed in the capture sheet (decision 0101): never offered on it. */
    dismissedTags?: string[];
    /**
     * What the first send of the create carried. A later try may find the item made by it (its answer was lost), and
     * then the server ignores the try's words: edits made here since the first send are sent after it as a PATCH.
     */
    sent?: { title: string | null; note: string; stage: "idea" | "building"; tags?: string[] };
  };
  /** Attempts to log, sent after the item and before the photos. */
  attempts?: PendingAttempt[];
  /** Slicer files for attempts, sent after the attempts. */
  files?: PendingFile[];
  /** Prints to finish, sent after the attempts and before the photos. */
  finishes?: PendingFinish[];
  photos: PendingPhoto[];
  /** When a step ("photo:<id>"…) was first refused because what it belongs to is deleted: it is tried once more (`refusedAsGone`). */
  refused?: Record<string, number>;
  queuedAt: number;
}

/** What the version before `asks` (January 1, 2027) marked: what an Undo had yet to bring back (lib/outbox-late.ts). */
export type BeforeAsks = {
  back?: number;
  create?: { undone?: boolean };
  attempts?: { id: string; undone?: boolean }[];
};

export type UploadStatus = "processing" | "uploading" | "waiting";
export interface UploadProgress {
  status: UploadStatus;
  /** 0 to 1 while uploading. */
  progress: number;
}

export interface OutboxState {
  entries: OutboxEntry[];
  /** By photo id; photos not in here are queued behind others. */
  progress: Record<string, UploadProgress>;
  /** The last attempt failed and a retry is scheduled. */
  retrying: boolean;
}

export interface OutboxHandlers {
  /** `sharedTitle`: the title the idea still has from a share, which a draft may replace. */
  itemSaved: (item: Item, info: { sharedTitle: string | null }) => void;
  /**
   * `sentTo`: the item it was logged in. The attempt may be in another now: its first send landed, its answer was
   * lost, and the other phone moved it before the retry (which the server answers with it where it is).
   */
  attemptSaved: (attempt: Attempt, info: { sentTo: string }) => void;
  /** A delete (or with `back` its Undo) that waited here was answered. */
  settled: (path: string, back: boolean) => void;
  /** A delete asked for too long ago wasn't carried out: the thing is still there, with what waited in it. */
  stayed: (path: string, name: string) => void;
  /** Something typed or photographed here was dropped, as what it belongs to was deleted elsewhere. */
  dropped: (itemId: string) => void;
  /** A queued finish landed. `finished` is false when someone else had finished that print first. */
  attemptFinished: (
    attempt: Attempt,
    result: { finished: boolean; pending: PendingFinish; photos: number; sentAt: number },
  ) => void;
  photoSaved: (photo: Photo) => void;
  /** A slicer file is on the server: the attempt as it now is. */
  fileSaved: (attempt: Attempt) => void;
  /** A photo that can never be uploaded (unreadable, refused). */
  photoDropped: (message: string) => void;
  /**
   * A capture, or a print logged or finished with typed words, the server refused (a 4xx that isn't "deleted"): it stays
   * on this device, waiting with its words and photos, and is tried again. Said once a session for each.
   */
  writeRefused: (error: unknown, what: "capture" | "print") => void;
  /**
   * Something waiting is only in this page's memory, as the device couldn't keep it (true): said once for each, when
   * there is no signal or it isn't sent within ten seconds. False once all of it is kept or sent.
   */
  unkept: (is: boolean) => void;
}

const RETRY_SECONDS = [2, 4, 8, 15, 30, 60];

/**
 * How many tries in a row an entry may fail on the server's answer (or on an exception here) before it is parked
 * and the entries behind it go first. Three: a single bad answer (a deploy, a cold start, one flaky 502) clears
 * within the 2 s and 4 s backoffs, so a healthy queue keeps its order; an entry still failing after about 6 s is
 * not a blip, and each further minute of waiting would be a minute everything behind it waits too.
 */
export const PARK_AFTER = 3;

/** What is needed only now and then, apart from every screen's first load. */
export const late = () => import("./outbox-late");

/** This many different entries failing on their own, with nothing getting through between, is the server failing. */
const OUTAGE_ENTRIES = 3;

/** Every entry left is parked, or the whole queue is backing off: wait until `due`. */
class Parked extends Error {
  readonly due: number;
  constructor(due: number) {
    super("Parked");
    this.due = due;
  }
}

/**
 * A send that has to be tried again. `status` is the server's answer when there was one; `network` only when the
 * request itself failed on the way or timed out (not for any exception: one thrown here, say a chunk that failed to
 * load, is the entry's own and parks it).
 */
export class RetryLater extends Error {
  readonly status?: number;
  readonly network: boolean;
  constructor(cause?: unknown, status?: number, network = false) {
    super("Retry later");
    this.status = status ?? (cause instanceof ApiError ? cause.status : undefined);
    this.network = network;
  }
}

/** Answers that say nothing about this entry: the person is signed out, or the platform is down for everyone. */
const GLOBAL_STATUSES = new Set([401, 403, 408, 429, 502, 503, 504]);

/**
 * Whether a failure would hit any entry alike, so that skipping ahead only adds requests: the connection is
 * (thought to be) down, the request never got an answer, or the answer is the platform's or a sign-out.
 */
export function isGlobalFailure(error: unknown) {
  if (!isOnline()) return true;
  if (error instanceof RetryLater)
    return error.network || (error.status !== undefined && GLOBAL_STATUSES.has(error.status));
  // A rejected fetch has told lib/connection.ts, which is what `isOnline()` above is.
  return error instanceof ApiError && GLOBAL_STATUSES.has(error.status);
}

/** What a capture's first send carries. */
export const carried = ({ title, note, stage, tags }: NonNullable<OutboxEntry["create"]>) => ({
  title,
  note,
  stage: (stage ?? "idea") === "idea" ? ("idea" as const) : ("building" as const),
  tags: tags ?? [],
});

/** A print without what its first send carried. */
const unsent = (attempt?: PendingAttempt) =>
  attempt && ({ ...attempt, sent: undefined } as Omit<PendingAttempt, "sent">);

/** A capture's title and note as the server will keep them (shared/item-words.ts). */
const keptWords = (create: { title: string | null; note: string }) => {
  let title: string | null;
  let note: string;
  try {
    title = create.title?.trim() || null;
    note = create.note;
  } catch {
    // Unreadable (a broken stored entry): sent as it is, and parked by its own failure.
    return {};
  }
  // Unchanged words stay as typed (a trailing space while typing); only a title too long or a runaway note change.
  if ((title?.length ?? 0) <= MAX_TITLE && note.length <= MAX_KEPT_NOTE) return {};
  return keepCaptureWords(title, note);
};

/** A refusal of this request itself (a 4xx that isn't a sign-out or a rate limit, which hold up every entry). */
export const isRefusedHere = (error: unknown) =>
  error instanceof ApiError && error.status >= 400 && error.status < 500 && !GLOBAL_STATUSES.has(error.status);

const retryDelay = (strikes: number) =>
  RETRY_SECONDS[Math.min(Math.max(strikes, 1) - 1, RETRY_SECONDS.length - 1)] ?? 60;

/**
 * The capture outbox. Saving an idea puts it here (and in IndexedDB) at
 * once; this sends it in the background, one request at a time, retrying
 * with backoff until the server has it, and resumes on the next visit if the
 * tab closes. Every request is idempotent, so a repeat is harmless.
 */
export class Outbox {
  private state: OutboxState = { entries: [], progress: {}, retrying: false };
  private listeners = new Set<() => void>();
  private store = openStore<OutboxEntry>("spaghetti", "outbox", "itemId");
  /** What is being saved now, by its path: only a delete of that very thing waits for it. */
  private busy = "";
  /** Deletes and Undos on their way, by key. */
  private asking = new Map<string, Promise<void>>();
  private running = false;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Entries whose sends keep failing on their own account, by item id (in memory only: a reload tries every entry
   * again, in order). `until` is when a parked one is tried again; the entry itself stays where it is, untouched.
   */
  private strikes = new Map<string, { count: number; until: number }>();
  /**
   * Steps the server refused ("attempt:<id>", "finish:<attemptId>", the path of a delete or an Undo), held until they are due again. A held attempt
   * holds what goes with it (its finish, file and photos); the entry's other steps go on (refusedStep).
   */
  held = new Map<string, { count: number; until: number }>();
  /**
   * The entries that failed on their own since anything last got through. When it holds every entry, the server is
   * failing for all of them (a bad deploy, a database down: the Worker answers 500 to anything), and the queue backs off
   * as a whole, one request a step, instead of each entry on its own clock.
   */
  private failed = new Set<string>();
  /** While the whole queue is failing: no request before this. */
  private gate = 0;
  private resumed = false;
  /**
   * Entries this device couldn't keep: sent from memory. The timer is until it is said, undefined once it
   * has been, null when only the outbox's own notes are missing there, which is no matter: put there again, unsaid.
   */
  private unkept = new Map<string, ReturnType<typeof setTimeout> | undefined | null>();
  handlers: Partial<OutboxHandlers> = {};
  /** The refused writes already told about (tellRefused). */
  private toldRefused = new Set<string>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.state;

  set(next: Partial<OutboxState>) {
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) listener();
  }

  private setEntries(entries: OutboxEntry[]) {
    this.set({ entries });
  }

  private setProgress(photoId: string, progress: UploadProgress | null) {
    const next = { ...this.state.progress };
    if (progress) next[photoId] = progress;
    else delete next[photoId];
    this.set({ progress: next });
  }

  entry(itemId: string) {
    return this.state.entries.find((entry) => entry.itemId === itemId);
  }

  /** `own`: only the outbox's notes on a photo change. A device that holds the entry without them loses nothing. */
  async save(entry: OutboxEntry, own = false) {
    this.setEntries(this.state.entries.map((e) => (e.itemId === entry.itemId ? entry : e)));
    await this.keep(entry, own);
  }

  /** Puts an entry on the device. One that it can't keep is sent from memory all the same; that is said if it takes long. */
  private async keep(entry: OutboxEntry, own = false) {
    const { itemId } = entry;
    try {
      await this.store.put(entry);
      this.settleUnkept(itemId);
    } catch {
      if (!this.entry(itemId)) return;
      if (own && !this.unkept.has(itemId)) this.unkept.set(itemId, null);
      if (own || (this.unkept.has(itemId) && this.unkept.get(itemId) !== null)) return;
      this.unkept.set(
        itemId,
        setTimeout(() => this.sayUnkept(itemId), 10_000),
      );
      if (!isOnline()) this.sayUnkept(itemId);
    }
  }

  /** Whether something waiting is only in this page's memory: gone if the page is. */
  onlyHere() {
    return [...this.unkept.values()].some((timer) => timer !== null);
  }

  private keepAgain() {
    for (const entry of this.state.entries)
      if (this.unkept.has(entry.itemId)) void this.keep(entry, this.unkept.get(entry.itemId) === null);
  }

  private sayUnkept(itemId: string) {
    const timer = this.unkept.get(itemId);
    if (!timer) return;
    clearTimeout(timer);
    this.unkept.set(itemId, undefined);
    this.handlers.unkept?.(true);
  }

  /** It is on the device now, or sent. */
  private settleUnkept(itemId: string) {
    clearTimeout(this.unkept.get(itemId) ?? undefined);
    if (this.unkept.delete(itemId) && !this.onlyHere()) this.handlers.unkept?.(false);
  }

  /** Loads what an earlier visit left behind and sends it. */
  async resume() {
    if (this.resumed) return;
    this.resumed = true;
    subscribeConnection(() => {
      // A connection that comes back for a moment between failures (small requests get through, an upload doesn't)
      // is tried at once, but the backoff goes on from where it was instead of starting over at 2 s.
      if (isOnline()) this.retryNow(isFlapping());
      else for (const itemId of this.unkept.keys()) this.sayUnkept(itemId);
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") this.retryNow();
    });
    // The app is about to reload by itself (lib/stale-build.ts).
    document.addEventListener("sg-reload", (event) => this.onlyHere() && event.preventDefault());
    await this.pickUp();
  }

  /**
   * Loads entries the store has that this page doesn't know of and sends them: what an earlier visit left
   * behind, or what the service worker queued (a notification's answer given with no signal).
   */
  async pickUp() {
    // A finish stored in a shape this version doesn't know (an outcome it has no word for) is dropped, not shown.
    const stored = (await this.store.all().catch(() => [] as OutboxEntry[])).map((raw) => {
      // A pending attempt with an outcome it has no word for goes back to having none.
      const entry = raw.attempts?.some((a) => a.outcome != null && !isOutcome(a.outcome))
        ? {
            ...raw,
            attempts: raw.attempts.map((a) =>
              a.outcome != null && !isOutcome(a.outcome) ? { ...a, outcome: null } : a,
            ),
          }
        : raw;
      return entry.finishes?.some((f) => !isOutcome(f.outcome))
        ? { ...entry, finishes: entry.finishes.filter((f) => isOutcome(f.outcome)) }
        : entry;
    });
    const known = new Set(this.state.entries.map((entry) => entry.itemId));
    // An entry this page already holds may have gained a finish from the service worker.
    for (const entry of stored) {
      const current = this.entry(entry.itemId);
      const missing = (entry.finishes ?? []).filter(
        (f) => !current?.finishes?.some((g) => g.attemptId === f.attemptId),
      );
      if (current && missing.length)
        await this.save({ ...current, finishes: [...(current.finishes ?? []), ...missing] });
    }
    const fresh = stored.filter((entry) => !known.has(entry.itemId));
    for (const entry of fresh) for (const photo of entry.photos) registerPreview(photo);
    for (const entry of fresh) for (const file of entry.files ?? []) registerFilePreview(file);
    if (fresh.length) {
      this.setEntries([...fresh, ...this.state.entries].sort((a, b) => a.queuedAt - b.queuedAt));
    }
    void this.run();
  }

  /** Queues a new item or more photos for one; resolves once it is on the device (or that couldn't keep it). */
  async add(added: OutboxEntry) {
    // Kept as the server keeps them from the start (a long title's rest starts the note), so the edits measured from
    // the first send compare like with like.
    const kept = added.create ? keptWords(added.create) : {};
    const entry: OutboxEntry =
      added.create && Object.keys(kept).length ? { ...added, create: { ...added.create, ...kept } } : added;
    for (const photo of entry.photos) registerPreview(photo);
    for (const file of entry.files ?? []) registerFilePreview(file);
    const existing = this.entry(entry.itemId);
    const attempts = joined(existing?.attempts, entry.attempts);
    // A newer file for the same attempt replaces one still waiting.
    const incoming = new Set((entry.files ?? []).map((file) => file.attemptId));
    const files = [...(existing?.files ?? []).filter((file) => !incoming.has(file.attemptId)), ...(entry.files ?? [])];
    // A print finished twice before it was sent keeps the later answer.
    const finishes = [
      ...(existing?.finishes ?? []).filter((f) => !entry.finishes?.some((g) => g.attemptId === f.attemptId)),
      ...(entry.finishes ?? []),
    ];
    const merged: OutboxEntry = existing
      ? {
          ...existing,
          create: existing.create ?? entry.create,
          ...(attempts.length ? { attempts } : {}),
          ...(files.length ? { files } : {}),
          ...(finishes.length ? { finishes } : {}),
          asks: entry.asks ?? existing.asks,
          photos: joined(existing.photos, entry.photos),
        }
      : entry;
    if (existing) this.setEntries(this.state.entries.map((e) => (e.itemId === entry.itemId ? merged : e)));
    else {
      // A new capture is a try of its own, even while the queue backs off for a server that fails for the others.
      this.gate = 0;
      // And its own backoff: a blip on it waits 2 s, not the minute a parked one's tries have climbed to.
      this.attempt = 0;
      this.setEntries([...this.state.entries, merged]);
    }
    await this.keep(merged);
    void this.run();
  }

  /** Queues finishing a print that is saved on the server; sent when it can be. */
  async addFinish(itemId: string, finish: PendingFinish) {
    await this.add({ itemId, finishes: [finish], photos: [], queuedAt: Date.now() });
  }

  /** The finish still waiting for one attempt, if any. */
  pendingFinish(attemptId: string): PendingFinish | undefined {
    for (const entry of this.state.entries) {
      const found = entry.finishes?.find((finish) => finish.attemptId === attemptId);
      if (found) return found;
    }
    return undefined;
  }

  /**
   * The one rule for deletes and Undos: what the server has, or may have, gets them sent, in order. One that was never
   * sent makes way for the next.
   */
  private ask(asks: Ask[] = [], path: string, back: boolean, more?: Partial<Ask>): Ask[] {
    if (asks.findLast((one) => one.path === path)?.back === back) return asks;
    this.held.delete(path);
    return [
      ...asks.filter((one) => one.path !== path || one.tried),
      { path, back, key: crypto.randomUUID(), at: Date.now(), ...more },
    ];
  }

  /** What was asked last about something, and is still to be settled: a delete (false), an Undo (true). */
  asked(path: string) {
    for (const entry of this.state.entries) {
      const last = entry.asks?.findLast((one) => one.path === path);
      if (last) return last.back;
    }
    return undefined;
  }

  /**
   * Takes something out of an entry (it was deleted), and deletes it on the server if that may have it. `mine`: its
   * first save is still to be confirmed here. Returns what its Undo needs.
   */
  private take(
    entry: OutboxEntry,
    path: string,
    kept: Partial<OutboxEntry>,
    left: Partial<OutboxEntry>,
    { asked = true, mine = false, query }: { asked?: boolean; mine?: boolean; query?: string } = {},
  ): Removed {
    this.forgive(entry.itemId);
    const asks = asked ? this.ask(entry.asks, path, false, mine ? { mine } : { kept }) : entry.asks;
    void this.save({ ...entry, ...left, asks });
    void this.sendAhead();
    return { itemId: entry.itemId, path, asked, mine, kept, query };
  }

  /** Takes an item out of the queue (it was deleted), and deletes it on the server if it may be there. Returns it, for undo. */
  remove(itemId: string): Removed | undefined {
    const entry = this.entry(itemId);
    if (!entry) return undefined;
    const { create } = entry;
    const nothing = {
      create: undefined,
      attempts: undefined,
      files: undefined,
      finishes: undefined,
      photos: [],
      refused: undefined,
    };
    const removed = this.take(entry, `/items/${itemId}`, { ...entry, asks: undefined, refused: undefined }, nothing, {
      asked: !create || !!create.sent,
      mine: !!create,
    });
    if (!removed.asked) this.finish(itemId);
    return removed;
  }

  /** The Undo of a delete: always sent when the server may have it, whoever deleted it there. */
  restore({ itemId, path, asked, mine, kept, query }: Removed) {
    const waiting = this.entry(itemId)?.asks;
    void this.add({
      queuedAt: Date.now(),
      ...kept,
      itemId,
      asks: asked ? this.ask(waiting, path, true, { mine, query }) : waiting,
      photos: freshKeys(kept.photos ?? []),
    });
    void this.sendAhead();
  }

  /** Takes a photo out: one that waits, or a saved one of an item that has something waiting. */
  removePhoto(photoId: string, itemId = ""): Removed | undefined {
    const entry = this.state.entries.find((e) => e.photos.some((p) => p.id === photoId)) ?? this.entry(itemId);
    if (!entry) return undefined;
    const photo = entry.photos.find((p) => p.id === photoId);
    return this.take(
      entry,
      `/photos/${photoId}`,
      { photos: photo && [photo] },
      { photos: entry.photos.filter((p) => p !== photo) },
      { asked: !photo || !!photo.sendKey, mine: !!photo },
    );
  }

  /**
   * Edits an item the server doesn't have yet. Returns false once it does,
   * and the caller saves the change through the API instead.
   */
  updatePending(
    itemId: string,
    changes: { title?: string | null; note?: string; stage?: ItemStage; tags?: string[] },
  ): boolean {
    const entry = this.entry(itemId);
    if (!entry?.create) return false;
    const typedTitle = changes.title !== undefined;
    void this.save({
      ...entry,
      create: {
        ...entry.create,
        ...changes,
        ...keptWords({ ...entry.create, ...changes }),
        ...(typedTitle ? { titleShared: false } : {}),
      },
    });
    return true;
  }

  private entryWithAttempt(attemptId: string) {
    return this.state.entries.find((entry) => entry.attempts?.some((attempt) => attempt.id === attemptId));
  }

  /** Edits an attempt the server doesn't have yet; false once it does. */
  updatePendingAttempt(attemptId: string, changes: PendingAttemptChanges): boolean {
    const entry = this.entryWithAttempt(attemptId);
    if (!entry) return false;
    void this.save({
      ...entry,
      attempts: entry.attempts?.map((attempt) => (attempt.id === attemptId ? { ...attempt, ...changes } : attempt)),
    });
    return true;
  }

  /** Takes an attempt out with what waits for it: one that waits, or a saved one of an item that has something waiting. */
  removeAttempt(attemptId: string, itemId = ""): Removed | undefined {
    const of = (one: { attemptId?: string }) => one.attemptId === attemptId;
    const not = (one: { attemptId?: string }) => one.attemptId !== attemptId;
    const entry =
      this.entryWithAttempt(attemptId) ??
      this.state.entries.find((e) => [...e.photos, ...(e.files ?? []), ...(e.finishes ?? [])].some(of)) ??
      this.entry(itemId);
    if (!entry) return undefined;
    const { attempts, files, finishes, photos } = entry;
    const attempt = attempts?.find((a) => a.id === attemptId);
    return this.take(
      entry,
      `/attempts/${attemptId}`,
      {
        attempts: attempt && [attempt],
        files: files?.filter(of),
        finishes: finishes?.filter(of),
        photos: photos.filter(of),
      },
      {
        attempts: attempts?.filter((a) => a !== attempt),
        files: files?.filter(not),
        finishes: finishes?.filter(not),
        photos: photos.filter(not),
      },
      { asked: !attempt || !!attempt.sent, mine: !!attempt },
    );
  }

  /** A slicer file still on this device, for an attempt (shown until the server has it). */
  pendingFile(attemptId: string): PendingFile | undefined {
    for (const entry of this.state.entries) {
      const file = entry.files?.find((f) => f.attemptId === attemptId);
      if (file) return file;
    }
    return undefined;
  }

  /** Takes an attempt's slicer file out: one that waits, and the saved one (`savedId`) of an item with something waiting. */
  removeFile(attemptId: string, itemId = "", savedId?: string): Removed | undefined {
    const entry = this.state.entries.find((e) => e.files?.some((f) => f.attemptId === attemptId)) ?? this.entry(itemId);
    if (!entry) return undefined;
    const file = entry.files?.find((f) => f.attemptId === attemptId);
    return this.take(
      entry,
      `/attempts/${attemptId}/file`,
      { files: file && [file] },
      { files: entry.files?.filter((f) => f !== file) },
      {
        asked: !!savedId || !!file?.sent,
        mine: !savedId,
        // Exactly the file it removed, never another swapped in.
        query: savedId && `?file=${encodeURIComponent(savedId)}`,
      },
    );
  }

  isPending(itemId: string) {
    return !!this.entry(itemId)?.create;
  }

  retryNow(keepBackoff = false) {
    this.keepAgain();
    if (!this.state.retrying && !this.anyParked()) return;
    if (!keepBackoff) this.attempt = 0;
    // The connection is back, or the person is looking: one try now (the first parked entry's, or the whole queue's
    // next), not every parked entry at once. If it gets through, the rest follow.
    this.gate = 0;
    const first = this.state.entries.find((entry) => this.strikes.get(entry.itemId)?.until);
    const strike = first && this.strikes.get(first.itemId);
    if (strike) strike.until = 0;
    clearTimeout(this.retryTimer);
    void this.run();
  }

  private anyParked() {
    return this.state.entries.some(
      (entry) => (this.strikes.get(entry.itemId)?.count ?? 0) >= PARK_AFTER || this.step(entry).due !== undefined,
    );
  }

  /**
   * The entry's next step, in order (its deletes and Undos, create, attempts, finishes, files, photos), passing over
   * refused steps held until later and what waits on them. `due`: nothing else can go, and the earliest held step is due then.
   */
  private step(entry: OutboxEntry): { run?: () => Promise<void>; due?: number; saves?: string; ask?: Ask } {
    const { back, create, attempts } = entry as BeforeAsks;
    if (back || create?.undone || attempts?.some((a) => a.undone)) return { run: () => this.readOld(entry) };
    const now = Date.now();
    let due: number | undefined;
    const waits = (key: string) => {
      const until = this.held.get(key)?.until ?? 0;
      if (until <= now) return false;
      due = due === undefined ? until : Math.min(due, until);
      return true;
    };
    /** What a delete or an Undo that is held until later is about: nothing else of it goes before. */
    const asked = new Set<string>();
    for (const one of entry.asks ?? []) {
      if (!asked.has(one.path) && one.path !== this.busy && !waits(one.path))
        return { run: () => this.sendAsk(entry, one), ask: one };
      asked.add(one.path);
    }
    if (asked.has(`/items/${entry.itemId}`) || waits(`create:${entry.itemId}`)) return { due };
    if (entry.create) return { run: () => this.createItem(entry), saves: `/items/${entry.itemId}` };
    const heldAttempt = (id: string | undefined) => !!id && (asked.has(`/attempts/${id}`) || waits(`attempt:${id}`));
    const attempt = entry.attempts?.find((a) => !heldAttempt(a.id));
    if (attempt) return { run: () => this.createAttempt(entry, attempt), saves: `/attempts/${attempt.id}` };
    const finish = entry.finishes?.find((f) => !heldAttempt(f.attemptId) && !waits(`finish:${f.attemptId}`));
    if (finish) return { run: async () => (await late()).sendFinish(this, entry, finish), saves: "finish" };
    const file = entry.files?.find(
      (f) => !heldAttempt(f.attemptId) && !asked.has(`/attempts/${f.attemptId}/file`) && !waits(`file:${f.id}`),
    );
    if (file)
      return {
        run: async () => (await late()).uploadFile(this, entry, file),
        saves: `/attempts/${file.attemptId}/file`,
      };
    const photo = entry.photos.find(
      (p) => !heldAttempt(p.attemptId) && !asked.has(`/photos/${p.id}`) && !waits(`photo:${p.id}`),
    );
    if (photo) return { run: () => this.uploadPhoto(entry, photo), saves: `/photos/${photo.id}` };
    if (due !== undefined) return { due };
    return { run: async () => this.finish(entry.itemId) };
  }

  /**
   * A refused attempt or finish: held, and tried again later on its own clock (the server may take it once fixed).
   * The rest of its entry goes meanwhile, so one refused print doesn't hold up the build's other prints and photos.
   */
  refusedStep(key: string) {
    const count = (this.held.get(key)?.count ?? 0) + 1;
    this.held.set(key, { count, until: Date.now() + retryDelay(count) * 1000 });
  }

  /**
   * The server is failing for everyone: every entry has failed since anything got through, or at least
   * OUTAGE_ENTRIES different ones have (a bad deploy answers 500 to all). Each entry parked on its own clock would
   * send the whole queue again every minute; the queue backs off as one instead.
   */
  private allFailing() {
    return (
      this.state.entries.length > 0 &&
      (this.failed.size >= OUTAGE_ENTRIES || this.state.entries.every((entry) => this.failed.has(entry.itemId)))
    );
  }

  /**
   * Forgets what is held against an item: it was removed, or something that kept failing was taken out of it. What
   * waits behind a removed step goes at once, not when the backoff set for it runs out.
   */
  private forgive(itemId: string) {
    this.strikes.delete(itemId);
    this.failed.delete(itemId);
    if (this.state.retrying && !this.running) {
      this.gate = 0;
      clearTimeout(this.retryTimer);
      // After the caller has taken the step out of the entry.
      queueMicrotask(() => void this.run());
    }
  }

  /**
   * The first entry that isn't parked, and when the earliest parked one is due if all are. One with a delete or an Undo
   * to send goes before any other's uploads.
   */
  private next(): { entry?: OutboxEntry; due?: number } {
    const now = Date.now();
    if (this.allFailing()) {
      // Everything fails: one request per backoff step, for an entry not yet tried, else the one that waited longest.
      if (now < this.gate) return { due: this.gate };
      const ready = this.state.entries.filter((entry) => this.step(entry).run);
      const untried = ready.find((entry) => !this.failed.has(entry.itemId));
      if (untried) return { entry: untried };
      let oldest: OutboxEntry | undefined;
      for (const entry of ready) {
        const until = this.strikes.get(entry.itemId)?.until ?? 0;
        if (!oldest || until < (this.strikes.get(oldest.itemId)?.until ?? 0)) oldest = entry;
      }
      if (oldest) return { entry: oldest };
    }
    let due: number | undefined;
    let first: OutboxEntry | undefined;
    for (const entry of this.state.entries) {
      const until = this.strikes.get(entry.itemId)?.until ?? 0;
      // Every step it has left is held: due when the first of them is.
      const next = until <= now ? this.step(entry) : { due: until };
      if (next.ask) return { entry };
      if (next.run) first ??= entry;
      if (next.due !== undefined) due = due === undefined ? next.due : Math.min(due, next.due);
    }
    return first ? { entry: first } : { due };
  }

  /** An entry's send failed on its own account: park it once it has done so PARK_AFTER times in a row. */
  private strike(itemId: string): boolean {
    const count = (this.strikes.get(itemId)?.count ?? 0) + 1;
    const parked = count >= PARK_AFTER;
    this.strikes.set(itemId, { count, until: parked ? Date.now() + retryDelay(count) * 1000 : 0 });
    this.failed.add(itemId);
    return parked;
  }

  private async run() {
    if (this.running) return;
    this.running = true;
    clearTimeout(this.retryTimer);
    let failing = "";
    try {
      for (;;) {
        // Entries go in the order they were queued; one parked for failing on its own is passed over until it is due.
        const { entry, due } = this.next();
        if (!entry) {
          if (due === undefined) {
            if (this.state.retrying) this.set({ retrying: false });
            break;
          }
          throw new Parked(due);
        }
        try {
          const { run, saves } = this.step(entry);
          this.busy = saves ?? "";
          if (run)
            await run().finally(() => {
              this.busy = "";
            });
          else continue;
        } catch (error) {
          // Offline, signed out or the platform down: every entry would fail alike, so wait on this one as before.
          if (isGlobalFailure(error)) throw error;
          if (!(error instanceof RetryLater)) console.error(error);
          // Removed while its request was on its way (the person deleted it): nothing is held against it.
          if (this.crossed(entry) || !this.entry(entry.itemId)) {
            this.forgive(entry.itemId);
            continue;
          }
          // Its own failure. The next tries come after the others while it is parked (nothing of it changes).
          failing = entry.itemId;
          const parked = this.strike(entry.itemId);
          if (this.allFailing()) {
            // Every entry fails: back off as a queue, as before the parking.
            this.gate = Date.now() + (RETRY_SECONDS[Math.min(this.attempt, RETRY_SECONDS.length - 1)] ?? 60) * 1000;
            throw error;
          }
          if (!parked) throw error;
          for (const photo of this.entry(entry.itemId)?.photos ?? []) {
            this.setProgress(photo.id, { status: "waiting", progress: 0 });
          }
          this.set({ retrying: true });
          continue;
        }
        this.forgive(entry.itemId);
        this.failed.clear();
        this.gate = 0;
        this.attempt = 0;
        if (this.state.retrying && !this.anyParked()) this.set({ retrying: false });
      }
    } catch (error) {
      if (!(error instanceof RetryLater) && !(error instanceof Parked)) console.error(error);
      for (const entry of this.state.entries) {
        for (const photo of entry.photos) this.setProgress(photo.id, { status: "waiting", progress: 0 });
      }
      let seconds: number;
      if (error instanceof Parked) seconds = Math.max(0, (error.due - Date.now()) / 1000);
      else {
        // The head failing on its own (not yet parked) waits by its own count; a global failure by the pass's.
        const own = this.strikes.get(failing)?.count;
        seconds =
          isGlobalFailure(error) || !own || this.allFailing()
            ? (RETRY_SECONDS[Math.min(this.attempt, RETRY_SECONDS.length - 1)] ?? 60)
            : retryDelay(own);
        this.attempt += 1;
      }
      this.set({ retrying: true });
      this.retryTimer = setTimeout(() => {
        this.keepAgain();
        void this.run();
      }, seconds * 1000);
    } finally {
      this.running = false;
    }
  }

  private finish(itemId: string) {
    this.forgive(itemId);
    this.settleUnkept(itemId);
    this.setEntries(this.state.entries.filter((e) => e.itemId !== itemId));
    void this.store.delete(itemId).catch(() => undefined);
  }

  private async readOld(entry: OutboxEntry) {
    const { withAsks } = await late();
    const latest = this.entry(entry.itemId);
    if (latest) await this.save(withAsks(latest));
  }

  /**
   * Deletes and Undos don't wait for a save that is on its way (a big photo on a slow line), unless it is of that very
   * thing: what reaches the server after the delete is refused, and sent again after an Undo (`crossed`).
   */
  private async sendAhead() {
    while (this.busy) {
      const { entry } = this.next();
      const one = entry && this.step(entry).ask;
      if (!one) return;
      try {
        await this.sendAsk(entry, one);
      } catch {
        setTimeout(() => void this.sendAhead(), 5000);
        return;
      }
    }
  }

  /** Whether something of the entry was deleted or brought back here while this step was on its way: a "not found" may be of then. */
  crossed(entry: OutboxEntry) {
    return this.entry(entry.itemId)?.asks !== entry.asks;
  }

  /** Whether a step refused as its build is gone waits for another try (held); false: drop it. */
  async refusedAsGone(entry: OutboxEntry, step: string) {
    const code = await late();
    if (this.crossed(entry)) throw new RetryLater();
    return code.refusedAsGone(this, entry, step);
  }

  /** Sends a delete or an Undo, or waits for the one already on its way. */
  private sendAsk(entry: OutboxEntry, one: Ask): Promise<void> {
    const sending =
      this.asking.get(one.key) ??
      late()
        .then((code) => code.sendAsk(this, entry, one))
        .finally(() => this.asking.delete(one.key));
    this.asking.set(one.key, sending);
    return sending;
  }

  private async createItem(entry: OutboxEntry) {
    const create = entry.create;
    if (!create) return;
    let item: Item;
    // The first send's words are what the server has if any try landed: kept, so that edits are measured from them.
    const first = create.sent ?? carried(create);
    if (!create.sent) {
      const latest = this.entry(entry.itemId);
      if (latest?.create) await this.save({ ...latest, create: { ...latest.create, sent: first } });
    }
    try {
      ({ item } = await api<ItemResponse>("/items", {
        method: "POST",
        json: {
          id: entry.itemId,
          title: create.title,
          note: create.note,
          createdAt: create.createdAt,
          // A capture is an idea unless it says otherwise; a build finished offline is created as a build.
          stage: carried(create).stage,
          // Left out of the JSON when undefined.
          twistId: create.twistId,
          tags: first.tags,
          dismissedTags: create.dismissedTags,
          // The photos coming after it: Claude starts naming an untitled idea (and its screens say so) at once.
          ...(entry.photos.length ? { photos: entry.photos.filter((photo) => !photo.attemptId).length } : {}),
        },
      }));
    } catch (error) {
      // Removed here meanwhile: its delete goes next.
      if (!this.entry(entry.itemId)?.create) return;
      // Deleted elsewhere before it got here: nothing left to send.
      if (error instanceof ApiError && error.status === 409 && !this.crossed(entry)) {
        // Its first words landed before, and are in Deleted; what was typed since, or waited behind them, goes.
        const now = this.entry(entry.itemId) ?? entry;
        const typed = now.create && JSON.stringify(carried(now.create)) !== JSON.stringify(first);
        const waits = typed || now.photos.length || now.attempts?.length;
        if (waits && (await this.refusedAsGone(entry, `create:${entry.itemId}`))) return;
        return this.finish(entry.itemId);
      }
      // Refused (the server keeps what it can, so this shouldn't happen): never dropped, since nothing could put it
      // back. It waits here with its words and photos, parked, and is tried again (a fixed server takes it).
      if (isRefusedHere(error)) this.tellRefused(entry.itemId, error);
      throw new RetryLater(error);
    }
    if (!this.entry(entry.itemId)?.create) return;
    // Edits made here meanwhile went into the entry, or the idea was moved: send them now, by code that loads then.
    const now = this.entry(entry.itemId)?.create;
    if (item.id !== entry.itemId || (now && JSON.stringify(carried(now)) !== JSON.stringify(first))) {
      const { sendEdits } = await late();
      item = await sendEdits(entry.itemId, item, first, () => this.entry(entry.itemId)?.create);
    }
    const sharedTitle = this.entry(entry.itemId)?.create?.titleShared ? item.title : null;
    this.handlers.itemSaved?.(item, { sharedTitle });
    const latest = this.entry(entry.itemId);
    if (latest) await this.save({ ...latest, create: undefined });
  }

  private async createAttempt(entry: OutboxEntry, pending: PendingAttempt) {
    let attempt: Attempt;
    // What this first send carries, kept: a later try may find the attempt made by it (its answer lost), and then
    // its fields are ignored; the edits are measured from these.
    if (!pending.sent) {
      const latest = this.entry(entry.itemId);
      if (latest) {
        await this.save({
          ...latest,
          attempts: latest.attempts?.map((a) => (a.id === pending.id && !a.sent ? { ...a, sent: unsent(pending) } : a)),
        });
      }
    }

    try {
      ({ attempt } = await api<AttemptResponse>(`/items/${entry.itemId}/attempts`, {
        method: "POST",
        json: {
          id: pending.id,
          outcome: pending.outcome,
          printedAt: pending.printedAt,
          note: pending.note,
          failureTags: pending.failureTags,
          successNotes: pending.successNotes,
          settings: pending.settings,
          ...(pending.parts?.length ? { parts: pending.parts } : {}),
        },
      }));
    } catch (error) {
      if (error instanceof ApiError && [404, 409].includes(error.status)) {
        // Its build was deleted meanwhile, or the attempt was (409 "deleted"): its photos can't go anywhere. One that
        // landed and was moved since isn't refused: the server answers it from where it is now.
        if (!(await this.refusedAsGone(entry, `attempt:${pending.id}`))) this.dropAttempt(entry.itemId, pending.id);
        return;
      }
      // Refused: it carries typed words and photos, so it waits here as a refused capture does, held on its own
      // clock while the build's other prints and photos go.
      if (isRefusedHere(error)) {
        this.tellRefused(pending.id, error, "print");
        this.refusedStep(`attempt:${pending.id}`);
        this.set({ retrying: true });
        return;
      }
      throw new RetryLater(error);
    }
    const now = this.entry(entry.itemId);
    if (!now?.attempts?.some((a) => a.id === pending.id)) {
      // Removed here while its request was on its way: its delete goes next. Moved to another build meanwhile (its first
      // send landed, the other person moved it): it is theirs there now, and what was removed here was this build's copy
      // of it (the build itself, or the attempt as it showed in it), so it stays, and its delete is called off.
      if (attempt.itemId === entry.itemId) return;
      if (now) await this.save({ ...now, asks: now.asks?.filter((one) => one.path !== `/attempts/${pending.id}`) });
      this.handlers.attemptSaved?.(attempt, { sentTo: entry.itemId });
      return;
    }
    // Edits made while it was on its way, by code that loads then.
    const edited = () => this.entry(entry.itemId)?.attempts?.find((a) => a.id === pending.id);
    if (JSON.stringify(unsent(edited())) !== JSON.stringify(pending.sent ?? unsent(pending))) {
      const { sendAttemptEdits } = await late();
      attempt = await sendAttemptEdits(entry.itemId, attempt, pending, edited, () => this.crossed(entry));
    }
    this.handlers.attemptSaved?.(attempt, { sentTo: entry.itemId });
    this.held.delete(`attempt:${pending.id}`);
    const latest = this.entry(entry.itemId);
    if (latest) await this.save({ ...latest, attempts: latest.attempts?.filter((a) => a.id !== pending.id) });
  }

  /** Says once a session that a write is refused and kept; the caller then parks it like any failure of its own. */
  tellRefused(id: string, error: unknown, what: "capture" | "print" = "capture") {
    if (this.toldRefused.has(id)) return;
    this.toldRefused.add(id);
    this.handlers.writeRefused?.(error, what);
  }

  dropFinish(itemId: string, attemptId: string) {
    this.held.delete(`finish:${attemptId}`);
    const latest = this.entry(itemId);
    if (latest) void this.save({ ...latest, finishes: latest.finishes?.filter((f) => f.attemptId !== attemptId) });
  }

  /** Forgets an attempt and the photos queued behind it. */
  private dropAttempt(itemId: string, attemptId: string) {
    this.held.delete(`attempt:${attemptId}`);
    const latest = this.entry(itemId);
    if (!latest) return;
    for (const photo of latest.photos) if (photo.attemptId === attemptId) this.setProgress(photo.id, null);
    void this.save({
      ...latest,
      attempts: latest.attempts?.filter((a) => a.id !== attemptId),
      files: latest.files?.filter((file) => file.attemptId !== attemptId),
      photos: latest.photos.filter((photo) => photo.attemptId !== attemptId),
    });
  }

  private async uploadPhoto(entry: OutboxEntry, pending: PendingPhoto) {
    let processed = pending.processed;
    if (!processed) {
      this.setProgress(pending.id, { status: "processing", progress: 0 });
      // The resizer loads here, not with every screen. If it can't (offline, a new build), the entry is tried again.
      const { preparePhoto } = await late();
      const prepared = await preparePhoto(pending.file);
      if (typeof prepared === "string") {
        this.dropPhoto(entry.itemId, pending.id);
        this.handlers.photoDropped?.(prepared);
        return;
      }
      processed = prepared;
      registerPreview({ ...pending, processed });
      const latest = this.entry(entry.itemId);
      if (latest) {
        const photos = latest.photos.map((p) =>
          p.id === pending.id
            ? { id: p.id, position: p.position, attemptId: p.attemptId, sendKey: p.sendKey, processed }
            : p,
        );
        await this.save({ ...latest, photos }, true);
      }
    }

    // Removed while it was prepared: nothing was sent, so nothing will delete it there.
    const waiting = this.entry(entry.itemId)?.photos.find((p) => p.id === pending.id);
    if (!waiting) return this.setProgress(pending.id, null);
    // Deleted and brought back with its build meanwhile: those go first.
    if (this.crossed(entry)) throw new RetryLater();
    const form = new FormData();
    form.set("width", String(processed.width));
    form.set("height", String(processed.height));
    form.set("color", processed.color);
    if (processed.takenAt) form.set("takenAt", String(processed.takenAt));
    if (pending.position !== undefined) form.set("position", String(pending.position));
    if (pending.attemptId) form.set("attemptId", pending.attemptId);
    form.set("large", processed.large, "large");
    form.set("thumb", processed.thumb, "thumb");

    // One key for every try of this upload, kept with it (a reload, a killed tab).
    let key = waiting.sendKey;
    if (!key) {
      const made = crypto.randomUUID();
      key = made;
      const latest = this.entry(entry.itemId);
      if (latest) {
        const photos = latest.photos.map((p) => (p.id === pending.id ? { ...p, sendKey: made } : p));
        await this.save({ ...latest, photos }, true);
      }
    }
    this.setProgress(pending.id, { status: "uploading", progress: 0 });
    const response = await send(
      `/api/items/${entry.itemId}/photos/${pending.id}`,
      form,
      (progress) => this.setProgress(pending.id, { status: "uploading", progress }),
      key,
    );
    if (response.status === 404 || response.status === 409) {
      // Its item or attempt was deleted meanwhile.
      const latest = this.entry(entry.itemId)?.photos.find((p) => p.id === pending.id);
      // Not when an Undo brought it back meanwhile (with a new key): this answer is of before.
      if (this.crossed(entry) || (latest && latest.sendKey !== key)) throw new RetryLater();
      // Nor when the server only repeats what it once answered under this key: its item may be back since.
      if (latest && response.replayed) {
        const now = this.entry(entry.itemId) ?? entry;
        return this.save({ ...now, photos: now.photos.map((p) => (p === latest ? { ...p, sendKey: undefined } : p)) });
      }
      if (latest && (await this.refusedAsGone(entry, `photo:${pending.id}`)))
        return this.setProgress(pending.id, { status: "waiting", progress: 0 });
      this.dropPhoto(entry.itemId, pending.id);
      return;
    }
    if ([400, 413, 415].includes(response.status)) {
      this.dropPhoto(entry.itemId, pending.id);
      this.handlers.photoDropped?.("A photo was refused by the server and couldn't be saved.");
      return;
    }
    const reused = response.status === 422 && errorCode(response.body) === "key_reused";
    if (!reused && (response.status < 200 || response.status >= 300)) throw new RetryLater(undefined, response.status);
    // Removed meanwhile: its delete goes next.
    if (!this.entry(entry.itemId)?.photos.some((p) => p.id === pending.id)) return this.setProgress(pending.id, null);
    if (reused || response.replayed) {
      // Its key went with an upload the server has, which this one doesn't match exactly (an older server compared
      // a form's bytes), or its first upload had landed and this answer is as of then (the photo may have been deleted
      // since): the photo landed. The screen is fetched again instead of taking the answer.
      notifyReplay();
    } else {
      this.handlers.photoSaved?.((JSON.parse(response.body) as PhotoResponse).photo);
    }
    this.dropPhoto(entry.itemId, pending.id);
  }

  private dropPhoto(itemId: string, photoId: string) {
    this.setProgress(photoId, null);
    const latest = this.entry(itemId);
    if (latest) void this.save({ ...latest, photos: latest.photos.filter((p) => p.id !== photoId) }, true);
  }
}

/**
 * Photos brought back by an Undo: new requests, with new keys. The old key may hold the server's answer to the
 * upload before the Undo ("not found", its attempt or build deleted first), which would be replayed and drop them.
 * One without a key was never sent, and stays so: a key says that the server may have the photo (`removePhoto`).
 */
const freshKeys = (photos: PendingPhoto[]) =>
  photos.map((photo) => ({ ...photo, sendKey: photo.sendKey && crypto.randomUUID() }));

/** Two lists of things with ids, the later one's where both have it. */
const joined = <T extends { id: string }>(before: T[] = [], after: T[] = []) => [
  ...before.filter((one) => !after.some((other) => other.id === one.id)),
  ...after,
];

/** The `error.code` of an answer's JSON body, if it has one. */
function errorCode(body: string): string | undefined {
  try {
    return (JSON.parse(body) as { error?: { code?: string } }).error?.code;
  } catch {
    return undefined;
  }
}

/** Shows a waiting slicer file's plate picture from the device. */
function registerFilePreview(file: PendingFile) {
  if (file.thumb) setPreview(file.id, file.thumb, file.thumb);
}

/** Shows a pending photo from the device until (and after) the server has it. */
function registerPreview(photo: PendingPhoto) {
  if (photo.processed) setPreview(photo.id, photo.processed.thumb, photo.processed.large);
  else if (photo.file) setPreview(photo.id, photo.file, photo.file);
}

/** fetch() can't report upload progress; XMLHttpRequest can. */
export function send(url: string, body: FormData, onProgress: (fraction: number) => void, key?: string) {
  return new Promise<{ status: number; body: string; replayed?: boolean }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Accept", "application/json");
    if (key) xhr.setRequestHeader(IDEMPOTENCY_KEY_HEADER, key);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      reportReachable();
      resolve({
        status: xhr.status,
        body: xhr.responseText,
        replayed: xhr.getResponseHeader(REPLAYED_HEADER) === "true",
      });
    };
    xhr.onerror = () => {
      reportUnreachable();
      reject(new RetryLater(undefined, undefined, true));
    };
    xhr.ontimeout = () => reject(new RetryLater(undefined, undefined, true));
    xhr.timeout = 120_000;
    xhr.send(body);
  });
}

export const outbox = new Outbox();

export function useOutbox(): OutboxState {
  return useSyncExternalStore(outbox.subscribe, outbox.getSnapshot);
}

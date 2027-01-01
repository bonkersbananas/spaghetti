import type {
  Attempt,
  AttemptResponse,
  FinishAttemptResponse,
  Item,
  ItemResponse,
  ItemStage,
  Photo,
  PhotoResponse,
} from "@shared/api";
import { ONE_REQUEST_FILE_BYTES } from "@shared/api";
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
  /** Deleted here, on the server too, and brought back with Undo: a try that finds it deleted restores it (see `createAttempt`). */
  undone?: boolean;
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
}

export type PendingAttemptChanges = Partial<
  Pick<PendingAttempt, "outcome" | "printedAt" | "note" | "failureTags" | "successNotes" | "settings" | "parts">
>;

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
  /** The item was deleted on the server and brought back with Undo: it is restored there before anything else of it goes. */
  back?: boolean;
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
    /** Deleted here, on the server too, and brought back with Undo: a try that finds it deleted restores it (see `createItem`). */
    undone?: boolean;
  };
  /** Attempts to log, sent after the item and before the photos. */
  attempts?: PendingAttempt[];
  /** Slicer files for attempts, sent after the attempts. */
  files?: PendingFile[];
  /** Prints to finish, sent after the attempts and before the photos. */
  finishes?: PendingFinish[];
  photos: PendingPhoto[];
  queuedAt: number;
}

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
}

const RETRY_SECONDS = [2, 4, 8, 15, 30, 60];

/**
 * How many tries in a row an entry may fail on the server's answer (or on an exception here) before it is parked
 * and the entries behind it go first. Three: a single bad answer (a deploy, a cold start, one flaky 502) clears
 * within the 2 s and 4 s backoffs, so a healthy queue keeps its order; an entry still failing after about 6 s is
 * not a blip, and each further minute of waiting would be a minute everything behind it waits too.
 */
export const PARK_AFTER = 3;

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
class RetryLater extends Error {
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
function isGlobalFailure(error: unknown) {
  if (!isOnline()) return true;
  if (error instanceof RetryLater)
    return error.network || (error.status !== undefined && GLOBAL_STATUSES.has(error.status));
  // A rejected fetch has told lib/connection.ts, which is what `isOnline()` above is.
  return error instanceof ApiError && GLOBAL_STATUSES.has(error.status);
}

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
const isRefusedHere = (error: unknown) =>
  error instanceof ApiError && error.status >= 400 && error.status < 500 && !GLOBAL_STATUSES.has(error.status);

const retryDelay = (strikes: number) =>
  RETRY_SECONDS[Math.min(Math.max(strikes, 1) - 1, RETRY_SECONDS.length - 1)] ?? 60;

/**
 * The capture outbox. Saving an idea puts it here (and in IndexedDB) at
 * once; this sends it in the background, one request at a time, retrying
 * with backoff until the server has it, and resumes on the next visit if the
 * tab closes. Every request is idempotent, so a repeat is harmless.
 */
class Outbox {
  private state: OutboxState = { entries: [], progress: {}, retrying: false };
  private listeners = new Set<() => void>();
  private store = openStore<OutboxEntry>("spaghetti", "outbox", "itemId");
  private running = false;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Entries whose sends keep failing on their own account, by item id (in memory only: a reload tries every entry
   * again, in order). `until` is when a parked one is tried again; the entry itself stays where it is, untouched.
   */
  private strikes = new Map<string, { count: number; until: number }>();
  /**
   * Steps the server refused ("attempt:<id>", "finish:<attemptId>"), held until they are due again. A held attempt
   * holds what goes with it (its finish, file and photos); the entry's other steps go on (refusedStep).
   */
  private held = new Map<string, { count: number; until: number }>();
  /**
   * The entries that failed on their own since anything last got through. When it holds every entry, the server is
   * failing for all of them (a bad deploy, a database down: the Worker answers 500 to anything), and the queue backs off
   * as a whole, one request a step, instead of each entry on its own clock.
   */
  private failed = new Set<string>();
  /** While the whole queue is failing: no request before this. */
  private gate = 0;
  private resumed = false;
  /** Removed while their request was in flight: undone on the server when it lands. */
  private cancelledItems = new Set<string>();
  /** Items brought back while their delete is still on its way: nothing of them goes until it is settled. */
  private deleting = new Map<string, Promise<unknown>>();
  /** Items and attempts this device deleted on the server as their first send landed: only these does an Undo restore there. */
  private deletedThere = new Set<string>();
  private cancelledPhotos = new Set<string>();
  private cancelledAttempts = new Set<string>();
  private cancelledFiles = new Set<string>();
  handlers: Partial<OutboxHandlers> = {};
  /** The refused writes already told about (tellRefused). */
  private toldRefused = new Set<string>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.state;

  private set(next: Partial<OutboxState>) {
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

  private entry(itemId: string) {
    return this.state.entries.find((entry) => entry.itemId === itemId);
  }

  private async save(entry: OutboxEntry) {
    this.setEntries(this.state.entries.map((e) => (e.itemId === entry.itemId ? entry : e)));
    await this.store.put(entry).catch(() => undefined);
  }

  /** Loads what an earlier visit left behind and sends it. */
  async resume() {
    if (this.resumed) return;
    this.resumed = true;
    subscribeConnection(() => {
      // A connection that comes back for a moment between failures (small requests get through, an upload doesn't)
      // is tried at once, but the backoff goes on from where it was instead of starting over at 2 s.
      if (isOnline()) this.retryNow(isFlapping());
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") this.retryNow();
    });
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

  /** Queues a new item or more photos for one; resolves once it is on the device. */
  async add(added: OutboxEntry) {
    // Kept as the server keeps them from the start (a long title's rest starts the note), so the edits measured from
    // the first send compare like with like.
    const kept = added.create ? keptWords(added.create) : {};
    const entry: OutboxEntry =
      added.create && Object.keys(kept).length ? { ...added, create: { ...added.create, ...kept } } : added;
    for (const photo of entry.photos) registerPreview(photo);
    for (const file of entry.files ?? []) registerFilePreview(file);
    const existing = this.entry(entry.itemId);
    const attempts = [...(existing?.attempts ?? []), ...(entry.attempts ?? [])];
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
          ...(entry.back ? { back: true } : {}),
          photos: [...existing.photos, ...entry.photos],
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
    await this.store.put(merged).catch(() => undefined);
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

  /** Takes an item out of the queue (it was deleted). Returns it, for undo. */
  remove(itemId: string): OutboxEntry | undefined {
    const entry = this.entry(itemId);
    if (!entry) return undefined;
    this.cancelledItems.add(itemId);
    this.forgive(itemId);
    for (const photo of entry.photos) this.cancelledPhotos.add(photo.id);
    for (const attempt of entry.attempts ?? []) this.cancelledAttempts.add(attempt.id);
    for (const file of entry.files ?? []) this.cancelledFiles.add(file.id);
    this.setEntries(this.state.entries.filter((e) => e.itemId !== itemId));
    void this.store.delete(itemId).catch(() => undefined);
    return entry;
  }

  /** Undo for remove(). `back`: the item was deleted on the server too, or may have been; `deleted` settles with that delete. */
  restore(entry: OutboxEntry, back = false, deleted?: Promise<unknown>) {
    if (deleted) {
      const { itemId } = entry;
      this.deleting.set(itemId, deleted);
      const settled = () => {
        if (this.deleting.get(itemId) === deleted) this.deleting.delete(itemId);
        void this.run();
      };
      deleted.then(settled, settled);
    }
    this.cancelledItems.delete(entry.itemId);
    for (const photo of entry.photos) this.cancelledPhotos.delete(photo.id);
    for (const attempt of entry.attempts ?? []) this.cancelledAttempts.delete(attempt.id);
    for (const file of entry.files ?? []) this.cancelledFiles.delete(file.id);
    void this.add({
      ...entry,
      ...(entry.create
        ? { create: { ...entry.create, undone: entry.create.undone || this.deletedThere.has(entry.itemId) } }
        : {}),
      ...(entry.attempts
        ? {
            attempts: entry.attempts.map((attempt) => ({
              ...attempt,
              undone: attempt.undone || this.deletedThere.has(attempt.id),
            })),
          }
        : {}),
      ...(back ? { back } : {}),
      photos: freshKeys(entry.photos),
    });
  }

  /** Takes one pending photo out. Returns what undo needs to put it back. */
  removePhoto(photoId: string): { itemId: string; photo: PendingPhoto } | undefined {
    for (const entry of this.state.entries) {
      const photo = entry.photos.find((p) => p.id === photoId);
      if (!photo) continue;
      this.cancelledPhotos.add(photoId);
      this.forgive(entry.itemId);
      void this.save({ ...entry, photos: entry.photos.filter((p) => p.id !== photoId) });
      return { itemId: entry.itemId, photo };
    }
    return undefined;
  }

  restorePhoto(itemId: string, photo: PendingPhoto) {
    this.cancelledPhotos.delete(photo.id);
    // A new request: brought back, it is sent again even if its first upload landed (and was deleted since).
    void this.add({ itemId, photos: freshKeys([photo]), queuedAt: Date.now() });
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

  /** Takes a pending attempt, its file and its photos out (deleted). Returns them, for undo. */
  removeAttempt(
    attemptId: string,
  ): { itemId: string; attempt: PendingAttempt; photos: PendingPhoto[]; files: PendingFile[] } | undefined {
    const entry = this.entryWithAttempt(attemptId);
    const attempt = entry?.attempts?.find((a) => a.id === attemptId);
    if (!entry || !attempt) return undefined;
    this.cancelledAttempts.add(attemptId);
    this.forgive(entry.itemId);
    const photos = entry.photos.filter((photo) => photo.attemptId === attemptId);
    for (const photo of photos) this.cancelledPhotos.add(photo.id);
    const files = (entry.files ?? []).filter((file) => file.attemptId === attemptId);
    for (const file of files) this.cancelledFiles.add(file.id);
    void this.save({
      ...entry,
      attempts: entry.attempts?.filter((a) => a.id !== attemptId),
      files: entry.files?.filter((file) => file.attemptId !== attemptId),
      photos: entry.photos.filter((photo) => photo.attemptId !== attemptId),
    });
    return { itemId: entry.itemId, attempt, photos, files };
  }

  restoreAttempt(removed: { itemId: string; attempt: PendingAttempt; photos: PendingPhoto[]; files: PendingFile[] }) {
    this.cancelledAttempts.delete(removed.attempt.id);
    for (const photo of removed.photos) this.cancelledPhotos.delete(photo.id);
    for (const file of removed.files) this.cancelledFiles.delete(file.id);
    void this.add({
      itemId: removed.itemId,
      attempts: [{ ...removed.attempt, undone: removed.attempt.undone || this.deletedThere.has(removed.attempt.id) }],
      files: removed.files,
      photos: freshKeys(removed.photos),
      queuedAt: Date.now(),
    });
  }

  /** A slicer file still on this device, for an attempt (shown until the server has it). */
  pendingFile(attemptId: string): PendingFile | undefined {
    for (const entry of this.state.entries) {
      const file = entry.files?.find((f) => f.attemptId === attemptId);
      if (file) return file;
    }
    return undefined;
  }

  /** Takes a waiting slicer file out (removed before it was sent). Returns it, for undo. */
  removeFile(attemptId: string): { itemId: string; file: PendingFile } | undefined {
    for (const entry of this.state.entries) {
      const file = entry.files?.find((f) => f.attemptId === attemptId);
      if (!file) continue;
      this.cancelledFiles.add(file.id);
      this.forgive(entry.itemId);
      void this.save({ ...entry, files: entry.files?.filter((f) => f.id !== file.id) });
      return { itemId: entry.itemId, file };
    }
    return undefined;
  }

  restoreFile(itemId: string, file: PendingFile) {
    this.cancelledFiles.delete(file.id);
    void this.add({ itemId, files: [file], photos: [], queuedAt: Date.now() });
  }

  /** Photos of an attempt still on this device, which a delete on the server can't reach. */
  dropAttemptPhotos(attemptId: string): PendingPhoto[] {
    const dropped: PendingPhoto[] = [];
    for (const entry of this.state.entries) {
      const photos = entry.photos.filter((photo) => photo.attemptId === attemptId);
      if (!photos.length) continue;
      dropped.push(...photos);
      for (const photo of photos) this.cancelledPhotos.add(photo.id);
      this.forgive(entry.itemId);
      void this.save({ ...entry, photos: entry.photos.filter((photo) => photo.attemptId !== attemptId) });
    }
    return dropped;
  }

  restorePhotos(itemId: string, photos: PendingPhoto[]) {
    if (!photos.length) return;
    for (const photo of photos) this.cancelledPhotos.delete(photo.id);
    void this.add({ itemId, photos: freshKeys(photos), queuedAt: Date.now() });
  }

  isPending(itemId: string) {
    return !!this.entry(itemId)?.create;
  }

  retryNow(keepBackoff = false) {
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
   * The entry's next step, in order (its Undo, create, attempts, finishes, files, photos), passing over refused steps
   * held until later and what waits on a held attempt. `due`: nothing else can go, and the earliest held step is due then.
   */
  private step(entry: OutboxEntry): { run?: () => Promise<void>; due?: number } {
    if (entry.back) return this.deleting.has(entry.itemId) ? {} : { run: () => this.bringItemBack(entry) };
    if (entry.create) return { run: () => this.createItem(entry) };
    const now = Date.now();
    let due: number | undefined;
    const waits = (key: string) => {
      const until = this.held.get(key)?.until ?? 0;
      if (until <= now) return false;
      due = due === undefined ? until : Math.min(due, until);
      return true;
    };
    const heldAttempt = (id: string | undefined) => !!id && waits(`attempt:${id}`);
    const attempt = entry.attempts?.find((a) => !heldAttempt(a.id));
    if (attempt) return { run: () => this.createAttempt(entry, attempt) };
    const finish = entry.finishes?.find((f) => !heldAttempt(f.attemptId) && !waits(`finish:${f.attemptId}`));
    if (finish) return { run: () => this.sendFinish(entry, finish) };
    const file = entry.files?.find((f) => !heldAttempt(f.attemptId));
    if (file) return { run: () => this.uploadFile(entry, file) };
    const photo = entry.photos.find((p) => !heldAttempt(p.attemptId));
    if (photo) return { run: () => this.uploadPhoto(entry, photo) };
    if (due !== undefined) return { due };
    return { run: async () => this.finish(entry.itemId) };
  }

  /**
   * A refused attempt or finish: held, and tried again later on its own clock (the server may take it once fixed).
   * The rest of its entry goes meanwhile, so one refused print doesn't hold up the build's other prints and photos.
   */
  private refusedStep(key: string) {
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

  /** The first entry that isn't parked, and when the earliest parked one is due if all are. */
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
    for (const entry of this.state.entries) {
      const until = this.strikes.get(entry.itemId)?.until ?? 0;
      // Every step it has left is held: due when the first of them is.
      const next = until <= now ? this.step(entry) : { due: until };
      if (next.run) return { entry };
      if (next.due !== undefined) due = due === undefined ? next.due : Math.min(due, next.due);
    }
    return { due };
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
          const { run } = this.step(entry);
          if (run) await run();
          else continue;
        } catch (error) {
          // Offline, signed out or the platform down: every entry would fail alike, so wait on this one as before.
          if (isGlobalFailure(error)) throw error;
          if (!(error instanceof RetryLater)) console.error(error);
          // Removed while its request was on its way (the person deleted it): nothing is held against it.
          if (!this.entry(entry.itemId) || this.cancelledItems.has(entry.itemId)) {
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
      this.retryTimer = setTimeout(() => void this.run(), seconds * 1000);
    } finally {
      this.running = false;
    }
  }

  private finish(itemId: string) {
    this.forgive(itemId);
    this.setEntries(this.state.entries.filter((e) => e.itemId !== itemId));
    void this.store.delete(itemId).catch(() => undefined);
  }

  /** Undo on the server, for something deleted there. Undefined when it is gone for good; anything else is tried again. */
  private async bringBack<T>(path: string): Promise<T | undefined> {
    try {
      return await api<T>(`${path}/restore`, { method: "POST" });
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return undefined;
      throw new RetryLater(error);
    }
  }

  /** What waited in a deleted item would be refused and gone: kept until the server has the item back, and told if it won't. */
  private async bringItemBack(entry: OutboxEntry) {
    const path = `/items/${entry.itemId}`;
    let failed: unknown;
    await api(`${path}/restore`, { method: "POST" }).catch((error) => {
      failed = error;
    });
    // Deleted again meanwhile: that delete may have got there first.
    if (this.cancelledItems.has(entry.itemId))
      return void (await this.deleteThere(this.cancelledItems, entry.itemId, path));
    if (isRefusedHere(failed)) this.tellRefused(entry.itemId, failed, "print");
    if (failed) throw new RetryLater(failed);
    const latest = this.entry(entry.itemId);
    if (latest) await this.save({ ...latest, back: undefined });
    notifyReplay();
  }

  /**
   * Deletes on the server what was removed here while it was sent. False when it was undone while that was on its way: it
   * is back in the queue then, and comes back on the server as it is sent again.
   */
  private async deleteThere(cancelled: Set<string>, id: string, path: string) {
    await api(path, { method: "DELETE" }).catch(() => undefined);
    return cancelled.has(id);
  }

  /** Whether its item was deleted and brought back since this step began: a "not found" is from in between, so it goes again. */
  private cameBack(entry: OutboxEntry) {
    return !entry.back && !!this.entry(entry.itemId)?.back;
  }

  private async createItem(entry: OutboxEntry) {
    const create = entry.create;
    if (!create) return;
    let item: Item;
    const sentStage = (create.stage ?? "idea") === "idea" ? "idea" : "building";
    // The first send's words are what the server has if any try landed: kept, so that edits are measured from them.
    const first = create.sent ?? { title: create.title, note: create.note, stage: sentStage, tags: create.tags ?? [] };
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
          stage: sentStage,
          // Left out of the JSON when undefined.
          twistId: create.twistId,
          tags: first.tags,
          dismissedTags: create.dismissedTags,
          // The photos coming after it: Claude starts naming an untitled idea (and its screens say so) at once.
          ...(entry.photos.length ? { photos: entry.photos.filter((photo) => !photo.attemptId).length } : {}),
        },
      }));
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        // Deleted while its first send was on its way (so on the server too), and brought back here since.
        const restored = create.undone && (await this.bringBack<ItemResponse>(`/items/${entry.itemId}`));
        // Deleted elsewhere before it got here: nothing left to send.
        if (!restored) return this.finish(entry.itemId);
        item = restored.item;
      } else {
        // Refused (the server keeps what it can, so this shouldn't happen): never dropped, since nothing could put it
        // back. It waits here with its words and photos, parked, and is tried again (a fixed server takes it).
        if (isRefusedHere(error)) this.tellRefused(entry.itemId, error);
        throw new RetryLater(error);
      }
    }
    if (this.cancelledItems.has(entry.itemId)) {
      // Deleted while its request was in flight: delete it on the server too. Undone while that delete was on its way,
      // it is back in the queue, and its next try brings it back.
      this.deletedThere.add(entry.itemId);
      await api(`/items/${entry.itemId}`, { method: "DELETE" }).catch(() => undefined);
      return;
    }
    // Edits made here meanwhile went into the entry; send them now. Only those: the server's copy may hold the other
    // device's edits, made while this create's answer was lost (it was sent again and found the item there).
    const current = this.entry(entry.itemId)?.create;
    // Moved into a build meanwhile (the answer is that build): its photos follow it there, and the words it had when the
    // other person moved it are in the build's note. Words changed here since go after them, as a move adds them.
    const moved = item.id !== entry.itemId;
    if (moved) {
      try {
        const moving = await import("./idea-moved");
        // Words too long for the build's note become an idea of their own, made once (its id comes from this one's).
        const keep = async (words: { title: string | null; note: string }) => {
          const now = Date.now();
          await this.add({
            itemId: await moving.keptWordsId(entry.itemId),
            create: { ...words, createdAt: now, createdBy: create.createdBy },
            photos: [],
            queuedAt: now,
          });
        };
        item = await moving.followIdea(entry.itemId, item, current, first, keep);
      } catch (error) {
        throw new RetryLater(error);
      }
    }
    if (current && !moved) {
      const edits: { title?: string | null; note?: string; stage?: "idea" | "building" } = {};
      if (current.title !== first.title) edits.title = current.title;
      if (current.note !== first.note) edits.note = current.note;
      const stage = (current.stage ?? "idea") === "idea" ? "idea" : "building";
      if (stage !== first.stage) edits.stage = stage;
      if (Object.keys(edits).length) {
        try {
          ({ item } = await api<ItemResponse>(`/items/${entry.itemId}`, { method: "PATCH", json: edits }));
        } catch (error) {
          // Refused (the words can't be saved): nothing to retry. Otherwise the create is tried again, and with it this.
          // Gone (404): the other person may have moved the idea since the create answered. Its create is sent again to find
          // out where it is: the build (the words go to its note), or "deleted" (nothing left to send).
          if (!(error instanceof ApiError && error.status < 500 && error.status !== 404)) throw new RetryLater(error);
        }
      }
      // Tags added or taken off here after the first send: each is its own idempotent write (rare: loaded then).
      if ((current.tags ?? []).join("\n") !== (first.tags ?? []).join("\n")) {
        try {
          const tags = await (await import("./outbox-tags")).sendTagEdits(
            entry.itemId,
            first.tags ?? [],
            current.tags ?? [],
          );
          if (tags) item = { ...item, tags };
        } catch (error) {
          if (!(error instanceof ApiError && error.status < 500 && error.status !== 404)) throw new RetryLater(error);
        }
      }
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
      const { sent: _none, ...carried } = pending;
      const latest = this.entry(entry.itemId);
      if (latest) {
        await this.save({
          ...latest,
          attempts: latest.attempts?.map((a) => (a.id === pending.id && !a.sent ? { ...a, sent: carried } : a)),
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
        if (this.cameBack(entry)) return;
        // Its build was deleted meanwhile, or the attempt was (409 "deleted"): its photos can't go anywhere. One that
        // landed and was moved since isn't refused: the server answers it from where it is now.
        // Deleted here while its first send was on its way, and brought back since: it comes back on the server too.
        const restored =
          error.code === "deleted" &&
          pending.undone &&
          (await this.bringBack<AttemptResponse>(`/attempts/${pending.id}`));
        if (!restored) {
          this.dropAttempt(entry.itemId, pending.id);
          return;
        }
        attempt = restored.attempt;
      } else {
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
    }
    if (this.cancelledAttempts.has(pending.id)) {
      // Removed here while its request was on its way. Still in this build: deleted on the server too. Moved to another
      // one meanwhile (its first send landed, the other person moved it): it is theirs there now, and what was removed
      // here was this build's copy of it (the build itself, or the attempt as it showed in it), so it stays. Deleting
      // it would take it from the other build, and an Undo here could never bring it back (its retry meets "deleted").
      if (attempt.itemId === entry.itemId) {
        this.deletedThere.add(pending.id);
        await api(`/attempts/${pending.id}`, { method: "DELETE" }).catch(() => undefined);
        // Undone while that delete was on its way: it is back in the queue, and its next try brings it back.
        if (!this.cancelledAttempts.has(pending.id)) return;
      } else this.handlers.attemptSaved?.(attempt, { sentTo: entry.itemId });
      this.dropAttempt(entry.itemId, pending.id);
      return;
    }
    // Edits made while it was on its way, and while those were: sent until the server's copy has the latest.
    // Only the fields changed here: the server's copy may hold the other device's edits, made while an answer was lost.
    // Measured from what the first send carried (kept with the attempt): a later try that found it made sent words
    // the server ignored.
    let sent: PendingAttempt = pending.sent ? { ...pending, ...pending.sent } : pending;
    for (;;) {
      const current = this.entry(entry.itemId)?.attempts?.find((a) => a.id === pending.id);
      if (!current || current === sent) break;
      const fields = ["outcome", "printedAt", "note", "failureTags", "successNotes", "settings", "parts"] as const;
      const edits = Object.fromEntries(
        fields
          .filter(
            (field) => current[field] !== undefined && JSON.stringify(current[field]) !== JSON.stringify(sent[field]),
          )
          .map((field) => [field, current[field]]),
      );
      sent = current;
      // Moved to another build meanwhile (a retry found it there): the parts counted here are this build's, not that one's.
      if (attempt.itemId !== entry.itemId) delete edits.parts;
      if (!Object.keys(edits).length) continue;
      try {
        ({ attempt } = await api<AttemptResponse>(`/attempts/${pending.id}`, { method: "PATCH", json: edits }));
      } catch (error) {
        // Refused: nothing to retry. Otherwise the attempt is tried again, its edits measured from the first send.
        if (!(error instanceof ApiError && error.status < 500)) throw new RetryLater(error);
      }
    }
    this.handlers.attemptSaved?.(attempt, { sentTo: entry.itemId });
    this.held.delete(`attempt:${pending.id}`);
    const latest = this.entry(entry.itemId);
    if (latest) await this.save({ ...latest, attempts: latest.attempts?.filter((a) => a.id !== pending.id) });
  }

  private async sendFinish(entry: OutboxEntry, pending: PendingFinish) {
    let result: FinishAttemptResponse;
    const sentAt = Date.now();
    try {
      result = await api<FinishAttemptResponse>(`/attempts/${pending.attemptId}/finish`, {
        method: "POST",
        json: {
          outcome: pending.outcome,
          finishedAt: pending.finishedAt,
          note: pending.note,
          failureTags: pending.failureTags,
          successNotes: pending.successNotes,
        },
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        if (this.cameBack(entry)) return;
        // Deleted meanwhile (its photos will find that out too): nothing to send.
        this.dropFinish(entry.itemId, pending.attemptId);
        return;
      }
      // Refused: it carries the outcome and typed words, so it waits here as a refused capture does.
      if (isRefusedHere(error)) {
        this.tellRefused(pending.attemptId, error, "print");
        this.refusedStep(`finish:${pending.attemptId}`);
        this.set({ retrying: true });
        return;
      }
      throw new RetryLater(error);
    }
    const photos =
      this.entry(entry.itemId)?.photos.filter((photo) => photo.attemptId === pending.attemptId).length ?? 0;
    this.handlers.attemptFinished?.(result.attempt, { finished: result.finished, pending, photos, sentAt });
    this.dropFinish(entry.itemId, pending.attemptId);
  }

  /** Says once a session that a write is refused and kept; the caller then parks it like any failure of its own. */
  private tellRefused(id: string, error: unknown, what: "capture" | "print" = "capture") {
    if (this.toldRefused.has(id)) return;
    this.toldRefused.add(id);
    this.handlers.writeRefused?.(error, what);
  }

  private dropFinish(itemId: string, attemptId: string) {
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

  private async uploadFile(entry: OutboxEntry, pending: PendingFile) {
    const big = !!pending.file && pending.file.size > ONE_REQUEST_FILE_BYTES;
    // Its code isn't in the first load: it comes with the first big file.
    const upload = big ? await import("./big-upload") : undefined;
    if (upload && pending.file) {
      const { isRefusal, setUpload, uploadInParts } = upload;
      // A big file goes in parts first (lib/big-upload.ts); the form then says so instead of carrying it.
      try {
        setUpload(pending.id, { fraction: 0, failed: false });
        await uploadInParts({
          id: pending.id,
          part: "file",
          kind: pending.kind ?? "slicer",
          name: pending.name,
          blob: pending.file,
          onProgress: (fraction) => setUpload(pending.id, { fraction, failed: false }),
        });
      } catch (error) {
        // Refused: drop it. Anything else (a 404 from the parts included: only the row's answer says the attempt is
        // gone) waits and tries again by itself, and the card offers a tap.
        if (isRefusal(error)) {
          setUpload(pending.id, null);
          this.dropFile(entry.itemId, pending.id);
          this.handlers.photoDropped?.("The slicer file was refused by the server and couldn't be kept.");
          return;
        }
        setUpload(pending.id, { fraction: 0, failed: true, retry: () => this.retryNow() });
        throw new RetryLater(error);
      }
    }
    const form = new FormData();
    form.set("id", pending.id);
    form.set("name", pending.name);
    form.set("size", String(pending.size));
    form.set("plate", String(pending.plate));
    form.set("plateCount", String(pending.plateCount));
    if (pending.slicer) form.set("slicer", pending.slicer);
    form.set("prefill", JSON.stringify(pending.prefill));
    if (pending.objects?.length) form.set("objects", JSON.stringify(pending.objects));
    if (pending.kind) form.set("kind", pending.kind);
    if (pending.thumb) form.set("thumb", pending.thumb, "thumb.png");
    if (big) form.set("uploaded", "1");
    else if (pending.file) form.set("file", pending.file, pending.name);
    const response = await send(`/api/attempts/${pending.attemptId}/file`, form, () => undefined);
    const dropFile = () => {
      upload?.setUpload(pending.id, null);
      // Its bytes may be whole on the server with no row to own them.
      void upload?.discardUpload(pending.id);
      this.dropFile(entry.itemId, pending.id);
    };
    if (response.status === 404 && this.cameBack(entry)) return;
    if (response.status === 404) return dropFile();
    // The bytes aren't whole on the server: they go again.
    if (response.status === 409 && big) {
      const body = JSON.parse(response.body || "{}") as { error?: { code?: string } };
      if (body.error?.code === "upload_incomplete") {
        await upload?.dropUpload(pending.id);
        throw new RetryLater();
      }
    }
    if (response.status === 409) return dropFile();
    if ([400, 413, 415].includes(response.status)) {
      dropFile();
      this.handlers.photoDropped?.("The slicer file was refused by the server and couldn't be kept.");
      return;
    }
    if (response.status < 200 || response.status >= 300) throw new RetryLater(undefined, response.status);
    const { attempt } = JSON.parse(response.body) as AttemptResponse;
    if (this.cancelledFiles.has(pending.id)) {
      if (!(await this.deleteThere(this.cancelledFiles, pending.id, `/attempts/${pending.attemptId}/file`))) return;
    } else {
      this.handlers.fileSaved?.(attempt);
    }
    dropFile();
  }

  private dropFile(itemId: string, fileId: string) {
    const latest = this.entry(itemId);
    if (latest) void this.save({ ...latest, files: latest.files?.filter((file) => file.id !== fileId) });
  }

  private async uploadPhoto(entry: OutboxEntry, pending: PendingPhoto) {
    let processed = pending.processed;
    if (!processed) {
      this.setProgress(pending.id, { status: "processing", progress: 0 });
      // The resizer loads here, not with every screen. Outside the try below: a chunk that can't load (offline, a new
      // build) is no unreadable photo, it must not drop it; the entry is tried again, as with big-upload's parts.
      const images = await import("./images");
      try {
        processed = await images.processPhoto(pending.file ?? new Blob());
      } catch (error) {
        this.dropPhoto(entry.itemId, pending.id);
        this.handlers.photoDropped?.(
          error instanceof images.UnreadablePhotoError ? error.message : "A photo couldn't be prepared for upload.",
        );
        return;
      }
      registerPreview({ ...pending, processed });
      const latest = this.entry(entry.itemId);
      if (latest) {
        await this.save({
          ...latest,
          photos: latest.photos.map((p) =>
            p.id === pending.id
              ? { id: p.id, position: p.position, attemptId: p.attemptId, sendKey: p.sendKey, processed }
              : p,
          ),
        });
      }
    }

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
    let key = this.entry(entry.itemId)?.photos.find((p) => p.id === pending.id)?.sendKey;
    if (!key) {
      const made = crypto.randomUUID();
      key = made;
      const latest = this.entry(entry.itemId);
      if (latest) {
        await this.save({
          ...latest,
          photos: latest.photos.map((p) => (p.id === pending.id ? { ...p, sendKey: made } : p)),
        });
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
      if (this.cameBack(entry)) return;
      // Its item or attempt was deleted meanwhile.
      this.dropPhoto(entry.itemId, pending.id);
      return;
    }
    if ([400, 413, 415].includes(response.status)) {
      this.dropPhoto(entry.itemId, pending.id);
      this.handlers.photoDropped?.("A photo was refused by the server and couldn't be saved.");
      return;
    }
    if (response.status === 422 && errorCode(response.body) === "key_reused") {
      // Its key went with an upload the server has, which this one doesn't match exactly (an older server compared
      // a form's bytes): the photo landed. Retrying would only meet the same refusal, and hold up everything queued
      // behind it. Removed meanwhile, it is deleted there too; otherwise the screen is fetched again.
      if (this.cancelledPhotos.has(pending.id)) {
        if (!(await this.deleteThere(this.cancelledPhotos, pending.id, `/photos/${pending.id}`))) return;
      } else notifyReplay();
      this.dropPhoto(entry.itemId, pending.id);
      return;
    }
    if (response.status < 200 || response.status >= 300) throw new RetryLater(undefined, response.status);

    const { photo } = JSON.parse(response.body) as PhotoResponse;
    if (this.cancelledPhotos.has(photo.id)) {
      if (!(await this.deleteThere(this.cancelledPhotos, photo.id, `/photos/${photo.id}`))) return;
    } else if (response.replayed) {
      // Its first upload had landed: this answer is as of then (the photo may have been deleted since). The screen
      // is fetched again instead of taking it.
      notifyReplay();
    } else {
      this.handlers.photoSaved?.(photo);
    }
    this.dropPhoto(entry.itemId, pending.id);
  }

  private dropPhoto(itemId: string, photoId: string) {
    this.setProgress(photoId, null);
    const latest = this.entry(itemId);
    if (latest) void this.save({ ...latest, photos: latest.photos.filter((p) => p.id !== photoId) });
  }
}

/**
 * Photos brought back by an Undo: new requests, with new keys. The old key may hold the server's answer to the
 * upload before the Undo ("not found", its attempt or build deleted first), which would be replayed and drop them.
 */
const freshKeys = (photos: PendingPhoto[]) => photos.map((photo) => ({ ...photo, sendKey: undefined }));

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
function send(url: string, body: FormData, onProgress: (fraction: number) => void, key?: string) {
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

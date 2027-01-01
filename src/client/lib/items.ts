import type {
  Attempt,
  AttemptFile,
  Item,
  ItemResponse,
  ItemStage,
  ItemsResponse,
  JournalResponse,
  Person,
  Photo,
  PhotoResponse,
  UnscrapRequest,
} from "@shared/api";
import { byPrintTime, mergeNote, unionTags } from "@shared/attempt-order";
import type { AttemptSettings } from "@shared/attempts";
import { isOutcome } from "@shared/outcomes";
import { type InfiniteData, type QueryClient, queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { toast } from "@/components/ui/Toast";
import { couldnt } from "@/lib/couldnt";
import { ApiError, api, wasAnswered } from "./api";
import { isOnline } from "./connection";
import { type ItemList, itemKeys } from "./item-keys";
import {
  type OutboxEntry,
  type OutboxState,
  outbox,
  type PendingAttempt,
  type PendingFile,
  type PendingFinish,
  type Removed,
  type UploadProgress,
  useOutbox,
} from "./outbox";
import { peopleQuery } from "./queries";
import { canEdit } from "./read-only";
import { forgetItem, itemName } from "./recent";

/** Ideas live in one list, builds (building, done, shelved) in the other. */
export const listOf = (stage: ItemStage): ItemList => (stage === "idea" ? "ideas" : "builds");
const LISTS: ItemList[] = ["ideas", "builds"];

export { type ItemList, itemKeys };

/**
 * Items deleted here: until when a list's answer that still has one is not believed. An answer asked for before the
 * delete reached the server (an idle prefetch, a poll) arrives after it and would draw the idea again beside its Undo
 * toast, until the next poll. Infinity while the delete is in flight; a while after it is answered, for the answers
 * still on their way. An Undo (or a delete that failed) lets the item back in.
 */
const deletedHere = new Map<string, number>();
const HOLD_AFTER_DELETE_MS = 5000;
/** Brought back with Undo while the outbox still has to tell the server: a list read meanwhile keeps them. */
const backHere = new Map<string, Item>();
/** What the items with something in the outbox are called, and the ones whose delete by the other person was said. */
const names = new Map<string, string>();
const toldDropped = new Set<string>();
/** An Undo that takes longer than this is said, once for an item however often it is deleted and undone meanwhile. */
const LATE_UNDO_MS = 5000;
const lateUndos = new Map<string, ReturnType<typeof setTimeout>>();
const withoutDeletedHere = (items: Item[], list: ItemList) => {
  for (const [id, item] of backHere) {
    if (!outbox.asked(`/items/${id}`)) backHere.delete(id);
    else if (listOf(item.stage) === list && !items.some((one) => one.id === id)) items.push(item);
  }
  const now = Date.now();
  for (const [id, until] of deletedHere) if (until <= now) deletedHere.delete(id);
  return deletedHere.size ? items.filter((item) => !deletedHere.has(item.id)) : items;
};

/** The item is back (restored from Recently deleted): lists may show it again. */
export const releaseDeletedHere = (id: string) => void deletedHere.delete(id);

/**
 * Ideas archived or brought back here, like `deletedHere`: an answer asked before the change reached the server would
 * draw the idea where it was, beside its Undo toast. Until when the change is held over such an answer (Infinity while
 * it is in flight), and which way it went.
 */
const archivedHere = new Map<string, { on: boolean; until: number }>();

/** Notes an archive (or its undo) made here: `until` is Infinity while it is on its way. */
export const noteArchivedHere = (id: string, on: boolean, until: number) => void archivedHere.set(id, { on, until });

const withArchivedHere = (items: Item[]) => {
  const now = Date.now();
  for (const [id, { until }] of archivedHere) if (until <= now) archivedHere.delete(id);
  if (!archivedHere.size) return items;
  return items.map((item) => {
    const held = archivedHere.get(item.id);
    if (!held || !!item.archivedAt === held.on) return item;
    return held.on ? { ...item, archivedAt: now, upNext: null } : { ...item, archivedAt: null };
  });
};

/**
 * The ideas inbox, newest first. It holds the archived ideas too (decision 0094: the list is asked for with
 * `archived=include`), so putting one away or bringing it back is a change in this one cache; `useIdeas` leaves them
 * out and `useArchivedIdeas` is what is left.
 */
export const ideasQuery = queryOptions({
  queryKey: itemKeys.list("ideas"),
  queryFn: async () =>
    withArchivedHere(
      withoutDeletedHere((await api<ItemsResponse>("/items?stage=idea&archived=include")).items, "ideas"),
    ),
});

/** Every build, whatever its stage; the builds screen sorts and groups them. */
export const buildsQuery = queryOptions({
  queryKey: itemKeys.list("builds"),
  queryFn: async () =>
    withoutDeletedHere((await api<ItemsResponse>("/items?stage=building,done,shelved")).items, "builds"),
  // Today's print card shows Claude's suggestion too: ask again while it is looking, as the build page does.
  refetchInterval: (current) => whileReading(current.state.data ?? []),
});

/** When this device first saw Claude reading each photo, so asking again stops after a while. */
const readingSince = new Map<string, number>();

/**
 * Claude is looking at a photo of an attempt (decision 0023): ask again every 3 seconds instead of waiting for the
 * feed's slower beat, so the suggestion shows as soon as it is there. It stops with the read, or after 40 seconds
 * of it (a read that long was lost: the cron settles it).
 */
function whileReading(items: Pick<Item, "attempts">[]): number | false {
  for (const item of items) {
    const reading = item.attempts.find((attempt) => attempt.photoRead?.status === "reading");
    if (!reading?.photoRead) continue;
    const since = readingSince.get(reading.photoRead.photoId) ?? Date.now();
    readingSince.set(reading.photoRead.photoId, since);
    if (Date.now() - since < 40_000) return 3000;
  }
  return false;
}

/**
 * The words saved from this screen, by item. An answer to a request sent before such a save was answered may have been
 * read by the server before the save landed: it carries the old words, and would put them back over the new ones (the
 * field follows the cache, so the person's text vanishes, and the next save would send the old words to the server).
 */
const savedWords = new Map<string, { words: Partial<Item>; open: number; doneAt: number }>();

/** Puts the words saved from here over an answer that may have been read before they landed. */
function withSavedWords(id: string, item: Item, sentAt: number): Item {
  const saved = savedWords.get(id);
  if (!saved || (saved.open === 0 && saved.doneAt < sentAt)) return item;
  return { ...item, ...saved.words };
}

/** What was last changed in each field of an attempt from this screen, and when, by attempt. */
const attemptEdits = new Map<string, Map<string, { value: unknown; at: number }>>();

/** Notes the fields of an attempt changed here just now. */
export function noteAttemptEdit(attemptId: string, changes: Record<string, unknown>) {
  const edits = attemptEdits.get(attemptId) ?? new Map();
  attemptEdits.set(attemptId, edits);
  const at = Date.now();
  for (const [field, value] of Object.entries(changes)) edits.set(field, { value, at });
}

/**
 * Puts what was changed here since `sentAt` over the server's copy of an attempt: an answer asked before the change
 * landed (a late refetch, a finish) carries the old words, and would undo them.
 */
function withAttemptEdits<T extends Attempt>(server: T, sentAt: number): T {
  const edits = attemptEdits.get(server.id);
  if (!edits) return server;
  const kept: Record<string, unknown> = {};
  for (const [field, { value, at }] of edits) if (at >= sentAt) kept[field] = value;
  // The printer's question: only what was changed here (it stopped asking) goes over the server's `print`.
  if (kept.print && server.print) kept.print = { ...server.print, ...(kept.print as object) };
  else if (kept.print) delete kept.print;
  return Object.keys(kept).length ? { ...server, ...kept } : server;
}

export const withEditedAttempts = (item: Item, sentAt: number): Item =>
  attemptEdits.size ? { ...item, attempts: item.attempts.map((attempt) => withAttemptEdits(attempt, sentAt)) } : item;

/**
 * Files this tab added: on their way (Infinity, a big one that failed with its retry too) or when they reached the
 * server. Only these are kept in answers that don't know of them yet (keepFilesAddedHere): a pending card restored
 * from an earlier visit has nothing left to finish it, and goes with the next answer.
 */
const filesAddedHere = new Map<string, number>();

/** A file added in this tab: shown and on its way, saved (the server has it), or given up on or taken off. */
export function noteFileAddedHere(fileId: string, state: "adding" | "saved" | "gone") {
  if (state === "gone") filesAddedHere.delete(fileId);
  else filesAddedHere.set(fileId, state === "adding" ? Number.POSITIVE_INFINITY : Date.now());
}

/**
 * An answer about an item asked before a file added in this tab reached the server lacks it: its card stays (one
 * still on its way, a big one that failed with its retry, or one saved since the question was asked).
 */
function keepFilesAddedHere(client: QueryClient, item: Item, askedAt: number): Item {
  const cached = client.getQueryData<Item | null>(itemKeys.detail(item.id));
  if (!cached?.files?.length) return item;
  const known = new Set((item.files ?? []).map((file) => file.id));
  const extra = cached.files.filter((file) => !known.has(file.id) && (filesAddedHere.get(file.id) ?? -1) >= askedAt);
  return extra.length ? { ...item, files: [...(item.files ?? []), ...extra] } : item;
}

export function itemQuery(id: string) {
  return queryOptions({
    queryKey: itemKeys.detail(id),
    queryFn: async ({ client }) => {
      const sentAt = performance.now();
      const askedAt = Date.now();
      try {
        const fetched = (await api<ItemResponse>(`/items/${id}`)).item;
        return withEditedAttempts(withSavedWords(id, keepFilesAddedHere(client, fetched, askedAt), sentAt), askedAt);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404)
          return (outbox.asked(`/items/${id}`) && backHere.get(id)) || null;
        throw error;
      }
    },
  });
}

/** A photo as the UI shows it: from the server, or still on its way there. */
export interface PhotoView extends Photo {
  /** Set while the photo is only on this device. */
  upload?: UploadProgress | { status: "queued"; progress: 0 };
}

/** A slicer file as the UI shows it: on the server, or still on this device. */
export interface AttemptFileView extends AttemptFile {
  /** Still on its way to the server. */
  pending?: boolean;
  /** For a file still on its way: the saved file it will replace, which removing it must remove too. */
  replaces?: AttemptFile | null;
}

/** An attempt as the UI shows it, numbered from the first print. */
export interface AttemptView extends Omit<Attempt, "file"> {
  file: AttemptFileView | null;
  /**
   * The settings of the attempt before it (null for the first), for `changesOf` (lib/attempt-diff.ts) to say what
   * changed: the diff loads with the build page, not with every screen's item cache. `changes` is what the server said.
   */
  before?: AttemptSettings | null;
  /** 1 for the first attempt. */
  number: number;
  /** The server doesn't have it yet. */
  pending: boolean;
  /** Finished on this device; the finish is waiting to be sent. */
  finishQueued?: boolean;
}

export interface ItemView extends Omit<Item, "photos" | "attempts"> {
  photos: PhotoView[];
  /** Oldest first. */
  attempts: AttemptView[];
  /** The server doesn't have it yet. */
  pending: boolean;
}

const sortPhotos = <T extends Photo>(photos: T[]) =>
  [...photos].sort((a, b) => a.position - b.position || a.createdAt - b.createdAt);

/** Numbers attempts and works out what changed between them, as the server does. */
export function viewAttempts(
  attempts: Attempt[],
  pendingIds: ReadonlySet<string> = new Set(),
  pendingFiles: readonly PendingFile[] = [],
): AttemptView[] {
  const ordered = byPrintTime(attempts);
  return ordered.map((attempt, index) => {
    const before = ordered[index - 1];
    const waiting = pendingFiles.find((file) => file.attemptId === attempt.id);
    return {
      ...attempt,
      // A copy saved before parts existed has none.
      parts: attempt.parts ?? [],
      before: before?.settings ?? null,
      file: waiting ? { ...fromPendingFile(waiting), replaces: attempt.file } : attempt.file,
      number: index + 1,
      pending: pendingIds.has(attempt.id),
    };
  });
}

/** A slicer file still on this device, as the attempt shows it. */
function fromPendingFile(file: PendingFile): AttemptFileView {
  return {
    id: file.id,
    name: file.name,
    size: file.size,
    stored: !!file.file,
    hasThumb: !!file.thumb,
    plate: file.plate,
    plateCount: file.plateCount,
    slicer: file.slicer ?? null,
    prefill: file.prefill,
    objects: file.objects ?? [],
    kind: file.kind ?? "slicer",
    slice: null,
    createdAt: file.queuedAt,
    pending: true,
  };
}

const sortByNewest = (items: Item[]) => items.sort((a, b) => b.createdAt - a.createdAt || (b.id > a.id ? 1 : -1));

/**
 * Applies a change to an item wherever it is cached: its list and its
 * detail. A change of stage moves it from the ideas to the builds or back.
 */
export function patchCachedItem(queryClient: QueryClient, id: string, change: (item: Item) => Item | null) {
  // The journal's pages carry the items their entries draw: a print logged here reads as logged there at once (the
  // phone's Journal shows its attempt again only then). Changes only: an item deleted or moved stays until the journal
  // asks again, so an Undo has nothing to put back. First, so the fresher copies below are the last `change` sees.
  queryClient.setQueriesData<InfiniteData<JournalResponse>>({ queryKey: ["journal", "list"] }, (data) =>
    data?.pages.some((page) => page.items.some((item) => item.id === id))
      ? {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.map((item) => (item.id === id ? (change(item) ?? item) : item)),
          })),
        }
      : data,
  );
  let moved: Item | undefined;
  for (const list of LISTS) {
    queryClient.setQueryData<Item[]>(itemKeys.list(list), (items) =>
      items?.flatMap((item) => {
        if (item.id !== id) return [item];
        const next = change(item);
        if (!next) return [];
        if (listOf(next.stage) === list) return [next];
        moved = next;
        return [];
      }),
    );
  }
  const detail = queryClient.setQueryData<Item | null>(itemKeys.detail(id), (item) => (item ? change(item) : item));
  // Make sure it is in the list it now belongs to (the detail copy is the fresher one).
  const target = detail ?? moved;
  if (!target) return;
  queryClient.setQueryData<Item[]>(itemKeys.list(listOf(target.stage)), (items) =>
    items && !items.some((item) => item.id === id) ? sortByNewest([...items, target]) : items,
  );
}

/** Puts an item into its list (newest first) and its detail cache. */
export function insertCachedItem(queryClient: QueryClient, item: Item) {
  for (const list of LISTS) {
    queryClient.setQueryData<Item[]>(itemKeys.list(list), (items) => {
      if (!items) return items;
      const rest = items.filter((existing) => existing.id !== item.id);
      return list === listOf(item.stage) ? sortByNewest([...rest, item]) : rest;
    });
  }
  queryClient.setQueryData(itemKeys.detail(item.id), item);
}

/** Finds an item in the cache: its detail, else whichever list holds it. */
export function cachedItem(queryClient: QueryClient, id: string): Item | undefined {
  const detail = queryClient.getQueryData<Item | null>(itemKeys.detail(id));
  if (detail) return detail;
  for (const list of LISTS) {
    const found = queryClient.getQueryData<Item[]>(itemKeys.list(list))?.find((item) => item.id === id);
    if (found) return found;
  }
  return undefined;
}

/** Keeps the caches in step with what the outbox delivers. */
export function connectOutbox(queryClient: QueryClient) {
  // What an attempt used comes off its spools on the server: ask for their grams again once it lands.
  const spoolsMoved = () => void queryClient.invalidateQueries({ queryKey: ["spools"] });
  outbox.handlers = {
    settled: (path, back) => {
      const [, kind, id = "", file] = path.split("/");
      if (kind === "attempts" && !file) {
        spoolsMoved();
        if (!back) void queryClient.invalidateQueries({ queryKey: itemKeys.all });
      }
      // Not when its Undo is waiting behind this delete, or it is still to be made: lists go on showing it.
      if (kind === "items" && !back && !outbox.asked(path) && !outbox.isPending(id))
        deletedHere.set(id, Date.now() + HOLD_AFTER_DELETE_MS);
    },
    stayed: (path, name) => {
      deletedHere.delete(path.split("/")[2] ?? "");
      toast.error(`${name} is still here`, "Deleting it didn't get through.");
      void queryClient.invalidateQueries({ queryKey: itemKeys.all });
    },
    dropped: (id) => {
      // Once for everything that waited for it, which is dropped one after another.
      if (toldDropped.has(id)) return;
      toldDropped.add(id);
      setTimeout(() => toldDropped.delete(id), 10_000);
      toast.error(`Couldn't add that to ${names.get(id) ?? "its build"}`, "It was deleted before this got there.");
    },
    itemSaved: (item, { sharedTitle }) => {
      // Edits made on the server copy since win over the outbox's.
      const cached = queryClient.getQueryData<Item | null>(itemKeys.detail(item.id));
      insertCachedItem(queryClient, cached ? { ...item, title: cached.title, note: cached.note } : item);
      // A capture that is just a model link is drafted by Claude in the background, once it is on the server.
      void import("./drafts").then((drafts) => drafts.draftSavedCapture(queryClient, item, sharedTitle));
    },
    attemptSaved: (attempt, { sentTo }) => {
      if (sentTo !== attempt.itemId) {
        // Moved to another build while its answer was lost: it isn't in the one it was logged in any more.
        patchCachedItem(queryClient, sentTo, (item) => ({
          ...item,
          attempts: item.attempts.filter((a) => a.id !== attempt.id),
        }));
        void queryClient.invalidateQueries({ queryKey: itemKeys.detail(sentTo) });
        void queryClient.invalidateQueries({ queryKey: itemKeys.detail(attempt.itemId) });
      }
      patchCachedItem(queryClient, attempt.itemId, (item) => ({
        ...item,
        // Logging an attempt makes an idea a build, on the server too.
        stage: item.stage === "idea" ? "building" : item.stage,
        startedAt: item.startedAt ?? attempt.createdAt,
        attempts: [...item.attempts.filter((a) => a.id !== attempt.id), attempt],
      }));
      if (attempt.outcome) spoolsMoved();
    },
    attemptFinished: (attempt, { finished, pending, photos, sentAt }) => {
      spoolsMoved();
      // Words typed into the attempt while the finish was on its way stay: the answer was read before they landed.
      patchCachedItem(queryClient, attempt.itemId, (item) => ({
        ...item,
        attempts: item.attempts.map((a) => (a.id === attempt.id ? withAttemptEdits(attempt, sentAt) : a)),
      }));
      if (finished) return;
      // Someone else gave it an outcome first: theirs stands, and what was added is said once.
      const people = queryClient.getQueryData<Person[]>(peopleQuery.queryKey);
      const who = people?.find((person) => person.id === attempt.finishedBy)?.name ?? "Someone";
      const saved = cachedItem(queryClient, attempt.itemId);
      const number = saved ? viewAttempts(saved.attempts).find((a) => a.id === attempt.id)?.number : undefined;
      const added = [photos > 0 && (photos === 1 ? "photo" : "photos"), pending.note.trim() && "note"].filter(Boolean);
      toast.message(
        `${who} had already finished attempt ${number ?? ""}`.trim(),
        added.length
          ? `Your ${added.join(" and ")} ${added.length > 1 || photos > 1 ? "were" : "was"} added.`
          : undefined,
      );
    },
    photoSaved: (photo) => {
      patchCachedItem(queryClient, photo.itemId, (item) => ({
        ...item,
        photos: sortPhotos([...item.photos.filter((p) => p.id !== photo.id), photo]),
      }));
      // A photo of an attempt may start Claude looking at it (decision 0023): ask for the attempt's state now.
      // Today and the builds list show the suggestion too, so they ask as well.
      if (photo.attemptId) {
        void queryClient.invalidateQueries({ queryKey: itemKeys.detail(photo.itemId) });
        void queryClient.invalidateQueries({ queryKey: itemKeys.list("builds") });
      }
    },
    fileSaved: (attempt) =>
      patchCachedItem(queryClient, attempt.itemId, (item) => ({
        ...item,
        attempts: item.attempts.map((a) => (a.id === attempt.id ? { ...a, file: attempt.file } : a)),
      })),
    photoDropped: (message) => toast.error("Photo not saved", message),
    // Never dropped: the capture stays in the list as waiting, its photos too, and goes when the server takes it.
    writeRefused: (error, what) =>
      couldnt(
        error,
        `Couldn't send ${what === "capture" ? "this idea" : "that print"} yet`,
        "It's kept on this device with its words and photos. Spaghetti keeps trying.",
      ),
  };
  // What they are called, while they can still be read: the other person may delete one that something waits for.
  outbox.subscribe(() => {
    for (const { itemId, create } of outbox.getSnapshot().entries) {
      if (names.has(itemId) && !create) continue;
      const item = cachedItem(queryClient, itemId) ?? create;
      if (item) names.set(itemId, itemName(item, (item.stage ?? "idea") === "idea" ? "idea" : "build"));
    }
  });
  void outbox.resume();
}

function pendingPhotos(entry: OutboxEntry | undefined, state: OutboxState, after: Photo[]): PhotoView[] {
  if (!entry) return [];
  const known = new Set(after.map((photo) => photo.id));
  const last = after.reduce((max, photo) => Math.max(max, photo.position), -1);
  return entry.photos
    .filter((photo) => !known.has(photo.id))
    .map((photo, index) => ({
      id: photo.id,
      itemId: entry.itemId,
      attemptId: photo.attemptId ?? null,
      needsResize: false,
      position: photo.position ?? last + 1 + index,
      width: photo.processed?.width ?? 4,
      height: photo.processed?.height ?? 3,
      color: photo.processed?.color ?? "",
      takenAt: photo.processed?.takenAt ?? null,
      createdBy: entry.create?.createdBy ?? "",
      createdAt: entry.queuedAt,
      upload: state.progress[photo.id] ?? { status: "queued", progress: 0 },
    }));
}

function fromPendingAttempt(itemId: string, attempt: PendingAttempt): Attempt {
  return {
    ...attempt,
    itemId,
    finishedAt: attempt.outcome ? attempt.createdAt : null,
    endedAt: null,
    suggestedFailureTag: null,
    photoRead: null,
    coach: null,
    finishedBy: attempt.outcome ? attempt.createdBy : null,
    createdVia: null,
    finishedVia: null,
    parts: attempt.parts ?? [],
    changes: [],
    file: null,
    updatedAt: attempt.createdAt,
  };
}

/** A print still printing on the server, shown as finished once its queued finish says so (the server decides when it lands). */
function applyFinish(attempt: Attempt, finish: PendingFinish): Attempt {
  return {
    ...attempt,
    outcome: finish.outcome,
    // The answer settles "Which build is this?" too: it stays where it is (decision 0104).
    ...(attempt.print?.asking ? { print: { ...attempt.print, asking: false } } : {}),
    finishedAt: finish.finishedAt,
    note: mergeNote(attempt.note, finish.note),
    failureTags:
      finish.outcome === "success" ? attempt.failureTags : unionTags(attempt.failureTags, finish.failureTags),
    successNotes:
      finish.outcome === "failed" ? attempt.successNotes : unionTags(attempt.successNotes, finish.successNotes),
  };
}

function withAttempts(itemId: string, saved: Attempt[], entry: OutboxEntry | undefined): AttemptView[] {
  const finishes = entry?.finishes ?? [];
  const attempts = finishes.length
    ? saved.map((attempt) => {
        const finish =
          attempt.outcome === null
            ? finishes.find((f) => f.attemptId === attempt.id && isOutcome(f.outcome))
            : undefined;
        return finish ? applyFinish(attempt, finish) : attempt;
      })
    : saved;
  const files = entry?.files ?? [];
  const queued = new Set(finishes.map((finish) => finish.attemptId));
  const flag = (views: AttemptView[]) =>
    queued.size ? views.map((view) => (queued.has(view.id) ? { ...view, finishQueued: true } : view)) : views;
  if (!entry?.attempts?.length) return flag(viewAttempts(attempts, new Set(), files));
  const known = new Set(attempts.map((attempt) => attempt.id));
  const pending = entry.attempts.filter((attempt) => !known.has(attempt.id));
  return flag(
    viewAttempts(
      [...attempts, ...pending.map((attempt) => fromPendingAttempt(itemId, attempt))],
      new Set(pending.map((attempt) => attempt.id)),
      files,
    ),
  );
}

/**
 * Photos queued in another item's entry for one of this item's attempts: the attempt was moved here (by the other
 * person, while this device's send of it waited for an answer). They upload to the old build and the server files
 * them with the attempt; until then they show here, where the attempt is.
 */
function followedPhotos(item: Item, state: OutboxState): PhotoView[] {
  if (!item.attempts.length) return [];
  const ids = new Set(item.attempts.map((attempt) => attempt.id));
  return state.entries
    .filter((entry) => entry.itemId !== item.id && entry.photos.some((p) => p.attemptId && ids.has(p.attemptId)))
    .flatMap((entry) =>
      pendingPhotos(
        { ...entry, photos: entry.photos.filter((photo) => photo.attemptId && ids.has(photo.attemptId)) },
        state,
        item.photos,
      ),
    )
    .map((photo) => ({ ...photo, itemId: item.id }));
}

function withOutbox(item: Item, state: OutboxState): ItemView {
  const entry = state.entries.find((e) => e.itemId === item.id);
  // Deleted here while that is still to be sent: an answer that has it doesn't draw it again.
  const left = <T extends { id: string }>(kind: string, things: T[]) =>
    things.filter(({ id }) => outbox.asked(`/${kind}/${id}`) !== false);
  const followed = followedPhotos(item, state);
  const attempts = left("attempts", item.attempts).map((attempt) =>
    outbox.asked(`/attempts/${attempt.id}/file`) === false ? { ...attempt, file: null } : attempt,
  );
  const shown = left("photos", item.photos).filter(
    ({ attemptId }) => !attemptId || outbox.asked(`/attempts/${attemptId}`) !== false,
  );
  const photos = [...shown, ...pendingPhotos(entry, state, item.photos), ...followed];
  return {
    ...item,
    // A pending attempt on an idea makes it a build straight away, as the server will.
    stage: item.stage === "idea" && entry?.attempts?.length ? "building" : item.stage,
    photos: entry || followed.length ? sortPhotos(photos) : photos,
    parts: item.parts ?? [],
    attempts: withAttempts(item.id, attempts, entry),
    pending: false,
  };
}

function fromEntry(entry: OutboxEntry, state: OutboxState): ItemView | null {
  if (!entry.create) return null;
  const stage = entry.create.stage ?? (entry.attempts?.length ? "building" : "idea");
  return {
    id: entry.itemId,
    stage,
    title: entry.create.title,
    note: entry.create.note,
    createdBy: entry.create.createdBy,
    createdVia: null,
    createdAt: entry.create.createdAt,
    updatedAt: entry.create.createdAt,
    startedAt: stage === "idea" ? null : entry.create.createdAt,
    finishedAt: null,
    coverPhotoId: null,
    upNext: null,
    forWhom: null,
    twistId: entry.create.twistId ?? null,
    tags: entry.create.tags ?? [],
    parts: [],
    photos: sortPhotos(pendingPhotos(entry, state, [])),
    attempts: withAttempts(entry.itemId, [], entry),
    draft: null,
    pending: true,
  };
}

/** Server items plus what the outbox still holds for one list, newest first. */
function useList(list: ItemList, archived = false) {
  const query = useQuery(list === "ideas" ? ideasQuery : buildsQuery);
  const state = useOutbox();
  const items = useMemo(() => {
    const server = (query.data ?? []).filter((item) => outbox.asked(`/items/${item.id}`) !== false);
    const onServer = new Set(server.map((item) => item.id));
    const pending = state.entries
      .filter((entry) => !onServer.has(entry.itemId))
      .map((entry) => fromEntry(entry, state))
      .filter((item): item is ItemView => item !== null && listOf(item.stage) === list);
    const fromServer = server
      // Archived is an idea's state: a started one (the trigger clears it on the server) is never "archived".
      .filter((item) => (item.stage === "idea" && !!item.archivedAt) === archived)
      .map((item) => withOutbox(item, state))
      .filter((item) => listOf(item.stage) === list);
    // Newest archived first on the archived list, else newest captured.
    const order = archived
      ? (a: ItemView, b: ItemView) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0) || (b.id > a.id ? 1 : -1)
      : (a: ItemView, b: ItemView) => b.createdAt - a.createdAt || (b.id > a.id ? 1 : -1);
    return [...(archived ? [] : pending), ...fromServer].sort(order);
  }, [query.data, state, list, archived]);
  return { items, isPending: query.isPending && !state.entries.length, error: query.error, refetch: query.refetch };
}

/**
 * The inbox as people see it: what the server has, plus captures still on
 * their way there (shown at once, with the local photo and upload progress).
 */
export function useIdeas() {
  return useList("ideas");
}

/** The ideas put away (decision 0094), newest archived first. */
export function useArchivedIdeas() {
  return useList("ideas", true);
}

/** Every build, including ones still on their way to the server. */
export function useBuilds() {
  return useList("builds");
}

/** One item, from the outbox if the server doesn't have it yet. */
export function useItem(id: string | null) {
  const queryClient = useQueryClient();
  const state = useOutbox();
  const pendingEntry = state.entries.find((entry) => entry.itemId === id && entry.create);
  const query = useQuery({
    ...itemQuery(id ?? ""),
    // With no id (the answer sheet's, before a print is asked about) nothing is asked.
    enabled: !pendingEntry && id !== null,
    refetchInterval: (current) => whileReading(current.state.data ? [current.state.data] : []),
    // Opened from a list: show what the list already has, at once, and ask for the build itself straight away. The
    // list's copy is never trusted as fresh: it can be from before an attempt or a photo was added (by the printer,
    // the other person, or this device a moment ago), and the change feed only tells of what comes after it starts.
    initialData: () => {
      for (const list of LISTS) {
        const found = queryClient.getQueryData<Item[]>(itemKeys.list(list))?.find((item) => item.id === id);
        if (found) return found;
      }
      return undefined;
    },
    // As old as the list is, for "Showing what you saw" offline; stale at once all the same (no fetch has answered
    // for the build itself yet), so it is asked for as it opens.
    initialDataUpdatedAt: () => {
      for (const list of LISTS) {
        const state = queryClient.getQueryState<Item[]>(itemKeys.list(list));
        if (state?.data?.some((item) => item.id === id)) return state.dataUpdatedAt;
      }
      return undefined;
    },
    staleTime: (current) =>
      current.state.dataUpdateCount > 0 ? (queryClient.getDefaultOptions().queries?.staleTime as number) : 0,
  });
  const item = useMemo(() => {
    if (pendingEntry) return fromEntry(pendingEntry, state);
    return query.data ? withOutbox(query.data, state) : query.data;
  }, [pendingEntry, query.data, state]);
  return { item, isPending: !item && query.isPending, error: query.error };
}

/** Saves a title or note change; used by the detail screen's autosave. */
export async function saveItemChanges(
  queryClient: QueryClient,
  id: string,
  changes: { title?: string | null; note?: string; forWhom?: string | null },
  /** The change's own key, the same on its retries (lib/pending-key.ts); a new one for each call otherwise. */
  idempotencyKey?: string,
) {
  patchCachedItem(queryClient, id, (item) => ({ ...item, ...changes }));
  const { forWhom: _forWhom, ...words } = changes;
  // An idea still in the outbox takes its words there; who it is for waits until the server has it.
  if (outbox.updatePending(id, words)) return { replayed: false };
  const saved = savedWords.get(id) ?? { words: {}, open: 0, doneAt: 0 };
  savedWords.set(id, saved);
  Object.assign(saved.words, changes);
  saved.open += 1;
  let item: Item;
  let replayed = false;
  try {
    ({ item } = await api<ItemResponse>(`/items/${id}`, {
      method: "PATCH",
      json: changes,
      // Finishes even if the page is closing.
      keepalive: true,
      idempotencyKey,
      onReplayed: () => {
        replayed = true;
      },
    }));
  } finally {
    saved.open -= 1;
    saved.doneAt = performance.now();
  }
  // An earlier send of these words had landed (its answer was lost): the server may have newer ones since.
  if (replayed) {
    void queryClient.invalidateQueries({ queryKey: itemKeys.detail(id) });
    return { replayed };
  }
  // Only what the server works out itself: the words stay as they are here, which may be newer than this answer.
  patchCachedItem(queryClient, id, (cached) => ({ ...cached, updatedAt: item.updatedAt }));
  return { replayed };
}

/**
 * Builds made from scratch in this visit: if one is left untouched it removes itself (see discardIfUntouched). They are
 * kept in localStorage too, so one left by closing the tab is swept away at the next visit (sweepUntouched).
 */
const fresh = new Set<string>();
const FRESH_KEY = "spaghetti.fresh-builds";
interface FreshEntry {
  id: string;
  tab: string;
}
/** This tab's name (sessionStorage outlives a reload, not the tab), and its heartbeat, so another tab can tell it is open. */
const tabId = (() => {
  try {
    const known = sessionStorage.getItem("spaghetti.tab");
    if (known) return known;
    const id = crypto.randomUUID();
    sessionStorage.setItem("spaghetti.tab", id);
    return id;
  } catch {
    return "tab";
  }
})();
const aliveKey = (tab: string) => `spaghetti.tab-alive.${tab}`;
let beating = false;
function beat() {
  const write = () => {
    try {
      localStorage.setItem(aliveKey(tabId), String(Date.now()));
    } catch {}
  };
  write();
  if (beating) return;
  beating = true;
  setInterval(write, 10_000);
  // A closed tab says so at once, so its blank builds are swept at the next visit.
  window.addEventListener("pagehide", () => {
    try {
      localStorage.removeItem(aliveKey(tabId));
    } catch {}
  });
  window.addEventListener("pageshow", write);
}
// A hidden tab's timers slow to about one a minute: three minutes of silence is a closed tab.
const isAlive = (tab: string) => {
  try {
    return Date.now() - Number(localStorage.getItem(aliveKey(tab)) ?? 0) < 180_000;
  } catch {
    return false;
  }
};
const storedFresh = (): FreshEntry[] => {
  try {
    const entries: unknown = JSON.parse(localStorage.getItem(FRESH_KEY) ?? "[]");
    return Array.isArray(entries)
      ? entries.filter((e): e is FreshEntry => typeof e?.id === "string" && typeof e?.tab === "string")
      : [];
  } catch {
    return [];
  }
};
const storeFresh = (entries: FreshEntry[]) => {
  try {
    if (entries.length) localStorage.setItem(FRESH_KEY, JSON.stringify(entries.slice(-20)));
    else localStorage.removeItem(FRESH_KEY);
  } catch {}
};
export const markFresh = (id: string) => {
  fresh.add(id);
  beat();
  storeFresh([...storedFresh().filter((known) => known.id !== id), { id, tab: tabId }]);
};
/** A build that is no longer a blank one in the making (a file is on its way to it): it is kept as it is. */
export const forgetFresh = (id: string) => {
  fresh.delete(id);
  const entries = storedFresh();
  if (entries.some((known) => known.id === id)) storeFresh(entries.filter((known) => known.id !== id));
};

const isEmptyBuild = (item: ItemView) =>
  item.stage === "building" &&
  !item.title?.trim() &&
  !item.note.trim() &&
  item.photos.length === 0 &&
  (item.files ?? []).length === 0 &&
  item.attempts.length === 0;

/** Entries being checked against the server right now, so a list that changes meanwhile doesn't start a second check. */
const sweeping = new Set<string>();

/**
 * Builds made from scratch in an earlier visit and left empty (the tab was closed on them) are removed, silently, the
 * way discardIfUntouched does for one left in the same visit. Call it with the loaded builds.
 *
 * The loaded list may be a stale one (restored from the device, or fetched before the build existed), so it decides
 * nothing: each candidate is asked of the server. Only a build the server no longer has, or one that isn't empty
 * there, is forgotten; an answer that doesn't come leaves the entry for the next visit.
 */
export function sweepUntouched(queryClient: QueryClient, builds: ItemView[]) {
  const known = storedFresh();
  if (!known.length) return;
  const listed = new Map(builds.map((build) => [build.id, build]));
  for (const { id, tab } of known) {
    if (fresh.has(id) || sweeping.has(id)) continue;
    // Still open in another tab: that tab decides.
    if (tab !== tabId && isAlive(tab)) continue;
    // Still on its way to the server (or with a photo or attempt waiting there): not blank, not gone.
    if (listed.get(id)?.pending || outbox.getSnapshot().entries.some((entry) => entry.itemId === id)) continue;
    sweeping.add(id);
    void sweepOne(queryClient, id).finally(() => sweeping.delete(id));
  }
}

async function sweepOne(queryClient: QueryClient, id: string) {
  let item: Item;
  try {
    item = (await api<ItemResponse>(`/items/${id}`)).item;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) forgetFresh(id);
    return;
  }
  // Something was queued for it, or it was claimed by this visit, while the server was answering.
  if (fresh.has(id) || outbox.getSnapshot().entries.some((entry) => entry.itemId === id)) return;
  if (!storedFresh().some((entry) => entry.id === id)) return;
  const build = withOutbox(item, outbox.getSnapshot());
  if (isEmptyBuild(build)) deleteItem(queryClient, build, { silent: true });
  else forgetFresh(id);
}

/**
 * A new build left with nothing in it (no title, note, photo, file or attempt) vanishes without a toast, the way a blank
 * capture does: people open "New build" by a stray tap and then clean up. Only builds made here this visit count, and
 * the empty ones aren't listed under Recently deleted either.
 */
export function discardIfUntouched(queryClient: QueryClient, item: ItemView) {
  if (!fresh.has(item.id)) return;
  if (!isEmptyBuild(item)) return;
  deleteItem(queryClient, item, { silent: true });
}

/** Undo of a delete that went through the outbox: said when it takes long, unless that is only for want of a signal. */
export function bringBack(removed: Removed) {
  const { path, itemId } = removed;
  outbox.restore(removed);
  clearTimeout(lateUndos.get(path));
  const say = () => {
    if (isOnline() && outbox.asked(path) && !outbox.isPending(itemId))
      toast.error("Couldn't bring it back yet", "It's kept on this device. Spaghetti keeps trying.");
  };
  lateUndos.set(path, setTimeout(say, LATE_UNDO_MS));
}

/**
 * Deletes an item at once and offers Undo. Works for items the server
 * doesn't have yet, which simply leave the outbox.
 */
export function deleteItem(queryClient: QueryClient, item: ItemView, { silent = false } = {}) {
  if (!canEdit(item.pending)) return;
  forgetFresh(item.id);
  const noun = item.stage === "idea" ? "idea" : "build";
  const cached = cachedItem(queryClient, item.id);
  // With something of it in the outbox, its delete and its Undo go there too, in order, and are tried until they land.
  const queued = outbox.remove(item.id);
  patchCachedItem(queryClient, item.id, () => null);
  // Gone from the palette's Recent too (it comes back when the item is next opened).
  forgetItem(item.id);
  if (!queued?.kept.create) deletedHere.set(item.id, Number.POSITIVE_INFINITY);
  const deleted = queued
    ? Promise.resolve()
    : api(`/items/${item.id}`, { method: "DELETE" })
        .then(() => void deletedHere.set(item.id, Date.now() + HOLD_AFTER_DELETE_MS))
        .catch((error) => {
          if (error instanceof ApiError && error.status === 404) {
            deletedHere.set(item.id, Date.now() + HOLD_AFTER_DELETE_MS);
            return;
          }
          deletedHere.delete(item.id);
          if (silent) return;
          couldnt(error, `Couldn't delete that ${noun}`, "It's back where it was.");
          if (cached) insertCachedItem(queryClient, cached);
          throw error;
        });

  if (silent) return;
  toast.undo(noun === "idea" ? "Idea deleted" : "Build deleted", {
    description: item.title || undefined,
    onUndo: async () => {
      if (queued) {
        deletedHere.delete(item.id);
        if (cached) backHere.set(item.id, cached);
        if (cached) insertCachedItem(queryClient, cached);
        return bringBack(queued);
      }
      try {
        await deleted;
      } catch (error) {
        // Refused: it was never deleted. With no answer it may have been: bring it back on the server all the same.
        if (wasAnswered(error)) return;
      }
      deletedHere.delete(item.id);
      if (cached) insertCachedItem(queryClient, cached);
      try {
        const { item: restored } = await api<ItemResponse>(`/items/${item.id}/restore`, { method: "POST" });
        insertCachedItem(queryClient, restored);
      } catch (error) {
        couldnt(error, "Couldn't bring it back", "Try again in a moment.");
      }
      void queryClient.invalidateQueries({ queryKey: itemKeys.list(listOf(item.stage)) });
    },
  });
}

/**
 * Scraps a build that began as an idea: it goes back to Ideas as an idea (its attempts are deleted with the
 * build) instead of vanishing, and a toast offers Undo. The caller checks `beganAsIdea(item)`.
 */
export function scrapBuild(queryClient: QueryClient, item: ItemView) {
  if (!canEdit(item.pending)) return;
  const before = queryClient.getQueryData<Item | null>(itemKeys.detail(item.id)) ?? null;
  const name = item.title || item.note.split("\n").find((line) => line.trim()) || "The idea";
  const snapshot: UnscrapRequest = {
    stage: item.stage as UnscrapRequest["stage"],
    startedAt: item.startedAt ?? item.createdAt,
    finishedAt: item.finishedAt,
    coverPhotoId: item.coverPhotoId,
    attemptIds: item.attempts.map((attempt) => attempt.id),
  };
  patchCachedItem(queryClient, item.id, (cached) => ({
    ...cached,
    stage: "idea",
    startedAt: null,
    finishedAt: null,
    coverPhotoId: null,
    upNext: null,
    attempts: [],
  }));
  const scrapped = api<ItemResponse>(`/items/${item.id}/scrap`, { method: "POST" }).then(({ item: saved }) => {
    insertCachedItem(queryClient, saved);
    // An Ideas list that was asked for while the scrap was on its way answers without the idea: ask again.
    void queryClient.invalidateQueries({ queryKey: itemKeys.all });
  });
  scrapped.catch((error) => {
    couldnt(error, "Couldn't move that build back to Ideas", "It's back where it was.");
    if (before) insertCachedItem(queryClient, before);
    void queryClient.invalidateQueries({ queryKey: itemKeys.all });
  });

  toast.undo("Back in Ideas", {
    description: name,
    onUndo: async () => {
      try {
        await scrapped;
        const { item: restored } = await api<ItemResponse>(`/items/${item.id}/unscrap`, {
          method: "POST",
          json: snapshot,
        });
        insertCachedItem(queryClient, restored);
      } catch (error) {
        couldnt(error, "Couldn't bring it back", "Try again in a moment.");
      }
      void queryClient.invalidateQueries({ queryKey: itemKeys.all });
    },
  });
}

/** Removes one photo at once, with Undo. */
export function removePhoto(queryClient: QueryClient, photo: PhotoView) {
  if (!canEdit(!!photo.upload)) return;
  const queued = outbox.removePhoto(photo.id, photo.itemId);
  let removed: Photo | undefined;
  patchCachedItem(queryClient, photo.itemId, (item) => {
    removed = item.photos.find((p) => p.id === photo.id);
    return { ...item, photos: item.photos.filter((p) => p.id !== photo.id) };
  });
  const deleted =
    removed && !queued
      ? api(`/photos/${photo.id}`, { method: "DELETE" }).catch(() => undefined)
      : Promise.resolve(undefined);

  toast.undo("Photo removed", {
    onUndo: async () => {
      if (queued) bringBack(queued);
      if (!removed) return;
      const restore = removed;
      patchCachedItem(queryClient, photo.itemId, (item) => ({
        ...item,
        photos: sortPhotos([...item.photos.filter((p) => p.id !== restore.id), restore]),
      }));
      if (queued) return;
      await deleted;
      await api<PhotoResponse>(`/photos/${photo.id}/restore`, { method: "POST" }).catch((error) =>
        couldnt(error, "Couldn't bring the photo back"),
      );
    },
  });
}

/** Sets a new photo order (the first is the cover), optimistically. */
export async function reorderPhotos(queryClient: QueryClient, itemId: string, photoIds: string[]) {
  patchCachedItem(queryClient, itemId, (item) => {
    const byId = new Map(item.photos.map((photo) => [photo.id, photo]));
    const ordered = photoIds.flatMap((id) => byId.get(id) ?? []);
    const rest = item.photos.filter((photo) => !photoIds.includes(photo.id));
    return { ...item, photos: [...ordered, ...rest].map((photo, position) => ({ ...photo, position })) };
  });
  try {
    const { item } = await api<ItemResponse>(`/items/${itemId}/photos/order`, {
      method: "PUT",
      json: { photoIds },
    });
    // Only the order and the cover come from the answer: a photo added or removed, and words typed, meanwhile stay.
    const place = new Map(item.photos.map((photo) => [photo.id, photo.position]));
    patchCachedItem(queryClient, itemId, (cached) => ({
      ...cached,
      coverPhotoId: item.coverPhotoId,
      updatedAt: item.updatedAt,
      photos: sortPhotos(cached.photos.map((photo) => ({ ...photo, position: place.get(photo.id) ?? photo.position }))),
    }));
  } catch (error) {
    couldnt(error, "Couldn't save the new order");
    void queryClient.invalidateQueries({ queryKey: itemKeys.all });
  }
}

/**
 * Adds photos to an existing item, or to one of its attempts: they show at
 * once and upload in the background.
 */
export function addPhotosToItem(itemId: string, files: File[], attemptId?: string) {
  if (!files.length) return;
  void outbox.add({
    itemId,
    photos: files.map((file) => ({ id: crypto.randomUUID(), file, ...(attemptId ? { attemptId } : {}) })),
    queuedAt: Date.now(),
  });
}

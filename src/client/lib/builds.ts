import type {
  Attempt,
  AttemptResponse,
  Item,
  ItemResponse,
  ItemStage,
  Photo,
  Tag,
  TagResponse,
  TagsResponse,
} from "@shared/api";
import type { SettingsMerge } from "@shared/attempt-fields";
import {
  type AttemptSettings,
  asksWhichBuild,
  BUILT_IN_TAGS,
  type Outcome,
  slugify,
  type TagDefinition,
  type TagKind,
} from "@shared/attempts";
import type { BridgeProgress } from "@shared/bridge";
import { bestPhoto, finalPhoto } from "@shared/cover";
import type { AttemptPart } from "@shared/parts";
import { bedOrderKey, compareBedOrder, livePrintProgress, printProgress } from "@shared/print-progress";
import { type QueryClient, queryOptions, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { toast } from "@/components/ui/Toast";
import { couldnt } from "@/lib/couldnt";
import { ApiError, api, wasAnswered } from "./api";
import type { DraftPhoto } from "./capture";
import { itemKeys } from "./item-keys";
import {
  type AttemptView,
  cachedItem,
  type ItemView,
  markFresh,
  noteAttemptEdit,
  type PhotoView,
  patchCachedItem,
  useBuilds,
} from "./items";
import { scrollBehavior } from "./motion";
import { outbox, type PendingAttemptChanges, type PendingFinish } from "./outbox";
import { canEdit } from "./read-only";

/** The fields of a stage change, as the server sets them. */
function stageFields(item: Pick<Item, "startedAt">, stage: ItemStage, now = Date.now()) {
  switch (stage) {
    case "idea":
      return { stage, startedAt: null, finishedAt: null };
    case "building":
      return { stage, startedAt: item.startedAt ?? now, finishedAt: null };
    default:
      return { stage, startedAt: item.startedAt ?? now, finishedAt: now };
  }
}

/** Moves an item to another stage at once; the server follows, and a failure puts it back. */
async function changeStage(
  queryClient: QueryClient,
  id: string,
  stage: ItemStage,
  extra: { coverPhotoId?: string | null; upNext?: number | null } = {},
) {
  const before = cachedItem(queryClient, id);
  // Starting a build takes the idea off the Up next queue; the undo can put it back (extra.upNext).
  patchCachedItem(queryClient, id, (item) => ({
    ...item,
    ...stageFields(item, stage),
    ...(stage !== "idea" ? { upNext: null } : {}),
    ...extra,
  }));
  if (outbox.updatePending(id, { stage })) return;
  try {
    const { item: saved } = await api<ItemResponse>(`/items/${id}`, {
      method: "PATCH",
      json: { stage, ...extra },
    });
    patchCachedItem(queryClient, id, (item) => ({
      ...item,
      stage: saved.stage,
      startedAt: saved.startedAt,
      finishedAt: saved.finishedAt,
      coverPhotoId: saved.coverPhotoId,
      upNext: saved.upNext,
      updatedAt: saved.updatedAt,
    }));
  } catch (error) {
    if (before) {
      patchCachedItem(queryClient, id, (item) => ({
        ...item,
        stage: before.stage,
        startedAt: before.startedAt,
        finishedAt: before.finishedAt,
        coverPhotoId: before.coverPhotoId,
        upNext: before.upNext,
      }));
    }
    couldnt(error, "Couldn't save that change", "It's back the way it was. Try again in a moment.");
  }
}

/** Sets the build's cover photo (what the cards and the top lead with), or with null lets the first own photo lead again. */
export async function setCover(queryClient: QueryClient, id: string, photoId: string | null) {
  const before = cachedItem(queryClient, id)?.coverPhotoId ?? null;
  patchCachedItem(queryClient, id, (item) => ({ ...item, coverPhotoId: photoId }));
  try {
    await api<ItemResponse>(`/items/${id}`, { method: "PATCH", json: { coverPhotoId: photoId } });
  } catch (error) {
    patchCachedItem(queryClient, id, (item) => ({ ...item, coverPhotoId: before }));
    couldnt(error, "Couldn't save that change", "It's back the way it was. Try again in a moment.");
  }
}

/** An idea goes on the bed: the same record, with its photos and notes, becomes a build. */
export function startBuild(queryClient: QueryClient, item: ItemView) {
  if (!canEdit(item.pending)) return;
  const wasUpNext = cachedItem(queryClient, item.id)?.upNext ?? item.upNext;
  void changeStage(queryClient, item.id, "building");
  // The idea's draft undo is done with (its id is set in drafts.ts): one toast for this step, above the Log attempt bar.
  // Other toasts (another item's undo, a waiting update) stay.
  toast.dismiss(`draft-${item.id}`);
  toast.undo("Started building", {
    description: wasUpNext !== null ? "Taken off Up next." : undefined,
    onUndo: () => void changeStage(queryClient, item.id, "idea", wasUpNext !== null ? { upNext: wasUpNext } : {}),
  });
}

/**
 * A build from scratch, with nothing in it yet (or named for the twist it prints, or opened with a note: the link
 * "Start a build" was given). Returns its id.
 */
export function createBuild(createdBy: string, from?: { title?: string; twistId?: string; note?: string }): string {
  const itemId = crypto.randomUUID();
  const now = Date.now();
  markFresh(itemId);
  void outbox.add({
    itemId,
    create: {
      title: from?.title ?? null,
      note: from?.note ?? "",
      createdAt: now,
      createdBy,
      stage: "building",
      twistId: from?.twistId,
    },
    photos: [],
    queuedAt: now,
  });
  return itemId;
}

/** The photo a build leads with (`bestPhoto` in shared/cover.ts, the one rule the cards and the link previews share). */
export function heroPhoto(item: Pick<ItemView, "photos" | "attempts" | "coverPhotoId">): PhotoView | undefined {
  return bestPhoto(item.photos, item.attempts, item.coverPhotoId);
}

/** The newest photo of the latest attempt that worked, else the newest of any attempt. */
export function finalPhotoGuess(item: Pick<ItemView, "photos" | "attempts">): PhotoView | undefined {
  return finalPhoto(item.photos, item.attempts);
}

/**
 * Marks a build done, with its final photo, in one action. A build that took
 * some spaghetti to get there earns a small moment of delight.
 *
 * `answering` is "Finish build too" in the answer sheet (decision 0090): the build page's scroll to the top is left
 * out (the sheet is over another screen), and when the answer is still in the outbox (`queued`) the finish waits in
 * it behind the answer instead of being sent now; an Undo takes it back from there while it is still to send.
 */
export function finishBuild(
  queryClient: QueryClient,
  item: ItemView,
  answering?: { attemptId: string; queued: boolean },
) {
  if (!answering && !canEdit(item.pending)) return;
  const previousCover = item.coverPhotoId;
  const final = finalPhotoGuess(item);
  const coverPhotoId = final && !final.upload ? final.id : undefined;
  if (answering?.queued) {
    patchCachedItem(queryClient, item.id, (cached) => ({
      ...cached,
      ...stageFields(cached, "done"),
      upNext: null,
      ...(coverPhotoId ? { coverPhotoId } : {}),
    }));
  } else void changeStage(queryClient, item.id, "done", coverPhotoId ? { coverPhotoId } : {});
  // "Finish build" sits at the bottom of a long page: show the finished build (its final photo and "Done"), not the foot of it.
  if (!answering) window.scrollTo({ top: 0, behavior: scrollBehavior() });
  const undo = () => {
    if (answering?.queued && outbox.cancelBuildFinish(item.id, answering.attemptId)) {
      patchCachedItem(queryClient, item.id, (cached) => ({
        ...cached,
        stage: item.stage,
        startedAt: item.startedAt,
        finishedAt: item.finishedAt,
        coverPhotoId: previousCover,
      }));
      return;
    }
    void changeStage(queryClient, item.id, "building", { coverPhotoId: previousCover });
  };
  const failures = item.attempts.filter((attempt) => attempt.outcome === "failed").length;
  if (failures > 0) {
    const tries = item.attempts.length;
    toast.delight(
      "Al dente",
      `Done in ${tries} attempts, ${failures === 1 ? "one" : failures} of them spaghetti. Worth every strand.`,
      { label: "Undo", onClick: undo },
    );
  } else {
    toast.undo("Build done", { description: item.title ?? undefined, onUndo: undo });
  }
}

/** What the outbox holds for "Finish build too": the build's final photo, and the cover to put back on an Undo. */
export function buildFinishOf(item: ItemView): NonNullable<PendingFinish["finishBuild"]> {
  const final = finalPhotoGuess(item);
  return {
    ...(final && !final.upload ? { coverPhotoId: final.id } : {}),
    previousCoverPhotoId: item.coverPhotoId ?? null,
  };
}

export function shelveBuild(queryClient: QueryClient, item: ItemView) {
  if (!canEdit(item.pending)) return;
  const before = item.stage;
  void changeStage(queryClient, item.id, "shelved");
  toast.undo("Shelved", {
    description: "It waits under Builds whenever you want to pick it up again.",
    onUndo: () => void changeStage(queryClient, item.id, before),
  });
}

/** Back in progress: a done build is reopened, a shelved one picked up again. Nothing goes on the bed by this. */
export function reopenBuild(queryClient: QueryClient, item: ItemView) {
  if (!canEdit(item.pending)) return;
  const before = item.stage;
  void changeStage(queryClient, item.id, "building");
  toast.undo("Back in progress", { onUndo: () => void changeStage(queryClient, item.id, before) });
}

/** What the attempt sheet hands over when someone logs an attempt. */
export interface AttemptDraft {
  outcome: Outcome | null;
  printedAt: number;
  note: string;
  failureTags: string[];
  successNotes: string[];
  settings: AttemptSettings;
  /** What it printed of the build's parts. */
  parts: AttemptPart[];
  photos: DraftPhoto[];
}

/**
 * Logs an attempt: it shows at once, and the outbox sends it and then its
 * photos in the background, retrying until the server has them.
 */
export function logAttempt(item: Pick<ItemView, "id">, draft: AttemptDraft, createdBy: string): string {
  const id = crypto.randomUUID();
  const now = Date.now();
  void outbox.add({
    itemId: item.id,
    attempts: [
      {
        id,
        outcome: draft.outcome,
        printedAt: Math.min(draft.printedAt, now),
        note: draft.note.trim(),
        failureTags: draft.outcome && draft.outcome !== "success" ? draft.failureTags : [],
        successNotes: draft.outcome && draft.outcome !== "failed" ? draft.successNotes : [],
        settings: draft.settings,
        ...(draft.parts.length ? { parts: draft.parts } : {}),
        createdBy,
        createdAt: now,
      },
    ],
    photos: draft.photos.map((photo) => ({
      id: photo.id,
      attemptId: id,
      ...(photo.processed ? { processed: photo.processed } : { file: photo.file }),
    })),
    queuedAt: now,
  });
  return id;
}

/** What someone added to a note in a form that started from `base`: the rest after it, or all of it if it was rewritten. */
function addedNote(base: string, next: string): string {
  const before = base.trim();
  const after = next.trim();
  if (after === before) return "";
  return before && after.startsWith(before) ? after.slice(before.length).trim() : after;
}

/**
 * Finishes a print that is saved on the server while it can't be reached: the
 * finish waits in the outbox (outcome, when, note and tags) and goes up with
 * its photos when the connection is back. The server only fills what is empty,
 * so it can't overwrite what someone else did meanwhile.
 */
export function queueFinish(
  itemId: string,
  attempt: Pick<AttemptView, "id" | "note">,
  draft: { outcome: Outcome; note: string; failureTags: string[]; successNotes: string[] },
  finishBuild?: PendingFinish["finishBuild"],
) {
  void outbox.addFinish(itemId, {
    ...(finishBuild ? { finishBuild } : {}),
    attemptId: attempt.id,
    outcome: draft.outcome,
    finishedAt: Date.now(),
    note: addedNote(attempt.note, draft.note),
    failureTags: draft.failureTags,
    successNotes: draft.successNotes,
  });
}

/** Saves edits to an attempt (autosave): the cache first, then the server or the outbox. */
export async function saveAttemptChanges(
  queryClient: QueryClient,
  itemId: string,
  attemptId: string,
  changes: PendingAttemptChanges,
  /** Which settings `changes.settings` changes, when only some did: the server applies just those to its own copy. */
  settingsMerge?: SettingsMerge,
  /** The change's own key, the same on its retries (lib/pending-key.ts); a new one for each call otherwise. */
  idempotencyKey?: string,
) {
  const now = Date.now();
  noteAttemptEdit(attemptId, changes);
  patchCachedItem(queryClient, itemId, (item) => ({
    ...item,
    attempts: item.attempts.map((attempt) =>
      attempt.id === attemptId
        ? {
            ...attempt,
            ...changes,
            finishedAt:
              changes.outcome === undefined ? attempt.finishedAt : changes.outcome ? (attempt.finishedAt ?? now) : null,
          }
        : attempt,
    ),
  }));
  if (outbox.updatePendingAttempt(attemptId, changes)) return { replayed: false };
  const { settings: _whole, ...rest } = changes;
  let replayed = false;
  const { attempt: saved } = await api<AttemptResponse>(`/attempts/${attemptId}`, {
    method: "PATCH",
    // Settings go as the settings that changed (merged on the server), unless the whole object is the change.
    json: settingsMerge ? { ...rest, settingsMerge } : changes,
    keepalive: true,
    idempotencyKey,
    onReplayed: () => {
      replayed = true;
    },
  });
  // An earlier send of these changes had landed (its answer was lost): the server may have newer words since.
  if (replayed) void queryClient.invalidateQueries({ queryKey: itemKeys.detail(itemId) });
  // The outcome, filaments or spools may have changed what a spool has left.
  void queryClient.invalidateQueries({ queryKey: ["spools"] });
  // Only what the server works out itself: later local edits stay.
  patchCachedItem(queryClient, itemId, (item) => ({
    ...item,
    attempts: item.attempts.map((attempt) =>
      attempt.id === attemptId
        ? { ...attempt, finishedAt: saved.finishedAt, updatedAt: saved.updatedAt, coach: saved.coach }
        : attempt,
    ),
  }));
  return { replayed };
}

/** Deletes an attempt and its photos at once, with Undo. */
export function deleteAttempt(queryClient: QueryClient, itemId: string, attempt: AttemptView) {
  if (!canEdit(attempt.pending)) return;
  const pending = outbox.removeAttempt(attempt.id);
  const queuedPhotos = pending ? [] : outbox.dropAttemptPhotos(attempt.id);
  let removed: { attempt: Attempt; photos: Photo[] } | undefined;
  patchCachedItem(queryClient, itemId, (item) => {
    const found = item.attempts.find((a) => a.id === attempt.id);
    if (found) removed = { attempt: found, photos: item.photos.filter((photo) => photo.attemptId === attempt.id) };
    return {
      ...item,
      attempts: item.attempts.filter((a) => a.id !== attempt.id),
      photos: item.photos.filter((photo) => photo.attemptId !== attempt.id),
    };
  });
  const putBack = (restore: { attempt: Attempt; photos: Photo[] }) =>
    patchCachedItem(queryClient, itemId, (item) => ({
      ...item,
      attempts: [...item.attempts.filter((a) => a.id !== restore.attempt.id), restore.attempt],
      photos: [...item.photos.filter((photo) => photo.attemptId !== restore.attempt.id), ...restore.photos].sort(
        (a, b) => a.position - b.position || a.createdAt - b.createdAt,
      ),
    }));
  const toRestore = removed;
  const deleted = toRestore
    ? api(`/attempts/${attempt.id}`, { method: "DELETE" }).then(
        () => {
          void queryClient.invalidateQueries({ queryKey: ["spools"] });
          return true;
        },
        (error) => {
          // Already gone on the server: that's what was asked.
          if (error instanceof ApiError && error.status === 404) return true;
          putBack(toRestore);
          outbox.restorePhotos(itemId, queuedPhotos);
          couldnt(error, `Couldn't delete attempt ${attempt.number}`, "It's back where it was.");
          // Refused: never deleted. With no answer it may have been, and Undo still brings it back on the server.
          return wasAnswered(error) ? false : "unknown";
        },
      )
    : Promise.resolve(true);

  toast.undo(`Attempt ${attempt.number} deleted`, {
    onUndo: async () => {
      if (pending) outbox.restoreAttempt(pending);
      if (!toRestore) return;
      // The delete failed and the attempt is back already.
      if ((await deleted) === false) return;
      putBack(toRestore);
      try {
        await api<AttemptResponse>(`/attempts/${attempt.id}/restore`, { method: "POST" });
        void queryClient.invalidateQueries({ queryKey: ["spools"] });
        // Photos still on this device go up once the attempt is back.
        outbox.restorePhotos(itemId, queuedPhotos);
      } catch (error) {
        couldnt(error, "Couldn't bring the attempt back", "Try again in a moment.");
      }
    },
  });
}

/** The print running right now, if any: the newest attempt still printing, across builds. */
export function usePrintingNow(): { item: ItemView; attempt: AttemptView } | null {
  const { items } = useBuilds();
  return useMemo(() => findPrinting(items), [items]);
}

export function findPrinting(items: ItemView[]): { item: ItemView; attempt: AttemptView } | null {
  let found: { item: ItemView; attempt: AttemptView } | null = null;
  for (const item of items) {
    if (item.stage !== "building") continue;
    for (const attempt of item.attempts) {
      if (attempt.outcome !== null) continue;
      if (!found || attempt.printedAt > found.attempt.printedAt) found = { item, attempt };
    }
  }
  return found;
}

/** When anything last happened on a build: its newest attempt, or when it started. */
export function lastActivity(item: ItemView): number {
  const last = item.attempts.at(-1);
  return Math.max(last?.printedAt ?? 0, last?.finishedAt ?? 0, item.startedAt ?? item.createdAt);
}

/**
 * Every attempt on the bed that still has no outcome, in the one order every screen uses (Today, Builds, the Journal's
 * Now, the Printer page, the sidebar): the prints off the bed that wait for "how did it go?" first, newest ended
 * first, since someone standing at the printer needs those; then the print still printing that should be done by now,
 * then the other prints, newest first.
 */
export function printingAttempts(
  items: ItemView[],
  now = Date.now(),
  /** The bridge's report, when there is one: a print it follows is ranked by what the printer says, as its card shows. */
  live?: BridgeProgress | null,
): Array<{ item: ItemView; attempt: AttemptView }> {
  const found: Array<{ item: ItemView; attempt: AttemptView }> = [];
  for (const item of items) {
    if (item.stage !== "building") continue;
    for (const attempt of item.attempts) if (attempt.outcome === null) found.push({ item, attempt });
  }
  const key = (attempt: AttemptView) =>
    bedOrderKey(
      attempt,
      (
        (live?.attemptId === attempt.id ? livePrintProgress(live, now) : null) ??
        printProgress(attempt.printedAt, attempt.settings.estimatedMinutes, now)
      ).state,
    );
  return found.sort((a, b) => compareBedOrder(key(a.attempt), key(b.attempt)));
}

/**
 * Prints already answered ("how did it go?") that still ask which build they belong to (decision 0076): people answer
 * the outcome first, so these stay beside the prints on the bed, on Today and the Journal's Now, until someone places
 * them. Newest first; only those printed in the last 12e8 ms (about two weeks), so an old question doesn't sit on Today for good.
 */
export const askingAttempts = (items: ItemView[], now = Date.now()) =>
  items
    .flatMap((item) =>
      item.stage === "idea" || item.pending
        ? []
        : item.attempts
            .filter((one) => one.outcome !== null && asksWhichBuild(item, one) && now - one.printedAt < 12e8)
            .map((attempt) => ({ item, attempt })),
    )
    .sort((a, b) => b.attempt.printedAt - a.attempt.printedAt);

/** Failure tags and success notes people added themselves. */
export const tagsQuery = queryOptions({
  queryKey: ["tags"] as const,
  queryFn: async () => (await api<TagsResponse>("/tags")).tags,
  staleTime: 5 * 60_000,
});

/** Built-in tags first, then people's own, for one kind. */
export function useTagOptions(kind: TagKind): TagDefinition[] {
  const { data } = useQuery(tagsQuery);
  return useMemo(() => {
    const builtIn = BUILT_IN_TAGS[kind];
    const own = (data ?? []).filter((tag) => tag.kind === kind && !builtIn.some((b) => b.slug === tag.slug));
    return [...builtIn, ...own.map(({ slug, label }) => ({ slug, label }))];
  }, [data, kind]);
}

/** Adds someone's own tag on the fly; returns its slug, or null when the label has nothing usable. */
export function addTag(queryClient: QueryClient, kind: TagKind, label: string): string | null {
  const trimmed = label.trim().slice(0, 40);
  const slug = slugify(trimmed);
  if (!slug) return null;
  if (BUILT_IN_TAGS[kind].some((tag) => tag.slug === slug)) return slug;
  queryClient.setQueryData<Tag[]>(tagsQuery.queryKey, (tags) =>
    tags?.some((tag) => tag.kind === kind && tag.slug === slug)
      ? tags
      : [...(tags ?? []), { kind, slug, label: trimmed }],
  );
  void api<TagResponse>("/tags", { method: "POST", json: { kind, label: trimmed } }).catch((error) =>
    couldnt(error, "Couldn't save that tag", "It's on this attempt, but won't be offered next time."),
  );
  return slug;
}

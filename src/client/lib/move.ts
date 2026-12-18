import type { Item, ItemResponse } from "@shared/api";
import type { CommentsResponse } from "@shared/comments";
import { MAX_TAGS } from "@shared/idea-tags";
import { movedText, withMoved, withoutMoved } from "@shared/move";
import type { QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { toast } from "@/components/ui/Toast";
import { couldnt } from "@/lib/couldnt";
import { ApiError, api } from "./api";
import { type ItemView, insertCachedItem, patchCachedItem } from "./items";
import { canEdit } from "./read-only";
import { forgetItem, itemName } from "./recent";

/** Said wherever an idea with talk can't join a build: disabled row, tray line, and the refusal toast. */
export const MOVE_STAYS = "Can't join a build: comments and reactions stay with the idea.";

/** Why an idea can't be moved into a build right now, or null when it can. */
export function whyNotMove(queryClient: QueryClient, item: ItemView): string | null {
  if (item.stage !== "idea") return "Only an idea that hasn't been started moves.";
  if (item.pending || item.photos.some((photo) => photo.upload))
    return "It is still on its way. Try again in a moment.";
  const talked = queryClient.getQueryData<CommentsResponse>(["comments", item.id])?.comments.length;
  if (talked || item.reactions?.length) return MOVE_STAYS;
  return null;
}

/** The reason said short, under a disabled "Add to a build": the long one stays for the toast of a try that slips through. */
export function shortWhyNotMove(why: string): string {
  if (why === MOVE_STAYS) return why;
  if (why.startsWith("It is still on its way")) return "Still on its way.";
  return "Already started.";
}

/** `whyNotMove`, kept up to date: the thread's copy changes as comments come in (it isn't fetched here). */
export function useWhyNotMove(queryClient: QueryClient, item: ItemView): string | null {
  // Only watches the cache (the thread's own query fills it). Not a useQuery on its key: an observer without the thread's
  // queryFn could replace it and break the thread's refetches.
  useSyncExternalStore(
    (notify) => queryClient.getQueryCache().subscribe(notify),
    () => queryClient.getQueryData<CommentsResponse>(["comments", item.id]),
  );
  return whyNotMove(queryClient, item);
}

interface Target {
  /** The build. */
  item: ItemView;
  /** One of its attempts, or null for the build itself. */
  attemptId: string | null;
}

/**
 * "Tidy up later": the idea's photos (time and order kept) and note go into a build or one of its attempts, the
 * note after what is there. The caches change at once; the server follows, and a failure puts everything back.
 * One toast undoes it all, or goes to where it went.
 */
export function moveIntoBuild(
  queryClient: QueryClient,
  idea: ItemView,
  target: Target,
  go: (itemId: string) => void,
): boolean {
  if (!canEdit(idea.pending)) return false;
  const { item: build, attemptId } = target;
  const attempt = attemptId ? build.attempts.find((a) => a.id === attemptId) : undefined;
  const ideaBefore = idea as Item;
  const buildBefore = build as Item;
  const added = movedText(idea);
  const places = idea.photos.map((photo) => ({ id: photo.id, position: photo.position }));
  const base = build.photos.reduce((max, photo) => Math.max(max, photo.position), -1) + 1;
  const moved = idea.photos.map((photo, index) => ({
    ...photo,
    itemId: build.id,
    attemptId,
    position: base + index,
    upload: undefined,
  }));
  const ids = new Set(moved.map((photo) => photo.id));
  const carriedTags = (own: readonly string[] = []) =>
    (idea.tags ?? [])
      .filter((tag) => !own.some((mine) => mine.toLowerCase() === tag.toLowerCase()))
      .slice(0, Math.max(0, MAX_TAGS - own.length));
  const tookTags = new Set(carriedTags(build.tags).map((tag) => tag.toLowerCase()));

  patchCachedItem(queryClient, build.id, (cached) => ({
    ...cached,
    photos: [...cached.photos, ...moved],
    // Its tags go along, as the server does: those the build lacks, as many as it has room for (its undo takes them off).
    tags: [...(cached.tags ?? []), ...carriedTags(cached.tags)],
    note: attempt ? cached.note : withMoved(cached.note, added),
    attempts: attempt
      ? cached.attempts.map((a) => (a.id === attempt.id ? { ...a, note: withMoved(a.note, added) } : a))
      : cached.attempts,
  }));
  patchCachedItem(queryClient, idea.id, () => null);
  forgetItem(idea.id);

  const putBack = () => {
    patchCachedItem(queryClient, build.id, (cached) => ({
      ...cached,
      tags: cached.tags?.filter((tag) => !tookTags.has(tag.toLowerCase())),
      photos: cached.photos.filter((photo) => !ids.has(photo.id)),
      note: attempt ? cached.note : withoutMoved(cached.note, added),
      attempts: attempt
        ? cached.attempts.map((a) => (a.id === attempt.id ? { ...a, note: withoutMoved(a.note, added) } : a))
        : cached.attempts,
    }));
    insertCachedItem(queryClient, ideaBefore);
  };

  const sent = api<ItemResponse>(`/items/${idea.id}/move`, {
    method: "POST",
    json: { targetId: build.id, attemptId },
  }).then(
    ({ item }) => {
      insertCachedItem(queryClient, item);
      return true;
    },
    (error) => {
      if (error instanceof ApiError && error.status === 409 && error.code === "has_comments") {
        toast.error("It stays in Ideas", "An idea with comments or reactions can't move.");
      } else if (error instanceof ApiError && error.code === "too_long") {
        toast.error("Too much for one note", "Shorten the note it would join, then try again.");
      } else {
        couldnt(error, "Couldn't move that", "It's back where it was.");
      }
      putBack();
      insertCachedItem(queryClient, buildBefore);
      return false;
    },
  );

  // Short enough to read beside View and Undo on one line: the print (or the build) leads, the build name follows.
  const name = itemName(build, "build");
  toast.undo(attempt ? `Moved to attempt ${attempt.number}` : `Moved to ${name}`, {
    description: attempt ? name : undefined,
    view: { label: "View", onClick: () => go(build.id) },
    onUndo: async () => {
      if (!(await sent)) return;
      putBack();
      try {
        const { item } = await api<ItemResponse>(`/items/${idea.id}/unmove`, {
          method: "POST",
          json: { targetId: build.id, attemptId, photos: places, note: idea.note },
        });
        insertCachedItem(queryClient, item);
      } catch (error) {
        couldnt(error, "Couldn't bring it back", "Try again in a moment.");
      }
      void queryClient.invalidateQueries({ queryKey: ["items"] });
    },
  });
  return true;
}

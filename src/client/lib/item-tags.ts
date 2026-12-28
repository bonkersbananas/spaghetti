import { withoutTag, withTag } from "@shared/idea-tag-edits";
import { cleanTag, tagKey } from "@shared/idea-tags";
import type { QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { toast } from "@/components/ui/Toast";
import { couldnt } from "@/lib/couldnt";
import { api } from "./api";
import { cachedItem, patchCachedItem } from "./items";
import { outbox } from "./outbox";
import { canEdit } from "./read-only";

/** Writes in flight per idea: only the answer to the latest one may replace its tags. */
const inFlight = new Map<string, number>();

function settle(itemId: string) {
  const left = (inFlight.get(itemId) ?? 1) - 1;
  if (left) inFlight.set(itemId, left);
  else inFlight.delete(itemId);
  return left === 0;
}

const tagsNow = (queryClient: QueryClient, itemId: string, fallback?: readonly string[]) =>
  outbox.getSnapshot().entries.find((entry) => entry.itemId === itemId)?.create?.tags ??
  cachedItem(queryClient, itemId)?.tags ??
  fallback ??
  [];

/**
 * Gives an idea a tag (decision 0100), or takes one off: on screen at once, then sent. An idea still on its way to the
 * server (in the outbox) takes it with its create. A refusal or a lost answer puts back only this tag, with the usual
 * quiet word; both writes are idempotent, so the one resend `api()` makes is harmless. No undo: adding a tag again is
 * one tap.
 */
function sendTag(
  queryClient: QueryClient,
  item: { id: string; pending?: boolean; tags?: readonly string[] },
  typed: string,
  on: boolean,
) {
  if (!canEdit(item.pending)) return;
  const label = cleanTag(typed);
  if (!tagKey(label)) return;
  const before = tagsNow(queryClient, item.id, item.tags);
  const has = before.some((tag) => tagKey(tag) === tagKey(label));
  if (has === on) return;
  const next = on ? withTag(before, label) : withoutTag(before, label);
  if (item.pending && outbox.updatePending(item.id, { tags: next })) return;
  // Taking one off is saying no to it here: the server keeps it from being suggested again, and so does the screen.
  const key = tagKey(label);
  patchCachedItem(queryClient, item.id, (cached) => ({
    ...cached,
    tags: next,
    ...(on
      ? {}
      : {
          dismissedTags: [...(cached.dismissedTags ?? []).filter((one) => one !== key), key],
          tagOffers: (cached.tagOffers ?? []).filter((offer) => tagKey(offer.label) !== key),
        }),
  }));
  inFlight.set(item.id, (inFlight.get(item.id) ?? 0) + 1);
  api<{ tags: string[] }>(`/items/${item.id}/tags/${encodeURIComponent(label)}`, { method: on ? "PUT" : "DELETE" })
    .then(({ tags }) => {
      if (settle(item.id)) patchCachedItem(queryClient, item.id, (cached) => ({ ...cached, tags }));
    })
    .catch((error) => {
      settle(item.id);
      // Only this one goes back: anything changed since stays.
      const now = tagsNow(queryClient, item.id);
      const still = now.some((tag) => tagKey(tag) === tagKey(label)) === on;
      if (still) {
        patchCachedItem(queryClient, item.id, (cached) => ({
          ...cached,
          tags: on ? withoutTag(cached.tags, label) : withTag(cached.tags, label),
        }));
      }
      couldnt(error, on ? "Couldn't add that tag" : "Couldn't take that tag off", "Try again in a moment.");
    });
}

export const addTag = (
  queryClient: QueryClient,
  item: { id: string; pending?: boolean; tags?: readonly string[] },
  typed: string,
) => sendTag(queryClient, item, typed, true);

export const removeTag = (
  queryClient: QueryClient,
  item: { id: string; pending?: boolean; tags?: readonly string[] },
  tag: string,
) => sendTag(queryClient, item, tag, false);

/**
 * The suggestions put away in this visit, by idea. An answer about the idea that was asked for before the tap doesn't
 * know of it yet, and would offer the tag again until the next one.
 */
const putAway = new Map<string, readonly string[]>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The idea for `suggestTags`, with what was put away here counted in, whatever an answer says. */
export function useWithPutAway<T extends { id: string; dismissedTags?: string[] }>(idea: T): T {
  // Its own store: an Undo may change nothing in the caches (older answers have put the idea back already).
  const here = useSyncExternalStore(subscribe, () => putAway.get(idea.id));
  return here ? { ...idea, dismissedTags: [...(idea.dismissedTags ?? []), ...here] } : idea;
}

/** The dismissals (and their Undos) still on their way, per idea and tag. */
const dismissals = new Map<string, Promise<void>>();

/**
 * Dismisses a suggested tag on an idea (decision 0101): it goes at once and is never offered there again, with an Undo.
 */
export function dismissTag(
  queryClient: QueryClient,
  item: { id: string; pending?: boolean },
  suggestion: { key: string; label: string; source: string },
) {
  if (!canEdit(item.pending) || item.pending) return;
  const before = cachedItem(queryClient, item.id);
  const set = (dismissed: boolean) => {
    const others = (putAway.get(item.id) ?? []).filter((key) => key !== suggestion.key);
    putAway.set(item.id, dismissed ? [...others, suggestion.key] : others);
    for (const listener of listeners) listener();
    patchCachedItem(queryClient, item.id, (cached) => ({
      ...cached,
      dismissedTags: dismissed
        ? [...(cached.dismissedTags ?? []).filter((key) => key !== suggestion.key), suggestion.key]
        : (cached.dismissedTags ?? []).filter((key) => key !== suggestion.key),
      tagOffers: dismissed
        ? (cached.tagOffers ?? []).filter((offer) => tagKey(offer.label) !== suggestion.key)
        : (before?.tagOffers ?? cached.tagOffers),
    }));
  };
  // One after the other per idea and tag: an Undo tapped at once never overtakes its dismissal.
  const chainKey = `${item.id}/${suggestion.key}`;
  const send = (dismissed: boolean) => {
    const next = (dismissals.get(chainKey) ?? Promise.resolve())
      .then(() =>
        api<{ tagOffers: { label: string; why: string | null }[]; dismissedTags: string[] }>(
          `/items/${item.id}/dismissed-tags/${encodeURIComponent(suggestion.label)}?source=${suggestion.source}`,
          { method: dismissed ? "PUT" : "DELETE" },
        ),
      )
      .then(
        () => undefined,
        (error) => {
          set(!dismissed);
          couldnt(error, dismissed ? "Couldn't dismiss that" : "Couldn't bring that back", "Try again in a moment.");
        },
      );
    dismissals.set(chainKey, next);
    void next.then(() => {
      if (dismissals.get(chainKey) === next) dismissals.delete(chainKey);
    });
    return next;
  };
  set(true);
  void send(true);
  toast.undo(`Won't suggest ${suggestion.label} here`, {
    onUndo: () => {
      set(false);
      void send(false);
    },
  });
}

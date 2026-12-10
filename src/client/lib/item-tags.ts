import { withoutTag, withTag } from "@shared/idea-tag-edits";
import { cleanTag, tagKey } from "@shared/idea-tags";
import type { QueryClient } from "@tanstack/react-query";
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
  patchCachedItem(queryClient, item.id, (cached) => ({ ...cached, tags: next }));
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

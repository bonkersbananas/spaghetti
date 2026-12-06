import type { Item, ItemResponse } from "@shared/api";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "@/components/ui/Toast";
import { couldnt } from "@/lib/couldnt";
import { api } from "./api";
import { itemName } from "./item-name";
import { cachedItem, type ItemView, noteArchivedHere, patchCachedItem } from "./items";
import { canEdit } from "./read-only";

/** How long an archive's answer still being on its way (a poll asked before it) is not believed once it landed. */
const HOLD_MS = 5000;

/**
 * Sends the change and keeps what is shown in step with it: `on` puts the idea away, off brings it back (to its place in
 * Up next, when it had one). A refusal puts the idea back as it was. Resolves once the server has answered.
 */
function send(queryClient: QueryClient, id: string, on: boolean, upNext: number | null): Promise<boolean> {
  noteArchivedHere(id, on, Number.POSITIVE_INFINITY);
  const shown = (cached: Item): Item =>
    on ? { ...cached, archivedAt: Date.now(), upNext: null } : { ...cached, archivedAt: null, upNext };
  patchCachedItem(queryClient, id, shown);
  return api<ItemResponse>(`/items/${id}`, {
    method: "PATCH",
    json: on ? { archived: true } : { archived: false, ...(upNext !== null ? { upNext } : {}) },
  }).then(
    ({ item }) => {
      noteArchivedHere(id, on, Date.now() + HOLD_MS);
      patchCachedItem(queryClient, id, (cached) => ({ ...cached, updatedAt: item.updatedAt }));
      return true;
    },
    (error) => {
      noteArchivedHere(id, on, 0);
      patchCachedItem(queryClient, id, (cached) =>
        on ? { ...cached, archivedAt: null, upNext } : { ...cached, archivedAt: Date.now(), upNext: null },
      );
      couldnt(
        error,
        on ? "Couldn't archive that idea" : "Couldn't bring that idea back",
        "It's back the way it was. Try again in a moment.",
      );
      return false;
    },
  );
}

/** Puts an idea away at once and offers Undo: out of the inbox and Up next, still found by search. */
export function archiveIdea(
  queryClient: QueryClient,
  item: Pick<ItemView, "id" | "title" | "note" | "linkTitle" | "stage" | "pending">,
) {
  if (!canEdit(item.pending) || item.pending || item.stage !== "idea") return;
  const before = cachedItem(queryClient, item.id)?.upNext ?? null;
  const sent = send(queryClient, item.id, true, before);
  toast.undo("Archived", {
    description: itemName(item).text,
    onUndo: async () => {
      await sent;
      void send(queryClient, item.id, false, before);
    },
  });
}

/** Brings an archived idea back to the inbox, where its date puts it, with an Undo that puts it away again. */
export function bringBackIdea(
  queryClient: QueryClient,
  item: Pick<ItemView, "id" | "title" | "note" | "linkTitle" | "pending">,
) {
  if (!canEdit(item.pending) || item.pending) return;
  const sent = send(queryClient, item.id, false, null);
  toast.undo("Brought back", {
    description: itemName(item).text,
    onUndo: async () => {
      await sent;
      void send(queryClient, item.id, true, null);
    },
  });
}

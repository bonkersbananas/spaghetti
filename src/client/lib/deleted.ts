import type { DeletedAttempt, DeletedItem, DeletedResponse, DeletedThing, ItemResponse } from "@shared/api";
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { toast } from "@/components/ui/Toast";
import { couldnt } from "@/lib/couldnt";
import { api } from "./api";
import { itemKeys } from "./items";

/** Everything people deleted in the last 30 days that can still come back, newest first. */
export const deletedQuery = queryOptions({
  queryKey: ["deleted"] as const,
  queryFn: async () => await api<DeletedResponse>("/deleted"),
  // A fresh look every time the page opens: what was deleted a moment ago must be there.
  staleTime: 0,
});

type Listed = DeletedResponse;

function without(queryClient: QueryClient, drop: (list: Listed) => Listed) {
  queryClient.setQueryData<Listed>(deletedQuery.queryKey, (list) => (list ? drop(list) : list));
}

/**
 * Both restores are small POSTs, so api() sends them with keepalive (lib/keepalive.ts): an Undo or Restore tapped
 * right before the app closes still lands.
 */

/** Brings a deleted idea or build back (with its photos and attempts), at once in the list. */
export async function restoreDeletedItem(queryClient: QueryClient, entry: DeletedItem, view: () => void) {
  without(queryClient, (list) => ({ ...list, items: list.items.filter((item) => item.id !== entry.id) }));
  try {
    await api<ItemResponse>(`/items/${entry.id}/restore`, { method: "POST" });
    void queryClient.invalidateQueries({ queryKey: itemKeys.all });
    toast.action(
      entry.stage === "idea" ? "Idea restored" : "Build restored",
      { label: "View", onClick: view },
      entry.title ?? undefined,
    );
  } catch (error) {
    couldnt(error, "Couldn't bring it back", "It may be gone for good.");
    void queryClient.invalidateQueries({ queryKey: deletedQuery.queryKey });
  }
}

/** Brings a deleted attempt back onto its build. */
export async function restoreDeletedAttempt(queryClient: QueryClient, entry: DeletedAttempt, view: () => void) {
  without(queryClient, (list) => ({ ...list, attempts: list.attempts.filter((attempt) => attempt.id !== entry.id) }));
  try {
    await api(`/attempts/${entry.id}/restore`, { method: "POST" });
    void queryClient.invalidateQueries({ queryKey: itemKeys.all });
    toast.action("Attempt restored", { label: "View", onClick: view }, entry.itemTitle ?? undefined);
  } catch (error) {
    couldnt(error, "Couldn't bring it back", "It may be gone for good.");
    void queryClient.invalidateQueries({ queryKey: deletedQuery.queryKey });
  }
}

/** Where a deleted thing's restore lives (each kind has its own endpoint). */
function restorePath(thing: DeletedThing): string {
  switch (thing.kind) {
    case "photo":
      return `/photos/${thing.id}/restore`;
    case "file":
      return thing.from === "item"
        ? `/items/${thing.ownerId}/files/${thing.id}/restore`
        : thing.from === "attempt"
          ? `/attempts/${thing.ownerId}/file/restore`
          : `/twists/${thing.ownerId}/file/${thing.id}/restore`;
    case "twist":
      return `/twists/${thing.id}/restore`;
    case "spool":
      return `/spools/${thing.id}/restore`;
    case "recipe":
      return `/recipes/${thing.id}/restore`;
    case "comment":
      return `/comments/${thing.id}/restore`;
    case "upkeep":
      return `/printer/upkeep/${thing.id}/restore`;
  }
}

const BACK: Record<DeletedThing["kind"], string> = {
  photo: "Photo back",
  file: "File back",
  twist: "Twist back",
  spool: "Spool back",
  recipe: "Recipe back",
  comment: "Comment back",
  upkeep: "Upkeep task back",
};

/** Brings back a photo, file, twist, spool, recipe, comment or upkeep task: gone from the list at once, then asked. */
export async function restoreDeletedThing(
  queryClient: QueryClient,
  thing: DeletedThing,
  where: string | undefined,
  view: () => void,
) {
  without(queryClient, (list) => ({ ...list, things: list.things.filter((entry) => entry.id !== thing.id) }));
  try {
    await api(restorePath(thing), { method: "POST" });
    // Whatever shows it (an idea's photos, the pantry, the twists) fetches again when next looked at.
    void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== deletedQuery.queryKey[0] });
    toast.action(BACK[thing.kind], { label: "View", onClick: view }, where);
  } catch (error) {
    couldnt(error, "Couldn't bring it back", "It may be gone for good.");
    void queryClient.invalidateQueries({ queryKey: deletedQuery.queryKey });
  }
}

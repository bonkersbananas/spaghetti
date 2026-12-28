import type { DeletedAttempt, DeletedItem, DeletedResponse, DeletedThing, ItemResponse } from "@shared/api";
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { toast } from "@/components/ui/Toast";
import { couldnt } from "@/lib/couldnt";
import { ApiError, api } from "./api";
import { insertCachedItem } from "./items";
import { updateKept } from "./kept-ids";

/** Everything people deleted in the last 30 days that can still come back, newest first. */
export const deletedQuery = queryOptions({
  queryKey: ["deleted"] as const,
  queryFn: async () => await api<DeletedResponse>("/deleted"),
  // A fresh look every time the page opens: what was deleted a moment ago must be there.
  staleTime: 0,
});

type Listed = DeletedResponse;
type Entry = DeletedItem | DeletedAttempt | DeletedThing;
type Key = "items" | "attempts" | "things";

/** Takes a row out of the list at once. */
function take(queryClient: QueryClient, key: Key, id: string) {
  queryClient.setQueryData<Listed>(deletedQuery.queryKey, (list) =>
    list ? { ...list, [key]: (list[key] as Entry[]).filter((entry) => entry.id !== id) } : list,
  );
}

/** Puts a row back where it was (newest first), when bringing it back didn't go through. */
function putBack(queryClient: QueryClient, key: Key, entry: Entry) {
  queryClient.setQueryData<Listed>(deletedQuery.queryKey, (list) => {
    if (!list || (list[key] as Entry[]).some((row) => row.id === entry.id)) return list;
    const rows = [...(list[key] as Entry[]), entry].sort((a, b) => b.deletedAt - a.deletedAt);
    return { ...list, [key]: rows };
  });
}

/**
 * A restore that failed: the row is back in the list, and the words say whether it truly didn't happen (a refusal)
 * or may have (no answer), as every failed write does (lib/couldnt.ts). A full idea has its own words.
 */
function failed(queryClient: QueryClient, key: Key, entry: Entry, error: unknown) {
  putBack(queryClient, key, entry);
  if (error instanceof ApiError && error.code === "too_many") {
    couldnt(error, "Couldn't bring it back", `${error.message} Take one off first.`);
  } else {
    couldnt(error, "Couldn't bring it back", "It may be gone for good.", "Open Deleted again to see if it came back.");
  }
  // Whatever the answer was, the server knows best what is still deleted.
  void queryClient.invalidateQueries({ queryKey: deletedQuery.queryKey });
}

/**
 * Restores are small POSTs, so api() sends them with keepalive (lib/keepalive.ts): an Undo or Restore tapped
 * right before the app closes still lands.
 */

/** Brings a deleted idea or build back (with its photos and attempts), at once in the list. */
export async function restoreDeletedItem(queryClient: QueryClient, entry: DeletedItem, view: () => void) {
  take(queryClient, "items", entry.id);
  try {
    const { item } = await api<ItemResponse>(`/items/${entry.id}/restore`, { method: "POST" });
    // Here at once, also when its delete has no answer yet: until that comes, the lists' answers would leave it out.
    insertCachedItem(queryClient, item);
    void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== deletedQuery.queryKey[0] });
    toast.action(
      entry.stage === "idea" ? "Idea restored" : "Build restored",
      { label: "View", onClick: view },
      entry.title ?? undefined,
    );
  } catch (error) {
    failed(queryClient, "items", entry, error);
  }
}

/** Brings a deleted attempt back onto its build. */
export async function restoreDeletedAttempt(queryClient: QueryClient, entry: DeletedAttempt, view: () => void) {
  take(queryClient, "attempts", entry.id);
  try {
    await api(`/attempts/${entry.id}/restore`, { method: "POST" });
    void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== deletedQuery.queryKey[0] });
    toast.action("Attempt restored", { label: "View", onClick: view }, entry.itemTitle ?? undefined);
  } catch (error) {
    failed(queryClient, "attempts", entry, error);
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
          ? `/attempts/${thing.ownerId}/file/restore?file=${encodeURIComponent(thing.id)}`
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
  const listed = queryClient.getQueryData<Listed>(deletedQuery.queryKey)?.things ?? [];
  take(queryClient, "things", thing.id);
  try {
    await api(restorePath(thing), { method: "POST" });
    // Whatever shows it (an idea's photos, the pantry, the twists) fetches again when next looked at.
    void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== deletedQuery.queryKey[0] });
    // A twist keeps one model: bringing one back puts the one it had in its place, which is deleted now. An attempt
    // keeps one file too, but usually has none when one comes back: the fresh list says whether one went the other
    // way (an agent's, sent while this one waited here).
    let swaps = thing.kind === "file" && thing.from === "twist";
    if (swaps) void queryClient.invalidateQueries({ queryKey: deletedQuery.queryKey });
    if (thing.kind === "file" && thing.from === "attempt") {
      const fresh = await queryClient.fetchQuery(deletedQuery).catch(() => null);
      swaps = !!fresh?.things.some(
        (other) =>
          other.kind === "file" &&
          other.from === "attempt" &&
          other.ownerId === thing.ownerId &&
          other.id !== thing.id &&
          !listed.some((was) => was.id === other.id),
      );
    }
    // A comment kept on this device as deleted (its delete's answer was lost) isn't sent again to be deleted.
    if (thing.kind === "comment") updateKept(thing.id, { deleted: false });
    toast.action(
      swaps
        ? thing.kind === "file" && thing.from === "twist"
          ? "Model back, in place of the one before"
          : "File back, in place of the one before"
        : BACK[thing.kind],
      { label: "View", onClick: view },
      where,
    );
  } catch (error) {
    failed(queryClient, "things", thing, error);
  }
}

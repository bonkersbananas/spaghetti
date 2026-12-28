import type { ItemResponse, Part } from "@shared/api";
import { cleanPartName, MAX_PART_QUANTITY, MAX_PARTS } from "@shared/parts";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "@/components/ui/Toast";
import { couldnt } from "@/lib/couldnt";
import { ApiError, api } from "./api";
import { cachedItem, patchCachedItem } from "./items";
import { canEdit } from "./read-only";

/** What can be sent about a part: the id and name are always there, a photo only when it changes. */
export interface PartDraft {
  id: string;
  name: string;
  quantity: number;
  photoId?: string | null;
}

/** Parts are optional and small: the editor is a quiet row, never a form. */
export { MAX_PART_QUANTITY, MAX_PARTS };

const sorted = (parts: Part[]) =>
  [...parts].sort((a, b) => a.position - b.position || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));

/** The new parts on their way to the server: taking one off goes after its add, which would bring it back. */
const adding = new Map<string, Promise<unknown>>();
/** Parts being taken off on this page, until the server has answered: one that shows again after that is like any other. */
const takenOff = new Set<string>();
export const isTakenOff = (id: string) => takenOff.has(id);

/** Adds or changes parts at once (the cache), then on the server; a failure puts back these parts, and only these. */
export async function saveParts(queryClient: QueryClient, itemId: string, drafts: PartDraft[]) {
  const before = cachedItem(queryClient, itemId)?.parts ?? [];
  const now = Date.now();
  let next = before.reduce((last, part) => Math.max(last, part.position + 1), 0);
  const known = new Map(before.map((part) => [part.id, part]));
  const clean = drafts.map((draft) => ({ ...draft, name: cleanPartName(draft.name) })).filter((draft) => draft.name);
  if (!clean.length) return;
  patchCachedItem(queryClient, itemId, (item) => {
    const byId = new Map(item.parts.map((part) => [part.id, part]));
    for (const draft of clean) {
      const existing = byId.get(draft.id);
      byId.set(draft.id, {
        id: draft.id,
        itemId,
        name: draft.name,
        quantity: draft.quantity,
        position: existing?.position ?? known.get(draft.id)?.position ?? next++,
        photoId: draft.photoId === undefined ? (existing?.photoId ?? null) : draft.photoId,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });
    }
    return { ...item, parts: sorted([...byId.values()]) };
  });
  const fresh = clean.filter((draft) => !known.has(draft.id));
  try {
    const sent = api<ItemResponse>(`/items/${itemId}/parts`, {
      method: "PUT",
      json: {
        parts: clean.map((draft) => ({
          id: draft.id,
          name: draft.name,
          quantity: draft.quantity,
          ...(draft.photoId !== undefined ? { photoId: draft.photoId } : {}),
        })),
      },
      keepalive: true,
    });
    for (const draft of fresh) adding.set(draft.id, sent);
    const { item: saved } = await sent;
    // Positions the server chose; the rest stays as typed here.
    patchCachedItem(queryClient, itemId, (item) => ({
      ...item,
      parts: sorted(item.parts.map((part) => saved.parts.find((s) => s.id === part.id) ?? part)),
    }));
  } catch (error) {
    const sent = new Set(clean.map((draft) => draft.id));
    patchCachedItem(queryClient, itemId, (item) => ({
      ...item,
      parts: item.parts.flatMap((part) => (sent.has(part.id) ? (known.get(part.id) ?? []) : [part])),
    }));
    // A part taken off meanwhile is nothing to tell of; a new one's name says itself where it went (lib/part-field.ts).
    if (!clean.every((draft) => isTakenOff(draft.id))) {
      const back = fresh.length < clean.length ? "It's back the way it was. " : "";
      couldnt(error, "Couldn't save that part", `${back}Try again in a moment.`);
    }
    throw error;
  } finally {
    for (const draft of fresh) adding.delete(draft.id);
  }
}

/** Removes a part at once, with Undo (which puts it back under the same id and place). */
export function removePart(queryClient: QueryClient, itemId: string, part: Part) {
  if (!canEdit()) return;
  patchCachedItem(queryClient, itemId, (item) => ({ ...item, parts: item.parts.filter((p) => p.id !== part.id) }));
  takenOff.add(part.id);
  const remove = () => api(`/items/${itemId}/parts/${part.id}`, { method: "DELETE" });
  // Its add failed: the server may never have had it, so there is no place to put it back in if this fails too.
  let unsaved = false;
  const removeUnsaved = () => {
    unsaved = true;
    return remove();
  };
  const added = adding.get(part.id);
  const removed = (added ? added.then(remove, removeUnsaved) : remove()).then(
    () => true,
    (error) => {
      // Not there: its add never landed, or the other person took it off.
      if (error instanceof ApiError && error.status === 404) return true;
      if (unsaved) {
        // It stays off, as asked, and its Undo adds it; should it be on the server after all, the build shows it again.
        couldnt(error, `Couldn't remove ${part.name}`);
        return true;
      }
      patchCachedItem(queryClient, itemId, (item) => ({ ...item, parts: sorted([...item.parts, part]) }));
      couldnt(error, `Couldn't remove ${part.name}`, "It's back where it was.");
      return false;
    },
  );
  void removed.then(() => takenOff.delete(part.id));
  toast.undo(`${part.name} removed`, {
    description: "Attempts that printed it keep their counts.",
    onUndo: async () => {
      if (!(await removed)) return;
      patchCachedItem(queryClient, itemId, (item) => ({ ...item, parts: sorted([...item.parts, part]) }));
      try {
        await api<ItemResponse>(`/items/${itemId}/parts`, {
          method: "PUT",
          json: {
            parts: [
              {
                id: part.id,
                name: part.name,
                quantity: part.quantity,
                position: part.position,
                photoId: part.photoId,
              },
            ],
          },
        });
      } catch (error) {
        couldnt(error, "Couldn't bring the part back", "Try again in a moment.");
        patchCachedItem(queryClient, itemId, (item) => ({
          ...item,
          parts: item.parts.filter((p) => p.id !== part.id),
        }));
      }
    },
  });
}

/** A new part's place: after the ones there. */
export const nextPosition = (parts: readonly Part[]) =>
  parts.reduce((last, part) => Math.max(last, part.position + 1), 0);

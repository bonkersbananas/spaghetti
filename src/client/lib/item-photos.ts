import type { ItemResponse, Photo, PhotoResponse } from "@shared/api";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "@/components/ui/Toast";
import { couldnt } from "@/lib/couldnt";
import { api } from "./api";
import { itemKeys } from "./item-keys";
import { type PhotoView, patchCachedItem, sortPhotos } from "./items";
import { outbox } from "./outbox";
import { canEdit } from "./read-only";

/** What the photo strip and an attempt's sheet do with saved photos, apart from items.ts: no list needs it as it loads. */

/** Removes one photo at once, with Undo. */
export function removePhoto(queryClient: QueryClient, photo: PhotoView) {
  if (!canEdit(!!photo.upload)) return;
  const pending = outbox.removePhoto(photo.id);
  let removed: Photo | undefined;
  patchCachedItem(queryClient, photo.itemId, (item) => {
    removed = item.photos.find((p) => p.id === photo.id);
    return { ...item, photos: item.photos.filter((p) => p.id !== photo.id) };
  });
  const deleted = removed
    ? api(`/photos/${photo.id}`, { method: "DELETE" }).catch(() => undefined)
    : Promise.resolve(undefined);

  toast.undo("Photo removed", {
    onUndo: async () => {
      if (pending) outbox.restorePhoto(pending.itemId, pending.photo);
      if (!removed) return;
      const restore = removed;
      patchCachedItem(queryClient, photo.itemId, (item) => ({
        ...item,
        photos: sortPhotos([...item.photos.filter((p) => p.id !== restore.id), restore]),
      }));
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

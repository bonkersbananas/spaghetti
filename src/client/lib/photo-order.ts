import type { ItemResponse } from "@shared/api";
import type { QueryClient } from "@tanstack/react-query";
import { couldnt } from "@/lib/couldnt";
import { api } from "./api";
import { itemKeys } from "./item-keys";
import { patchCachedItem, sortPhotos } from "./items";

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

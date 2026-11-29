import { openStore } from "./idb";

/**
 * A spool's photo (a label to read, or a new picture) waiting to be uploaded, kept on the device until the server has it:
 * the upload starts after the spool's own save has been answered, and a reload, a killed tab or a failed upload in
 * between would otherwise lose the picture (and the label read that follows it). lib/pantry.ts writes and replays it.
 */
export interface WaitingSpoolPhoto {
  id: string;
  spoolId: string;
  file: File;
  /** Set when Claude is to read the label after the upload: the fields the person hadn't set themselves. */
  read: Array<"material" | "netGrams"> | null;
  at: number;
  /** The spool's photo when this one was picked: if it is another by the time of a replay, someone replaced it since. */
  basePhotoId?: string | null;
  /** The spool's `updatedAt` once its own save was answered: a label is read again only for a spool unchanged since. */
  spoolUpdatedAt?: number;
}

const store = openStore<WaitingSpoolPhoto>("spaghetti-spool-photos", "photos", "id");
/** Kept by this page and still being uploaded by it: a replay leaves those alone. */
export const uploadingHere = new Set<string>();

export function keepSpoolPhoto(
  spoolId: string,
  file: File,
  read: WaitingSpoolPhoto["read"],
  basePhotoId: string | null,
): string {
  const id = crypto.randomUUID();
  uploadingHere.add(id);
  void store.put({ id, spoolId, file, read, at: Date.now(), basePhotoId }).catch(() => undefined);
  return id;
}

/** The spool's own save was answered: what it looked like then, for a replay to tell whether it changed since. */
export function noteSpoolSaved(id: string, spoolUpdatedAt: number) {
  void store
    .get(id)
    .then((entry) => entry && store.put({ ...entry, spoolUpdatedAt }))
    .catch(() => undefined);
}

export const dropSpoolPhoto = (id: string) => {
  uploadingHere.delete(id);
  void store.delete(id).catch(() => undefined);
};
/** Gives up on this page's own try (it failed): a later visit sends it again. */
export const settleSpoolPhoto = (id: string) => uploadingHere.delete(id);

export const waitingSpoolPhotos = () => store.all().catch(() => [] as WaitingSpoolPhoto[]);

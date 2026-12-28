import { type AttemptFile, type ItemFileResponse, MAX_SLICER_FILE_BYTES, ONE_REQUEST_FILE_BYTES } from "@shared/api";
import type { FileKind } from "@shared/slicing/types.ts";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "@/components/ui/Toast";
import { couldnt } from "@/lib/couldnt";
import { api } from "./api";
import { discardUpload, dropUpload, isRefusal, setUpload, uploadInParts } from "./big-upload";
import { dropItemFile, keepItemFile, settleItemFile, whileSending } from "./item-file-store";
import { noteFileAddedHere, patchCachedItem } from "./items";
import { writeStarts } from "./older-answers";
import { setPreview } from "./previews";
import { fileSettings, plateOf, plateThumb, readSlicerFile, type SlicerFileDraft } from "./slicer-files";

/** Slicer files kept with an idea (and on its build): picked or dropped, read in the browser, then sent. */

const withFiles = (queryClient: QueryClient, itemId: string, change: (files: AttemptFile[]) => AttemptFile[]) =>
  patchCachedItem(queryClient, itemId, (item) => ({ ...item, files: change(item.files ?? []) }));

/** The multipart body of PUT /api/items/:id/files/:fileId: the same fields as an attempt's file. */
function bodyOf(draft: SlicerFileDraft) {
  const plate = draft.plates[0];
  const form = new FormData();
  const prefill = fileSettings(draft, plate?.index ?? null);
  form.set("name", draft.file.name);
  form.set("size", String(draft.file.size));
  form.set("plate", String(plate?.index ?? 1));
  form.set("plateCount", String(Math.max(draft.result.plates.length, 1)));
  if (draft.slicer) form.set("slicer", draft.slicer);
  form.set("prefill", JSON.stringify(prefill));
  const objects = (plate?.objects ?? []).map((object) => object.name);
  if (objects.length) form.set("objects", JSON.stringify(objects));
  const thumb = plateThumb(plateOf(draft, plate?.index ?? null));
  if (thumb) form.set("thumb", thumb, "thumb.png");
  if (draft.file.size <= ONE_REQUEST_FILE_BYTES) form.set("file", draft.file, draft.file.name);
  return { form, plate, prefill };
}

/** Files on their way to the server, by id: taking one off goes after its upload, or the upload would bring it back. */
const uploading = new Map<string, Promise<void>>();

/**
 * Saves a file's row, its bytes first in parts when it is big. A big file that doesn't get through stays on its card,
 * which says so and offers another go (its bytes are in this tab); a small one, or a refused one, is given up on at
 * once. Calls `saved` with the row, or `giveUp`.
 */
export function keepFile(
  path: string,
  file: File,
  id: string,
  kind: FileKind,
  form: FormData,
  after: { saved: (row: AttemptFile) => void; giveUp: (error: unknown) => void },
) {
  // Over the cap a slicer file keeps only what it said: there are no bytes to send.
  const big = file.size > ONE_REQUEST_FILE_BYTES && file.size <= MAX_SLICER_FILE_BYTES;
  if (big) form.set("uploaded", "1");
  const attempt = async () => {
    try {
      if (big) {
        setUpload(id, { fraction: 0, failed: false });
        await uploadInParts({
          id,
          part: "file",
          kind,
          name: file.name,
          blob: file,
          onProgress: (fraction) => setUpload(id, { fraction, failed: false }),
        });
      }
      const { file: row } = await api<ItemFileResponse>(path, {
        method: "PUT",
        body: form,
        keepalive: false,
      });
      setUpload(id, null);
      after.saved(row);
    } catch (error) {
      if (big && !isRefusal(error)) {
        setUpload(id, { fraction: 0, failed: true, retry: () => void track() });
        return;
      }
      setUpload(id, null);
      // The bytes may be whole on the server with no row: take them off.
      if (big) void discardUpload(id);
      after.giveUp(error);
    }
  };
  // Every run, a retry too, is recorded: taking the file off waits for the one in flight.
  const track = () => {
    const run = attempt();
    uploading.set(id, run);
    void run.finally(() => {
      if (uploading.get(id) === run) uploading.delete(id);
    });
    return run;
  };
  return track();
}

/**
 * Reads a picked or dropped file and keeps it with the item. It shows on the page at once; a refusal takes it off
 * again with a word about why. Needs a connection (offline, saved things are read-only).
 */
export async function addItemFile(
  queryClient: QueryClient,
  itemId: string,
  picked: File,
  /** Its place in the device's waiting files, which is also the id it is sent under (a replay of what a closed page left). */
  keptId?: string,
): Promise<void> {
  // On this device until the server has it, whatever happens to the page meanwhile.
  const kept = keptId ?? keepItemFile(itemId, picked);
  return whileSending(kept, async () => {
    const read = await readSlicerFile(picked);
    if (!read) return dropItemFile(kept);
    // One id from the pick to the server: a resend after a lost answer is the same row.
    return sendRead(queryClient, itemId, { ...read, id: kept }, kept);
  });
}

async function sendRead(queryClient: QueryClient, itemId: string, draft: SlicerFileDraft, kept: string) {
  // The draft holds the file under its clean name.
  const file = draft.file;
  if (draft.kind === "model") return addItemModel(queryClient, itemId, draft, kept);
  const { form, plate, prefill } = bodyOf(draft);
  // The plate's picture shows at once, from this device.
  const thumb = form.get("thumb");
  if (thumb instanceof Blob) setPreview(draft.id, thumb, thumb);
  const shown: AttemptFile & { pending: true } = {
    id: draft.id,
    name: file.name,
    size: file.size,
    stored: file.size <= MAX_SLICER_FILE_BYTES,
    hasThumb: thumb instanceof Blob,
    plate: plate?.index ?? 1,
    plateCount: Math.max(draft.result.plates.length, 1),
    slicer: draft.slicer ?? null,
    prefill,
    objects: [],
    createdAt: Date.now(),
    pending: true,
  };
  noteFileAddedHere(shown.id, "adding");
  withFiles(queryClient, itemId, (files) => [...files, shown]);
  await keepFile(`/items/${itemId}/files/${draft.id}`, file, draft.id, "slicer", form, {
    saved: (saved) => {
      dropItemFile(kept);
      noteFileAddedHere(saved.id, "saved");
      withFiles(queryClient, itemId, (files) => files.map((f) => (f.id === saved.id ? saved : f)));
    },
    giveUp: (error) => {
      settleItemFile(kept);
      noteFileAddedHere(draft.id, "gone");
      withFiles(queryClient, itemId, (files) => files.filter((f) => f.id !== draft.id));
      couldnt(error, "Couldn't keep that file", "Check the connection and try again.");
    },
  });
}

/**
 * A model (.stl or plain .3mf) kept with the item: the original is sent at once, as it is, and slicing starts beside
 * it on this device (lib/slicing/jobs.ts), whose result follows the original to the server. The card shows both.
 */
async function addItemModel(queryClient: QueryClient, itemId: string, draft: SlicerFileDraft, kept: string) {
  const { file } = draft;
  const shown: AttemptFile & { pending: true } = {
    id: draft.id,
    name: file.name,
    size: file.size,
    stored: true,
    hasThumb: false,
    plate: 1,
    plateCount: 1,
    slicer: null,
    prefill: {},
    objects: [],
    kind: "model",
    slice: null,
    createdAt: Date.now(),
    pending: true,
  };
  noteFileAddedHere(shown.id, "adding");
  withFiles(queryClient, itemId, (files) => [...files, shown]);
  // The jobs' code comes with the first model, not with the app.
  const jobs = await import("./slicing/jobs");
  void jobs.startSlice(queryClient, {
    fileId: draft.id,
    name: file.name,
    source: file,
    target: { itemId, attemptId: null },
  });
  const form = new FormData();
  form.set("name", file.name);
  form.set("size", String(file.size));
  form.set("plate", "1");
  form.set("plateCount", "1");
  form.set("prefill", "{}");
  form.set("kind", "model");
  if (file.size <= ONE_REQUEST_FILE_BYTES) form.set("file", file, file.name);
  await keepFile(`/items/${itemId}/files/${draft.id}`, file, draft.id, "model", form, {
    // A slice that reached the server first (it waits for this) stays.
    saved: (saved) => {
      dropItemFile(kept);
      noteFileAddedHere(saved.id, "saved");
      withFiles(queryClient, itemId, (files) => files.map((f) => (f.id === saved.id ? (f.slice ? f : saved) : f)));
    },
    giveUp: (error) => {
      settleItemFile(kept);
      jobs.cancelSlice(draft.id);
      noteFileAddedHere(draft.id, "gone");
      withFiles(queryClient, itemId, (files) => files.filter((f) => f.id !== draft.id));
      couldnt(error, "Couldn't keep that model", "Check the connection and try again.");
    },
  });
}

/** Takes a file off at once, with Undo. */
export function removeItemFile(queryClient: QueryClient, itemId: string, file: AttemptFile) {
  // Its waiting copy (lib/item-file-store.ts) is under the file's own id: taking the file off ends it.
  dropItemFile(file.id);
  // A big file still on its way (or stuck) is let go of, with what the server holds of it.
  setUpload(file.id, null);
  void dropUpload(file.id);
  if ("pending" in file && file.pending) void discardUpload(file.id);
  noteFileAddedHere(file.id, "gone");
  withFiles(queryClient, itemId, (files) => files.filter((f) => f.id !== file.id));
  // A model still slicing stops: brought back, it offers "Slice it".
  if (file.kind === "model") void import("./slicing/jobs").then(({ cancelSlice }) => cancelSlice(file.id));
  const path = `/items/${itemId}/files/${file.id}`;
  // On its way from now, though it may wait for the upload: an answer that comes meanwhile doesn't bring the file back.
  const over = writeStarts(path, undefined);
  const deleted = (uploading.get(file.id) ?? Promise.resolve())
    .then(() => api(path, { method: "DELETE" }))
    .catch(() => undefined)
    .finally(over);
  toast.undo("File removed", {
    description: file.name,
    onUndo: async () => {
      await deleted;
      withFiles(queryClient, itemId, (files) => [...files, file].sort((a, b) => a.createdAt - b.createdAt));
      await api(`/items/${itemId}/files/${file.id}/restore`, { method: "POST" }).catch((error) =>
        couldnt(error, "Couldn't bring the file back"),
      );
    },
  });
}

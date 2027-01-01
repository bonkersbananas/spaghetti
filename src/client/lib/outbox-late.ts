/**
 * What the outbox (lib/outbox.ts) needs only now and then, so that it isn't in every screen's first load: preparing a
 * photo, sending a slicer file, and reading an entry an older version saved.
 */
import { type Attempt, type AttemptResponse, ONE_REQUEST_FILE_BYTES } from "@shared/api";
import type { ProcessedPhoto } from "./images";
import { type BeforeAsks, type OutboxEntry, type PendingFile, RetryLater, send } from "./outbox";

/**
 * A photo resized for upload, or why it can't be, in words. Throws only when the resizer can't load (offline, a new
 * build): that is no unreadable photo, and it must not drop it.
 */
export async function preparePhoto(file: Blob = new Blob()): Promise<ProcessedPhoto | string> {
  const { processPhoto, UnreadablePhotoError } = await import("./images");
  try {
    return await processPhoto(file);
  } catch (error) {
    return error instanceof UnreadablePhotoError ? error.message : "A photo couldn't be prepared for upload.";
  }
}

/**
 * Sends a slicer file that waited in the outbox: the attempt that has it now, or that it can't be had: "gone" (its
 * attempt is deleted) or "refused". Throws RetryLater for anything else.
 */
export async function sendFile(pending: PendingFile, retry: () => void): Promise<Attempt | "gone" | "refused"> {
  const big = !!pending.file && pending.file.size > ONE_REQUEST_FILE_BYTES;
  // Its code comes with the first big file.
  const upload = big ? await import("./big-upload") : undefined;
  if (upload && pending.file) {
    const { isRefusal, setUpload, uploadInParts } = upload;
    // A big file goes in parts first (lib/big-upload.ts); the form then says so instead of carrying it.
    try {
      setUpload(pending.id, { fraction: 0, failed: false });
      await uploadInParts({
        id: pending.id,
        part: "file",
        kind: pending.kind ?? "slicer",
        name: pending.name,
        blob: pending.file,
        onProgress: (fraction) => setUpload(pending.id, { fraction, failed: false }),
      });
    } catch (error) {
      // Refused: drop it. Anything else (a 404 from the parts included: only the row's answer says the attempt is
      // gone) waits and tries again by itself, and the card offers a tap.
      if (isRefusal(error)) {
        setUpload(pending.id, null);
        return "refused";
      }
      setUpload(pending.id, { fraction: 0, failed: true, retry });
      throw new RetryLater(error);
    }
  }
  const form = new FormData();
  form.set("id", pending.id);
  form.set("name", pending.name);
  form.set("size", String(pending.size));
  form.set("plate", String(pending.plate));
  form.set("plateCount", String(pending.plateCount));
  if (pending.slicer) form.set("slicer", pending.slicer);
  form.set("prefill", JSON.stringify(pending.prefill));
  if (pending.objects?.length) form.set("objects", JSON.stringify(pending.objects));
  if (pending.kind) form.set("kind", pending.kind);
  if (pending.thumb) form.set("thumb", pending.thumb, "thumb.png");
  if (big) form.set("uploaded", "1");
  else if (pending.file) form.set("file", pending.file, pending.name);
  const response = await send(`/api/attempts/${pending.attemptId}/file`, form, () => undefined);
  const settled = <T>(answer: T) => {
    upload?.setUpload(pending.id, null);
    // Its bytes may be whole on the server with no row to own them.
    void upload?.discardUpload(pending.id);
    return answer;
  };
  if (response.status === 404) return settled("gone");
  // The bytes aren't whole on the server: they go again.
  if (response.status === 409 && big) {
    const body = JSON.parse(response.body || "{}") as { error?: { code?: string } };
    if (body.error?.code === "upload_incomplete") {
      await upload?.dropUpload(pending.id);
      throw new RetryLater();
    }
  }
  if (response.status === 409) return settled("gone");
  if ([400, 413, 415].includes(response.status)) return settled("refused");
  if (response.status < 200 || response.status >= 300) throw new RetryLater(undefined, response.status);
  return settled((JSON.parse(response.body) as AttemptResponse).attempt);
}

/**
 * An entry saved by the version before `asks` (January 1, 2027), with what it marked as Undos to send. The first
 * step of such an entry: it can go once no device has one left.
 */
export function withAsks(entry: OutboxEntry): OutboxEntry {
  const { back, ...rest } = entry as OutboxEntry & BeforeAsks;
  const { create, attempts } = rest as BeforeAsks;
  const paths = [
    ...(back || create?.undone ? [`/items/${entry.itemId}`] : []),
    ...(attempts ?? []).filter((attempt) => attempt.undone).map((attempt) => `/attempts/${attempt.id}`),
  ];
  const read = <T extends object>(thing: T): T => ({ ...thing, undone: undefined });
  return {
    ...rest,
    asks: [...(entry.asks ?? []), ...paths.map((path) => ({ path, back: true, key: crypto.randomUUID() }))],
    create: entry.create && read(entry.create),
    attempts: entry.attempts?.map(read),
  };
}

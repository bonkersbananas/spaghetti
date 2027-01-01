/**
 * What the outbox (lib/outbox.ts) needs only now and then, so that it isn't in every screen's first load: preparing a
 * photo, sending a slicer file or the edits made during a first send, and reading an entry an older version saved.
 */
import { type Attempt, type AttemptResponse, type Item, type ItemResponse, ONE_REQUEST_FILE_BYTES } from "@shared/api";
import { ApiError, api } from "./api";
import type { ProcessedPhoto } from "./images";
import { type BeforeAsks, type OutboxEntry, outbox, type PendingFile, RetryLater, send } from "./outbox";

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

type Create = NonNullable<OutboxEntry["create"]>;

/**
 * What changed here in a capture while its first send was on its way. Only that: the server's copy may hold the other
 * device's edits, made while this create's answer was lost (it was sent again and found the item there).
 */
export async function sendEdits(
  itemId: string,
  item: Item,
  first: NonNullable<Create["sent"]>,
  latest: () => Create | undefined,
): Promise<Item> {
  const current = latest();
  // Moved into a build meanwhile (the answer is that build): its photos follow it there, and the words it had when the
  // other person moved it are in the build's note. Words changed here since go after them, as a move adds them.
  if (item.id !== itemId) {
    try {
      const moving = await import("./idea-moved");
      // Words too long for the build's note become an idea of their own, made once (its id comes from this one's).
      const keep = async (words: { title: string | null; note: string }) => {
        const now = Date.now();
        await outbox.add({
          itemId: await moving.keptWordsId(itemId),
          create: { ...words, createdAt: now, createdBy: current?.createdBy ?? item.createdBy },
          photos: [],
          queuedAt: now,
        });
      };
      return await moving.followIdea(itemId, item, current, first, keep);
    } catch (error) {
      throw new RetryLater(error);
    }
  }
  if (!current) return item;
  const edits: { title?: string | null; note?: string; stage?: "idea" | "building" } = {};
  if (current.title !== first.title) edits.title = current.title;
  if (current.note !== first.note) edits.note = current.note;
  const stage = (current.stage ?? "idea") === "idea" ? "idea" : "building";
  if (stage !== first.stage) edits.stage = stage;
  if (Object.keys(edits).length) {
    try {
      ({ item } = await api<ItemResponse>(`/items/${itemId}`, { method: "PATCH", json: edits }));
    } catch (error) {
      // Refused (the words can't be saved): nothing to retry. Otherwise the create is tried again, and with it this.
      // Gone (404): the other person may have moved the idea since the create answered. Its create is sent again to find
      // out where it is: the build (the words go to its note), or "deleted" (nothing left to send).
      if (!(error instanceof ApiError && error.status < 500 && error.status !== 404)) throw new RetryLater(error);
    }
  }
  // Tags added or taken off here after the first send: each is its own idempotent write (rare: loaded then).
  if ((current.tags ?? []).join("\n") !== (first.tags ?? []).join("\n")) {
    try {
      const tags = await (await import("./outbox-tags")).sendTagEdits(itemId, first.tags ?? [], current.tags ?? []);
      if (tags) item = { ...item, tags };
    } catch (error) {
      if (!(error instanceof ApiError && error.status < 500 && error.status !== 404)) throw new RetryLater(error);
    }
  }
  return item;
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

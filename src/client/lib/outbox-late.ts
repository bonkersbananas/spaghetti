/**
 * What the outbox (lib/outbox.ts) needs only now and then, so that it isn't in every screen's first load: preparing a
 * photo, sending a delete, an Undo, a finish, a slicer file or the edits made during a first send, and reading an entry an older version saved.
 */
import {
  type Attempt,
  type AttemptResponse,
  type FinishAttemptResponse,
  type Item,
  type ItemResponse,
  ONE_REQUEST_FILE_BYTES,
  type Person,
} from "@shared/api";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "@/components/ui/Toast";
import { ApiError, api, notifyReplay } from "./api";
import type { ProcessedPhoto } from "./images";
import { cachedItem, viewAttempts } from "./items";
import {
  type Ask,
  type BeforeAsks,
  carried,
  isGlobalFailure,
  isRefusedHere,
  type Outbox,
  type OutboxEntry,
  outbox,
  type PendingAttempt,
  type PendingFile,
  type PendingFinish,
  RetryLater,
  send,
} from "./outbox";
import { peopleQuery } from "./queries";
import { itemName } from "./recent";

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

/** Whether an edit was refused for good. Signed out, slowed down or gone (404) is not: its words are sent again. */
const isFinal = (error: unknown) => isRefusedHere(error) && (error as ApiError).status !== 404;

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
  let current = latest();
  // Moved into a build meanwhile (the answer is that build): its photos follow it there, and the words it had when the
  // other person moved it are in the build's note. Words changed here since go after them, as a move adds them.
  if (item.id !== itemId) {
    try {
      const moving = await import("./idea-moved");
      // Words too long for the build's note become an idea of their own, made once (its id comes from this one's).
      const keep = async (words: { title: string | null; note: string }) => {
        const now = Date.now();
        const id = await moving.keptWordsId(itemId);
        // Typed on since it was made.
        if (outbox.updatePending(id, words)) return;
        await outbox.add({
          itemId: id,
          create: { ...words, createdAt: now, createdBy: current?.createdBy ?? item.createdBy },
          photos: [],
          queuedAt: now,
        });
      };
      // Again until nothing changed: the server puts later words in the place of the ones it added before.
      for (;;) {
        item = await moving.followIdea(itemId, item, current, first, keep);
        const next = latest();
        if (!next || (next.title === current?.title && next.note === current?.note)) return item;
        current = next;
      }
    } catch (error) {
      throw new RetryLater(error);
    }
  }
  // Again until nothing changed: words typed while these are on their way go too.
  let sent = { ...first, tags: first.tags ?? [] };
  for (; current; current = latest()) {
    const next = carried(current);
    if (JSON.stringify(next) === JSON.stringify(sent)) break;
    const { tags, ...words } = next;
    const edits: { title?: string | null; note?: string; stage?: "idea" | "building" } = {};
    if (words.title !== sent.title) edits.title = words.title;
    if (words.note !== sent.note) edits.note = words.note;
    if (words.stage !== sent.stage) edits.stage = words.stage;
    try {
      if (Object.keys(edits).length)
        ({ item } = await api<ItemResponse>(`/items/${itemId}`, { method: "PATCH", json: edits }));
    } catch (error) {
      // Refused (the words can't be saved): nothing to retry. Otherwise the create is tried again, and with it this.
      // Gone (404): the other person may have moved the idea since the create answered. Its create is sent again to find
      // out where it is: the build (the words go to its note), or "deleted" (nothing left to send).
      if (!isFinal(error)) throw new RetryLater(error);
    }
    // Tags added or taken off here after the first send: each is its own idempotent write (rare: loaded then).
    if (tags.join("\n") !== sent.tags.join("\n")) {
      try {
        const saved = await (await import("./outbox-tags")).sendTagEdits(itemId, sent.tags, tags);
        if (saved) item = { ...item, tags: saved };
      } catch (error) {
        if (!isFinal(error)) throw new RetryLater(error);
      }
    }
    sent = next;
  }
  return item;
}

/**
 * What changed here in a print while its first send was on its way, and while those edits were: sent until the server's
 * copy has the latest. Only the fields changed here: the server's copy may hold the other device's edits, made while an
 * answer was lost. Measured from what the first send carried: a later try that found it made sent words the server ignored.
 */
export async function sendAttemptEdits(
  itemId: string,
  attempt: Attempt,
  pending: PendingAttempt,
  latest: () => PendingAttempt | undefined,
  crossed: () => boolean,
): Promise<Attempt> {
  const fields = ["outcome", "printedAt", "note", "failureTags", "successNotes", "settings", "parts"] as const;
  let sent: PendingAttempt = pending.sent ? { ...pending, ...pending.sent } : pending;
  for (;;) {
    const current = latest();
    if (!current || current === sent) return attempt;
    const edits = Object.fromEntries(
      fields
        .filter(
          (field) => current[field] !== undefined && JSON.stringify(current[field]) !== JSON.stringify(sent[field]),
        )
        .map((field) => [field, current[field]]),
    );
    sent = current;
    // Moved to another build meanwhile (a retry found it there): the parts counted here are this build's, not that one's.
    if (attempt.itemId !== itemId) delete edits.parts;
    if (!Object.keys(edits).length) continue;
    try {
      ({ attempt } = await api<AttemptResponse>(`/attempts/${pending.id}`, { method: "PATCH", json: edits }));
    } catch (error) {
      // Refused: nothing to retry. Otherwise the attempt is tried again, its edits measured from the first send. Gone
      // (404) too: that try is answered "deleted", and what was typed isn't dropped without a word.
      if (!isFinal(error) || crossed()) throw new RetryLater(error);
    }
  }
}

/** Sends a print's finish that waited (answered while the server was out of reach). */
export async function sendFinish(outbox: Outbox, entry: OutboxEntry, { attemptId }: PendingFinish) {
  // As it is now: this code took a moment to load.
  if (outbox.crossed(entry)) throw new RetryLater();
  const pending = outbox.entry(entry.itemId)?.finishes?.find((f) => f.attemptId === attemptId);
  if (!pending) return;
  let result: FinishAttemptResponse;
  const sentAt = Date.now();
  try {
    result = await api<FinishAttemptResponse>(`/attempts/${pending.attemptId}/finish`, {
      method: "POST",
      json: {
        outcome: pending.outcome,
        finishedAt: pending.finishedAt,
        note: pending.note,
        failureTags: pending.failureTags,
        successNotes: pending.successNotes,
      },
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      // Deleted meanwhile (its photos will find that out too): nothing to send.
      if (!(await outbox.refusedAsGone(entry, `finish:${pending.attemptId}`)))
        outbox.dropFinish(entry.itemId, pending.attemptId);
      return;
    }
    // Refused: it carries the outcome and typed words, so it waits here as a refused capture does.
    if (isRefusedHere(error)) {
      outbox.tellRefused(pending.attemptId, error, "print");
      outbox.refusedStep(`finish:${pending.attemptId}`);
      outbox.set({ retrying: true });
      return;
    }
    throw new RetryLater(error);
  }
  const photos =
    outbox.entry(entry.itemId)?.photos.filter((photo) => photo.attemptId === pending.attemptId).length ?? 0;
  outbox.handlers.attemptFinished?.(result.attempt, { finished: result.finished, pending, photos, sentAt });
  outbox.dropFinish(entry.itemId, pending.attemptId);
}

/** Says that the other person had given a print its outcome before, and what this finish added to it. */
export function sayFinishedBefore(queryClient: QueryClient, attempt: Attempt, note: string, photos: number) {
  const people = queryClient.getQueryData<Person[]>(peopleQuery.queryKey);
  const who = people?.find((person) => person.id === attempt.finishedBy)?.name ?? "Someone";
  const saved = cachedItem(queryClient, attempt.itemId);
  const number = saved ? viewAttempts(saved.attempts).find((a) => a.id === attempt.id)?.number : undefined;
  const added = [photos > 0 && (photos === 1 ? "photo" : "photos"), note.trim() && "note"].filter(Boolean);
  toast.message(
    `${who} had already finished attempt ${number ?? ""}`.trim(),
    added.length ? `Your ${added.join(" and ")} ${added.length > 1 || photos > 1 ? "were" : "was"} added.` : undefined,
  );
}

/** What a deleted build or idea refuses is tried again after this long: the other person may bring it back with Undo. */
const GONE_MS = 2 * 60_000;

/**
 * A step answered "not found" or "deleted": what it belongs to was deleted by the other person, who may still tap
 * Undo. The first time it is held, and true: it goes again in two minutes, a photo under a new key (the old one holds
 * this answer). The second time it is said, and false: the caller drops it.
 */
export async function refusedAsGone(outbox: Outbox, entry: OutboxEntry, step: string) {
  const latest = outbox.entry(entry.itemId);
  if (!latest) return false;
  // Not after now: a clock that was set back would hold it for as long.
  const since = Math.min(latest.refused?.[step] ?? Date.now(), Date.now());
  const until = since + GONE_MS;
  if (until <= Date.now()) {
    outbox.handlers.dropped?.(entry.itemId);
    return false;
  }
  outbox.held.set(step, { count: 0, until });
  outbox.set({ retrying: true });
  const photos = latest.photos.map((p) => (`photo:${p.id}` === step ? { ...p, sendKey: crypto.randomUUID() } : p));
  await outbox.save({ ...latest, photos, refused: { ...latest.refused, [step]: since } });
  return true;
}

/** A delete that didn't get through for this long may meet the other person's newer work: it is called off if the thing is there. */
const STALE_MS = 60 * 60 * 1000;

/** Sends a delete or the Undo of one (`Ask`), and settles it once it is answered. */
export async function sendAsk(
  outbox: Outbox,
  entry: OutboxEntry,
  { path, back, key, at, mine, kept, query = "" }: Ask,
) {
  const keep = async (change: (asks: Ask[]) => Ask[]) => {
    const latest = outbox.entry(entry.itemId);
    if (latest) await outbox.save({ ...latest, asks: change(latest.asks ?? []) });
  };
  const settle = () => {
    outbox.held.delete(path);
    return keep((asks) => asks.filter((one) => one.key !== key));
  };
  /** A server's item brought back: nothing else of it gets through before. Anything else is made again if it is gone. */
  const first = back && !mine && path === `/items/${entry.itemId}` && outbox.asked(path);
  try {
    if (!back && !mine && Date.now() - at > STALE_MS) {
      // Too long ago: the other person may have gone on with it. An Undo since says it all; else it stays if it is there.
      // So does a newer delete.
      const last = outbox.entry(entry.itemId)?.asks?.findLast((one) => one.path === path);
      const name = last?.key !== key ? null : await nameIfThere(entry.itemId, path);
      await settle();
      if (name === null) return outbox.handlers.settled?.(path, false);
      // The photos under their own keys: one that had landed isn't brought back if the other person removed it since.
      if (kept)
        await outbox.add({ queuedAt: entry.queuedAt, ...kept, itemId: entry.itemId, photos: kept.photos ?? [] });
      return outbox.handlers.stayed?.(path, name);
    }
    await keep((asks) => asks.map((one) => (one.key === key ? { ...one, tried: true } : one)));
    await api(back ? `${path}/restore${query}` : path, { method: back ? "POST" : "DELETE", idempotencyKey: key });
  } catch (error) {
    if (isGlobalFailure(error)) throw error;
    const refused = isRefusedHere(error);
    if (first && refused) outbox.tellRefused(path, error, "print");
    // Kept, and tried again on its own clock; what isn't about the same thing goes on.
    if (first || !refused) {
      outbox.refusedStep(path);
      outbox.set({ retrying: true });
      return;
    }
  }
  await settle();
  if (back) notifyReplay();
  outbox.handlers.settled?.(path, back);
}

/** What something is called, if the server still has it: null when it is gone, or was moved or replaced. */
export async function nameIfThere(itemId: string, path: string): Promise<string | null> {
  const [, kind, id, file] = path.split("/");
  let item: Item;
  try {
    ({ item } = await api<ItemResponse>(`/items/${itemId}`));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
  const name = itemName(item, item.stage === "idea" ? "idea" : "build");
  if (kind === "items") return name;
  if (kind === "photos") return item.photos.some((photo) => photo.id === id) ? `That photo of ${name}` : null;
  const attempt = viewAttempts(item.attempts).find((one) => one.id === id);
  if (file) return attempt?.file?.name ?? null;
  return attempt ? `Attempt ${attempt.number} of ${name}` : null;
}

/** Sends a waiting slicer file, and settles it. */
export async function uploadFile(outbox: Outbox, entry: OutboxEntry, { id }: PendingFile) {
  const now = outbox.entry(entry.itemId);
  const pending = now?.files?.find((f) => f.id === id);
  if (outbox.crossed(entry)) throw new RetryLater();
  // Another was put in its place while this code loaded: that one is next.
  if (!now || !pending) return;
  if (!pending.sent)
    await outbox.save({ ...now, files: now.files?.map((f) => (f === pending ? { ...f, sent: true } : f)) });
  const answer = await sendFile(pending, () => outbox.retryNow());
  if (answer === "gone" && (await outbox.refusedAsGone(entry, `file:${pending.id}`))) return;
  if (answer === "refused") {
    outbox.handlers.photoDropped?.("The slicer file was refused by the server and couldn't be kept.");
  } else if (answer !== "gone" && outbox.entry(entry.itemId)?.files?.some((f) => f.id === pending.id)) {
    // Not when it was removed here meanwhile: its delete goes next.
    outbox.handlers.fileSaved?.(answer);
  }
  const latest = outbox.entry(entry.itemId);
  if (latest) void outbox.save({ ...latest, files: latest.files?.filter((file) => file.id !== pending.id) });
}

/**
 * Sends a slicer file that waited in the outbox: the attempt that has it now, or that it can't be had: "gone" (its
 * attempt is deleted) or "refused". Throws RetryLater for anything else.
 */
async function sendFile(pending: PendingFile, retry: () => void): Promise<Attempt | "gone" | "refused"> {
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
    asks: [
      ...(entry.asks ?? []),
      ...paths.map((path) => ({ path, back: true, key: crypto.randomUUID(), at: Date.now() })),
    ],
    create: entry.create && read(entry.create),
    attempts: entry.attempts?.map(read),
  };
}

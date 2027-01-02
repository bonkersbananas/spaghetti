import { and, asc, desc, eq, inArray, isNotNull, isNull, max, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Hono } from "hono";
import { z } from "zod";
import {
  type ItemResponse,
  type ItemsResponse,
  MAX_PHOTO_BYTES,
  PHOTO_CONTENT_TYPES,
  type PhotoResponse,
  type TitleJobState,
} from "../../shared/api.ts";
import { beganAsIdea } from "../../shared/deleted.ts";
import { cleanTag, MAX_TAGS, tagKey } from "../../shared/idea-tags.ts";
import { keepCaptureWords, MAX_NOTE, MAX_TITLE, noteFits } from "../../shared/item-words.ts";
import { tidyModelLinks } from "../../shared/model-mark.ts";
import { movedText, NOTE_JOIN, withMoved, withoutMoved } from "../../shared/move.ts";
import { NAMING_TIMEOUT_MS } from "../../shared/naming.ts";
import { cleanPartName, MAX_PART_QUANTITY, MAX_PARTS } from "../../shared/parts.ts";
import type { PhotoRead } from "../../shared/photo-read.ts";
import { canUse, missingScope } from "../auth/scopes.ts";
import { afterChange, recordChange } from "../changes.ts";
import { coachesByAttempt } from "../coach/run.ts";
import type { Db } from "../db/index.ts";
import {
  type Attempt,
  attemptFiles,
  attempts,
  comments,
  ITEM_STAGES,
  type Item,
  type ItemFileRow,
  type ItemStage,
  ideaMoves,
  itemDrafts,
  itemFiles,
  items,
  itemTags,
  type Part,
  type Photo,
  parts,
  photos,
  reactions,
  tagOffers,
  twistFiles,
  twists,
} from "../db/schema.ts";
import type { AppEnv } from "../env.ts";
import { apiError, toApiFile, toApiItem, toApiPhoto } from "../http.ts";
import { ideaHome, noteFollowed } from "../idea-moves.ts";
import { linkTitles } from "../link-titles.ts";
import { livePhoto } from "../live-photo.ts";
import { modelTimesOf } from "../model-time.ts";
import { photoReadsEnabled, readsByAttempt, runRead, startRead, toApiPhotoRead } from "../photo-read/run.ts";
import { photoKey, photoOwner } from "../photos.ts";
import { mergedTarget, movedFrom, printerAgents, printNowIn, printViews, withPrintViews } from "../prints.ts";
import { tagReadAfterPhoto } from "../tag-read/run.ts";
import { type TitleJobView, titleAfterSave, titleJobs } from "../title/run.ts";
import { insertTag, offersFor, tagsFor } from "./item-tags.ts";
import { reactionsFor } from "./reactions.ts";

const id = z.uuid();
const title = z
  .string()
  .max(MAX_TITLE)
  .transform((value) => value.trim() || null)
  .nullable();
const note = z.string().max(MAX_NOTE);

/**
 * A capture is never refused for its words (a capture refused is a capture lost: the outbox can't put it back). A title
 * or note past the limits is kept by keepCaptureWords; a photo count past 100 counts as 100.
 */
const createItem = z.object({
  id,
  title: z
    .string()
    .transform((value) => value.trim() || null)
    .nullable()
    .optional(),
  note: z.string().optional(),
  createdAt: z.number().int().positive().optional(),
  stage: z.enum(["idea", "building"]).optional(),
  /** The twist it prints (a build made from a twist). */
  twistId: id.optional(),
  /** How many photos the capture is sending after it: Claude's naming of an untitled idea starts at once (0072). */
  photos: z
    .number()
    .int()
    .min(0)
    .transform((count) => Math.min(count, 100))
    .optional(),
  /**
   * Its tags (decision 0100), as typed: kept only when this request makes the item, and never a reason to refuse it
   * (a capture refused is a capture lost): the first 12 distinct ones are kept, each cut to 32 characters.
   */
  tags: z.array(z.unknown()).optional(),
  /** Suggested tags dismissed in the capture sheet (decision 0101): never offered on it. Kept only when this request makes it. */
  dismissedTags: z.array(z.unknown()).optional(),
});
const updateItem = z.object({
  title: title.optional(),
  /** Up to MAX_NOTE, or no longer than the note it replaces (noteFits: checked once the item is read). */
  note: z
    .string()
    .optional()
    .describe(`Up to ${MAX_NOTE} characters, or no longer than the note it replaces; longer is refused (too_long).`),
  stage: z.enum(ITEM_STAGES).optional(),
  coverPhotoId: id.nullable().optional(),
  /** true: at the end of the queue; false or null: off it; a number: that place (the undo of taking it off). */
  upNext: z.union([z.boolean(), z.number().int().min(1).max(10_000), z.null()]).optional(),
  /** The twist this prints; null lets it go. */
  twistId: id.nullable().optional(),
  /** true puts an idea away (decision 0094: off Up next and out of the lists, found by search); false brings it back. */
  archived: z.boolean().optional(),
  /** Who it is for; empty clears it. */
  forWhom: z
    .string()
    .max(80)
    .transform((value) => value.trim() || null)
    .nullable()
    .optional(),
});
const partInput = z.object({
  id,
  name: z.string().transform(cleanPartName).pipe(z.string().min(1)),
  quantity: z.number().int().min(1).max(MAX_PART_QUANTITY),
  /** One of the build's photos; null for none; left out, unchanged. */
  photoId: id.nullable().optional(),
  /** Its place in the list; left out, a new part goes last and an old one stays. */
  position: z.number().int().min(0).max(10_000).optional(),
});
/** Adds these parts or changes the ones that exist (the undo of a removal is the same call). */
const putParts = z.object({ parts: z.array(partInput).min(1).max(MAX_PARTS) });
const upNextOrder = z.object({ ids: z.array(id).max(500) });
const reorder = z.object({ photoIds: z.array(id).max(200) });
const unscrap = z.object({
  stage: z.enum(["building", "done", "shelved"]),
  startedAt: z.number().int().positive(),
  finishedAt: z.number().int().positive().nullable(),
  coverPhotoId: id.nullable(),
  attemptIds: z.array(id).max(500),
});
/** Moves an idea's photos and note into a build, or into one of its attempts. */
/** The words typed on an idea after it was moved: each is null (or empty) when it didn't change. */
// Not refused for their length: they are what the outbox sent as a capture (kept whole, keepCaptureWords); the note
// they would make is checked against MAX_NOTE below, and too long says so with the words (lib/idea-moved.ts).
export const movedWords = z.object({
  title: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  /** The idea's words as this phone first sent them: what the typed words were typed over (not the other phone's). */
  from: z.object({ title: z.string().nullable().optional(), note: z.string().optional() }).optional(),
});
const moveInto = z.object({ targetId: id, attemptId: id.nullable().optional() });
/** The undo of a move: the photos' old places, and the note that was taken out of the idea. */
const unmoveInto = z.object({
  targetId: id,
  photos: z.array(z.object({ id, position: z.number().int().min(0).max(10_000) })).max(200),
  note: note,
  /** The attempt the note was added to, if it was one. */
  attemptId: id.nullable().optional(),
});
/** `?stage=building,done,shelved`: one stage or several. */
const listQuery = z.object({
  stage: z
    .string()
    .transform((value) => value.split(","))
    .pipe(z.array(z.enum(ITEM_STAGES)).min(1))
    .optional(),
  /** Archived ideas (decision 0094) are left out; "include" adds them, "only" lists just them. */
  archived: z.enum(["include", "only"]).optional(),
});

const photoFields = z.object({
  width: z.coerce.number().int().min(1).max(10_000),
  height: z.coerce.number().int().min(1).max(10_000),
  color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .transform((value) => value.toLowerCase()),
  takenAt: z.coerce.number().int().positive().optional(),
  position: z.coerce.number().int().min(0).max(10_000).optional(),
  /** The print attempt the photo shows. */
  attemptId: id.optional(),
  /**
   * "1" from something that couldn't resize (an agent, the printer bridge): `large` and `thumb` are the same
   * original. It is stored as is and flagged for the next browser to resize (see photos.needs_resize).
   */
  needsResize: z
    .enum(["1", "true"])
    .optional()
    .transform((value) => value !== undefined),
});

/** D1 binds at most 100 parameters per query, so long id lists are looked up in slices. */
const CHUNK = 90;

function chunked<T>(list: T[]): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < list.length; i += CHUNK) chunks.push(list.slice(i, i + CHUNK));
  return chunks;
}

function groupBy<T extends { itemId: string }>(rows: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.itemId);
    if (group) group.push(row);
    else groups.set(row.itemId, [row]);
  }
  return groups;
}

/**
 * What each live twist leads with, for the builds that print it: its newest model (a plate render) and the photo it
 * took from its idea while that photo is there.
 */
async function twistPictures(db: Db, twistIds: string[]) {
  const pictures = new Map<
    string,
    { model: ReturnType<typeof toApiFile> | null; photo: ReturnType<typeof toApiPhoto> | null }
  >();
  if (!twistIds.length) return pictures;
  const [rows, files] = await Promise.all([
    Promise.all(
      chunked(twistIds).map((ids) =>
        db
          .select({ id: twists.id, sourcePhotoId: twists.sourcePhotoId })
          .from(twists)
          .where(and(inArray(twists.id, ids), isNull(twists.deletedAt))),
      ),
    ).then((slices) => slices.flat()),
    Promise.all(
      chunked(twistIds).map((ids) =>
        db
          .select()
          .from(twistFiles)
          .where(and(inArray(twistFiles.twistId, ids), isNull(twistFiles.deletedAt))),
      ),
    ).then((slices) => slices.flat()),
  ]);
  const photoIds = rows.flatMap((row) => (row.sourcePhotoId ? [row.sourcePhotoId] : []));
  // In slices too: D1 binds at most 100 parameters.
  const sourcePhotos = (
    await Promise.all(
      chunked(photoIds).map((ids) =>
        db
          .select()
          .from(photos)
          .where(and(inArray(photos.id, ids), livePhoto())),
      ),
    )
  ).flat();
  for (const row of rows) {
    const newest = files
      .filter((file) => file.twistId === row.id)
      .reduce<(typeof files)[number] | undefined>(
        (best, file) => (!best || file.createdAt >= best.createdAt ? file : best),
        undefined,
      );
    const photo = sourcePhotos.find((candidate) => candidate.id === row.sourcePhotoId);
    pictures.set(row.id, { model: newest ? toApiFile(newest) : null, photo: photo ? toApiPhoto(photo) : null });
  }
  return pictures;
}

/**
 * Items with their photos and print attempts: three queries however many
 * items (more past D1's parameter limit). Photos of deleted attempts are left
 * out, so they come back when the attempt is restored.
 */
export async function loadItems(db: Db, where: ReturnType<typeof and>) {
  const rows = await db.select().from(items).where(where).orderBy(desc(items.createdAt), desc(items.id));
  if (!rows.length) return [];
  const slices = chunked(rows.map((row) => row.id));
  const [draftSlices, partSlices, photoSlices, attemptSlices] = await Promise.all([
    Promise.all(slices.map((ids) => db.select().from(itemDrafts).where(inArray(itemDrafts.itemId, ids)))),
    Promise.all(
      slices.map((ids) =>
        db
          .select()
          .from(parts)
          .where(inArray(parts.itemId, ids))
          .orderBy(asc(parts.position), asc(parts.createdAt), asc(parts.id)),
      ),
    ),
    Promise.all(
      slices.map((ids) =>
        db
          .select()
          .from(photos)
          .where(and(inArray(photos.itemId, ids), isNull(photos.deletedAt)))
          .orderBy(asc(photos.position), asc(photos.createdAt)),
      ),
    ),
    Promise.all(
      slices.map((ids) =>
        db
          .select()
          .from(attempts)
          .where(and(inArray(attempts.itemId, ids), isNull(attempts.deletedAt))),
      ),
    ),
  ]);
  const attemptsByItem = groupBy<Attempt>(attemptSlices.flat());
  const liveAttempts = new Set(attemptSlices.flat().map((attempt) => attempt.id));
  const fileRows = (
    await Promise.all(
      chunked([...liveAttempts]).map((ids) =>
        db
          .select()
          .from(attemptFiles)
          .where(and(inArray(attemptFiles.attemptId, ids), isNull(attemptFiles.deletedAt))),
      ),
    )
  ).flat();
  const twistIds = [...new Set(rows.flatMap((row) => (row.twistId ? [row.twistId] : [])))];
  const [
    itemFileSlices,
    coaches,
    reactionsByItem,
    twistPicture,
    jobs,
    prints,
    printer,
    pageTitles,
    tagsByItem,
    offers,
    modelTimeOf,
  ] = await Promise.all([
    Promise.all(
      slices.map((ids) =>
        db
          .select()
          .from(itemFiles)
          .where(and(inArray(itemFiles.itemId, ids), isNull(itemFiles.deletedAt)))
          .orderBy(asc(itemFiles.createdAt), asc(itemFiles.id)),
      ),
    ),
    coachesByAttempt(db, [...liveAttempts]),
    reactionsFor(
      db,
      rows.map((row) => row.id),
    ),
    // A build that prints a twist falls back to the twist's picture for its cover (shared/cover.ts).
    twistPictures(db, twistIds),
    // Claude's naming jobs (decisions 0070, 0072): the title it gave, or that it is naming an idea right now.
    titleJobs(
      db,
      rows.flatMap((row) => (row.title || row.stage === "idea" ? [row.id] : [])),
    ),
    // How the printer bridge placed its prints, and who moved an attempt here (decision 0076).
    printViews(db, attemptSlices.flat()),
    printerAgents(db),
    // What an untitled idea pasted from a model page is called: that page's title (shared/item-name.ts).
    linkTitles(db, rows),
    // Its tags (decision 0100), in the order they were added.
    tagsFor(
      db,
      rows.map((row) => row.id),
    ),
    // Claude's tag offers and the dismissed ones (decision 0101).
    offersFor(
      db,
      rows.map((row) => row.id),
    ),
    // MakerWorld's print-time prediction for the model an idea links (decision 0105).
    modelTimesOf(db, rows),
  ]);
  const reads = new Map<string, PhotoRead>();
  for (const [attemptId, rows] of await readsByAttempt(db, [...liveAttempts])) {
    const read = toApiPhotoRead(rows);
    if (read) reads.set(attemptId, read);
  }
  const partsByItem = groupBy<Part>(partSlices.flat());
  const filesByItem = groupBy<ItemFileRow>(itemFileSlices.flat());
  const draftsByItem = new Map(draftSlices.flat().map((draft) => [draft.itemId, draft]));
  const files = new Map(fileRows.map((file) => [file.attemptId, file]));
  const photosByItem = groupBy<Photo>(
    photoSlices.flat().filter((photo) => photo.attemptId === null || liveAttempts.has(photo.attemptId)),
  );
  return rows.map((row) => {
    const itemPhotos = photosByItem.get(row.id) ?? [];
    // A cover that was removed (or whose attempt was) reads as none, and returns with undo.
    const coverPhotoId = itemPhotos.some((photo) => photo.id === row.coverPhotoId) ? row.coverPhotoId : null;
    const picture = row.twistId ? twistPicture.get(row.twistId) : undefined;
    const item = toApiItem(
      { ...row, coverPhotoId },
      itemPhotos,
      attemptsByItem.get(row.id) ?? [],
      files,
      draftsByItem.get(row.id),
      partsByItem.get(row.id) ?? [],
      reads,
      coaches,
      reactionsByItem.get(row.id) ?? [],
      filesByItem.get(row.id) ?? [],
    );
    return {
      ...item,
      fromPrinter: !!row.createdVia && printer.has(row.createdVia),
      attempts: withPrintViews(item.attempts, prints),
      twistModel: picture?.model ?? null,
      twistPhoto: picture?.photo ?? null,
      // Claude's while the title still says what it wrote: a person's edit makes it theirs.
      claudeTitle: row.title && jobs.get(row.id)?.title === row.title ? row.title : null,
      // While Claude names an untitled idea the screens show it in place of the title; "done" once it ran, whatever came of it.
      titleJob: titleJobView(row.title, jobs.get(row.id)),
      linkTitle: pageTitles.get(row.id) ?? null,
      modelTime: modelTimeOf.get(row.id) ?? null,
      tags: tagsByItem.get(row.id) ?? [],
      tagOffers: offers.get(row.id)?.offers ?? [],
      dismissedTags: offers.get(row.id)?.dismissed ?? [],
    };
  });
}

/** What an untitled idea's screens need of its naming job (shared/api.ts `Item.titleJob`). */
function titleJobView(title: string | null, job: TitleJobView | undefined): TitleJobState | null {
  if (!job || title?.trim()) return null;
  // Past the screens' timeout it reads as done, so a list that refetches (or a copy saved earlier) drops the sign.
  const naming = job.status === "naming" && Date.now() - job.since < NAMING_TIMEOUT_MS;
  return { status: naming ? "naming" : "done", since: job.since };
}

export async function loadItem(db: Db, itemId: string) {
  const [item] = await loadItems(db, and(eq(items.id, itemId), isNull(items.deletedAt)));
  return item ?? null;
}

/**
 * The build a photo of an attempt goes to when it was sent to one the attempt has left: moved from it, or the
 * printer's build that went into another with its print (decision 0076). Null otherwise: a photo for some other
 * build's attempt is still refused.
 */
async function attemptHome(db: Db, attemptId: string, sentTo: string, via: string | null): Promise<string | null> {
  const row = await db
    .select({ itemId: attempts.itemId })
    .from(attempts)
    .innerJoin(items, eq(items.id, attempts.itemId))
    .where(and(eq(attempts.id, attemptId), isNull(attempts.deletedAt), isNull(items.deletedAt)))
    .get();
  if (!row || row.itemId === sentTo) return null;
  const [left, merged, own, idea] = await Promise.all([
    movedFrom(db, attemptId, sentTo),
    mergedTarget(db, sentTo),
    printNowIn(db, sentTo, via),
    ideaHome(db, sentTo),
  ]);
  return left || merged || idea === row.itemId || own?.attemptId === attemptId ? row.itemId : null;
}

/** The queue column for a requested change: the end of the queue is worked out by the database. */
const upNextValue = (change: boolean | number | null) =>
  change === true
    ? sql<number>`(SELECT coalesce(max(up_next), 0) + 1 FROM items WHERE up_next IS NOT NULL)`
    : change === false || change === null
      ? null
      : change;

const notFound = "That isn't here any more.";
const goneForGood = "That's gone for good.";

/**
 * The dates that go with a move to `stage`: becoming a build starts it,
 * finishing or shelving it finishes it, and going back to an idea (the undo
 * of "start building") clears both. Moving to the stage it is already in
 * keeps its dates.
 */
export function stageDates(item: Pick<Item, "stage" | "startedAt" | "finishedAt">, stage: ItemStage, now: Date) {
  if (stage === "idea") return { stage, startedAt: null, finishedAt: null };
  const startedAt = item.startedAt ?? now;
  if (stage === "building") return { stage, startedAt, finishedAt: null };
  return { stage, startedAt, finishedAt: item.stage === stage ? (item.finishedAt ?? now) : now };
}

/**
 * Ideas and builds: one record that moves through stages.
 * Writes are idempotent where a retried upload could repeat them.
 */
export const itemRoutes = new Hono<AppEnv>()
  .get("/", async (c) => {
    const query = listQuery.safeParse(c.req.query());
    if (!query.success) return apiError(c, 400, "invalid", "Unknown stage.");
    const stages = query.data.stage;
    const list = await loadItems(
      c.var.db,
      and(
        isNull(items.deletedAt),
        stages ? inArray(items.stage, [...new Set(stages)]) : undefined,
        query.data.archived === "only"
          ? isNotNull(items.archivedAt)
          : query.data.archived === "include"
            ? undefined
            : isNull(items.archivedAt),
      ),
    );
    return c.json<ItemsResponse>({ items: list });
  })

  .post("/", async (c) => {
    const parsed = createItem.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return apiError(c, 400, "invalid", "That couldn't be read.");
    // Capture adds ideas; an item that starts as a build is work on attempts.
    const starts = parsed.data.stage === "building";
    if (!canUse(c, starts ? "attempts" : "capture")) return missingScope(c, [starts ? "attempts" : "capture"]);
    const now = Date.now();
    const { id: itemId, createdAt, stage = "idea" } = parsed.data;
    const { title: itemTitle, note: itemNote } = keepCaptureWords(parsed.data.title ?? null, parsed.data.note ?? "");
    // A twist deleted for good before the build that prints it arrived: the build is made without the link. One in
    // Deleted keeps it (an Undo brings the twist back).
    const twistId = parsed.data.twistId
      ? ((await c.var.db.select({ id: twists.id }).from(twists).where(eq(twists.id, parsed.data.twistId)).get())?.id ??
        null)
      : null;
    // A capture made offline keeps the time it was made, but never one in the future.
    const created = new Date(Math.min(createdAt ?? now, now));
    // Tags come with the item only when this request makes it, in the same batch (each insert chained on the one
    // before it: a new item, then one row per distinct tag), so the item never lands without them; a retry finds it
    // there with whatever it has since.
    // People only for now (decision 0100): an agent's tags are left out, never refused.
    const typed = c.var.scopes ? [] : (parsed.data.tags ?? []).filter((tag): tag is string => typeof tag === "string");
    const tags = typed
      .map(cleanTag)
      .filter((tag, index, all) => tag && all.findIndex((other) => tagKey(other) === tagKey(tag)) === index)
      .slice(0, MAX_TAGS);
    const dismissed = (c.var.scopes ? [] : (parsed.data.dismissedTags ?? []))
      .filter((tag): tag is string => typeof tag === "string")
      .map(cleanTag)
      .filter((tag, index, all) => tag && all.findIndex((other) => tagKey(other) === tagKey(tag)) === index)
      .slice(0, 20);
    // A retried capture finds its item already there and gets it back unchanged.
    await c.var.db.batch([
      c.var.db
        .insert(items)
        .values({
          id: itemId,
          title: itemTitle ?? null,
          // A model page's link is kept without ?from=search and the like (the client tidies the same way).
          note: tidyModelLinks(itemNote),
          stage,
          twistId,
          // A build started from scratch starts when it was made.
          startedAt: stage === "building" ? created : null,
          createdBy: c.var.user.id,
          createdVia: c.var.via,
          createdAt: created,
          updatedAt: created,
        })
        .onConflictDoNothing(),
      recordChange(c.var.db, {
        entity: "item",
        id: itemId,
        itemId,
        action: "created",
        actor: c.var.actor,
      }),
      // A millisecond apart, so they read back in the order they were added.
      ...tags.map((tag, index) =>
        insertTag(c.var.db, itemId, tag, c.var.user.id, new Date(created.getTime() + index), true),
      ),
      // Then what the capture sheet dismissed, chained on the same new item.
      ...dismissed.map((typed) =>
        c.var.db
          .insert(tagOffers)
          .select(
            sql`SELECT ${itemId}, ${tagKey(typed)}, ${cleanTag(typed)}, 'words', NULL, ${created.getTime()}, ${c.var.user.id}, ${created.getTime()} WHERE changes() > 0`,
          )
          .onConflictDoNothing(),
      ),
    ]);
    // An idea saved without a title gets one from Claude once it has something to read (decision 0070).
    if (stage === "idea" && !itemTitle?.trim()) await titleAfterSave(c, itemId, parsed.data.photos ?? 0);
    const item = await loadItem(c.var.db, itemId);
    if (!item) {
      // The printer's build, merged into the build its print belongs to (decision 0076): a bridge retrying its print
      // (the answer to its attempt lost on the way) finds that build and goes on to the attempt, which is there too.
      const merged = await mergedTarget(c.var.db, itemId);
      const into = merged ? await loadItem(c.var.db, merged) : null;
      if (into) return c.json<ItemResponse>({ item: into }, 200);
      // An idea the other person moved into a build (Tidy up later) while this answer was lost: it is there now.
      const home = await ideaHome(c.var.db, itemId);
      const moved = home ? await loadItem(c.var.db, home) : null;
      if (moved) return c.json<ItemResponse>({ item: moved }, 200);
      return apiError(c, 409, "deleted", "That was deleted.");
    }
    return c.json<ItemResponse>({ item }, 201);
  })

  /** The Up next queue's order: these ideas first, in this order; any queued one not mentioned keeps its turn after them. */
  .put("/up-next/order", async (c) => {
    const parsed = upNextOrder.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return apiError(c, 400, "invalid", "That order couldn't be read.");
    if (!canUse(c, "capture")) return missingScope(c, ["capture"]);
    const db = c.var.db;
    const queued = await db
      .select({ id: items.id })
      .from(items)
      .where(and(isNotNull(items.upNext), isNull(items.deletedAt), isNull(items.archivedAt)))
      .orderBy(asc(items.upNext), asc(items.id));
    const known = new Set(queued.map((row) => row.id));
    const order = [
      ...new Set(parsed.data.ids.filter((itemId) => known.has(itemId))),
      ...queued.map((row) => row.id).filter((itemId) => !parsed.data.ids.includes(itemId)),
    ];
    if (order.length) {
      const now = new Date();
      await db.batch([
        ...order.map((itemId, index) =>
          db
            .update(items)
            .set({ upNext: index + 1, updatedAt: now })
            .where(and(eq(items.id, itemId), isNull(items.archivedAt))),
        ),
        recordChange(db, {
          entity: "item",
          id: order[0] as string,
          itemId: order[0] as string,
          action: "updated",
          actor: c.var.actor,
        }),
      ] as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
    }
    const list = await loadItems(db, and(isNull(items.deletedAt), isNotNull(items.upNext)));
    return c.json<ItemsResponse>({ items: list.sort((a, b) => (a.upNext ?? 0) - (b.upNext ?? 0)) });
  })

  .get("/:id", async (c) => {
    const id = c.req.param("id");
    // The printer bridge asking for its own build after its print moved on (decision 0076): released bridges look
    // for the print's attempt there to end it, so they are led to the build it is in now. People see the build.
    const now = await printNowIn(c.var.db, id, c.var.via);
    if (now && now.itemId !== id) return c.redirect(`/api/items/${encodeURIComponent(now.itemId)}`, 308);
    const item = await loadItem(c.var.db, id);
    if (!item) {
      // A printer's build that went into another with its print (decision 0076): its address leads there, so the
      // bridge that made it (and a notification about it) still finds the print.
      const merged = await mergedTarget(c.var.db, c.req.param("id"));
      if (merged) return c.redirect(`/api/items/${encodeURIComponent(merged)}`, 308);
      return apiError(c, 404, "not_found", notFound);
    }
    return c.json<ItemResponse>({ item });
  })

  .patch("/:id", async (c) => {
    const parsed = updateItem.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return apiError(c, 400, "invalid", "That change couldn't be read.");
    const { stage, coverPhotoId, upNext, archived, ...changes } = parsed.data;
    // Title and note are "capture"; moving a build along or picking its final photo is work on its attempts.
    if ((stage !== undefined || coverPhotoId !== undefined) && !canUse(c, "attempts")) {
      return missingScope(c, ["attempts"]);
    }
    if (
      (changes.title !== undefined ||
        changes.note !== undefined ||
        changes.forWhom !== undefined ||
        changes.twistId !== undefined ||
        archived !== undefined ||
        upNext !== undefined) &&
      !canUse(c, "capture")
    ) {
      return missingScope(c, ["capture"]);
    }
    const itemId = c.req.param("id");
    const db = c.var.db;
    const current = await db
      .select()
      .from(items)
      .where(and(eq(items.id, itemId), isNull(items.deletedAt)))
      .get();
    if (!current) return apiError(c, 404, "not_found", notFound);
    if (changes.note !== undefined && !noteFits(changes.note, current.note)) {
      return apiError(c, 400, "too_long", "That note is too long.");
    }
    if (archived && (stage ?? current.stage) !== "idea") {
      return apiError(c, 409, "not_an_idea", "Only an idea is archived.");
    }
    if (coverPhotoId) {
      // The cover is one of the item's photos that is shown: not removed, and not of a removed attempt.
      const photo = await db
        .select({ id: photos.id })
        .from(photos)
        .leftJoin(attempts, eq(attempts.id, photos.attemptId))
        .where(
          and(
            eq(photos.id, coverPhotoId),
            eq(photos.itemId, itemId),
            isNull(photos.deletedAt),
            or(isNull(photos.attemptId), isNull(attempts.deletedAt)),
          ),
        )
        .get();
      if (!photo) return apiError(c, 400, "invalid", "That photo isn't one of this build's.");
    }
    const now = new Date();
    await db.batch([
      db
        .update(items)
        .set({
          ...changes,
          // An agent's note is tidied as it lands; a person's is tidied by their own field when they stop typing, so the
          // words never change under their cursor.
          ...(changes.note !== undefined && c.var.via ? { note: tidyModelLinks(changes.note) } : {}),
          ...(stage ? stageDates(current, stage, now) : {}),
          // Starting a build takes the idea off the queue (unless this same change puts it back: the undo).
          ...(stage && stage !== "idea" ? { upNext: null } : {}),
          ...(upNext !== undefined && (stage ?? current.stage) === "idea" ? { upNext: upNextValue(upNext) } : {}),
          // Archiving takes the idea off the queue; Undo and Bring back leave the queue to the caller's `upNext`.
          ...(archived
            ? { archivedAt: current.archivedAt ?? now, archivedBy: current.archivedBy ?? c.var.user.id }
            : {}),
          // An archived idea is never queued: not by this change, nor by a later one that only asks for a place.
          ...(archived === true || (archived === undefined && current.archivedAt) ? { upNext: null } : {}),
          ...(archived === false ? { archivedAt: null, archivedBy: null } : {}),
          ...(coverPhotoId !== undefined ? { coverPhotoId } : {}),
          updatedAt: now,
        })
        // Archiving is only ever for an idea: one that was started meanwhile (the other person, the bridge filing a
        // print into it) stays as it is, rather than becoming a build nobody lists.
        .where(
          and(eq(items.id, itemId), isNull(items.deletedAt), archived === true ? eq(items.stage, "idea") : undefined),
        ),
      recordChange(db, { entity: "item", id: itemId, itemId, action: "updated", actor: c.var.actor }),
    ]);
    // The first words in an untitled idea's note are something Claude can name it from (once; decision 0070).
    if (changes.note !== undefined && !current.title?.trim() && !changes.title?.trim()) await titleAfterSave(c, itemId);
    const item = await loadItem(db, itemId);
    if (!item) return apiError(c, 404, "not_found", notFound);
    if (archived === true && !item.archivedAt) {
      return apiError(c, 409, "not_an_idea", "That was started meanwhile, so it isn't archived.");
    }
    return c.json<ItemResponse>({ item });
  })

  /**
   * A build's parts: adds the ones sent and changes the ones that exist, in one go (idempotent). Others are left
   * alone; DELETE removes one. Parts are optional: a build with none is the simple case.
   */
  .put("/:id/parts", async (c) => {
    const parsed = putParts.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return apiError(c, 400, "invalid", "Those parts couldn't be read.");
    if (!canUse(c, "attempts")) return missingScope(c, ["attempts"]);
    const itemId = c.req.param("id");
    const db = c.var.db;
    const current = await db
      .select({ id: items.id })
      .from(items)
      .where(and(eq(items.id, itemId), isNull(items.deletedAt)))
      .get();
    if (!current) return apiError(c, 404, "not_found", notFound);
    const existing = await db.select().from(parts).where(eq(parts.itemId, itemId));
    const known = new Set(existing.map((part) => part.id));
    const inputs = [...new Map(parsed.data.parts.map((part) => [part.id, part])).values()];
    if (existing.length + inputs.filter((part) => !known.has(part.id)).length > MAX_PARTS) {
      return apiError(c, 400, "invalid", `A build can have up to ${MAX_PARTS} parts.`);
    }
    // A photo is one of this build's.
    const photoIds = [...new Set(inputs.flatMap((part) => (part.photoId ? [part.photoId] : [])))];
    if (photoIds.length) {
      const own = await db
        .select({ id: photos.id })
        .from(photos)
        .where(and(eq(photos.itemId, itemId), inArray(photos.id, photoIds), isNull(photos.deletedAt)));
      if (own.length !== photoIds.length) return apiError(c, 400, "invalid", "That photo isn't one of this build's.");
    }
    const now = new Date();
    let next = existing.reduce((last, part) => Math.max(last, part.position + 1), 0);
    const writes = inputs.map((part) => {
      const created = !known.has(part.id);
      const position = part.position ?? (created ? next++ : undefined);
      return db
        .insert(parts)
        .values({
          id: part.id,
          itemId,
          name: part.name,
          quantity: part.quantity,
          position: position ?? 0,
          photoId: part.photoId ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: parts.id,
          set: {
            name: part.name,
            quantity: part.quantity,
            ...(part.photoId !== undefined ? { photoId: part.photoId } : {}),
            ...(position !== undefined ? { position } : {}),
            updatedAt: now,
          },
          setWhere: eq(parts.itemId, itemId),
        });
    });
    await db.batch([
      ...writes,
      recordChange(db, { entity: "item", id: itemId, itemId, action: "updated", actor: c.var.actor }),
      db
        .update(items)
        .set({ updatedAt: now })
        .where(and(eq(items.id, itemId), afterChange)),
    ] as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
    const item = await loadItem(db, itemId);
    if (!item) return apiError(c, 404, "not_found", notFound);
    return c.json<ItemResponse>({ item });
  })

  /** Removes a part; the app's undo puts it back with PUT. Attempts keep their counts, which then show nothing. */
  .delete("/:id/parts/:partId", async (c) => {
    const itemId = c.req.param("id");
    const now = new Date();
    const [removed] = await c.var.db.batch([
      c.var.db
        .delete(parts)
        .where(and(eq(parts.id, c.req.param("partId")), eq(parts.itemId, itemId)))
        .returning({ id: parts.id }),
      recordChange(c.var.db, { entity: "item", id: itemId, itemId, action: "updated", actor: c.var.actor }),
      c.var.db
        .update(items)
        .set({ updatedAt: now })
        .where(and(eq(items.id, itemId), afterChange)),
    ]);
    if (!removed.length) return apiError(c, 404, "not_found", "That part isn't here any more.");
    return c.body(null, 204);
  })

  .delete("/:id", async (c) => {
    const itemId = c.req.param("id");
    const [result] = await c.var.db.batch([
      c.var.db
        .update(items)
        .set({ deletedAt: new Date() })
        .where(and(eq(items.id, itemId), isNull(items.deletedAt)))
        .returning({ id: items.id }),
      recordChange(c.var.db, { entity: "item", id: itemId, itemId, action: "deleted", actor: c.var.actor }),
    ]);
    if (!result.length) return apiError(c, 404, "not_found", notFound);
    return c.body(null, 204);
  })

  /**
   * Scrapping a build that began as an idea: it goes back to Ideas (stage idea, not started) and its attempts
   * are deleted with it (soft, like any delete). Anything else is refused: delete it instead.
   */
  .post("/:id/scrap", async (c) => {
    if (!canUse(c, "attempts")) return missingScope(c, ["attempts"]);
    const itemId = c.req.param("id");
    const db = c.var.db;
    const current = await db
      .select()
      .from(items)
      .where(and(eq(items.id, itemId), isNull(items.deletedAt)))
      .get();
    if (!current) return apiError(c, 404, "not_found", notFound);
    if (
      !beganAsIdea({
        stage: current.stage,
        createdAt: current.createdAt.getTime(),
        startedAt: current.startedAt?.getTime() ?? null,
      })
    ) {
      return apiError(c, 409, "not_an_idea", "That build didn't begin as an idea. Delete it instead.");
    }
    const now = new Date();
    await db.batch([
      db
        .update(attempts)
        .set({ deletedAt: now })
        .where(and(eq(attempts.itemId, itemId), isNull(attempts.deletedAt))),
      db
        .update(items)
        .set({ stage: "idea", startedAt: null, finishedAt: null, coverPhotoId: null, upNext: null, updatedAt: now })
        .where(eq(items.id, itemId)),
      recordChange(db, { entity: "item", id: itemId, itemId, action: "updated", actor: c.var.actor }),
    ]);
    const item = await loadItem(db, itemId);
    if (!item) return apiError(c, 404, "not_found", notFound);
    return c.json<ItemResponse>({ item });
  })

  /** Undo for a scrap: the build comes back as the request describes, with the attempts it listed. */
  .post("/:id/unscrap", async (c) => {
    const parsed = unscrap.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return apiError(c, 400, "invalid", "That couldn't be read.");
    if (!canUse(c, "attempts")) return missingScope(c, ["attempts"]);
    const itemId = c.req.param("id");
    const db = c.var.db;
    const { stage, startedAt, finishedAt, coverPhotoId, attemptIds } = parsed.data;
    const now = new Date();
    // One batch, so it is all or nothing: the attempts come back only while the item is a live idea (checked in
    // the statement itself), then the item moves on, then the change is recorded only if that moved it.
    const [, moved] = await db.batch([
      db
        .update(attempts)
        .set({ deletedAt: null })
        .where(
          and(
            eq(attempts.itemId, itemId),
            inArray(attempts.id, attemptIds),
            sql`exists (select 1 from items where id = ${itemId} and deleted_at is null and stage = 'idea')`,
          ),
        ),
      db
        .update(items)
        .set({
          stage,
          startedAt: new Date(startedAt),
          finishedAt: finishedAt === null ? null : new Date(finishedAt),
          coverPhotoId,
          upNext: null,
          updatedAt: now,
        })
        .where(and(eq(items.id, itemId), isNull(items.deletedAt), eq(items.stage, "idea")))
        .returning({ id: items.id }),
      recordChange(db, { entity: "item", id: itemId, itemId, action: "updated", actor: c.var.actor }),
    ]);
    // Nothing was changed if the item wasn't a live idea: it is still deleted or already a build.
    if (!moved.length) return apiError(c, 404, "not_found", goneForGood);
    const item = await loadItem(db, itemId);
    if (!item) return apiError(c, 404, "not_found", goneForGood);
    return c.json<ItemResponse>({ item });
  })

  /**
   * "Tidy up later": an idea's photos and note go into a build (or one of its attempts), and the idea goes away
   * (deleted, so the undo brings it back). Photos keep their capture time and order and go after the target's own;
   * the note is added after the target's, never over it. Ideas with comments or reactions stay: they belong to
   * the idea. People only.
   */
  .post("/:id/move", async (c) => {
    const parsed = moveInto.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return apiError(c, 400, "invalid", "That couldn't be read.");
    const itemId = c.req.param("id");
    const { targetId } = parsed.data;
    const attemptId = parsed.data.attemptId ?? null;
    const db = c.var.db;
    const [source, target] = await Promise.all([
      db
        .select()
        .from(items)
        .where(and(eq(items.id, itemId), isNull(items.deletedAt)))
        .get(),
      db
        .select()
        .from(items)
        .where(and(eq(items.id, targetId), isNull(items.deletedAt)))
        .get(),
    ]);
    if (!source || !target) return apiError(c, 404, "not_found", notFound);
    if (source.stage !== "idea") return apiError(c, 409, "not_an_idea", "Only an idea that hasn't been started moves.");
    if (target.stage === "idea" || target.id === source.id) {
      return apiError(c, 409, "not_a_build", "Photos and notes move into a build.");
    }
    const attempt = attemptId
      ? await db
          .select()
          .from(attempts)
          .where(and(eq(attempts.id, attemptId), eq(attempts.itemId, targetId), isNull(attempts.deletedAt)))
          .get()
      : null;
    if (attemptId && !attempt) return apiError(c, 404, "not_found", "That attempt isn't here any more.");
    const [talk, reacted] = await Promise.all([
      db
        .select({ id: comments.id })
        .from(comments)
        .where(and(eq(comments.itemId, itemId), isNull(comments.deletedAt)))
        .limit(1),
      db.select({ id: reactions.targetId }).from(reactions).where(eq(reactions.itemId, itemId)).limit(1),
    ]);
    if (talk.length || reacted.length) {
      return apiError(c, 409, "has_comments", "It has comments or reactions, which stay with the idea.");
    }

    const movingPhotos = await db
      .select()
      .from(photos)
      .where(and(eq(photos.itemId, itemId), isNull(photos.deletedAt)))
      .orderBy(asc(photos.position), asc(photos.createdAt));
    const last = await db
      .select({ value: max(photos.position) })
      .from(photos)
      .where(eq(photos.itemId, targetId))
      .get();
    const base = (last?.value ?? -1) + 1;
    const now = new Date();
    const nextNote = withMoved((attempt ?? target).note, movedText(source));
    // The note field's own limit: a longer one could never be saved again by the editor.
    if (nextNote.length > MAX_NOTE) {
      return apiError(c, 409, "too_long", "That would make the note too long. Shorten one of them first.");
    }
    const [ideaTagRows, buildTagRows] = await Promise.all([
      db.select().from(itemTags).where(eq(itemTags.itemId, itemId)).orderBy(asc(itemTags.createdAt)),
      db.select({ key: itemTags.key }).from(itemTags).where(eq(itemTags.itemId, targetId)),
    ]);
    const buildKeys = new Set(buildTagRows.map((row) => row.key));
    const carriedTags = ideaTagRows
      .filter((row) => !buildKeys.has(row.key))
      .slice(0, Math.max(0, MAX_TAGS - buildKeys.size))
      .map(({ key, label, createdBy }) => ({ key, label, createdBy }));
    const actor = c.var.actor;
    const movedId = crypto.randomUUID();
    await db.batch([
      db.insert(ideaMoves).values({
        id: movedId,
        ideaId: itemId,
        targetId,
        movedAt: now,
        carried: movingPhotos.map((photo) => photo.id),
        tookNote: source.note,
        tookTags: carriedTags.map((tag) => tag.key),
      }),
      ...movingPhotos.map((photo, index) =>
        db
          .update(photos)
          .set({ itemId: targetId, attemptId, position: base + index })
          .where(and(eq(photos.id, photo.id), eq(photos.itemId, itemId))),
      ),
      // A photo that reached the idea after the list above was read goes along too, and the undo takes it back.
      db
        .update(ideaMoves)
        .set({
          carried: sql`(SELECT json_group_array(value) FROM (SELECT value FROM json_each(${ideaMoves.carried}) UNION ALL SELECT id FROM photos WHERE item_id = ${itemId} AND deleted_at IS NULL))`,
        })
        .where(eq(ideaMoves.id, movedId)),
      db
        .update(photos)
        .set({
          itemId: targetId,
          attemptId,
          position: sql`(SELECT coalesce(max(position), -1) + 1 FROM photos WHERE item_id = ${targetId})`,
        })
        .where(and(eq(photos.itemId, itemId), isNull(photos.deletedAt))),
      ...(attempt
        ? [db.update(attempts).set({ note: nextNote, updatedAt: now }).where(eq(attempts.id, attempt.id))]
        : [db.update(items).set({ note: nextNote }).where(eq(items.id, targetId))]),
      // Its tags go with it, those the build lacks and as many as the build has room for, so search finds the build by
      // them; the move's row keeps which, for its undo.
      ...carriedTags.map((tag, index) =>
        db
          .insert(itemTags)
          .values({ ...tag, itemId: targetId, createdAt: new Date(now.getTime() + index) })
          .onConflictDoNothing(),
      ),
      db.update(items).set({ updatedAt: now }).where(eq(items.id, targetId)),
      recordChange(db, { entity: "item", id: targetId, itemId: targetId, action: "updated", actor }),
      db
        .update(items)
        .set({ deletedAt: now, note: "" })
        .where(and(eq(items.id, itemId), isNull(items.deletedAt))),
      recordChange(db, { entity: "item", id: itemId, itemId, action: "deleted", actor }),
    ] as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
    const moved = await loadItem(db, targetId);
    if (!moved) return apiError(c, 404, "not_found", notFound);
    return c.json<ItemResponse>({ item: moved });
  })

  /**
   * The words typed on an idea while the other person moved it into a build (the phone that made it still had them in
   * its outbox): they go after the build's note, once. A second try (an answer was lost) finds them added and changes
   * nothing, whatever was written in the note since. The undo of the move takes them off again.
   */
  .post("/:id/moved-words", async (c) => {
    const parsed = movedWords.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return apiError(c, 400, "invalid", "That couldn't be read.");
    const itemId = c.req.param("id");
    const db = c.var.db;
    const move = await db
      .select()
      .from(ideaMoves)
      .where(eq(ideaMoves.ideaId, itemId))
      .orderBy(desc(ideaMoves.movedAt))
      .get();
    const home = await ideaHome(db, itemId);
    if (!move || !home) return apiError(c, 404, "not_found", notFound);
    const title = parsed.data.title?.trim() ? parsed.data.title : null;
    const note = parsed.data.note?.trim() ? parsed.data.note : null;
    const added = movedText({ title, note: note ?? "" });
    const answer = async () => {
      const item = await loadItem(db, home);
      if (!item) return apiError(c, 404, "not_found", notFound);
      return c.json<ItemResponse>({ item });
    };
    // Nothing to add, or these very words are there already (a try whose answer was lost).
    if (!added || move.added === added) return answer();
    const source = await db.select({ title: items.title }).from(items).where(eq(items.id, itemId)).get();
    const build = await db.select({ note: items.note }).from(items).where(eq(items.id, home)).get();
    if (!source || !build) return apiError(c, 404, "not_found", notFound);
    // What the idea gets back with the undo: the typed words where nobody else changed that field since this phone
    // sent it, else joined with what the move took, so that no one's words are replaced.
    const join = (first: string, second: string) => (first.trim() ? `${first}${NOTE_JOIN}${second}` : second);
    const from = parsed.data.from;
    const sameTitle = !from || (source.title?.trim() || null) === (from.title?.trim() || null);
    const sameNote = !from || move.tookNote === (from.note ?? "");
    let typedNote = note ? (sameNote ? note : join(move.tookNote, note)) : null;
    if (title && !sameTitle) typedNote = join(typedNote ?? move.tookNote, title);
    const typed = { title: title && sameTitle ? title : null, note: typedNote };
    // Later words replace the ones added before them at the note's end, where they still are.
    const next = withMoved(move.added ? withoutMoved(build.note, move.added) : build.note, added);
    if (next.length > MAX_NOTE) {
      return apiError(c, 409, "too_long", "That would make the note too long. Shorten one of them first.");
    }
    await db.batch([
      // Only while the note and the mark are as read: the note and the mark change together or not at all.
      db
        .update(items)
        .set({ note: next, updatedAt: new Date() })
        .where(
          and(
            eq(items.id, home),
            eq(items.note, build.note),
            sql`EXISTS (SELECT 1 FROM idea_moves WHERE idea_id = ${itemId} AND added IS ${move.added})`,
          ),
        ),
      db
        .update(ideaMoves)
        .set({ added, typed })
        .where(
          and(
            eq(ideaMoves.ideaId, itemId),
            sql`${ideaMoves.added} IS ${move.added}`,
            sql`EXISTS (SELECT 1 FROM items WHERE id = ${home} AND note = ${next})`,
          ),
        ),
      recordChange(db, { entity: "item", id: home, itemId: home, action: "updated", actor: c.var.actor }),
    ] as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
    const marked = await db
      .select({ added: ideaMoves.added })
      .from(ideaMoves)
      .where(eq(ideaMoves.ideaId, itemId))
      .get();
    // Another try or an edit got in between: the phone asks again.
    if (marked?.added !== added) return apiError(c, 409, "conflict", "The note changed meanwhile. Try again.");
    return answer();
  })

  /** Undo for a move: the idea comes back with its note and photos, and the target loses the note that was added. */
  .post("/:id/unmove", async (c) => {
    const parsed = unmoveInto.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return apiError(c, 400, "invalid", "That couldn't be read.");
    const itemId = c.req.param("id");
    const { targetId, photos: places, note: taken } = parsed.data;
    const attemptId = parsed.data.attemptId ?? null;
    const db = c.var.db;
    const source = await db.select().from(items).where(eq(items.id, itemId)).get();
    // Only an idea that a move put away: a live one (undone twice, or restored from Recently deleted) is left alone.
    if (!source || source.stage !== "idea" || !source.deletedAt) return apiError(c, 404, "not_found", goneForGood);
    const target = await db.select().from(items).where(eq(items.id, targetId)).get();
    const attempt = attemptId
      ? await db
          .select()
          .from(attempts)
          .where(and(eq(attempts.id, attemptId), eq(attempts.itemId, targetId)))
          .get()
      : null;
    if (attemptId && !attempt) return apiError(c, 404, "not_found", goneForGood);
    // What the move added is taken off the end of the note again, unless it has been edited since.
    const now = new Date();
    // What the move carried that this phone hadn't heard of, and what came to the build after it (photos and files sent
    // from the phone that made the idea), go back too; so do the words typed on the idea meanwhile, taken off the note.
    const move = await db.select().from(ideaMoves).where(eq(ideaMoves.ideaId, itemId)).get();
    const mine = move?.targetId === targetId ? move : undefined;
    // Where they went: the build, or where a chain or a merge took it since. What came after is taken in the batch
    // itself from the move's record, so an upload that lands as the undo runs is not missed.
    const home = mine ? await ideaHome(db, itemId) : null;
    const places3 = home && home !== targetId ? [targetId, home] : [targetId];
    const homeNote =
      mine?.added && home && home !== targetId
        ? ((await db.select({ note: items.note }).from(items).where(eq(items.id, home)).get())?.note ?? "")
        : "";
    // The typed words always went to the build's note (also for a move into an attempt, whose note got the idea's words).
    const buildNote = target?.note ?? "";
    const buildWithout = mine?.added ? withoutMoved(buildNote, mine.added) : buildNote;
    const added = movedText({ title: source.title, note: taken });
    const withoutIt = attempt ? withoutMoved(attempt.note, added) : withoutMoved(buildWithout, added);
    await db.batch([
      ...places.map((place) =>
        db
          .update(photos)
          .set({ itemId, attemptId: null, position: place.position })
          .where(and(eq(photos.id, place.id), eq(photos.itemId, targetId))),
      ),
      ...(mine
        ? [
            // The photos the move carried, then the photos and files that followed it, wherever they are in the chain.
            db
              .update(photos)
              .set({
                itemId,
                attemptId: null,
                position: sql`(SELECT coalesce(max(position), -1) + 1 FROM photos WHERE item_id = ${itemId})`,
              })
              .where(
                and(
                  inArray(photos.itemId, places3),
                  sql`${photos.id} IN (SELECT value FROM json_each((SELECT carried FROM idea_moves WHERE idea_id = ${itemId})))`,
                ),
              ),
            db
              .update(photos)
              .set({
                itemId,
                attemptId: null,
                position: sql`(SELECT coalesce(max(position), -1) + 1 FROM photos WHERE item_id = ${itemId})`,
              })
              .where(
                and(
                  inArray(photos.itemId, places3),
                  sql`${photos.id} IN (SELECT json_extract(value, '$.id') FROM json_each((SELECT followed FROM idea_moves WHERE idea_id = ${itemId})) WHERE json_extract(value, '$.kind') = 'photo')`,
                ),
              ),
            db
              .update(itemFiles)
              .set({ itemId })
              .where(
                and(
                  inArray(itemFiles.itemId, places3),
                  sql`${itemFiles.id} IN (SELECT json_extract(value, '$.id') FROM json_each((SELECT followed FROM idea_moves WHERE idea_id = ${itemId})) WHERE json_extract(value, '$.kind') = 'file')`,
                ),
              ),
          ]
        : []),
      ...(mine?.added && home && home !== targetId
        ? [
            db
              .update(items)
              .set({ note: withoutMoved(homeNote, mine.added), updatedAt: now })
              .where(eq(items.id, home)),
          ]
        : []),
      // The tags the move gave the build go again (the build's own stay).
      ...(mine
        ? [
            db
              .delete(itemTags)
              .where(
                and(
                  eq(itemTags.itemId, targetId),
                  sql`${itemTags.key} IN (SELECT value FROM json_each((SELECT took_tags FROM idea_moves WHERE idea_id = ${itemId})))`,
                ),
              ),
          ]
        : []),
      db.delete(ideaMoves).where(eq(ideaMoves.ideaId, itemId)),
      ...(attempt
        ? [db.update(attempts).set({ note: withoutIt, updatedAt: now }).where(eq(attempts.id, attempt.id))]
        : []),
      ...(target && (!attempt || buildWithout !== buildNote)
        ? [
            db
              .update(items)
              .set({ note: attempt ? buildWithout : withoutIt, updatedAt: now })
              .where(eq(items.id, targetId)),
          ]
        : []),
      db
        .update(items)
        .set({
          deletedAt: null,
          // The words typed on it after the move (it came back with them, not with the ones it had then).
          ...(mine?.typed?.title != null ? { title: mine.typed.title } : {}),
          note: mine?.typed?.note ?? taken,
          updatedAt: now,
        })
        .where(eq(items.id, itemId)),
      recordChange(db, { entity: "item", id: itemId, itemId, action: "restored", actor: c.var.actor }),
    ] as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
    const item = await loadItem(db, itemId);
    if (!item) return apiError(c, 404, "not_found", goneForGood);
    return c.json<ItemResponse>({ item });
  })

  /** Undo for a delete: the item and its photos come back as they were. */
  .post("/:id/restore", async (c) => {
    const itemId = c.req.param("id");
    const [restored] = await c.var.db.batch([
      c.var.db
        .update(items)
        .set({ deletedAt: null })
        .where(and(eq(items.id, itemId), isNotNull(items.deletedAt)))
        .returning({ id: items.id }),
      recordChange(c.var.db, { entity: "item", id: itemId, itemId, action: "restored", actor: c.var.actor }),
      // A moved idea brought back from Recently deleted is its own again: nothing follows it into the build.
      c.var.db.delete(ideaMoves).where(eq(ideaMoves.ideaId, itemId)),
    ]);
    // Restoring something that isn't deleted is harmless and records nothing.
    const item = await loadItem(c.var.db, itemId);
    if (!restored.length && !item) return apiError(c, 404, "not_found", goneForGood);
    if (!item) return apiError(c, 404, "not_found", goneForGood);
    return c.json<ItemResponse>({ item });
  })

  /** Sets the order of an item's photos; the first becomes the cover. */
  .put("/:id/photos/order", async (c) => {
    const parsed = reorder.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return apiError(c, 400, "invalid", "That order couldn't be read.");
    const itemId = c.req.param("id");
    const db = c.var.db;
    const item = await loadItem(db, itemId);
    if (!item) return apiError(c, 404, "not_found", notFound);
    const known = new Set(item.photos.map((photo) => photo.id));
    // Photos the client didn't mention (one uploaded meanwhile) keep their place at the end.
    const order = [
      ...parsed.data.photoIds.filter((photoId) => known.has(photoId)),
      ...item.photos.map((photo) => photo.id).filter((photoId) => !parsed.data.photoIds.includes(photoId)),
    ];
    const statements = order.map((photoId, position) =>
      db
        .update(photos)
        .set({ position })
        .where(and(eq(photos.id, photoId), eq(photos.itemId, itemId))),
    );
    await db.batch([
      ...statements,
      db.update(items).set({ updatedAt: new Date() }).where(eq(items.id, itemId)),
      recordChange(db, { entity: "item", id: itemId, itemId, action: "updated", actor: c.var.actor }),
    ] as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
    return c.json<ItemResponse>({ item: (await loadItem(db, itemId)) ?? item });
  })

  /**
   * Stores a photo's two variants, resized in the browser, in R2. The client
   * picks the photo's id, so a retried upload replaces the same objects.
   */
  .put("/:id/photos/:photoId", async (c) => {
    let itemId = c.req.param("id");
    const photoId = c.req.param("photoId");
    if (!id.safeParse(photoId).success) return apiError(c, 400, "invalid", "That photo id isn't valid.");
    const length = Number(c.req.header("content-length") ?? 0);
    if (length > 2 * MAX_PHOTO_BYTES) return apiError(c, 413, "too_large", "That photo is too large.");

    const form = await c.req.formData().catch(() => null);
    const fields = photoFields.safeParse(form ? Object.fromEntries(form) : null);
    // A photo of an attempt goes where the attempt is: it may have moved to another build since the photo was
    // taken (a person's outbox, the printer bridge's camera frame; decision 0076).
    const movedTo =
      fields.success && fields.data.attemptId
        ? await attemptHome(c.var.db, fields.data.attemptId, itemId, c.var.via)
        : null;
    if (movedTo) itemId = movedTo;

    const sentTo = itemId;
    const liveItem = (id: string) =>
      c.var.db
        .select({ id: items.id })
        .from(items)
        .where(and(eq(items.id, id), isNull(items.deletedAt)))
        .get();
    let item = await liveItem(itemId);
    // An idea moved into a build (Tidy up later) while its photos waited to upload: they go on there, after the build's
    // own, and are noted as having come after the move so that its undo takes them back with the idea.
    let came = false;
    if (!item) {
      const home = await ideaHome(c.var.db, itemId);
      item = home ? await liveItem(home) : undefined;
      if (item) {
        itemId = item.id;
        came = true;
      }
    }
    if (!item) return apiError(c, 404, "not_found", notFound);

    const large = form?.get("large");
    const thumb = form?.get("thumb");
    if (!fields.success || !(large instanceof File) || !(thumb instanceof File)) {
      return apiError(c, 400, "invalid", "That photo couldn't be read.");
    }
    const contentType = large.type;
    // An original waiting for a browser to resize it may also be a PNG (a render an agent made): the browser's
    // variants that replace it are WebP or JPEG.
    const allowed = fields.data.needsResize && contentType === "image/png";
    if (!(allowed || (PHOTO_CONTENT_TYPES as readonly string[]).includes(contentType)) || thumb.type !== contentType) {
      return apiError(c, 415, "unsupported", "Photos are uploaded as WebP or JPEG.");
    }
    if (large.size > MAX_PHOTO_BYTES || thumb.size > MAX_PHOTO_BYTES) {
      return apiError(c, 413, "too_large", "That photo is too large.");
    }

    const attemptId = fields.data.attemptId ?? null;
    // A photo of an attempt comes with the attempts scope; any other needs capture.
    if (!canUse(c, attemptId ? "attempts" : "capture")) return missingScope(c, [attemptId ? "attempts" : "capture"]);
    if (attemptId) {
      const attempt = await c.var.db
        .select({ id: attempts.id })
        .from(attempts)
        .where(and(eq(attempts.id, attemptId), eq(attempts.itemId, itemId), isNull(attempts.deletedAt)))
        .get();
      // 404 tells the outbox to drop the photo: its attempt was deleted or never existed.
      if (!attempt) return apiError(c, 404, "not_found", "That attempt isn't here any more.");
    }

    const existing = await c.var.db.select().from(photos).where(eq(photos.id, photoId)).get();
    const owner = existing ? null : await photoOwner(c.var.db, photoId);
    if ((existing && existing.itemId !== itemId) || owner) {
      return apiError(c, 409, "conflict", "That photo belongs to something else.");
    }

    // A token sends new photos. Under an id that is already a photo it writes nothing: a live one (its own upload
    // sent again after a lost answer) is answered as it is, never with new pixels over a person's; one a person
    // removed stays removed (bringing it back is for people, POST /photos/:id/restore).
    if (c.var.via && existing) {
      if (existing.deletedAt) return apiError(c, 409, "conflict", "That photo was removed: send it under a new id.");
      return c.json<PhotoResponse>({ photo: toApiPhoto(existing) });
    }

    const actor = c.var.actor;
    const unresized = fields.data.needsResize;
    // A retry of an upload that couldn't resize, after a browser already did: what the browser made stays.
    if (existing && unresized && !existing.needsResize) return c.json<PhotoResponse>({ photo: toApiPhoto(existing) });
    // Originals are marked in R2 so they are served without the "never changes" cache lifetime: they will be replaced.
    const httpMetadata = { contentType };
    const customMetadata = unresized ? { provisional: "1" } : undefined;
    await Promise.all([
      c.env.PHOTOS.put(photoKey(photoId, "large"), large.stream(), { httpMetadata, customMetadata }),
      c.env.PHOTOS.put(photoKey(photoId, "thumb"), thumb.stream(), { httpMetadata, customMetadata }),
    ]);

    if (existing?.needsResize && !unresized) {
      // The browser's resized variants replace the original: its size, color and type are now the real ones.
      // A second browser racing this one writes the same thing again and finds nothing left to flag.
      const [replaced] = await c.var.db.batch([
        c.var.db
          .update(photos)
          .set({
            width: fields.data.width,
            height: fields.data.height,
            color: fields.data.color,
            contentType,
            needsResize: false,
            resizeClaimedAt: null,
          })
          .where(and(eq(photos.id, photoId), eq(photos.needsResize, true)))
          .returning(),
        recordChange(c.var.db, { entity: "photo", id: photoId, itemId, action: "updated", actor }),
        c.var.db
          .update(items)
          .set({ updatedAt: new Date() })
          .where(and(eq(items.id, itemId), afterChange)),
      ]);
      const row = replaced[0] ?? (await c.var.db.select().from(photos).where(eq(photos.id, photoId)).get()) ?? existing;
      // A provisional photo (an iPhone Shortcut's, an agent's) is readable once a browser resized it: its idea may be
      // read for a tag now (decision 0101).
      if (replaced[0] && !row.attemptId) await tagReadAfterPhoto(c, itemId);
      return c.json<PhotoResponse>({ photo: toApiPhoto(row) });
    }

    if (existing) {
      // An upload means the client wants the photo shown: one deleted meanwhile
      // (removed, then brought back with undo while its upload was in flight) returns.
      if (existing.deletedAt) {
        await c.var.db.batch([
          c.var.db
            .update(photos)
            .set({ deletedAt: null })
            .where(and(eq(photos.id, photoId), isNotNull(photos.deletedAt))),
          recordChange(c.var.db, { entity: "photo", id: photoId, itemId, action: "restored", actor }),
          c.var.db
            .update(items)
            .set({ updatedAt: new Date() })
            .where(and(eq(items.id, itemId), afterChange)),
        ]);
      }
      return c.json<PhotoResponse>({ photo: toApiPhoto(existing) });
    }

    const { width, height, color, takenAt } = fields.data;
    let position = came ? undefined : fields.data.position;
    if (position === undefined) {
      const last = await c.var.db
        .select({ value: max(photos.position) })
        .from(photos)
        .where(eq(photos.itemId, itemId))
        .get();
      position = (last?.value ?? -1) + 1;
    }
    const now = new Date();
    const [[row]] = await c.var.db.batch([
      c.var.db
        .insert(photos)
        .values({
          id: photoId,
          itemId,
          position,
          width,
          height,
          color,
          contentType,
          takenAt: takenAt ? new Date(takenAt) : null,
          needsResize: unresized,
          fromPrinter: !!c.var.via && (await printerAgents(c.var.db)).has(c.var.via),
          attemptId,
          createdBy: c.var.user.id,
          createdAt: now,
        })
        .onConflictDoNothing()
        .returning(),
      recordChange(c.var.db, { entity: "photo", id: photoId, itemId, action: "created", actor }),
      c.var.db
        .update(items)
        .set({ updatedAt: now })
        .where(and(eq(items.id, itemId), afterChange)),
      // Noted in the same batch as the photo: the undo of the move takes the record's list in its own batch.
      ...(came ? [noteFollowed(c.var.db, sentTo, "photo", photoId)] : []),
    ] as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
    if (row && came) {
      // The undo of the move may have come in between: no record is left, and the idea is live again. The photo is its.
      const still = await c.var.db
        .select({ id: ideaMoves.id })
        .from(ideaMoves)
        .where(eq(ideaMoves.ideaId, sentTo))
        .get();
      if (!still && (await liveItem(sentTo))) {
        await c.var.db
          .update(photos)
          .set({
            itemId: sentTo,
            position: sql`(SELECT coalesce(max(position), -1) + 1 FROM photos WHERE item_id = ${sentTo})`,
          })
          .where(and(eq(photos.id, photoId), eq(photos.itemId, itemId)));
      }
    }
    // The idea may have been moved between the check above and the insert: the photo is on a deleted idea then, and
    // goes where the idea went.
    if (row && !came && !attemptId && !(await liveItem(itemId))) {
      const home = await ideaHome(c.var.db, itemId);
      if (home && (await liveItem(home))) {
        await c.var.db.batch([
          c.var.db
            .update(photos)
            .set({
              itemId: home,
              position: sql`(SELECT coalesce(max(position), -1) + 1 FROM photos WHERE item_id = ${home})`,
            })
            .where(and(eq(photos.id, photoId), eq(photos.itemId, itemId))),
          noteFollowed(c.var.db, itemId, "photo", photoId),
        ]);
      }
    }
    const photo = (await c.var.db.select().from(photos).where(eq(photos.id, photoId)).get()) ?? row;
    if (!photo) return apiError(c, 500, "server_error", "The photo wasn't saved.");
    // A new photo of an attempt that still has no outcome: Claude takes a look, after the response (decision 0023).
    // People's photos and the printer bridge's frame (a token with the attempts and printer scopes) start it; any other
    // agent's don't.
    if (
      row &&
      attemptId &&
      photoReadsEnabled(c.env) &&
      (!c.var.scopes || (canUse(c, "attempts") && canUse(c, "printer")))
    ) {
      const started = await startRead(c.var.db, { id: photoId, attemptId, itemId }, c.var.user).catch(() => false);
      if (started)
        c.executionCtx.waitUntil(
          runRead(c.env, photoId, c.var.db).catch((error) => console.error("photo read failed", error)),
        );
    }
    // An untitled idea's first photo is something Claude can name it from (once; decision 0070).
    if (row && !attemptId) await titleAfterSave(c, itemId);
    // An idea's first photo may show what a tag would name (the 40C3 logo): Claude offers one (once; decision 0101).
    if (row && !attemptId) await tagReadAfterPhoto(c, itemId);
    return c.json<PhotoResponse>({ photo: toApiPhoto(photo) }, 201);
  });

/** For the OpenAPI document (worker/openapi). */
export {
  createItem,
  listQuery,
  moveInto,
  photoFields as itemPhotoFields,
  putParts,
  reorder,
  unmoveInto,
  unscrap,
  updateItem,
  upNextOrder,
};

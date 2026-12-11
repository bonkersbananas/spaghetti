import { and, desc, eq, gt, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { Hono } from "hono";
import type { DeletedAttempt, DeletedItem, DeletedResponse } from "../../shared/api.ts";
import { PURGE_AFTER_MS } from "../../shared/deleted.ts";
import { attempts, itemFiles, items } from "../db/schema.ts";
import { deletedThings } from "../deleted-things.ts";
import type { AppEnv } from "../env.ts";
import { itemPhoto, liveAttempts, livePhotos } from "./search.ts";

/** Most that are listed of each kind: a month of two people's deletes is far fewer. */
const LIMIT = 200;

/**
 * Recently deleted: ideas, builds and attempts (and, as `things`, photos, files, twists, spools, recipes, the person's own comments and upkeep tasks; worker/deleted-things.ts) that can still be restored (each has a restore endpoint,
 * decision 0006). People only. An empty idea or build, deleted untouched (a stray tap on "New build"),
 * is left out: there is nothing in it to bring back. An attempt is listed only while its build is
 * still there: restoring the build brings its attempts back with it. A printer's build merged into another (its
 * print moved there, decision 0076) isn't listed either.
 */
export const deletedRoutes = new Hono<AppEnv>().get("/", async (c) => {
  const db = c.var.db;
  const since = new Date(Date.now() - PURGE_AFTER_MS);
  const itemRows = await db
    .select()
    .from(items)
    .where(and(isNotNull(items.deletedAt), gt(items.deletedAt, since)))
    .orderBy(desc(items.deletedAt))
    .limit(LIMIT);
  const ids = itemRows.map((row) => row.id);
  const firstPhoto = new Map<string, string>();
  const hasAttempts = new Set<string>();
  const hasFiles = new Set<string>();
  for (let i = 0; i < ids.length; i += 90) {
    const slice = ids.slice(i, i + 90);
    // Its picture by the one cover rule (shared/cover.ts), as its card had it: a build's photos are mostly its prints'.
    const sliceAttempts = await liveAttempts(db, slice);
    const slicePhotos = await livePhotos(db, slice, new Set(sliceAttempts.map((row) => row.id)));
    for (const row of itemRows.filter((row) => slice.includes(row.id))) {
      const picture = itemPhoto(
        slicePhotos.filter((photo) => photo.itemId === row.id),
        sliceAttempts.filter((attempt) => attempt.itemId === row.id),
        row.coverPhotoId,
      );
      if (picture) firstPhoto.set(row.id, picture.id);
    }
    const attemptRows = await db
      .selectDistinct({ itemId: attempts.itemId })
      .from(attempts)
      .where(inArray(attempts.itemId, slice));
    for (const row of attemptRows) hasAttempts.add(row.itemId);
    // A model dropped on a build is something to bring back, though it has no title or words yet.
    const fileRows = await db
      .selectDistinct({ itemId: itemFiles.itemId })
      .from(itemFiles)
      .where(and(inArray(itemFiles.itemId, slice), isNull(itemFiles.deletedAt)));
    for (const row of fileRows) hasFiles.add(row.itemId);
  }
  const listed: DeletedItem[] = itemRows
    // A printer's build that went into another with its print (decision 0076) isn't something anyone deleted.
    .filter((row) => !row.mergedInto)
    .filter((row) => row.title || row.note || firstPhoto.has(row.id) || hasAttempts.has(row.id) || hasFiles.has(row.id))
    .map((row) => ({
      id: row.id,
      stage: row.stage,
      title: row.title,
      note: row.note,
      deletedAt: row.deletedAt?.getTime() ?? 0,
      photoId: firstPhoto.get(row.id) ?? null,
    }));
  const attemptRows = await db
    .select({
      id: attempts.id,
      itemId: attempts.itemId,
      itemTitle: items.title,
      outcome: attempts.outcome,
      endedAt: attempts.endedAt,
      printedAt: attempts.printedAt,
      deletedAt: attempts.deletedAt,
    })
    .from(attempts)
    .innerJoin(items, eq(items.id, attempts.itemId))
    .where(
      and(
        isNotNull(attempts.deletedAt),
        gt(attempts.deletedAt, since),
        isNull(items.deletedAt),
        ne(items.stage, "idea"),
      ),
    )
    .orderBy(desc(attempts.deletedAt))
    .limit(LIMIT);
  // Attempts of a build scrapped back to an idea are not listed (stage idea): the build's undo toast restores them, and
  // a lone attempt on an idea would make no sense.
  const listedAttempts: DeletedAttempt[] = attemptRows.map((row) => ({
    id: row.id,
    itemId: row.itemId,
    itemTitle: row.itemTitle,
    outcome: row.outcome,
    endedAt: row.endedAt?.getTime() ?? null,
    printedAt: row.printedAt.getTime(),
    deletedAt: row.deletedAt?.getTime() ?? 0,
  }));
  const things = await deletedThings(db, since, c.var.user.id);
  return c.json<DeletedResponse>({ items: listed, attempts: listedAttempts, things });
});

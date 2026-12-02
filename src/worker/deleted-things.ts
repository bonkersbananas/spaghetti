import { and, desc, eq, gt, inArray, isNotNull, isNull, or } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import type { DeletedHome, DeletedThing } from "../shared/api.ts";
import { spoolName } from "../shared/spools.ts";
import {
  attemptFiles,
  attempts,
  comments,
  itemFiles,
  items,
  photos,
  recipes,
  spools,
  twistFiles,
  twists,
  upkeepTasks,
} from "./db/schema.ts";
import type { AppEnv } from "./env.ts";

/** Most that are listed of each kind: a month of two people's deletes is far fewer. */
const LIMIT = 200;

type Db = AppEnv["Variables"]["db"];

const itemHome = (row: Omit<Extract<DeletedHome, { type: "item" }>, "type">): DeletedHome => ({
  type: "item",
  id: row.id,
  stage: row.stage,
  title: row.title,
  note: row.note,
});

const at = (date: Date | null) => date?.getTime() ?? 0;

function colorsOf(text: string | null): string[] | null {
  if (!text) return null;
  try {
    const list: unknown = JSON.parse(text);
    return Array.isArray(list) && list.every((c) => typeof c === "string") ? (list as string[]) : null;
  } catch {
    return null;
  }
}

/**
 * Everything but ideas, builds and attempts that a person deleted on its own and would miss, newest first: photos,
 * model and slicer files, twists, spools, recipes, their own comments and upkeep tasks. One query for each kind, each
 * joined to what it lives on. A thing whose parent is deleted too is left out: the parent is listed, and bringing it
 * back brings the rest. Settings (shares, webhooks, shopping lines, agent tokens) are not work and are not listed.
 */
export async function deletedThings(db: Db, since: Date, me: string): Promise<DeletedThing[]> {
  const itemCols = { id: items.id, stage: items.stage, title: items.title, note: items.note };
  const gone = (column: SQLiteColumn) => and(isNotNull(column), gt(column, since));
  const [
    photoRows,
    itemFileRows,
    attemptFileRows,
    twistFileRows,
    twistRows,
    spoolRows,
    recipeRows,
    commentRows,
    upkeepRows,
  ] = await Promise.all([
    db
      .select({ photo: photos, item: itemCols })
      .from(photos)
      .innerJoin(items, eq(items.id, photos.itemId))
      .leftJoin(attempts, eq(attempts.id, photos.attemptId))
      .where(
        and(gone(photos.deletedAt), isNull(items.deletedAt), or(isNull(photos.attemptId), isNull(attempts.deletedAt))),
      )
      .orderBy(desc(photos.deletedAt))
      .limit(LIMIT),
    db
      .select({ file: itemFiles, item: itemCols })
      .from(itemFiles)
      .innerJoin(items, eq(items.id, itemFiles.itemId))
      .where(and(gone(itemFiles.deletedAt), isNull(items.deletedAt)))
      .orderBy(desc(itemFiles.deletedAt))
      .limit(LIMIT),
    db
      .select({ file: attemptFiles, item: itemCols })
      .from(attemptFiles)
      .innerJoin(attempts, eq(attempts.id, attemptFiles.attemptId))
      .innerJoin(items, eq(items.id, attempts.itemId))
      .where(and(gone(attemptFiles.deletedAt), isNull(attempts.deletedAt), isNull(items.deletedAt)))
      .orderBy(desc(attemptFiles.deletedAt))
      .limit(LIMIT),
    db
      .select({ file: twistFiles, twistName: twists.name })
      .from(twistFiles)
      .innerJoin(twists, eq(twists.id, twistFiles.twistId))
      .where(and(gone(twistFiles.deletedAt), isNull(twists.deletedAt)))
      .orderBy(desc(twistFiles.deletedAt))
      .limit(LIMIT),
    db.select().from(twists).where(gone(twists.deletedAt)).orderBy(desc(twists.deletedAt)).limit(LIMIT),
    db.select().from(spools).where(gone(spools.deletedAt)).orderBy(desc(spools.deletedAt)).limit(LIMIT),
    db.select().from(recipes).where(gone(recipes.deletedAt)).orderBy(desc(recipes.deletedAt)).limit(LIMIT),
    db
      .select({ comment: comments, item: itemCols })
      .from(comments)
      .innerJoin(items, eq(items.id, comments.itemId))
      .where(and(gone(comments.deletedAt), eq(comments.authorId, me), isNull(items.deletedAt)))
      .orderBy(desc(comments.deletedAt))
      .limit(LIMIT),
    db.select().from(upkeepTasks).where(gone(upkeepTasks.deletedAt)).orderBy(desc(upkeepTasks.deletedAt)).limit(LIMIT),
  ]);

  // An attempt's number in its build: its place among the build's live attempts, oldest first (one query per 90).
  const numbered = new Map<string, number>();
  const buildIds = [...new Set(photoRows.filter((row) => row.photo.attemptId).map((row) => row.item.id))];
  for (let i = 0; i < buildIds.length; i += 90) {
    const rows = await db
      .select({
        id: attempts.id,
        itemId: attempts.itemId,
        printedAt: attempts.printedAt,
        createdAt: attempts.createdAt,
      })
      .from(attempts)
      .where(and(inArray(attempts.itemId, buildIds.slice(i, i + 90)), isNull(attempts.deletedAt)))
      .orderBy(attempts.printedAt, attempts.createdAt, attempts.id);
    const seen = new Map<string, number>();
    for (const row of rows) {
      const n = (seen.get(row.itemId) ?? 0) + 1;
      seen.set(row.itemId, n);
      numbered.set(row.id, n);
    }
  }
  const things: DeletedThing[] = [];
  for (const { photo, item } of photoRows) {
    things.push({
      kind: "photo",
      id: photo.id,
      deletedAt: at(photo.deletedAt),
      home: itemHome(item),
      attemptNo: photo.attemptId ? (numbered.get(photo.attemptId) ?? null) : null,
      width: photo.width,
      height: photo.height,
      color: photo.color,
    });
  }
  const file = (
    from: "item" | "attempt" | "twist",
    ownerId: string,
    row: Pick<typeof itemFiles.$inferSelect, "id" | "deletedAt" | "name" | "kind" | "hasThumb">,
    home: DeletedHome,
  ): DeletedThing => ({
    kind: "file",
    id: row.id,
    deletedAt: at(row.deletedAt),
    home,
    from,
    ownerId,
    name: row.name,
    fileKind: row.kind,
    hasThumb: row.hasThumb,
  });
  for (const { file: row, item } of itemFileRows) things.push(file("item", row.itemId, row, itemHome(item)));
  for (const { file: row, item } of attemptFileRows) things.push(file("attempt", row.attemptId, row, itemHome(item)));
  for (const { file: row, twistName } of twistFileRows) {
    things.push(file("twist", row.twistId, row, { type: "twist", id: row.twistId, name: twistName }));
  }
  for (const row of twistRows) things.push({ kind: "twist", id: row.id, deletedAt: at(row.deletedAt), name: row.name });
  for (const row of spoolRows) {
    const colors = colorsOf(row.colors);
    const { title, detail } = spoolName({ ...row, colors });
    things.push({
      kind: "spool",
      id: row.id,
      deletedAt: at(row.deletedAt),
      title,
      detail,
      colorHex: row.colorHex,
      colors,
    });
  }
  for (const row of recipeRows) {
    things.push({
      kind: "recipe",
      id: row.id,
      deletedAt: at(row.deletedAt),
      name: row.name,
      material: row.material,
      colorHex: row.settings.filaments?.find((filament) => filament.colorHex)?.colorHex ?? null,
    });
  }
  for (const { comment, item } of commentRows) {
    things.push({
      kind: "comment",
      id: comment.id,
      deletedAt: at(comment.deletedAt),
      home: itemHome(item),
      body: comment.body.slice(0, 280),
    });
  }
  for (const row of upkeepRows) {
    things.push({ kind: "upkeep", id: row.id, deletedAt: at(row.deletedAt), name: row.name });
  }
  return things.sort((a, b) => b.deletedAt - a.deletedAt);
}

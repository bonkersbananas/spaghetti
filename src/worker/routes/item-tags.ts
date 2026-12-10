import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { type Context, Hono } from "hono";
import { cleanTag, MAX_TAGS, tagKey } from "../../shared/idea-tags.ts";
import { afterChange, recordChange } from "../changes.ts";
import type { Db } from "../db/index.ts";
import { items, itemTags, tagOffers } from "../db/schema.ts";
import type { AppEnv } from "../env.ts";
import { apiError } from "../http.ts";

/** An idea's tags as the API shows them: their labels, in the order they were added. */
export async function tagsFor(db: Db, itemIds: string[]) {
  const byItem = new Map<string, string[]>();
  // D1 takes at most 100 bound parameters a statement.
  for (let start = 0; start < itemIds.length; start += 90) {
    const ids = itemIds.slice(start, start + 90);
    const rows = await db
      .select({ itemId: itemTags.itemId, label: itemTags.label })
      .from(itemTags)
      .where(inArray(itemTags.itemId, ids))
      .orderBy(asc(itemTags.createdAt), asc(itemTags.key));
    for (const row of rows) {
      const list = byItem.get(row.itemId);
      if (list) list.push(row.label);
      else byItem.set(row.itemId, [row.label]);
    }
  }
  return byItem;
}

/** Claude's tag offers still standing on these items, and the tags dismissed on them (decision 0101). */
export async function offersFor(db: Db, itemIds: string[]) {
  const byItem = new Map<string, { offers: Array<{ label: string; why: string | null }>; dismissed: string[] }>();
  for (let start = 0; start < itemIds.length; start += 90) {
    const rows = await db
      .select()
      .from(tagOffers)
      .where(inArray(tagOffers.itemId, itemIds.slice(start, start + 90)))
      .orderBy(asc(tagOffers.createdAt));
    for (const row of rows) {
      let entry = byItem.get(row.itemId);
      if (!entry) {
        entry = { offers: [], dismissed: [] };
        byItem.set(row.itemId, entry);
      }
      if (row.dismissedAt) entry.dismissed.push(row.key);
      else if (row.source === "claude") entry.offers.push({ label: row.label, why: row.why });
    }
  }
  return byItem;
}

/**
 * The statement that gives an item a tag, unless it has it: the label is the tag's first spelling when any item
 * already uses it (a deleted one doesn't count; "40c3" typed where "40C3" exists reads "40C3"), else as typed (cleaned).
 */
export function insertTag(db: Db, itemId: string, typed: string, userId: string, at: Date, afterChanged = false) {
  const key = tagKey(typed);
  const label = cleanTag(typed);
  // `afterChanged`: only when the statement before it changed something (a new item's tags, chained in its batch).
  const only = afterChanged ? sql` WHERE changes() > 0` : sql``;
  return db
    .insert(itemTags)
    .select(
      sql`SELECT ${itemId}, ${key}, coalesce((SELECT t.label FROM item_tags AS t JOIN items AS i ON i.id = t.item_id WHERE t.key = ${key} AND i.deleted_at IS NULL ORDER BY t.created_at, t.item_id LIMIT 1), ${label}), ${userId}, ${at.getTime()}${only}`,
    )
    .onConflictDoNothing();
}

const notFound = "That isn't here any more.";

async function liveItem(c: Context<AppEnv>) {
  return c.var.db
    .select({ id: items.id })
    .from(items)
    .where(and(eq(items.id, c.req.param("id") ?? ""), isNull(items.deletedAt)))
    .get();
}

/**
 * Adds (`on`) or takes off a tag. Both are idempotent: a tag it has already, or one it doesn't have, changes nothing
 * and records nothing. Answers with the item's tags as they now are.
 */
const handle = (on: boolean) => async (c: Context<AppEnv>) => {
  const typed = c.req.param("tag") ?? "";
  const key = tagKey(typed);
  if (!key) return apiError(c, 400, "invalid", "A tag is a word or two.");
  const item = await liveItem(c);
  if (!item) return apiError(c, 404, "not_found", notFound);
  const db = c.var.db;
  if (on) {
    const count = await db
      .select({ n: sql<number>`count(*)` })
      .from(itemTags)
      .where(and(eq(itemTags.itemId, item.id), sql`${itemTags.key} <> ${key}`))
      .get();
    if ((count?.n ?? 0) >= MAX_TAGS) return apiError(c, 400, "too_many", `An idea takes ${MAX_TAGS} tags at most.`);
  }
  const now = new Date();
  const write = on
    ? insertTag(db, item.id, typed, c.var.user.id, now)
    : db.delete(itemTags).where(and(eq(itemTags.itemId, item.id), eq(itemTags.key, key)));
  await db.batch([
    write,
    recordChange(db, { entity: "item", id: item.id, itemId: item.id, action: "updated", actor: c.var.actor }),
    db
      .update(items)
      .set({ updatedAt: now })
      .where(and(eq(items.id, item.id), afterChange)),
    // Taking a tag off is saying no to it here (decision 0101): no suggestion offers it on this idea again, Claude's
    // included. Adding it again by hand is still one tap.
    ...(on
      ? []
      : [
          db
            .insert(tagOffers)
            .values({
              itemId: item.id,
              key,
              label: cleanTag(typed),
              source: "words",
              dismissedAt: now,
              dismissedBy: c.var.user.id,
              createdAt: now,
            })
            .onConflictDoUpdate({
              target: [tagOffers.itemId, tagOffers.key],
              set: { dismissedAt: now, dismissedBy: c.var.user.id },
              setWhere: sql`${tagOffers.dismissedAt} IS NULL`,
            }),
        ]),
  ] as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  return c.json<{ tags: string[] }>({ tags: (await tagsFor(db, [item.id])).get(item.id) ?? [] });
};

const SOURCES = ["words", "burst", "claude"] as const;

/**
 * Dismisses a suggested tag on an idea (`on`), whatever offered it, so it is never offered there again; or takes the
 * dismissal back (its Undo). Idempotent. Answers with what is on offer and dismissed now.
 */
const dismiss = (on: boolean) => async (c: Context<AppEnv>) => {
  const typed = c.req.param("tag") ?? "";
  const key = tagKey(typed);
  if (!key) return apiError(c, 400, "invalid", "A tag is a word or two.");
  const source = SOURCES.find((one) => one === c.req.query("source")) ?? "words";
  const item = await liveItem(c);
  if (!item) return apiError(c, 404, "not_found", notFound);
  const db = c.var.db;
  const now = new Date();
  const write = on
    ? db
        .insert(tagOffers)
        .values({
          itemId: item.id,
          key,
          label: cleanTag(typed),
          source,
          dismissedAt: now,
          dismissedBy: c.var.user.id,
          createdAt: now,
        })
        .onConflictDoUpdate({
          target: [tagOffers.itemId, tagOffers.key],
          set: { dismissedAt: now, dismissedBy: c.var.user.id },
          setWhere: sql`${tagOffers.dismissedAt} IS NULL`,
        })
    : // Claude's offer comes back; a dismissal of the words or the burst simply goes.
      db
        .delete(tagOffers)
        .where(
          and(
            eq(tagOffers.itemId, item.id),
            eq(tagOffers.key, key),
            sql`${tagOffers.dismissedAt} IS NOT NULL`,
            sql`${tagOffers.source} <> 'claude'`,
          ),
        );
  const statements = [
    write,
    ...(on
      ? []
      : [
          db
            .update(tagOffers)
            .set({ dismissedAt: null, dismissedBy: null })
            .where(and(eq(tagOffers.itemId, item.id), eq(tagOffers.key, key), eq(tagOffers.source, "claude"))),
        ]),
  ];
  await db.batch([
    ...statements,
    recordChange(db, { entity: "item", id: item.id, itemId: item.id, action: "updated", actor: c.var.actor }),
  ] as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  const now2 = (await offersFor(db, [item.id])).get(item.id);
  return c.json<{ tagOffers: Array<{ label: string; why: string | null }>; dismissedTags: string[] }>({
    tagOffers: now2?.offers ?? [],
    dismissedTags: now2?.dismissed ?? [],
  });
};

/** PUT /api/items/:id/tags/:tag adds a tag (URL-encoded, as typed), DELETE takes it off (any spelling). People only. */
export const itemTagRoutes = new Hono<AppEnv>()
  .put("/:id/tags/:tag", handle(true))
  .delete("/:id/tags/:tag", handle(false))
  .put("/:id/dismissed-tags/:tag", dismiss(true))
  .delete("/:id/dismissed-tags/:tag", dismiss(false));

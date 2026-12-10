import { and, asc, desc, eq, gte, isNull, lt, or, sql } from "drizzle-orm";
import type { Context } from "hono";
import { tagKey } from "../../shared/idea-tags.ts";
import { TAG_READS_PER_DAY } from "../../shared/tag-suggest.ts";
import { startOfZonedDay, zonedParts } from "../../shared/week.ts";
import { recordChange } from "../changes.ts";
import { type Db, getDb } from "../db/index.ts";
import { items, itemTags, photos, type TagReadRow, tagOffers, tagReads } from "../db/schema.ts";
import type { AppEnv } from "../env.ts";
import { MAX_READ_BYTES } from "../photo-read/run.ts";
import { photoKey } from "../photos.ts";
import { SETTLE_MS, STALE_MS, WAIT_UNTIL_TIMEOUT_MS } from "../title/run.ts";
import { askClaudeForTag, type IdeaToTag } from "./claude.ts";

/*
 * Claude looks at an idea's photos for a tag (decision 0101): once per idea, after its first photo, under a daily cap.
 * It only offers: the tag waits on the idea as a dashed chip until someone takes or dismisses it. The job's shape is the
 * naming job's (worker/title/run.ts): a claim, a short wait for the rest of the capture, the call, the record.
 */

const MAX_TRIES = 2;
const CRON_TIMEOUT_MS = 60_000;
/** Only the first photo: it is the one that shows what the idea is (decision 0101), and it keeps each read cheap. */
const MAX_PHOTOS = 1;
const CONTENT_TYPES = ["image/jpeg", "image/webp", "image/png", "image/gif"] as const;

export const tagReadsEnabled = (env: Pick<Env, "ANTHROPIC_API_KEY">) => !!env.ANTHROPIC_API_KEY?.trim();

/** The workspace's calendar day (YYYY-MM-DD) at an instant. */
function isoDay(time: number): string {
  const p = zonedParts(time);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

function settleFor(env: Env): number {
  const set = Number(env.TITLES_SETTLE_MS);
  return env.TITLES_SETTLE_MS && Number.isFinite(set) && set >= 0 ? set : SETTLE_MS;
}

const livePhotos = (itemId: string) =>
  and(eq(photos.itemId, itemId), isNull(photos.attemptId), isNull(photos.deletedAt));

/** Makes the idea's job if it is an idea with a photo that was never read for a tag. */
export async function startTagRead(db: Db, itemId: string): Promise<boolean> {
  const item = await db
    .select({ stage: items.stage })
    .from(items)
    .where(and(eq(items.id, itemId), isNull(items.deletedAt)))
    .get();
  if (item?.stage !== "idea" || !(await db.$count(photos, livePhotos(itemId)))) return false;
  const inserted = await db
    .insert(tagReads)
    .values({ itemId, status: "reading", createdAt: new Date() })
    .onConflictDoNothing()
    .returning({ id: tagReads.itemId });
  return inserted.length > 0;
}

/**
 * An idea got a photo: starts its tag read and runs it after the response. Only a person's photo, or their sharing
 * token's (the capture scope alone), starts one, as with naming.
 */
export async function tagReadAfterPhoto(c: Context<AppEnv>, itemId: string): Promise<void> {
  const scopes = c.var.scopes;
  const sharingToken = scopes?.length === 1 && scopes[0] === "capture";
  if ((scopes && !sharingToken) || !tagReadsEnabled(c.env) || c.env.TAG_READS_ON_SAVE === "off") return;
  const started = await startTagRead(c.var.db, itemId).catch(() => false);
  if (!started) return;
  try {
    c.executionCtx.waitUntil(
      runTagRead(c.env, itemId, c.var.db).catch((error) => console.error("reading an idea for a tag failed", error)),
    );
  } catch {
    // No execution context: the cron's fallback does it.
  }
}

const finish = (db: Db, itemId: string, set: Partial<typeof tagReads.$inferInsert>) =>
  db
    .update(tagReads)
    .set({ claimedAt: null, ...set })
    .where(eq(tagReads.itemId, itemId));

/** The tags in use on live ideas and builds, most used first. */
async function tagsInUse(db: Db): Promise<string[]> {
  const rows = await db
    .select({ label: sql<string>`min(${itemTags.label})`, n: sql<number>`count(*)` })
    .from(itemTags)
    .innerJoin(items, and(eq(items.id, itemTags.itemId), isNull(items.deletedAt)))
    .groupBy(itemTags.key)
    .orderBy(desc(sql`count(*)`))
    .limit(60);
  return rows.map((row) => row.label);
}

/**
 * Takes the idea's tag read and does it. Safe to call from several places at once: only the one that wins the claim
 * goes on. Never throws. The offer is kept only if the idea doesn't have the tag and nobody dismissed it there.
 */
export async function runTagRead(
  env: Env,
  itemId: string,
  db: Db = getDb(env.DB),
  { settleMs = settleFor(env), timeoutMs = WAIT_UNTIL_TIMEOUT_MS } = {},
): Promise<void> {
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return;
  const claimed = Date.now();
  const [row] = await db
    .update(tagReads)
    .set({ claimedAt: new Date(claimed), tries: sql`${tagReads.tries} + 1` })
    .where(
      and(
        eq(tagReads.itemId, itemId),
        eq(tagReads.status, "reading"),
        or(isNull(tagReads.claimedAt), lt(tagReads.claimedAt, new Date(claimed - STALE_MS))),
      ),
    )
    .returning();
  if (!row) return;
  // The rest of the capture's photos come one by one: a moment for them.
  if (settleMs > 0) await new Promise((resolve) => setTimeout(resolve, settleMs));

  const item = await db
    .select()
    .from(items)
    .where(and(eq(items.id, itemId), isNull(items.deletedAt)))
    .get();
  if (!item) return void (await finish(db, itemId, { status: "failed", runOutcome: "gone" }));

  // An idea someone tagged already needs no suggestion: no call.
  if (await db.$count(itemTags, eq(itemTags.itemId, itemId))) {
    return void (await finish(db, itemId, { status: "none", runOutcome: "tagged" }));
  }
  const now = Date.now();
  // The cap counts the workspace's (Stockholm) day; an idea over it waits for the next day, read by the cron.
  const since = new Date(startOfZonedDay(isoDay(now)));
  if ((await db.$count(tagReads, gte(tagReads.ranAt, since))) >= TAG_READS_PER_DAY) {
    return void (await db
      .update(tagReads)
      .set({ claimedAt: null, tries: 0, runOutcome: "cap" })
      .where(eq(tagReads.itemId, itemId)));
  }

  const photoRows = await db
    .select()
    .from(photos)
    .where(livePhotos(itemId))
    .orderBy(asc(photos.position), asc(photos.createdAt))
    .limit(MAX_PHOTOS);
  const read: IdeaToTag["photos"] = [];
  for (const photo of photoRows) {
    const object = await env.PHOTOS.get(photoKey(photo.id, "large"));
    if (!object) continue;
    const contentType = (object.httpMetadata?.contentType ?? photo.contentType) as (typeof CONTENT_TYPES)[number];
    if (!CONTENT_TYPES.includes(contentType) || object.size > MAX_READ_BYTES) continue;
    if (photo.width > 8000 || photo.height > 8000) continue;
    read.push({ bytes: new Uint8Array(await object.arrayBuffer()), contentType });
  }
  // Nothing readable yet (a Shortcut's original waiting for a browser to resize it): the job steps aside, so the resized
  // photo starts it again.
  if (!read.length) return void (await db.delete(tagReads).where(eq(tagReads.itemId, itemId)));

  await db
    .update(tagReads)
    .set({ ranAt: new Date(now) })
    .where(eq(tagReads.itemId, itemId));
  const answer = await askClaudeForTag(
    apiKey,
    { photos: read, title: item.title, note: item.note, tags: await tagsInUse(db) },
    { baseURL: env.ANTHROPIC_BASE_URL?.trim() || undefined, timeoutMs },
  );
  const { outcome: runOutcome, ...detail } = answer.diagnosis;
  const record = { runOutcome, detail: JSON.stringify(detail) };
  if (!answer.ok) return void (await finish(db, itemId, { status: answer.none ? "none" : "failed", ...record }));

  const key = tagKey(answer.tag);
  const [has, offered] = await Promise.all([
    db
      .select({ key: itemTags.key })
      .from(itemTags)
      .where(and(eq(itemTags.itemId, itemId), eq(itemTags.key, key)))
      .get(),
    db
      .select({ key: tagOffers.key })
      .from(tagOffers)
      .where(and(eq(tagOffers.itemId, itemId), eq(tagOffers.key, key)))
      .get(),
  ]);
  // It has it already, or someone dismissed it there: nothing to offer, and the record says so.
  if (has || offered) {
    await finish(db, itemId, { status: "none", ...record, runOutcome: has ? "had_it" : "dismissed" });
    return;
  }
  await db.batch([
    db
      .insert(tagOffers)
      .values({ itemId, key, label: answer.tag, source: "claude", why: answer.why || null, createdAt: new Date() })
      .onConflictDoNothing(),
    recordChange(db, {
      entity: "item",
      id: itemId,
      itemId,
      action: "updated",
      actor: { kind: "person", id: item.createdBy },
    }),
    finish(db, itemId, { status: "offered", ...record }),
  ]);
}

/** The cron's fallback: tag reads nobody is working on any more are picked up. */
export async function resumeTagReads(env: Env, now = Date.now()): Promise<number> {
  if (!tagReadsEnabled(env)) return 0;
  const db = getDb(env.DB);
  const stale = new Date(now - STALE_MS);
  const waiting: TagReadRow[] = await db
    .select()
    .from(tagReads)
    .where(and(eq(tagReads.status, "reading"), or(isNull(tagReads.claimedAt), lt(tagReads.claimedAt, stale))))
    .limit(3);
  for (const row of waiting) {
    if (row.tries >= MAX_TRIES) await finish(db, row.itemId, { status: "failed", runOutcome: "timeout" });
    else await runTagRead(env, row.itemId, db, { settleMs: 0, timeoutMs: CRON_TIMEOUT_MS });
  }
  return waiting.length;
}

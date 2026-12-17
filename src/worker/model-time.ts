import { and, eq, inArray, isNull, like } from "drizzle-orm";
import { findLinks } from "../shared/links.ts";
import { modelSite } from "../shared/model-links.ts";
import { cleanModelUrl } from "../shared/model-mark.ts";
import { modelPrediction, type PageFacts } from "../shared/model-page.ts";
import type { Db } from "./db/index.ts";
import { getDb } from "./db/index.ts";
import { items, modelTimes } from "./db/schema.ts";
import { readModel } from "./draft/page.ts";

/** How many ideas one scheduled run (every 5 minutes) visits: the 80 of a first run fill in over about two hours. */
export const BACKFILL_PER_RUN = 3;
/** A read that failed for a reason that may pass (nothing answered, a challenge, a 5xx) is tried again after this… */
export const RETRY_AFTER_MS = 24 * 60 * 60 * 1000;
/** …up to this many times in all. */
export const MAX_TRIES = 3;

/** Reasons a retry can't change: the page says so. They stay until the idea's link changes. */
const SETTLED = new Set(["no_prediction", "not_found", "no_model", "not_html"]);

/**
 * The cleaned address of the first MakerWorld model the note links, anywhere in it (a drafted idea has its link below
 * the note Claude wrote), or null.
 */
export function makerWorldLink(note: string): string | null {
  for (const { url } of findLinks(note)) {
    const found = modelSite(cleanModelUrl(url));
    if (found?.site.id === "makerworld" && /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?models\/\d/i.test(found.url.pathname)) {
      return found.url.href;
    }
  }
  return null;
}

/** Keeps what a read of a MakerWorld model said of its print time (or why nothing), for an idea. Never throws. */
export async function keepModelTime(
  db: Db,
  itemId: string,
  link: string,
  read: { facts: PageFacts | null; via: "page" | "api" | null; reason: string | null },
  now = new Date(),
): Promise<void> {
  try {
    if (!read.facts && !read.reason) return;
    const prediction = read.facts ? modelPrediction(read.facts.times) : null;
    const reason = prediction ? null : read.facts ? "no_prediction" : read.reason;
    const values = {
      link,
      minutes: prediction?.minutes ?? null,
      differs: prediction?.from ?? false,
      reason,
      via: read.via,
      checkedAt: now,
    };
    const { checkedAt: _, ...more } = values;
    await db
      .insert(modelTimes)
      .values({ itemId, ...values, tries: 1 })
      .onConflictDoUpdate({
        target: modelTimes.itemId,
        // A failed read counts as another try for the same link; anything else starts afresh.
        set: { ...more, checkedAt: now, tries: reason && !prediction ? sqlTries(link) : 1 },
      });
  } catch (error) {
    console.error("model time not kept", error);
  }
}

import { sql } from "drizzle-orm";

const sqlTries = (link: string) => sql`CASE WHEN ${modelTimes.link} = ${link} THEN ${modelTimes.tries} + 1 ELSE 1 END`;

/**
 * The backfill (decision 0105): on each scheduled run, reads the print time of a few ideas whose note leads with a
 * MakerWorld model and has none kept yet, through the Worker's own fetch (link safety, caps and timeout included).
 * Nothing on a page's path ever calls it. Returns how many it visited.
 */
export async function backfillModelTimes(env: Env, limit = BACKFILL_PER_RUN, now = new Date()): Promise<number> {
  const db = getDb(env.DB);
  const candidates = await db
    .select({ id: items.id, note: items.note })
    .from(items)
    .where(and(eq(items.stage, "idea"), isNull(items.deletedAt), like(items.note, "%makerworld.com%")))
    .orderBy(items.createdAt);
  const linked = candidates.flatMap((row) => {
    const link = makerWorldLink(row.note);
    return link ? [{ id: row.id, link }] : [];
  });
  if (!linked.length) return 0;
  const kept = new Map<string, typeof modelTimes.$inferSelect>();
  for (let i = 0; i < linked.length; i += 90) {
    const rows = await db
      .select()
      .from(modelTimes)
      .where(
        inArray(
          modelTimes.itemId,
          linked.slice(i, i + 90).map((row) => row.id),
        ),
      );
    for (const row of rows) kept.set(row.itemId, row);
  }
  const due = linked.filter(({ id, link }) => {
    const row = kept.get(id);
    if (!row || row.link !== link) return true;
    if (row.minutes !== null || (row.reason && SETTLED.has(row.reason))) return false;
    return row.tries < MAX_TRIES && now.getTime() - row.checkedAt.getTime() >= RETRY_AFTER_MS;
  });
  let visited = 0;
  for (const { id, link } of due.slice(0, limit)) {
    const read = await readModel("makerworld", link, { apiFirst: true });
    await keepModelTime(db, id, link, read, now);
    visited++;
  }
  return visited;
}

/** The kept predictions of these ideas, only where the row was read for the link their note leads with now. */
export async function modelTimesOf(
  db: Db,
  rows: ReadonlyArray<{ id: string; stage: string; note: string }>,
): Promise<Map<string, { minutes: number; from: boolean }>> {
  const links = new Map<string, string>();
  for (const row of rows) {
    if (row.stage !== "idea" || !row.note.includes("makerworld")) continue;
    const link = makerWorldLink(row.note);
    if (link) links.set(row.id, link);
  }
  const found = new Map<string, { minutes: number; from: boolean }>();
  const ids = [...links.keys()];
  for (let i = 0; i < ids.length; i += 90) {
    const kept = await db
      .select()
      .from(modelTimes)
      .where(inArray(modelTimes.itemId, ids.slice(i, i + 90)));
    for (const row of kept) {
      if (row.minutes !== null && row.link === links.get(row.itemId)) {
        found.set(row.itemId, { minutes: row.minutes, from: row.differs });
      }
    }
  }
  return found;
}

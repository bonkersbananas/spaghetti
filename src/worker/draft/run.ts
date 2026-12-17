import { and, eq, gte, isNull, lt, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { DRAFTS_PER_DAY, type DraftFailure, type ItemDraft } from "../../shared/draft.ts";
import { isModelImageUrl, modelSite, pictureRequestUrl } from "../../shared/model-links.ts";
import { cleanModelUrl } from "../../shared/model-mark.ts";
import { printablesTitleFromLink } from "../../shared/model-page.ts";
import { afterChange, recordChange } from "../changes.ts";
import { type Db, getDb } from "../db/index.ts";
import { draftRuns, type ItemDraftRow, itemDrafts, items, linkPreviews, photos } from "../db/schema.ts";
import { fromUrl, readImage } from "../mcp/image.ts";
import { keepModelTime } from "../model-time.ts";
import { photoKey } from "../photos.ts";
import { NEUTRAL, photoIdFor } from "../routes/capture.ts";
import { type AskResult, askClaude, MAX_DRAFT_IMAGES, type RunDiagnosis } from "./claude.ts";
import { readModel } from "./page.ts";

/** A worker that has had a draft this long is taken to be gone (the browser closed, the Worker was recycled). */
export const STALE_MS = 4 * 60 * 1000;
/** A draft that was taken and lost this many times is given up on. */
const MAX_TRIES = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The feature exists only where the key is set: without it nothing about it shows. */
export const draftsEnabled = (env: Pick<Env, "ANTHROPIC_API_KEY">) => !!env.ANTHROPIC_API_KEY?.trim();

/** A note that holds nothing but links (a bare capture) has no words of a person's own to protect. */
const wordsOf = (note: string) => note.replace(/https?:\/\/\S+/g, "").trim();

export const toApiDraft = (row: ItemDraftRow | undefined | null): ItemDraft | null =>
  row
    ? {
        status: row.status,
        site: row.site,
        url: row.url,
        failure: row.failure,
        applied: row.applied,
        title: row.result?.title ?? null,
        note: row.result?.note ?? null,
        findings: row.result?.findings ?? null,
        draftedAt: row.draftedAt?.getTime() ?? null,
      }
    : null;

/**
 * Asks for a draft: makes (or resets, after a failure) the idea's draft row, so the idea shows "reading the page"
 * at once. Does not call Claude; `runDraft` does. Returns false when the link isn't a model page, or a draft is
 * already on its way or done.
 */
export async function startDraft(
  db: Db,
  itemId: string,
  url: string,
  actor: { id: string },
  /** The title that came with a share, which the draft may replace; a title a person typed is never passed here. */
  sharedTitle?: string | null,
): Promise<boolean> {
  // The page as it names the model, without ?from=search and the like.
  const found = modelSite(cleanModelUrl(url));
  if (!found) return false;
  const now = new Date();
  const existing = await db.select().from(itemDrafts).where(eq(itemDrafts.itemId, itemId)).get();
  if (existing && existing.status !== "failed") return false;
  await db.batch([
    db
      .insert(itemDrafts)
      .values({
        itemId,
        url: found.url.href,
        site: found.site.id,
        status: "reading",
        sharedTitle: sharedTitle?.trim() || null,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: itemDrafts.itemId,
        set: {
          url: found.url.href,
          site: found.site.id,
          status: "reading",
          // A retry keeps the shared title it started with.
          ...(sharedTitle?.trim() ? { sharedTitle: sharedTitle.trim() } : {}),
          failure: null,
          claimedAt: null,
          tries: 0,
          result: null,
          applied: [],
          createdAt: now,
          draftedAt: null,
        },
      }),
    recordChange(db, {
      entity: "item",
      id: itemId,
      itemId,
      action: "updated",
      actor: { kind: "person", id: actor.id },
    }),
  ]);
  return true;
}

async function fail(db: Db, row: ItemDraftRow, failure: DraftFailure, name: string | null = null) {
  // A name from the link's own words goes only on an idea that has no title (or still the shared one), in the
  // database too, so a person typing at the same moment wins.
  const owner = (await ownerOf(db, row.itemId)) ?? "";
  let applied: ItemDraft["applied"] = [];
  if (name) {
    const shared = row.sharedTitle?.trim() || null;
    await db
      .update(items)
      .set({ title: name, updatedAt: new Date() })
      .where(
        and(
          eq(items.id, row.itemId),
          isNull(items.deletedAt),
          or(isNull(items.title), sql`trim(${items.title}) = ''`, shared ? eq(items.title, shared) : undefined),
        ),
      );
    const after = await db.select({ title: items.title }).from(items).where(eq(items.id, row.itemId)).get();
    if (after?.title === name) applied = ["title"];
  }
  await db.batch([
    db
      .update(itemDrafts)
      .set({
        status: "failed",
        failure,
        claimedAt: null,
        applied,
        ...(applied.length
          ? {
              result: {
                title: name,
                note: null,
                photoIds: [],
                imageUrls: [],
                findings: { designer: null, license: null, material: null, plate: null, settings: null },
              },
            }
          : {}),
      })
      .where(eq(itemDrafts.itemId, row.itemId)),
    recordChange(db, {
      entity: "item",
      id: row.itemId,
      itemId: row.itemId,
      action: "updated",
      actor: { kind: "person", id: owner },
    }),
  ]);
}

const ownerOf = async (db: Db, itemId: string) =>
  (await db.select({ id: items.createdBy }).from(items).where(eq(items.id, itemId)).get())?.id;

/** What happened to the pictures a draft pointed at, for `draft_runs.detail` (no page content: counts and reasons). */
export interface PictureReport {
  found: number;
  stored: number;
  /** One short reason per picture that wasn't stored: its host and why. */
  refused: string[];
}

/** The pictures the page pointed at that come from the three sites' own image hosts, as stored photos. */
async function storePictures(
  db: Db,
  env: Env,
  itemId: string,
  urls: string[],
  owner: string,
): Promise<{ ids: string[]; report: PictureReport }> {
  // The e2e tests and screenshots serve pictures from their stand-in Anthropic server; nothing else is allowed.
  const standIn = env.ANTHROPIC_BASE_URL?.trim() ? new URL(env.ANTHROPIC_BASE_URL.trim()).origin : null;
  const allowed = (url: string) => isModelImageUrl(url) || (!!standIn && new URL(url).origin === standIn);
  const unique = [...new Set(urls)].filter((url) => URL.canParse(url));
  const report: PictureReport = { found: unique.length, stored: 0, refused: [] };
  const refuse = (url: string, why: string) => {
    if (report.refused.length < 8) report.refused.push(`${new URL(url).hostname}: ${why}`.slice(0, 120));
  };
  // More are tried than kept: one may be refused.
  const wanted = unique
    .filter((url) => (allowed(url) ? true : (refuse(url, "host not allowed"), false)))
    .slice(0, MAX_DRAFT_IMAGES * 2);
  const downloaded = await Promise.all(
    wanted.map(async (url) => {
      try {
        // A redirect off the image host would be a way past the allowlist: they aren't followed.
        const bytes = await fromUrl(pictureRequestUrl(url), "manual", !!standIn);
        try {
          return readImage(bytes);
        } catch {
          refuse(url, `not a JPEG or WebP (${bytes.length} bytes)`);
          return null;
        }
      } catch (error) {
        refuse(url, error instanceof Error ? error.message : "download failed");
        return null;
      }
    }),
  );
  const stored: string[] = [];
  const now = new Date();
  for (const image of downloaded) {
    if (!image || stored.length >= MAX_DRAFT_IMAGES) continue;
    const photoId = await photoIdFor(itemId, 100 + stored.length);
    const httpMetadata = { contentType: image.contentType };
    const customMetadata = { provisional: "1" };
    await Promise.all(
      (["large", "thumb"] as const).map((variant) =>
        env.PHOTOS.put(photoKey(photoId, variant), image.bytes, { httpMetadata, customMetadata }),
      ),
    );
    await db.batch([
      db
        .insert(photos)
        .values({
          id: photoId,
          itemId,
          position: stored.length,
          width: image.width,
          height: image.height,
          color: NEUTRAL,
          contentType: image.contentType,
          needsResize: true,
          createdBy: owner,
          createdAt: now,
        })
        // The same ids every time: drafting again after an Undo brings the soft-deleted pictures back.
        .onConflictDoUpdate({
          target: photos.id,
          set: {
            deletedAt: null,
            position: stored.length,
            width: image.width,
            height: image.height,
            color: NEUTRAL,
            contentType: image.contentType,
            needsResize: true,
            resizeClaimedAt: null,
          },
        }),
      recordChange(db, {
        entity: "photo",
        id: photoId,
        itemId,
        action: "created",
        actor: { kind: "person", id: owner },
      }),
    ]);
    stored.push(photoId);
  }
  report.stored = stored.length;
  return { ids: stored, report };
}

/**
 * Takes the idea's draft job and does it: reads the page with Claude, then fills what is empty. Safe to call from
 * several places at once (the browser that asked, a capture's waitUntil, the cron): only the one that wins the
 * claim goes on. It never throws and never overwrites a person's words.
 */
export async function runDraft(env: Env, itemId: string, db: Db = getDb(env.DB)): Promise<void> {
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return;
  const now = Date.now();
  const [row] = await db
    .update(itemDrafts)
    .set({ claimedAt: new Date(now), tries: sql`${itemDrafts.tries} + 1` })
    .where(
      and(
        eq(itemDrafts.itemId, itemId),
        eq(itemDrafts.status, "reading"),
        or(isNull(itemDrafts.claimedAt), lt(itemDrafts.claimedAt, new Date(now - STALE_MS))),
      ),
    )
    .returning();
  if (!row) return;

  // The day's cap is shared by both people (UTC days: it only has to be about right).
  const since = new Date(now - (now % DAY_MS));
  // Fetching pictures again isn't a call to Claude.
  const used = await db.$count(
    draftRuns,
    and(gte(draftRuns.at, since), sql`${draftRuns.outcome} IS NOT 'pictures' AND ${draftRuns.outcome} IS NOT 'closed'`),
  );
  if (used >= DRAFTS_PER_DAY) return fail(db, row, "cap");
  const runId = crypto.randomUUID();
  await db.insert(draftRuns).values({ id: runId, itemId, at: new Date(now) });

  const site = modelSite(row.url);
  let answer: AskResult;
  if (!site) {
    answer = { ok: false, failure: "unreadable", diagnosis: { outcome: "bad_link" } };
  } else {
    // The Worker reads the page itself (MakerWorld turns Anthropic's web fetch away, a Worker gets through);
    // Claude only writes the note and the suggestions from it. Web fetch is the fallback for a page the
    // Worker can't get or find anything in.
    const base = env.ANTHROPIC_BASE_URL?.trim();
    // With a stand-in Anthropic (e2e, screenshots) the page isn't fetched: the tests must not depend on the real sites.
    // MakerWorld's design API is asked when its page is behind a bot challenge (decision 0067), Printables' GraphQL
    // API before its page, which a Worker never gets (decision 0071).
    const read = base ? null : await readModel(site.site.id, row.url);
    const facts = read?.facts ?? null;
    // MakerWorld's own prediction of the print time is kept as data for the idea's card (decision 0105).
    if (read && site.site.id === "makerworld") await keepModelTime(db, itemId, row.url, read);
    let source: RunDiagnosis["source"] = read?.via === "api" ? "worker_api" : facts ? "worker_fetch" : "web_fetch";
    if (site.site.id === "printables" && !facts) {
      // Printables is closed to a Worker and to Claude's fetch (throttled, challenged, url_not_accessible: no web
      // fetch has read it since November 16), so Claude isn't asked. The Worker's own API try above is the whole
      // read; the day it answers, drafts work again by themselves (decision 0071).
      source = "worker_api";
      const missing = read?.apiReason === "not_found";
      // What a retry can't fix: a throttle, a challenge, a refusal. A stand-in has no reason, and is closed too.
      const closed =
        !read?.apiReason || read.apiReason === "challenge" || /^http_(401|403|429|451)$/.test(read.apiReason);
      answer = {
        ok: false,
        failure: missing ? "unreadable" : closed ? "closed" : "unreadable",
        diagnosis: { outcome: missing ? "not_found" : closed ? "closed" : "not_readable" },
      };
    } else if (facts) {
      answer = await askClaude(apiKey, row.url, site.site, base, facts);
    } else {
      answer = await askClaude(apiKey, row.url, site.site, base);
    }
    answer.diagnosis = {
      ...answer.diagnosis,
      source,
      pageStatus: read?.pageStatus ?? null,
      ...(read?.reason ? { unread: read.reason } : {}),
      ...(read?.apiReason ? { apiUnread: read.apiReason } : {}),
      ...(read?.pageReason === "no_model" ? { pageUnreadable: true } : {}),
    };
    if (answer.ok && facts) {
      // What the page (or the site's API) states plainly is the page's, not Claude's.
      answer.draft = {
        ...answer.draft,
        title: facts.title ?? answer.draft.title,
        designer: facts.designer ?? answer.draft.designer,
        license: facts.license ?? answer.draft.license,
        imageUrls: facts.imageUrls,
      };
    }
  }
  // Why it went the way it did stays on the run (read it with wrangler d1 execute; docs/deploy.md).
  const { outcome, ...detail } = answer.diagnosis;
  await db
    .update(draftRuns)
    .set({ outcome, detail: Object.keys(detail).length ? JSON.stringify(detail) : null })
    .where(eq(draftRuns.id, runId));
  if (!answer.ok) {
    // A Printables link names the idea by its own words when the page can't be read (never a not-found model).
    const named = site?.site.id === "printables" && answer.diagnosis.outcome !== "not_found";
    return fail(db, row, answer.failure, named ? printablesTitleFromLink(row.url) : null);
  }
  const draft = answer.draft;

  const item = await db
    .select()
    .from(items)
    .where(and(eq(items.id, itemId), isNull(items.deletedAt)))
    .get();
  if (!item) return;
  const title = draft.title?.trim() || null;
  const words = draft.note?.trim() || null;
  const owner = item.createdBy;
  const applied: ItemDraft["applied"] = [];
  const writes: BatchItem<"sqlite">[] = [];
  // Each write is conditional in the database too, so a person typing at the same moment still wins.
  // A title that came with the share (the page's own) isn't the person's: the draft's replaces it while it is
  // still exactly that. A title a person typed never is.
  const shared = row.sharedTitle?.trim() || null;
  const titleFree = !item.title?.trim() || (!!shared && item.title === shared);
  if (title && titleFree) {
    writes.push(
      db
        .update(items)
        .set({ title, updatedAt: new Date() })
        .where(
          and(
            eq(items.id, itemId),
            or(isNull(items.title), sql`trim(${items.title}) = ''`, shared ? eq(items.title, shared) : undefined),
          ),
        ),
    );
  }
  if (words && !wordsOf(item.note)) {
    const note = item.note.trim() ? `${words}\n\n${item.note.trim()}` : words;
    writes.push(
      db
        .update(items)
        .set({ note, updatedAt: new Date() })
        .where(and(eq(items.id, itemId), eq(items.note, item.note))),
    );
  }
  if (writes.length) await db.batch(writes as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  const after = await db.select().from(items).where(eq(items.id, itemId)).get();
  if (title && after?.title === title && titleFree) applied.push("title");
  if (words && after?.note.startsWith(words) && !wordsOf(item.note)) applied.push("note");

  // Pictures only for an idea that has none.
  let photoIds: string[] = [];
  const hasPhotos = !!(await db
    .select({ id: photos.id })
    .from(photos)
    .where(and(eq(photos.itemId, itemId), isNull(photos.deletedAt)))
    .get());
  if (!hasPhotos) {
    const stored = await storePictures(db, env, itemId, draft.imageUrls, owner);
    photoIds = stored.ids;
    // Say what happened to the pictures on the run, next to the rest of its diagnosis.
    await db
      .update(draftRuns)
      .set({ detail: JSON.stringify({ ...detail, pictures: stored.report }) })
      .where(eq(draftRuns.id, runId));
  }
  if (photoIds.length) applied.push("photos");

  // The note's link card then reads "Cable comb for the desk · makerworld.com" instead of the bare address.
  if (title && site) {
    const fetchedAt = new Date();
    await db
      .insert(linkPreviews)
      .values({ url: site.url.href, title, site: site.site.name, failed: false, fetchedAt })
      .onConflictDoUpdate({
        target: linkPreviews.url,
        set: { title, site: site.site.name, failed: false, fetchedAt },
      });
  }
  await db.batch([
    db
      .update(itemDrafts)
      .set({
        status: "drafted",
        failure: null,
        claimedAt: null,
        draftedAt: new Date(),
        applied,
        result: {
          title,
          note: words,
          photoIds,
          imageUrls: draft.imageUrls.slice(0, 20),
          findings: {
            designer: draft.designer?.trim() || null,
            license: draft.license?.trim() || null,
            material: draft.material?.trim() || null,
            plate: draft.plate?.trim() || null,
            settings: draft.settings?.trim() || null,
          },
        },
      })
      .where(eq(itemDrafts.itemId, itemId)),
    recordChange(db, { entity: "item", id: itemId, itemId, action: "updated", actor: { kind: "person", id: owner } }),
    db
      .update(items)
      .set({ updatedAt: new Date() })
      .where(and(eq(items.id, itemId), afterChange)),
  ]);
}

/**
 * Takes a draft back: the title and note it wrote (only while they still say what it wrote), its pictures, and the
 * draft itself. What a person has since changed is left alone. Returns false when there was no draft.
 */
export async function undoDraft(db: Db, itemId: string, actor: { id: string }): Promise<boolean> {
  const row = await db.select().from(itemDrafts).where(eq(itemDrafts.itemId, itemId)).get();
  if (!row) return false;
  const result = row.result;
  const now = new Date();
  const statements: BatchItem<"sqlite">[] = [];
  if (result?.title && row.applied.includes("title")) {
    statements.push(
      db
        .update(items)
        .set({ title: row.sharedTitle?.trim() || null, updatedAt: now })
        .where(and(eq(items.id, itemId), eq(items.title, result.title))),
    );
  }
  if (result?.note && row.applied.includes("note")) {
    const item = await db.select({ note: items.note }).from(items).where(eq(items.id, itemId)).get();
    if (item?.note.startsWith(result.note)) {
      statements.push(
        db
          .update(items)
          .set({ note: item.note.slice(result.note.length).trim(), updatedAt: now })
          .where(and(eq(items.id, itemId), eq(items.note, item.note))),
      );
    }
  }
  for (const photoId of result?.photoIds ?? []) {
    statements.push(
      db
        .update(photos)
        .set({ deletedAt: now })
        .where(and(eq(photos.id, photoId), isNull(photos.deletedAt))),
    );
  }
  await db.batch([
    db.delete(itemDrafts).where(eq(itemDrafts.itemId, itemId)),
    recordChange(db, {
      entity: "item",
      id: itemId,
      itemId,
      action: "updated",
      actor: { kind: "person", id: actor.id },
    }),
    ...statements,
  ]);
  return true;
}

/** The cron's fallback: drafts nobody is working on any more (a closed tab, a recycled Worker) are picked up. */
export async function resumeDrafts(env: Env, now = Date.now()): Promise<number> {
  if (!draftsEnabled(env)) return 0;
  const db = getDb(env.DB);
  await nameClosedPrintables(db);
  const stale = new Date(now - STALE_MS);
  const waiting = await db
    .select()
    .from(itemDrafts)
    .where(and(eq(itemDrafts.status, "reading"), or(isNull(itemDrafts.claimedAt), lt(itemDrafts.claimedAt, stale))))
    .limit(3);
  for (const row of waiting) {
    if (row.tries >= MAX_TRIES) await fail(db, row, "timeout");
    else await runDraft(env, row.itemId, db);
  }
  return waiting.length;
}

/**
 * "Get the pictures" on a drafted idea that has none (they were refused, or the draft came before they worked):
 * tries the page's pictures again and fills only an idea without photos. Returns how many were stored, or null
 * when there is nothing to do (no draft, or the idea already has pictures).
 */
export async function getPictures(env: Env, db: Db, itemId: string, actor: { id: string }): Promise<number | null> {
  const row = await db.select().from(itemDrafts).where(eq(itemDrafts.itemId, itemId)).get();
  const item = await db
    .select()
    .from(items)
    .where(and(eq(items.id, itemId), isNull(items.deletedAt)))
    .get();
  if (!row || row.status !== "drafted" || !item) return null;
  const hasPhotos = await db
    .select({ id: photos.id })
    .from(photos)
    .where(and(eq(photos.itemId, itemId), isNull(photos.deletedAt)))
    .get();
  if (hasPhotos) return null;

  const runId = crypto.randomUUID();
  await db.insert(draftRuns).values({ id: runId, itemId, at: new Date(), outcome: "pictures" });
  let urls = row.result?.imageUrls ?? [];
  let source: "saved" | "worker_fetch" | "worker_api" = "saved";
  let pageStatus: number | null | undefined;
  if (!urls.length) {
    const site = modelSite(row.url);
    const base = env.ANTHROPIC_BASE_URL?.trim();
    const read = site && !base ? await readModel(site.site.id, row.url) : null;
    pageStatus = read?.pageStatus ?? null;
    urls = read?.facts?.imageUrls ?? [];
    source = read?.via === "api" ? "worker_api" : "worker_fetch";
  }
  const stored = await storePictures(db, env, itemId, urls, item.createdBy);
  await db
    .update(draftRuns)
    .set({ detail: JSON.stringify({ source, pageStatus, pictures: stored.report }) })
    .where(eq(draftRuns.id, runId));
  if (stored.ids.length) {
    await db.batch([
      db
        .update(itemDrafts)
        .set({
          applied: sql`json_insert(${itemDrafts.applied}, '$[#]', 'photos')`,
          result: sql`json_set(${itemDrafts.result}, '$.photoIds', json(${JSON.stringify(stored.ids)}), '$.imageUrls', json(${JSON.stringify(urls.slice(0, 20))}))`,
        })
        .where(and(eq(itemDrafts.itemId, itemId), sql`${itemDrafts.applied} NOT LIKE '%photos%'`)),
      recordChange(db, {
        entity: "item",
        id: itemId,
        itemId,
        action: "updated",
        actor: { kind: "person", id: actor.id },
      }),
    ]);
  }
  return stored.ids.length;
}

/**
 * Printables ideas whose draft failed before ideas were named from their link (decision 0071): the Printables
 * drafts that failed as unreadable and whose idea still has no title get the link's name, and from then on read as
 * closed (no Try again). It asks nothing of Printables or Claude, and a model Printables says isn't there is left alone.
 */
export async function nameClosedPrintables(db: Db): Promise<number> {
  const rows = await db
    .select({ draft: itemDrafts })
    .from(itemDrafts)
    .innerJoin(items, eq(items.id, itemDrafts.itemId))
    .where(
      and(
        eq(itemDrafts.site, "printables"),
        eq(itemDrafts.status, "failed"),
        eq(itemDrafts.failure, "unreadable"),
        isNull(items.deletedAt),
        or(isNull(items.title), sql`trim(${items.title}) = ''`),
        // A model Printables says isn't there stays as it failed.
        sql`NOT EXISTS (SELECT 1 FROM draft_runs r WHERE r.item_id = ${itemDrafts.itemId} AND r.outcome = 'not_found')`,
      ),
    )
    .limit(20);
  let named = 0;
  for (const { draft } of rows) {
    // A link without a slug has no name to give; it reads as closed all the same, so it isn't picked again.
    const name = printablesTitleFromLink(draft.url);
    await fail(db, draft, "closed", name);
    if (name) named++;
  }
  return named;
}

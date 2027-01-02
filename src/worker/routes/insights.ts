import { and, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { InsightsResponse } from "../../shared/api.ts";
import { computeInsights, localClock } from "../../shared/insights.ts";
import { itemName } from "../../shared/item-name.ts";
import { attempts, items, photos, tags } from "../db/schema.ts";
import type { AppEnv } from "../env.ts";
import { apiError } from "../http.ts";
import { linkTitles } from "../link-titles.ts";

const query = z.object({
  year: z.coerce.number().int().min(2000).max(2200).optional(),
  /** The viewer's zone by name ("Europe/Stockholm"). One that isn't known is no error: `tz` is used instead. */
  zone: z.string().optional(),
  /** The viewer's zone in minutes behind UTC (`Date.getTimezoneOffset()`). */
  tz: z.coerce.number().int().min(-840).max(840).optional(),
});

/** The year so far, computed from attempts (nothing about it is stored). */
export const insightRoutes = new Hono<AppEnv>().get("/", async (c) => {
  const parsed = query.safeParse(c.req.query());
  if (!parsed.success) return apiError(c, 400, "invalid", "That year or time zone isn't one I know.");
  const clock = localClock(parsed.data.zone, parsed.data.tz);
  const year = parsed.data.year ?? clock(Date.now()).year;
  const { db } = c.var;

  const [rows, builds, pictures, custom] = await Promise.all([
    db
      .select({
        id: attempts.id,
        itemId: attempts.itemId,
        outcome: attempts.outcome,
        endedAt: attempts.endedAt,
        printedAt: attempts.printedAt,
        createdAt: attempts.createdAt,
        failureTags: attempts.failureTags,
        settings: attempts.settings,
      })
      .from(attempts)
      .innerJoin(items, eq(items.id, attempts.itemId))
      .where(and(isNull(attempts.deletedAt), isNull(items.deletedAt))),
    db
      .select({
        id: items.id,
        title: items.title,
        note: items.note,
        stage: items.stage,
        coverPhotoId: items.coverPhotoId,
      })
      .from(items)
      .where(isNull(items.deletedAt)),
    db
      .select({
        id: photos.id,
        itemId: photos.itemId,
        attemptId: photos.attemptId,
        fromPrinter: photos.fromPrinter,
        color: photos.color,
        createdAt: photos.createdAt,
      })
      .from(photos)
      .leftJoin(attempts, eq(attempts.id, photos.attemptId))
      // A deleted attempt's photos go with it, as everywhere (bestPhoto asks for it).
      .where(and(isNull(photos.deletedAt), isNull(attempts.deletedAt)))
      .orderBy(photos.position),
    db.select({ kind: tags.kind, slug: tags.slug, label: tags.label }).from(tags),
  ]);

  // Named as the rest of the app names them: an untitled build by its words or its link's page, never just blank.
  const linked = await linkTitles(db, builds);
  const insights = computeInsights(
    rows.map((row) => ({
      ...row,
      endedAt: row.endedAt?.getTime() ?? null,
      printedAt: row.printedAt.getTime(),
      createdAt: row.createdAt.getTime(),
    })),
    new Map(
      builds.map((build) => [
        build.id,
        { title: itemName({ ...build, linkTitle: linked.get(build.id) }).text, coverPhotoId: build.coverPhotoId },
      ]),
    ),
    pictures.map((photo) => ({ ...photo, createdAt: photo.createdAt.getTime() })),
    year,
    clock,
    custom.filter((tag) => tag.kind === "failure"),
  );
  return c.json<InsightsResponse>({ insights });
});

/** For the OpenAPI document (worker/openapi). */
export { query as insightsQuery };

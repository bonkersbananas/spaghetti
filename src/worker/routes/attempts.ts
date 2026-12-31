import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { type Context, Hono } from "hono";
import { z } from "zod";
import type { AttemptResponse, FinishAttemptResponse } from "../../shared/api.ts";
import {
  type AttemptSettings,
  byPrintTime,
  carryOver,
  mergeNote,
  NOZZLES,
  OUTCOMES,
  SETTING_KEYS,
  SUPPORT_TYPES,
  TAG_SLUG_MAX,
  unionTags,
} from "../../shared/attempts.ts";
import { clipText, MAX_KEPT_NOTE, noteFits } from "../../shared/item-words.ts";
import { type AttemptPart, MAX_PART_QUANTITY, MAX_PARTS, zeroCounts } from "../../shared/parts.ts";
import { endAfterSilence } from "../../shared/print-end.ts";
import { afterChange, itemOfAttempt, recordChange } from "../changes.ts";
import { coachAfterAnswer, coachesByAttempt } from "../coach/run.ts";
import type { Db } from "../db/index.ts";
import { type Attempt, attemptFiles, attempts, bridge, coachRuns, items, printJobs } from "../db/schema.ts";
import type { AppEnv } from "../env.ts";
import { apiError, toApiAttempts } from "../http.ts";
import { ideaHome } from "../idea-moves.ts";
import { readsByAttempt, toApiPhotoRead } from "../photo-read/run.ts";
import { fillPrinterAttempt, traysFor } from "../print-fill.ts";
import { matchAfterFiling, settlementFor } from "../print-match/run.ts";
import {
  fileThePrint,
  isBridgeAgent,
  mergedTarget,
  movedFrom,
  passQuestion,
  printNowIn,
  printViews,
  takeQuestionBack,
  unsettleByAnswer,
} from "../prints.ts";
import { stageDates } from "./items.ts";

const id = z.uuid();
const words = z.string().trim().max(120);
const between = (min: number, max: number) => z.number().min(min).max(max);
const temperature = between(0, 500);

const filament = z.object({
  type: words.optional(),
  brand: words.optional(),
  colorHex: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .transform((value) => value.toLowerCase())
    .optional(),
  colorName: words.optional(),
  profile: words.optional(),
  amsSlot: z.string().trim().max(16).optional(),
  spoolId: z.uuid().optional(),
  grams: between(0, 100_000).optional(),
});

/** Every field optional; unknown keys are dropped. */
export const settings = z.object({
  filaments: z.array(filament).max(32).optional(),
  bedType: words.optional(),
  nozzle: z.enum(NOZZLES).optional(),
  nozzleDiameter: between(0.1, 2).optional(),
  layerHeight: between(0.01, 2).optional(),
  infillDensity: between(0, 100).optional(),
  wallLoops: z.number().int().min(0).max(100).optional(),
  supportEnabled: z.boolean().optional(),
  supportType: z.enum(SUPPORT_TYPES).optional(),
  brim: z.boolean().optional(),
  processPreset: words.optional(),
  nozzleTemperature: temperature.optional(),
  bedTemperature: temperature.optional(),
  chamberTemperature: temperature.optional(),
  estimatedMinutes: between(0, 100_000).optional(),
  actualMinutes: between(0, 100_000).optional(),
  weightGrams: between(0, 100_000).optional(),
  failedAtPercent: between(0, 100).optional(),
  failedAtLayer: z.number().int().min(0).max(100_000).optional(),
  filamentDried: z.boolean().optional(),
}) satisfies z.ZodType<AttemptSettings>;

/** Tag slugs (built in or people's own), each once, in the order given. */
const slug = z
  .string()
  .max(TAG_SLUG_MAX)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
// More than 40 are cut to the first 40, never refused (an attempt refused from the outbox is lost).
const slugs = z.array(slug).transform((list) => [...new Set(list)].slice(0, 40));

/** What an attempt printed: a part and its good pieces, each part once. */
const attemptParts = z
  .array(z.object({ partId: id, count: z.number().int().min(0).max(MAX_PART_QUANTITY) }))
  .max(MAX_PARTS)
  .transform((list) => [...new Map(list.map((part) => [part.partId, part])).values()]) satisfies z.ZodType<
  AttemptPart[],
  unknown
>;

const outcome = z.enum(OUTCOMES).nullable();
const printedAt = z.number().int().positive();
/**
 * An attempt's note, as an idea's (shared/item-words.ts): a new one or a finish's (the capture sheet adds its words to
 * a print, from the outbox) is kept whole, up to MAX_KEPT_NOTE; a change may be up to MAX_NOTE or shrink a longer one.
 */
const note = z.string().transform((text) => clipText(text, MAX_KEPT_NOTE));

/** What the printer bridge says about a print it files (decision 0076). */
const printFacts = z.object({
  name: z.string().trim().max(300).nullable().optional(),
  gcodeFile: z.string().trim().max(300).nullable().optional(),
  plate: z.number().int().min(1).max(64).nullable().optional(),
  estimateMinutes: between(0, 100_000).nullable().optional(),
  fileId: z.uuid().nullable().optional(),
  trays: z.array(z.string().max(8)).max(16).nullable().optional(),
});

const createAttempt = z.object({
  id,
  outcome: outcome.optional(),
  printedAt: printedAt.optional(),
  note: note.optional(),
  failureTags: slugs.optional(),
  successNotes: slugs.optional(),
  settings: settings.optional(),
  parts: attemptParts.optional(),
  print: printFacts.optional(),
});

const updateAttempt = z.object({
  outcome: outcome.optional(),
  printedAt: printedAt.optional(),
  endedAt: z.number().int().positive().nullable().optional(),
  suggestedFailureTag: slug.nullable().optional(),
  note: note.optional(),
  failureTags: slugs.optional(),
  successNotes: slugs.optional(),
  settings: settings.optional(),
  parts: attemptParts.optional(),
  /** The printer bridge's: the trays that fed the print (from the first report while it ran; more as it changes tray). */
  trays: z.array(z.string().max(8)).max(16).optional(),
  /** Change some settings and leave the rest as the server has them (the sheet, which follows the other person's edits). */
  settingsMerge: z
    .object({ set: settings.optional(), unset: z.array(z.enum(SETTING_KEYS)).max(40).optional() })
    .optional(),
});

const finishAttempt = z.object({
  outcome: z.enum(OUTCOMES),
  finishedAt: z.number().int().positive().optional(),
  note: note.optional(),
  failureTags: slugs.optional(),
  successNotes: slugs.optional(),
  parts: attemptParts.optional(),
});

const notFound = "That attempt isn't here any more.";

const sameTags = (a: string[], b: string[]) => a.length === b.length && a.every((tag, index) => tag === b[index]);

/** An item's attempts that aren't deleted. */
function liveAttempts(db: Db, itemId: string) {
  return db
    .select()
    .from(attempts)
    .where(and(eq(attempts.itemId, itemId), isNull(attempts.deletedAt)));
}

/** The attempt as the API shows it, compared with the one printed before it, with its file. */
export async function loadAttempt(db: Db, attempt: Attempt) {
  const [siblingRows, file] = await Promise.all([
    liveAttempts(db, attempt.itemId),
    db
      .select()
      .from(attemptFiles)
      .where(and(eq(attemptFiles.attemptId, attempt.id), isNull(attemptFiles.deletedAt)))
      .get(),
  ]);
  const siblings = siblingRows.filter((row) => row.id !== attempt.id);
  const read = toApiPhotoRead((await readsByAttempt(db, [attempt.id])).get(attempt.id) ?? []);
  const all = toApiAttempts(
    [...siblings, attempt],
    new Map(file ? [[attempt.id, file]] : []),
    new Map(read ? [[attempt.id, read]] : []),
    await coachesByAttempt(db, [attempt.id]),
  );
  const found = all.find((row) => row.id === attempt.id);
  if (!found) throw new Error("The attempt went missing.");
  const view = (await printViews(db, [attempt])).get(attempt.id);
  return { ...found, fromPrinter: view?.fromPrinter ?? false, print: view?.print ?? null, moved: view?.moved ?? null };
}

/** An attempt that isn't deleted, of an item that isn't. */
function findLive(db: Db, attemptId: string) {
  return db
    .select({ attempt: attempts })
    .from(attempts)
    .innerJoin(items, eq(items.id, attempts.itemId))
    .where(and(eq(attempts.id, attemptId), isNull(attempts.deletedAt), isNull(items.deletedAt)))
    .get();
}

/** Never later than now: an attempt logged offline keeps its time, but not one from the future. */
const notFuture = (time: number, now: Date) => new Date(Math.min(time, now.getTime()));

/**
 * POST /api/items/:id/attempts: logs a print attempt. The client picks the
 * id, so a retry gets the same attempt back. Logging one on an idea makes it
 * a build.
 */
export const itemAttemptRoutes = new Hono<AppEnv>().post("/:id/attempts", async (c) => {
  const parsed = createAttempt.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return apiError(c, 400, "invalid", "That attempt couldn't be read.");
  const body = parsed.data;
  const itemId = c.req.param("id");
  const db = c.var.db;

  const existing = await db
    .select({ attempt: attempts, buildDeletedAt: items.deletedAt })
    .from(attempts)
    .innerJoin(items, eq(items.id, attempts.itemId))
    .where(eq(attempts.id, body.id))
    .get()
    .then((row) => (row ? { ...row.attempt, buildDeleted: row.buildDeletedAt !== null } : undefined));
  if (existing) {
    // A retry after the print went into the build it matched, or someone moved it since (its first send landed, its
    // answer was lost, and the other phone moved it meanwhile): the same attempt, where it is now (decision 0076). Its
    // finish, file and photos, queued behind it, go there too.
    const home = existing.itemId === itemId ? null : await printNowIn(db, itemId, c.var.via);
    if (
      existing.itemId !== itemId &&
      home?.attemptId !== existing.id &&
      (await mergedTarget(db, itemId)) !== existing.itemId &&
      (await ideaHome(db, itemId)) !== existing.itemId &&
      !(await movedFrom(db, existing.id, itemId))
    ) {
      return apiError(c, 409, "conflict", "That attempt belongs to something else.");
    }
    // The printer's own calibration run was filed out of sight on purpose: the bridge's retry gets its answer.
    const calibration = await db
      .select({ attemptId: printJobs.attemptId })
      .from(printJobs)
      .where(and(eq(printJobs.attemptId, existing.id), eq(printJobs.placed, "calibration")))
      .get();
    if (calibration) return c.json<AttemptResponse>({ attempt: await loadAttempt(db, existing) }, 201);
    // Deleting a build soft-deletes only its row: an attempt of a deleted build is gone with it (as findLive says).
    if (existing.deletedAt || existing.buildDeleted) return apiError(c, 409, "deleted", "That attempt was deleted.");
    return c.json<AttemptResponse>({ attempt: await loadAttempt(db, existing) }, 201);
  }

  const liveItem = (id: string) =>
    db
      .select()
      .from(items)
      .where(and(eq(items.id, id), isNull(items.deletedAt)))
      .get();
  // An idea moved into a build (Tidy up later) while its print waited to be sent: the print is logged in that build.
  const home = (await liveItem(itemId)) ? null : await ideaHome(db, itemId);
  const item = await liveItem(home ?? itemId);
  if (!item) return apiError(c, 404, "not_found", "That isn't here any more.");

  const now = new Date();
  const printed = notFuture(body.printedAt ?? now.getTime(), now);
  // The printer bridge filing a print in the build it just made: it may belong to another one (decision 0076).
  const filing = await fileThePrint(db, c.var.via, item, body.print, printed.getTime(), now);
  const target = filing?.target ?? item;
  let attemptSettings = body.settings;
  // A print from the printer starts empty: what it lacks is filled once it is in, file first, then the last attempt.
  if (!attemptSettings && filing) attemptSettings = {};
  if (!attemptSettings) {
    // "Same as last time": start from the attempt printed just before this one.
    const before = byPrintTime(
      (await liveAttempts(db, target.id))
        .filter((row) => row.printedAt <= printed)
        .map((row) => ({ row, id: row.id, printedAt: row.printedAt.getTime(), createdAt: row.createdAt.getTime() })),
    ).at(-1);
    attemptSettings = carryOver(before?.row.settings);
  }
  const outcomeValue = body.outcome ?? null;

  const [[inserted]] = await db.batch([
    db
      .insert(attempts)
      .values({
        id: body.id,
        itemId: target.id,
        outcome: outcomeValue,
        printedAt: printed,
        finishedAt: outcomeValue ? now : null,
        finishedBy: outcomeValue ? c.var.user.id : null,
        createdVia: c.var.via,
        finishedVia: outcomeValue ? c.var.via : null,
        note: body.note ?? "",
        failureTags: body.failureTags ?? [],
        successNotes: body.successNotes ?? [],
        settings: attemptSettings,
        // A spaghetti counts none unless counts are given.
        parts: body.parts ?? [],
        createdBy: c.var.user.id,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning(),
    recordChange(db, { entity: "attempt", id: body.id, itemId: target.id, action: "created", actor: c.var.actor }),
    // Logging an attempt on an idea makes it a build: only if this request's insert landed.
    db
      .update(items)
      .set({
        ...(target.stage === "idea" ? { ...stageDates(target, "building", now), upNext: null } : {}),
        updatedAt: now,
      })
      .where(and(eq(items.id, target.id), afterChange)),
    ...(filing?.statements(body.id, c.var.actor) ?? []),
  ]);
  // A retry that raced the first request finds its attempt there.
  // A print the batch put back in its own build (the build it was to join changed meanwhile) reads as it now is.
  const attempt =
    (filing && !filing.calibration ? undefined : inserted) ??
    (await db.select().from(attempts).where(eq(attempts.id, body.id)).get());
  if (!attempt || (attempt.itemId !== target.id && attempt.itemId !== item.id)) {
    return apiError(c, 409, "conflict", "That attempt belongs to something else.");
  }
  if (filing && body.settings && Object.keys(carryOver(body.settings)).length) {
    await db.update(printJobs).set({ ownSettings: true }).where(eq(printJobs.attemptId, attempt.id));
  }
  // A print from the printer, placed in a build: what it lacks comes from the file or the build's last attempt.
  const filled = filing && !filing.calibration ? await fillPrinterAttempt(db, attempt.id, c.var.actor) : false;
  const placed = filled
    ? ((await db.select().from(attempts).where(eq(attempts.id, attempt.id)).get()) ?? attempt)
    : attempt;
  // Logged already as Partly or Spaghetti: Claude thinks about the next try.
  await coachAfterAnswer(c, placed);
  // A print the matcher couldn't place: Claude's second opinion, after the response (decision 0080).
  if (filing?.unsure && inserted) matchAfterFiling(c, attempt.id);
  return c.json<AttemptResponse>({ attempt: await loadAttempt(db, placed) }, 201);
});

/**
 * Minutes the app filled in itself: answering a print it still showed as printing, the sheet saves the time since it
 * started. Those end just when the answer was given, and the printer's say replaces them.
 */
function isSheetsGuess({ finishedAt, printedAt, settings }: Attempt): boolean {
  if (!finishedAt || settings.actualMinutes === undefined) return false;
  return Math.abs(finishedAt.getTime() - printedAt.getTime() - settings.actualMinutes * 60_000) <= 2 * 60_000;
}

/**
 * What the printer bridge says about a print's end, made honest (decision 0111). A second word on an end that is
 * already there changes neither it nor the length, and minutes that are there are never written over. A print the
 * printer finished, told of after a silence, ended when the printer last expected it to; one it says failed or was
 * cancelled could have stopped at any time, so its words stand.
 */
async function honestEnd(
  c: Context<AppEnv>,
  current: Attempt,
  body: z.infer<typeof updateAttempt>,
): Promise<z.infer<typeof updateAttempt>> {
  const said = body.endedAt;
  if (!said || !c.var.via || !(await isBridgeAgent(c.var.db, c.var.via))) return body;
  const { actualMinutes, ...set } = body.settingsMerge?.set ?? {};
  const merge = { ...body.settingsMerge, set };
  if (current.endedAt) return { ...body, endedAt: undefined, settingsMerge: merge };
  const theirs = current.settings.actualMinutes !== undefined && !isSheetsGuess(current);
  const status = await c.var.db.select({ status: bridge.status }).from(bridge).get();
  const ended = body.suggestedFailureTag === null ? endAfterSilence(status?.status.lastPrint, current.id, said) : null;
  const minutes =
    actualMinutes === undefined || ended === null
      ? actualMinutes
      : Math.max(1, Math.round(actualMinutes - (said - ended) / 60_000));
  return {
    ...body,
    endedAt: ended ?? said,
    settingsMerge: { ...merge, set: { ...set, ...(theirs ? {} : { actualMinutes: minutes }) } },
  };
}

/** /api/attempts/:id: change, delete (soft) and restore an attempt. */
export const attemptRoutes = new Hono<AppEnv>()
  .patch("/:id", async (c) => {
    const parsed = updateAttempt.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return apiError(c, 400, "invalid", "That change couldn't be read.");
    const db = c.var.db;
    const found = await findLive(db, c.req.param("id"));
    if (!found) return apiError(c, 404, "not_found", notFound);
    const current = found.attempt;
    if (parsed.data.note !== undefined && !noteFits(parsed.data.note, current.note)) {
      return apiError(c, 400, "too_long", "That note is too long.");
    }
    // The printer bridge telling of an end it may have heard of late (decision 0111).
    const body = await honestEnd(c, current, parsed.data);
    const {
      printedAt: printedTime,
      endedAt: endedTime,
      outcome: nextOutcome,
      settingsMerge,
      parts: nextParts,
      trays: nextTrays,
      ...changes
    } = body;
    // Counts the person sent stand; a print that comes out as spaghetti counts none unless they say otherwise.
    const partsValue =
      nextParts ?? (nextOutcome === "failed" && current.outcome !== "failed" ? zeroCounts(current.parts) : undefined);
    // A merge applies to the settings as they are now (or to the whole replacement sent with it).
    const mergedSettings = settingsMerge
      ? Object.fromEntries(
          Object.entries({ ...(changes.settings ?? current.settings), ...settingsMerge.set }).filter(
            ([key]) => !(settingsMerge.unset as string[] | undefined)?.includes(key),
          ),
        )
      : undefined;
    const now = new Date();
    let finishedAt = current.finishedAt;
    let finishedBy = current.finishedBy;
    let finishedVia = current.finishedVia;
    if (nextOutcome === null) {
      finishedAt = null;
      finishedBy = null;
      finishedVia = null;
    } else if (nextOutcome && !current.outcome) {
      finishedAt = now;
      finishedBy = c.var.user.id;
      finishedVia = c.var.via;
    } else if (nextOutcome) finishedAt ??= now;

    // A person saying how it went answers "Which build is this?" too: it stays where it is (decision 0104).
    const settles = !!nextOutcome && !current.outcome && !c.var.via;
    const settlement = settles ? await settlementFor(db, current, c.var.user.id, now) : null;
    const [[attempt]] = await db.batch([
      db
        .update(attempts)
        .set({
          ...changes,
          ...(mergedSettings ? { settings: mergedSettings } : {}),
          ...(partsValue ? { parts: partsValue } : {}),
          ...(nextOutcome !== undefined ? { outcome: nextOutcome } : {}),
          ...(printedTime !== undefined ? { printedAt: notFuture(printedTime, now) } : {}),
          ...(endedTime !== undefined ? { endedAt: endedTime === null ? null : notFuture(endedTime, now) } : {}),
          finishedAt,
          finishedBy,
          finishedVia,
          updatedAt: now,
        })
        .where(and(eq(attempts.id, current.id), isNull(attempts.deletedAt)))
        .returning(),
      recordChange(db, {
        entity: "attempt",
        id: current.id,
        itemId: current.itemId,
        action: "updated",
        actor: c.var.actor,
      }),
      db
        .update(items)
        .set({ updatedAt: now })
        .where(and(eq(items.id, current.itemId), afterChange)),
      ...(settlement ? [settlement.statement] : []),
      // Withdrawing the answer (clearing the outcome) undoes the settle that answer made, and only that one.
      ...(nextOutcome === null && current.outcome ? [unsettleByAnswer(db, current.id, current.itemId)] : []),
    ]);
    if (!attempt) return apiError(c, 404, "not_found", notFound);
    // The printer bridge saying which trays fed the print: the app keeps their spools with it and fills the attempt.
    let shown = attempt;
    if (nextTrays && c.var.via && (await isBridgeAgent(db, c.var.via))) {
      const kept = await db
        .update(printJobs)
        .set({ trays: await traysFor(db, nextTrays) })
        .where(eq(printJobs.attemptId, attempt.id))
        .returning({ id: printJobs.attemptId });
      if (kept.length && (await fillPrinterAttempt(db, attempt.id, c.var.actor))) {
        shown = (await db.select().from(attempts).where(eq(attempts.id, attempt.id)).get()) ?? attempt;
      }
    }
    // A new answer of Partly or Spaghetti (not an edit of an old one): Claude thinks about the next try.
    if (nextOutcome && nextOutcome !== current.outcome) await coachAfterAnswer(c, attempt);
    return c.json<AttemptResponse>({ attempt: await loadAttempt(db, shown) });
  })

  /**
   * A print finished on a device without signal, sent when it is back. It only
   * fills what was empty: a print still printing is finished; one someone else
   * finished keeps their outcome and gets this note added. Repeating it changes nothing.
   */
  .post("/:id/finish", async (c) => {
    const parsed = finishAttempt.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return apiError(c, 400, "invalid", "That finish couldn't be read.");
    const body = parsed.data;
    const db = c.var.db;
    const found = await findLive(db, c.req.param("id"));
    if (!found) return apiError(c, 404, "not_found", notFound);
    const now = new Date();
    let current = found.attempt;
    // The write only goes through if the attempt is still as it was read (its outcome, note and tags): if another
    // device's finish or edit landed in between, read again and decide again, so no one's outcome is replaced.
    for (let tries = 0; tries < 4; tries++) {
      const note = mergeNote(current.note, body.note ?? "");
      const finishing = current.outcome === null;
      // The same outcome again (a retry, or the same answer) counts as finished: nothing new to say.
      const finished = finishing || current.outcome === body.outcome;
      const tags =
        finished && body.outcome
          ? {
              failureTags:
                body.outcome === "success"
                  ? current.failureTags
                  : unionTags(current.failureTags, body.failureTags ?? []),
              successNotes:
                body.outcome === "failed"
                  ? current.successNotes
                  : unionTags(current.successNotes, body.successNotes ?? []),
            }
          : {};
      // Only a write that changed something is a change (a repeated finish says nothing new).
      const modified =
        finishing ||
        note !== current.note ||
        (tags.failureTags !== undefined && !sameTags(tags.failureTags, current.failureTags)) ||
        (tags.successNotes !== undefined && !sameTags(tags.successNotes, current.successNotes));
      const write = db
        .update(attempts)
        .set({
          note,
          ...tags,
          ...(finishing
            ? {
                outcome: body.outcome,
                finishedAt: new Date(
                  Math.min(Math.max(body.finishedAt ?? now.getTime(), current.printedAt.getTime()), now.getTime()),
                ),
                finishedBy: c.var.user.id,
                finishedVia: c.var.via,
                parts: body.parts ?? (body.outcome === "failed" ? zeroCounts(current.parts) : current.parts),
              }
            : {}),
          updatedAt: note !== current.note || finishing ? now : current.updatedAt,
        })
        .where(
          and(
            eq(attempts.id, current.id),
            isNull(attempts.deletedAt),
            eq(attempts.note, current.note),
            eq(attempts.failureTags, current.failureTags),
            eq(attempts.successNotes, current.successNotes),
            current.outcome === null ? isNull(attempts.outcome) : eq(attempts.outcome, current.outcome),
          ),
        )
        .returning();
      const statements: BatchItem<"sqlite">[] = [write];
      if (modified) {
        statements.push(
          recordChange(db, {
            entity: "attempt",
            id: current.id,
            itemId: current.itemId,
            action: "updated",
            actor: c.var.actor,
          }),
          db
            .update(items)
            .set({ updatedAt: now })
            .where(and(eq(items.id, current.itemId), afterChange)),
        );
      }
      // A person's answer settles "Which build is this?" too (decision 0104).
      if (finishing && !c.var.via) {
        const settlement = await settlementFor(db, current, c.var.user.id, now);
        if (settlement) statements.push(settlement.statement);
      }
      const [attempt] = (await db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]))[0] as Attempt[];
      if (attempt) {
        if (finishing) await coachAfterAnswer(c, attempt);
        return c.json<FinishAttemptResponse>({ attempt: await loadAttempt(db, attempt), finished });
      }
      const again = await findLive(db, current.id);
      if (!again) return apiError(c, 404, "not_found", notFound);
      current = again.attempt;
    }
    return apiError(c, 409, "conflict", "That attempt keeps changing. Try again in a moment.");
  })

  /**
   * Dismisses one of Claude's suggestions for the next try, or takes it back (the undo): stays dismissed for both
   * people. People only: no scope lists this route.
   */
  .put("/:id/coach/:suggestionId", async (c) => {
    const parsed = z.object({ dismissed: z.boolean() }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return apiError(c, 400, "invalid", "That couldn't be read.");
    const db = c.var.db;
    const found = await findLive(db, c.req.param("id"));
    if (!found) return apiError(c, 404, "not_found", notFound);
    const run = (await coachesByAttempt(db, [found.attempt.id])).get(found.attempt.id);
    const suggestionId = c.req.param("suggestionId");
    if (!run || !run.suggestions.some((item) => item.id === suggestionId)) {
      return apiError(c, 404, "not_found", "That suggestion isn't here any more.");
    }
    const without = run.dismissed.filter((id) => id !== suggestionId);
    const next = parsed.data.dismissed ? [...without, suggestionId] : without;
    if (next.length !== run.dismissed.length) {
      await db.batch([
        db.update(coachRuns).set({ dismissed: next }).where(eq(coachRuns.attemptId, run.attemptId)),
        recordChange(db, {
          entity: "attempt",
          id: run.attemptId,
          itemId: run.itemId,
          action: "updated",
          actor: c.var.actor,
        }),
      ]);
    }
    return c.json<AttemptResponse>({ attempt: await loadAttempt(db, found.attempt) });
  })

  /** Hides the attempt and its photos at once; restore is the undo. */
  .delete("/:id", async (c) => {
    const now = new Date();
    const attemptId = c.req.param("id");
    const db = c.var.db;
    const [[result]] = await db.batch([
      db
        .update(attempts)
        .set({ deletedAt: now })
        .where(and(eq(attempts.id, attemptId), isNull(attempts.deletedAt)))
        .returning({ itemId: attempts.itemId }),
      recordChange(db, {
        entity: "attempt",
        id: attemptId,
        itemId: itemOfAttempt(attemptId),
        action: "deleted",
        actor: c.var.actor,
      }),
      db
        .update(items)
        .set({ updatedAt: now })
        .where(and(sql`${items.id} = ${itemOfAttempt(attemptId)}`, afterChange)),
      // The printer's build asks one question for all its identical prints: if this print held it (asked: a question a
      // person answered unsure does not come back), the oldest reprint that joined takes it (decision 0107), and the
      // restore gives it back.
      passQuestion(
        db,
        sql`${itemOfAttempt(attemptId)}`,
        sql`EXISTS (SELECT 1 FROM print_jobs WHERE attempt_id = ${attemptId} AND asking = 1 AND item_id = ${itemOfAttempt(attemptId)})`,
      ),
    ]);
    if (!result) return apiError(c, 404, "not_found", notFound);
    return c.body(null, 204);
  })

  .post("/:id/restore", async (c) => {
    const db = c.var.db;
    const attemptId = c.req.param("id");
    const [[restored]] = await db.batch([
      db
        .update(attempts)
        .set({ deletedAt: null })
        .where(and(eq(attempts.id, attemptId), isNotNull(attempts.deletedAt)))
        .returning(),
      recordChange(db, {
        entity: "attempt",
        id: attemptId,
        itemId: itemOfAttempt(attemptId),
        action: "restored",
        actor: c.var.actor,
      }),
      db
        .update(items)
        .set({ updatedAt: new Date() })
        .where(and(sql`${items.id} = ${itemOfAttempt(attemptId)}`, afterChange)),
      takeQuestionBack(db, sql`${itemOfAttempt(attemptId)}`, attemptId),
    ]);
    const attempt = restored ?? (await db.select().from(attempts).where(eq(attempts.id, attemptId)).get());
    if (!attempt) return apiError(c, 404, "not_found", "That attempt is gone for good.");
    return c.json<AttemptResponse>({ attempt: await loadAttempt(db, attempt) });
  });

/** For the OpenAPI document (worker/openapi). */
export { createAttempt, finishAttempt, updateAttempt };

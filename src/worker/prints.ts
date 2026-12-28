/**
 * Prints the printer bridge files, and where they belong (decision 0076): the candidates the matcher weighs (ideas
 * and builds in progress, their files, what was downloaded or opened in Bambu Studio), the printer's own build that
 * the bridge makes for a print, and what the attempt says about it on the way out (`print`, `moved`).
 */

import type { AnyColumn } from "drizzle-orm";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, or, type SQL, sql } from "drizzle-orm";
import type { AttemptMoved, AttemptPrint } from "../shared/api.ts";
import { byPrintTime } from "../shared/attempts.ts";
import { isAutoCalibration } from "../shared/calibration.ts";
import type { ChangeActor } from "../shared/changes.ts";
import {
  bridgeTitle,
  type CandidateFile,
  type CandidatePrint,
  type MatchCandidate,
  type PrintFacts,
  placePrint,
  readableTitle,
  type ScoredCandidate,
  SUGGEST_SCORE,
  scorePrint,
} from "../shared/print-match.ts";
import { recordChange } from "./changes.ts";
import type { Db } from "./db/index.ts";
import {
  type Attempt,
  agents,
  attemptFiles,
  attemptMoves,
  attempts,
  bridge,
  fileDownloads,
  type Item,
  itemFiles,
  items,
  photos,
  printJobs,
} from "./db/schema.ts";
import { traysFor } from "./print-fill.ts";

const MINUTE = 60_000;
/** A printer's build is fresh, and its print may still go elsewhere, for this long after the bridge made it. */
const FRESH_FOR_MS = 30 * MINUTE;
/** Downloads older than this before a print say nothing about it. */
const SENDS_WITHIN_MS = 24 * 60 * MINUTE;
/** A print a person put in a build leads the next print of a run for this long (the matcher's window, with a margin). */
const PLACED_WITHIN_MS = 7 * 60 * MINUTE;
/** How long downloads are kept: the daily cron forgets older ones. */
export const DOWNLOADS_KEPT_MS = 30 * 24 * 60 * MINUTE;

const chunks = <T>(list: T[], size = 90): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** The printer bridge's agents (`agents.printer`): what they recorded is the printer's, not their owner's. */
export async function printerAgents(db: Db): Promise<Set<string>> {
  const rows = await db.select({ id: agents.id }).from(agents).where(eq(agents.printer, true));
  return new Set(rows.map((row) => row.id));
}

/** SQL: whether the agent in `column` is the printer's. */
export const printerViaSql = (column: string) => `${column} IN (SELECT id FROM agents WHERE printer = 1)`;

/**
 * SQL: the person the attempt row `a` is credited to (shared/attempts.ts `creditedTo`): who logged it, or for a print
 * from the printer whoever a person said started it, else NULL.
 */
export const creditedSql = (a: string) =>
  `COALESCE(${a}.started_by, CASE WHEN ${printerViaSql(`${a}.created_via`)} THEN NULL ELSE ${a}.created_by END)`;

/** SQL: the person the item row `i` is credited to: who captured it, and nobody for a build the printer made. */
export const itemCreditedSql = (i: string) =>
  `CASE WHEN ${printerViaSql(`${i}.created_via`)} THEN NULL ELSE ${i}.created_by END`;

/** Whether this agent is the printer bridge's (the one whose token last said the bridge was there). */
export async function isBridgeAgent(db: Db, via: string): Promise<boolean> {
  const row = await db.select({ id: bridge.id }).from(bridge).where(eq(bridge.agentId, via)).get();
  return !!row;
}

/**
 * A build the bridge made a moment ago for the print it is filing, with nothing in it yet: the print may belong to
 * another build, and this one can go.
 */
export async function isFreshPrinterBuild(db: Db, item: Item, via: string, now: number): Promise<boolean> {
  if (item.createdVia !== via || item.stage !== "building" || item.note.trim()) return false;
  if (now - item.createdAt.getTime() > FRESH_FOR_MS) return false;
  const [attempt, photo, file] = await Promise.all([
    db
      .select({ id: attempts.id })
      .from(attempts)
      .where(and(eq(attempts.itemId, item.id), isNull(attempts.deletedAt)))
      .get(),
    db
      .select({ id: photos.id })
      .from(photos)
      .where(and(eq(photos.itemId, item.id), isNull(photos.deletedAt)))
      .get(),
    db
      .select({ id: itemFiles.id })
      .from(itemFiles)
      .where(and(eq(itemFiles.itemId, item.id), isNull(itemFiles.deletedAt)))
      .get(),
  ]);
  return !attempt && !photo && !file;
}

/** The estimate a file's reading gave, in minutes. */
const estimateOf = (prefill: { estimatedMinutes?: number } | null | undefined) => prefill?.estimatedMinutes ?? null;

/**
 * Every idea and build in progress (but those in `exclude`) as the matcher sees it: its files, kept with it and
 * printed in its attempts, how many attempts it has, and what of it was downloaded in the day before `at`.
 */
export async function loadCandidates(
  db: Db,
  exclude: readonly string[],
  at: number,
  /**
   * How late a person's placement of another print counts for the run. The bridge filing a print passes none: only what
   * was placed before it began. Asking again later (suggestions, Claude) passes now: the prints of a run answered in
   * one go afterwards are a run too.
   */
  placedUntil = at + MINUTE,
): Promise<MatchCandidate[]> {
  // An archived idea is put away (decision 0094): a print is never filed into it on its own, nor offered for it.
  const open = and(isNull(items.deletedAt), isNull(items.archivedAt), inArray(items.stage, ["idea", "building"]));
  const [rows, kept, printed, sends, moved, answered] = await Promise.all([
    db
      .select({
        id: items.id,
        title: items.title,
        stage: items.stage,
        startedAt: items.startedAt,
        createdAt: items.createdAt,
      })
      .from(items)
      .where(open),
    db
      .select({
        id: itemFiles.id,
        itemId: itemFiles.itemId,
        name: itemFiles.name,
        prefill: itemFiles.prefill,
        createdAt: itemFiles.createdAt,
        createdVia: itemFiles.createdVia,
      })
      .from(itemFiles)
      .innerJoin(items, eq(items.id, itemFiles.itemId))
      .where(and(open, isNull(itemFiles.deletedAt)))
      .orderBy(desc(itemFiles.createdAt)),
    db
      .select({
        id: attempts.id,
        itemId: attempts.itemId,
        printedAt: attempts.printedAt,
        createdAt: attempts.createdAt,
        fileId: attemptFiles.id,
        fileName: attemptFiles.name,
        prefill: attemptFiles.prefill,
        jobName: printJobs.name,
        jobAsking: sql<boolean>`(${printJobs.asking} OR ${printJobs.answeredUnsure})`.mapWith(Boolean),
        jobItemId: printJobs.itemId,
        jobOwnItemId: printJobs.ownItemId,
      })
      .from(attempts)
      .innerJoin(items, eq(items.id, attempts.itemId))
      .leftJoin(attemptFiles, and(eq(attemptFiles.attemptId, attempts.id), isNull(attemptFiles.deletedAt)))
      .leftJoin(printJobs, eq(printJobs.attemptId, attempts.id))
      .where(and(open, isNull(attempts.deletedAt))),
    db
      .select({
        fileId: fileDownloads.fileId,
        itemId: fileDownloads.itemId,
        at: fileDownloads.at,
        how: fileDownloads.how,
      })
      .from(fileDownloads)
      .where(and(gte(fileDownloads.at, new Date(at - SENDS_WITHIN_MS)), lte(fileDownloads.at, new Date(at + MINUTE)))),
    // The printer's prints a person put in a build lately, which are still in it: the last of a run says where the next
    // one goes. (An undone move leaves its row, but the attempt is no longer there.)
    db
      .select({ itemId: attemptMoves.toItemId, at: sql<number>`max(${attemptMoves.movedAt})` })
      .from(attemptMoves)
      .innerJoin(attempts, and(eq(attempts.id, attemptMoves.attemptId), eq(attempts.itemId, attemptMoves.toItemId)))
      .innerJoin(printJobs, eq(printJobs.attemptId, attemptMoves.attemptId))
      .where(
        and(
          isNull(attempts.deletedAt),
          gte(attemptMoves.movedAt, new Date(at - PLACED_WITHIN_MS)),
          lte(attemptMoves.movedAt, new Date(placedUntil)),
        ),
      )
      .groupBy(attemptMoves.toItemId),
    // And the printer's prints a person answered "its own build" for: still in the build the printer made, settled.
    db
      .select({ itemId: attempts.itemId, at: sql<number>`max(${printJobs.settledAt})` })
      .from(printJobs)
      .innerJoin(attempts, and(eq(attempts.id, printJobs.attemptId), eq(attempts.itemId, printJobs.itemId)))
      .where(
        and(
          isNull(attempts.deletedAt),
          eq(printJobs.asking, false),
          eq(printJobs.answeredUnsure, false),
          isNotNull(printJobs.settledBy),
          gte(printJobs.settledAt, new Date(at - PLACED_WITHIN_MS)),
          lte(printJobs.settledAt, new Date(placedUntil)),
        ),
      )
      .groupBy(attempts.itemId),
  ]);
  const skip = new Set(exclude);
  const candidates = new Map<string, MatchCandidate>();
  for (const row of rows) {
    if (skip.has(row.id)) continue;
    candidates.set(row.id, {
      id: row.id,
      title: row.title,
      stage: row.stage,
      startedAt: row.startedAt?.getTime() ?? null,
      madeAt: row.createdAt.getTime(),
      attempts: 0,
      files: [],
      sends: [],
    });
  }
  const byPerson = new Set<string>();
  for (const file of kept) {
    candidates.get(file.itemId)?.files.push({
      id: file.id,
      name: file.name,
      estimatedMinutes: estimateOf(file.prefill),
      addedAt: file.createdAt.getTime(),
    });
    // Only a person's model counts as taking a printer's build on (decision 0093), not an agent's.
    if (!file.createdVia) byPerson.add(file.id);
  }
  const byItem = new Map<string, typeof printed>();
  for (const row of printed) byItem.set(row.itemId, [...(byItem.get(row.itemId) ?? []), row]);
  for (const [itemId, list] of byItem) {
    const candidate = candidates.get(itemId);
    if (!candidate) continue;
    const ordered = byPrintTime(
      list.map((row) => ({ ...row, printedAt: row.printedAt.getTime(), createdAt: row.createdAt.getTime() })),
    );
    // An attempt with several files comes once for each: attempts are numbered as the build numbers them.
    const numberOf = new Map<string, number>();
    for (const row of ordered) if (!numberOf.has(row.id)) numberOf.set(row.id, numberOf.size + 1);
    candidate.attempts = numberOf.size;
    // The newest attempt's file first: "same file as attempt 3" names the latest print of it.
    const files: CandidateFile[] = [];
    const prints: CandidatePrint[] = [];
    let askedAt = 0;
    // A model a person added to the printer's build after its print began (decision 0093): somebody has taken the build
    // on, so a print may be matched into it. Until the question is answered it still counts as waiting, and the build
    // is judged by what the person added alone: its title and its asking print's files are only that print's name.
    const askedSince = Math.min(
      Infinity,
      ...ordered.filter((row) => row.jobAsking && row.jobItemId === row.itemId).map((row) => row.createdAt),
    );
    const personal = candidate.files.filter((file) => byPerson.has(file.id) && (file.addedAt ?? 0) > askedSince);
    const reopened = askedSince !== Infinity && personal.length > 0;
    const ownAsks = askedSince !== Infinity;
    for (const row of ordered) {
      const attempt = numberOf.get(row.id) ?? 0;
      // A print still asking in the printer's own build says nothing yet about what this build is.
      const asking = !!row.jobAsking && row.jobItemId === row.itemId;
      if (asking) {
        candidate.unplaced = true;
        // A print of the printer's that began lately and still asks is in this build: a print of a run, when its name
        // has a word in common with the next print's (the matcher asks for both).
        askedAt = Math.max(askedAt, row.printedAt);
      }
      // A reprint that joined this build (decision 0107) has the name of the print that asks: that one says it.
      const joined = !!row.jobOwnItemId && row.jobOwnItemId !== row.itemId && row.jobItemId === row.itemId;
      // The name the printer gave it (wherever it was filed first), newest first like the files. The print that asks
      // is the printer's own: its name counts for nothing, but for an exact reprint soon after (decision 0107).
      if (row.jobName && !prints.some((one) => one.attempt === attempt) && (asking || !(joined && ownAsks))) {
        prints.unshift(
          asking ? { name: row.jobName, attempt, own: true, at: row.printedAt } : { name: row.jobName, attempt },
        );
      }
      if (row.fileId && row.fileName && !(reopened && asking)) {
        files.unshift({ id: row.fileId, name: row.fileName, estimatedMinutes: estimateOf(row.prefill), attempt });
      }
    }
    if (reopened) {
      candidate.reopened = true;
      candidate.files = personal;
    }
    candidate.files.push(...files);
    candidate.prints = prints;
    if (askedAt) candidate.placedAt = askedAt;
  }
  for (const placed of [...moved, ...answered]) {
    const candidate = candidates.get(placed.itemId);
    if (candidate) candidate.placedAt = Math.max(candidate.placedAt ?? 0, Number(placed.at));
  }
  for (const send of sends) {
    candidates.get(send.itemId)?.sends.push({ fileId: send.fileId, at: send.at.getTime(), how: send.how });
  }
  return [...candidates.values()];
}

/**
 * What the app knows of an attempt's print: what the bridge said when it filed it, else the name of its file or of
 * its build (a printer's build is named after the print), and when it was printed.
 */
export async function printFactsOf(db: Db, attempt: Attempt): Promise<PrintFacts> {
  const [job, file, item] = await Promise.all([
    db.select().from(printJobs).where(eq(printJobs.attemptId, attempt.id)).get(),
    db
      .select({ name: attemptFiles.name })
      .from(attemptFiles)
      .where(and(eq(attemptFiles.attemptId, attempt.id), isNull(attemptFiles.deletedAt)))
      .get(),
    db.select({ title: items.title }).from(items).where(eq(items.id, attempt.itemId)).get(),
  ]);
  return {
    name: job?.name ?? file?.name ?? item?.title ?? null,
    startedAt: attempt.printedAt.getTime(),
    estimateMinutes: job?.estimateMinutes ?? null,
    fileId: job?.fileId ?? null,
  };
}

/** The build a merged one went into, following a chain (a print moved twice): null when it wasn't merged. */
export async function mergedTarget(db: Db, itemId: string): Promise<string | null> {
  const seen = new Set([itemId]);
  let id = itemId;
  for (let hop = 0; hop < 5; hop++) {
    const row = await db
      .select({ mergedInto: items.mergedInto, deletedAt: items.deletedAt })
      .from(items)
      .where(eq(items.id, id))
      .get();
    // A live build at the end of the chain; a missing one, or one deleted for good reasons of its own, is a dead end.
    if (!row) return null;
    if (!row.deletedAt) return hop ? id : null;
    if (!row.mergedInto || seen.has(row.mergedInto)) return null;
    seen.add(row.mergedInto);
    id = row.mergedInto;
  }
  return null;
}

/**
 * Where the print the printer bridge (`via`) filed in its own build `itemId` is now: the attempt and the build it is
 * in, wherever the app or someone moved it since. Released bridges (0.1.3, 0.1.4) keep calling their own build: they
 * end a print by looking for its attempt there, send its photo there and retry its start there.
 */
export async function printNowIn(
  db: Db,
  itemId: string,
  via: string | null,
): Promise<{ attemptId: string; itemId: string } | null> {
  if (!via) return null;
  const row = await db
    .select({ attemptId: attempts.id, itemId: attempts.itemId })
    .from(printJobs)
    .innerJoin(attempts, eq(attempts.id, printJobs.attemptId))
    .innerJoin(items, eq(items.id, attempts.itemId))
    .where(
      and(
        sql`coalesce(${printJobs.ownItemId}, ${printJobs.itemId}) = ${itemId}`,
        eq(attempts.createdVia, via),
        isNull(attempts.deletedAt),
        isNull(items.deletedAt),
      ),
    )
    .get();
  return row ?? null;
}

/** What each attempt says about its print and its last move (`Attempt.print`, `Attempt.moved`). */
export async function printViews(
  db: Db,
  rows: ReadonlyArray<Pick<Attempt, "id" | "itemId" | "createdVia">>,
): Promise<Map<string, PrintView>> {
  const views = new Map<string, PrintView>();
  if (!rows.length) return views;
  const ids = rows.map((row) => row.id);
  const [printer, jobs, moves] = await Promise.all([
    printerAgents(db),
    Promise.all(chunks(ids).map((slice) => db.select().from(printJobs).where(inArray(printJobs.attemptId, slice)))),
    Promise.all(
      chunks(ids).map((slice) =>
        db
          .select()
          .from(attemptMoves)
          .where(inArray(attemptMoves.attemptId, slice))
          .orderBy(desc(attemptMoves.movedAt)),
      ),
    ),
  ]);
  const jobOf = new Map(jobs.flat().map((job) => [job.attemptId, job]));
  const moveOf = new Map<string, (typeof moves)[number][number]>();
  for (const move of moves.flat()) if (!moveOf.has(move.attemptId)) moveOf.set(move.attemptId, move);
  for (const row of rows) {
    const job = jobOf.get(row.id);
    const move = moveOf.get(row.id);
    // The reasons and the question hold only while it is in the build the printer put it in.
    const here = job?.itemId === row.itemId;
    views.set(row.id, {
      fromPrinter: !!row.createdVia && printer.has(row.createdVia),
      print: job
        ? {
            name: job.name,
            plate: job.plate,
            placed: job.placed === "calibration" ? "new" : job.placed,
            reasons: here && job.placed === "matched" ? job.reasons : [],
            asking: here && job.asking,
            ownItemId: ownBuildOf(job),
            ownTitle: job.ownTitle,
            unsure: here && job.answeredUnsure,
          }
        : null,
      moved:
        move && move.toItemId === row.itemId
          ? {
              fromItemId: move.fromItemId,
              fromTitle: move.fromTitle,
              by: move.movedBy,
              via: move.movedVia,
              at: move.movedAt.getTime(),
            }
          : null,
    });
  }
  return views;
}

/** The job's reasons say it joined as the printer's own print repeated (decision 0107): a true reprint, nothing else. */
export const ownReasonSql = (reasons: SQL | AnyColumn) =>
  sql`EXISTS (SELECT 1 FROM json_each(${reasons}) WHERE json_extract(value, '$.kind') = 'printed' AND json_extract(value, '$.own') = 1)`;
/** A print that joined the printer's build it was filed in (decision 0107), as `print_jobs` row `j` and attempt `a`. */
const joinedIn = (itemId: string | SQL) =>
  sql`j.item_id = ${itemId} AND a.item_id = ${itemId} AND a.deleted_at IS NULL AND j.placed = 'matched' AND j.own_item_id IS NOT NULL AND j.own_item_id <> ${itemId} AND ${ownReasonSql(sql`j.reasons`)}`;
/** A deleted reprint still in the build (restorable): the build is not empty, and does not merge away with it lost. */
export const deletedReprintIn = (itemId: string | SQL) =>
  sql`EXISTS (SELECT 1 FROM print_jobs j JOIN attempts a ON a.id = j.attempt_id WHERE j.item_id = ${itemId} AND a.item_id = ${itemId} AND a.deleted_at IS NOT NULL AND j.placed = 'matched' AND j.own_item_id IS NOT NULL AND j.own_item_id <> ${itemId} AND ${ownReasonSql(sql`j.reasons`)})`;
/** A print in the printer's build `itemId` that holds its question: the first print, or the reprint that took it over. */
const holdsQuestion = (itemId: string | SQL) =>
  sql`j.item_id = ${itemId} AND a.item_id = ${itemId} AND a.deleted_at IS NULL AND (j.asking = 1 OR j.answered_unsure = 1)`;

/**
 * Hands the build's one question to its oldest reprint when no print in it holds it any more (the print that asked
 * was deleted or moved away, decision 0107). `guard` says the question was really held, and this runs after.
 */
export function passQuestion(db: Db, itemId: string | SQL, guard: SQL) {
  return db
    .update(printJobs)
    .set({ asking: true, settledAt: null, settledBy: null })
    .where(
      and(
        sql`${printJobs.attemptId} = (SELECT j.attempt_id FROM print_jobs j JOIN attempts a ON a.id = j.attempt_id WHERE ${joinedIn(itemId)} ORDER BY a.printed_at, a.created_at LIMIT 1)`,
        sql`NOT EXISTS (SELECT 1 FROM print_jobs j JOIN attempts a ON a.id = j.attempt_id WHERE ${holdsQuestion(itemId)})`,
        guard,
      ),
    );
}

/** The undo of `passQuestion` when the print that asked is back (a deleted attempt restored): one question again. */
export function takeQuestionBack(db: Db, itemId: string | SQL, restoredId: string) {
  return db
    .update(printJobs)
    .set({ asking: false })
    .where(
      and(
        sql`${printJobs.itemId} = ${itemId}`,
        eq(printJobs.asking, true),
        // Another print than the restored one, and a newer one: the oldest asking print keeps the one question.
        sql`${printJobs.attemptId} <> ${restoredId}`,
        sql`(SELECT printed_at FROM attempts WHERE id = ${restoredId}) <= (SELECT printed_at FROM attempts WHERE id = ${printJobs.attemptId})`,
        sql`${printJobs.attemptId} IN (SELECT j.attempt_id FROM print_jobs j JOIN attempts a ON a.id = j.attempt_id WHERE ${joinedIn(itemId)})`,
        sql`EXISTS (SELECT 1 FROM print_jobs j JOIN attempts a ON a.id = j.attempt_id WHERE j.attempt_id = ${restoredId} AND ${holdsQuestion(itemId)})`,
      ),
    );
}

/** The printer's own build for a print: where a new one was placed, or (matched) the one it made and merged away. */
export const ownBuildOf = (job: { ownItemId: string | null; itemId: string }) => job.ownItemId ?? job.itemId;

/** What an attempt says on its way out about the printer: whether it is the printer's, how it was placed, its move. */
export interface PrintView {
  fromPrinter: boolean;
  print: AttemptPrint | null;
  moved: AttemptMoved | null;
}

/** Adds `fromPrinter`, `print` and `moved` to attempts on their way out. */
export function withPrintViews<T extends { id: string }>(
  list: T[],
  views: Map<string, PrintView>,
): Array<T & PrintView> {
  return list.map((attempt) => ({
    ...attempt,
    fromPrinter: views.get(attempt.id)?.fromPrinter ?? false,
    print: views.get(attempt.id)?.print ?? null,
    moved: views.get(attempt.id)?.moved ?? null,
  }));
}

/** Whether the attempt was ever moved out of `itemId` (by a person or the app): it is the same attempt, elsewhere. */
export async function movedFrom(db: Db, attemptId: string, itemId: string): Promise<boolean> {
  const row = await db
    .select({ id: attemptMoves.id })
    .from(attemptMoves)
    .where(and(eq(attemptMoves.attemptId, attemptId), eq(attemptMoves.fromItemId, itemId)))
    .get();
  return !!row;
}

/** The latest of an attempt's moves that left it where it is (the one its undo takes back). */
export function latestMove(db: Db, attemptId: string) {
  return db
    .select()
    .from(attemptMoves)
    .where(eq(attemptMoves.attemptId, attemptId))
    .orderBy(desc(attemptMoves.movedAt), sql`rowid desc`)
    .get();
}

/** What the bridge sends about a print with its attempt (`CreateAttemptRequest.print`). */
export interface PrintFactsBody {
  name?: string | null;
  gcodeFile?: string | null;
  plate?: number | null;
  estimateMinutes?: number | null;
  fileId?: string | null;
  trays?: string[] | null;
}

/**
 * "Which build is this?" is answered by answering how it went (decision 0104): a person who says how a print went
 * has it where it is. One statement for the answer's batch: it settles the question (`asking` false, settled by that
 * person now) only while the print still asks in the build the printer put it in, and only once the attempt has an
 * outcome. Nothing moves, so no print is ever filed anywhere by it. An agent's or the bridge's answer never calls it.
 */
export function settleByAnswer(
  db: Db,
  attemptId: string,
  itemId: string,
  userId: string,
  now: Date,
  /** The matcher had a guess for this print: to it the print stays unplaced (see `answeredUnsure`). */
  unsure: boolean,
) {
  return db
    .update(printJobs)
    .set({ asking: false, settledAt: now, settledBy: userId, answeredUnsure: unsure, settledByAnswer: true })
    .where(
      and(
        eq(printJobs.attemptId, attemptId),
        eq(printJobs.asking, true),
        eq(printJobs.itemId, itemId),
        // Only when this person's write is what set the outcome (it stamps `updated_at` and `finished_by`): an answer
        // that landed first from someone else, or an agent, settles nothing.
        sql`EXISTS (SELECT 1 FROM ${attempts} WHERE ${attempts.id} = ${attemptId} AND ${attempts.outcome} IS NOT NULL
          AND ${attempts.finishedBy} = ${userId} AND ${attempts.finishedVia} IS NULL AND ${attempts.updatedAt} = ${now.getTime()})`,
      ),
    );
}

/**
 * Takes the settle an answer made back when that answer is withdrawn (the outcome cleared): the question asks again,
 * as it did. Only a settle made by an answer (not "Keep it as its own", not a move) and only while the print is still
 * in the build the printer put it in.
 */
export function unsettleByAnswer(db: Db, attemptId: string, itemId: string) {
  return db
    .update(printJobs)
    .set({ asking: true, settledAt: null, settledBy: null, answeredUnsure: false, settledByAnswer: false })
    .where(
      and(
        eq(printJobs.attemptId, attemptId),
        eq(printJobs.settledByAnswer, true),
        eq(printJobs.asking, false),
        eq(printJobs.itemId, itemId),
      ),
    );
}

/**
 * The printer bridge filing a print in the build it just made for it (decision 0076): the app looks for the build it
 * belongs to. A match takes the attempt instead, and the printer's build goes (merged into it, so the bridge still
 * finds its print); otherwise the print stays in its own build, which asks "which build is this?". Null when this
 * isn't such a filing: a person, another agent, or a build that is more than the bridge's fresh one.
 */
export async function fileThePrint(
  db: Db,
  via: string | null,
  item: Item,
  print: PrintFactsBody | undefined,
  printedAt: number,
  now: Date,
) {
  // Only the printer bridge's own print: another agent sending print facts files its attempt where it says.
  if (!via || !(await isBridgeAgent(db, via))) return null;
  if (!(await isFreshPrinterBuild(db, item, via, now.getTime()))) return null;
  // The printer's own calibration run (flow dynamics and the like): nothing to judge, so no build and no question. The
  // attempt the bridge asks for is kept out of sight with its build, as if they had never been, and the print's row
  // stays with them for as long as deleted things are kept (the daily purge takes them all together).
  // The name alone: the bridge's gcode file comes from state merged across partial reports, and may be the last job's.
  if (isAutoCalibration(print?.name)) {
    return {
      calibration: true as const,
      unsure: false,
      target: item,
      statements: (attemptId: string, actor: ChangeActor) => [
        // Hidden from Deleted like a build merged away: it points at itself, so there is no other build.
        db
          .update(items)
          .set({ deletedAt: now, mergedInto: item.id })
          .where(and(eq(items.id, item.id), isNull(items.deletedAt))),
        recordChange(db, { entity: "item", id: item.id, itemId: item.id, action: "deleted", actor }),
        db.update(attempts).set({ deletedAt: now }).where(eq(attempts.id, attemptId)),
        db
          .insert(printJobs)
          .values({
            trays: null,
            name: print?.name ?? item.title,
            gcodeFile: print?.gcodeFile ?? null,
            plate: print?.plate ?? null,
            estimateMinutes: print?.estimateMinutes ? Math.round(print.estimateMinutes) : null,
            fileId: null,
            createdAt: now,
            attemptId,
            placed: "calibration",
            reasons: [],
            itemId: item.id,
            ownTitle: item.title,
            asking: false,
          })
          .onConflictDoNothing(),
      ],
    };
  }
  const facts: PrintFacts = {
    name: print?.name ?? item.title,
    startedAt: printedAt,
    estimateMinutes: print?.estimateMinutes ?? null,
    fileId: print?.fileId ?? null,
  };
  // The bridge bundles the title rules it was installed with: a build titled as an older rule would ("X2D" from a name
  // cut at its last slash, "Robot+ramp+3+mf" before '+' was a space) gets the name's own title, so no release is needed.
  const retitle = (() => {
    const name = print?.name;
    if (!name) return null;
    const made = [bridgeTitle(name.split(/[\\/]/).pop() ?? name), bridgeTitle(name)].map(
      (t) => t?.slice(0, 120) ?? null,
    );
    if (!item.title || !made.includes(item.title.trim())) return null;
    const whole = readableTitle(name)?.slice(0, 120) ?? null;
    return whole && whole !== item.title ? whole : null;
  })();
  const candidates = await loadCandidates(db, [item.id], facts.startedAt);
  const unplaced = new Set(candidates.filter((one) => one.unplaced && !one.reopened).map((one) => one.id));
  const placement = placePrint(scorePrint(facts, candidates), unplaced, candidates);
  const target =
    placement.kind === "match"
      ? await db
          .select()
          .from(items)
          .where(and(eq(items.id, placement.best.itemId), isNull(items.deletedAt)))
          .get()
      : undefined;
  const job = {
    trays: await traysFor(db, print?.trays),
    name: facts.name,
    gcodeFile: print?.gcodeFile ?? null,
    plate: print?.plate ?? null,
    estimateMinutes: facts.estimateMinutes ? Math.round(facts.estimateMinutes) : null,
    fileId: facts.fileId ?? null,
    createdAt: now,
  };
  // Still true when the batch runs: the build is live and, for a reprint of the printer's own print, its question is
  // still held by a print in it.
  const ownJoin =
    placement.kind === "match" && placement.best.reasons.some((reason) => reason.kind === "printed" && reason.own);
  const ok = sql`(EXISTS (SELECT 1 FROM items WHERE id = ${target?.id ?? ""} AND deleted_at IS NULL) AND ${
    ownJoin
      ? sql`EXISTS (SELECT 1 FROM print_jobs j JOIN attempts a ON a.id = j.attempt_id WHERE ${holdsQuestion(target?.id ?? "")})`
      : sql`1`
  })`;
  return {
    calibration: false as const,
    /** The matcher couldn't place it: the print asks, and Claude may be asked for a second opinion (decision 0080). */
    unsure: placement.kind !== "match" || !target,
    /** Where the attempt goes: the build it matched, or the printer's own. */
    target: target ?? (retitle ? { ...item, title: retitle } : item),
    /** What goes in the batch after the attempt's insert. */
    statements: (attemptId: string, actor: ChangeActor) =>
      target && placement.kind === "match"
        ? [
            db
              .update(items)
              .set({ deletedAt: now, mergedInto: target.id })
              .where(and(eq(items.id, item.id), isNull(items.deletedAt), ok)),
            recordChange(db, { entity: "item", id: item.id, itemId: item.id, action: "deleted", actor }),
            db
              .insert(printJobs)
              .values({
                ...job,
                attemptId,
                placed: "matched",
                reasons: placement.best.reasons,
                itemId: target.id,
                ownItemId: item.id,
                // The merged-away build keeps its title as it was: "Not this build?" brings it back by that.
                ownTitle: item.title,
                asking: false,
                // The attempt's insert starts an idea it matched: "Not this build?" makes it an idea again, in its
                // place in Up next.
                startedIdea: target.stage === "idea",
                ideaUpNext: target.stage === "idea" ? target.upNext : null,
              })
              .onConflictDoNothing(),
            // A reprint joining the printer's build whose first print was answered unsure asks that build's question
            // again, once, on that print (decision 0107): the join settles nothing, and nobody is left unasked.
            ...(ownJoin
              ? [
                  db
                    .update(printJobs)
                    .set({ asking: true, settledAt: null, settledBy: null, settledByAnswer: false })
                    .where(
                      and(
                        eq(printJobs.itemId, target.id),
                        eq(printJobs.answeredUnsure, true),
                        eq(printJobs.asking, false),
                        ok,
                        or(isNull(printJobs.ownItemId), eq(printJobs.ownItemId, target.id)),
                        // Only a print still in the build (a move keeps `item_id` and the unsure flag), and only while
                        // nobody there holds the question already.
                        sql`${printJobs.attemptId} IN (SELECT id FROM attempts WHERE item_id = ${target.id} AND deleted_at IS NULL)`,
                        sql`NOT EXISTS (SELECT 1 FROM print_jobs j JOIN attempts a ON a.id = j.attempt_id WHERE j.item_id = ${target.id} AND a.item_id = ${target.id} AND a.deleted_at IS NULL AND j.asking = 1 AND (j.own_item_id IS NULL OR j.own_item_id = ${target.id}))`,
                      ),
                    ),
                ]
              : []),
            // Between the read that placed this print and this batch, the build it was to join may have gone (merged
            // away by an answer) or lost the print that holds its question (answered, moved, deleted). Then the print
            // stays in the build the printer made for it, as a print of its own that asks.
            db
              .update(printJobs)
              .set({
                placed: "new",
                reasons: [],
                itemId: item.id,
                ownItemId: null,
                asking: true,
                startedIdea: false,
                ideaUpNext: null,
              })
              .where(and(eq(printJobs.attemptId, attemptId), sql`NOT ${ok}`)),
            db
              .update(attempts)
              .set({ itemId: item.id })
              .where(and(eq(attempts.id, attemptId), sql`NOT ${ok}`)),
            recordChange(db, { entity: "attempt", id: attemptId, itemId: item.id, action: "updated", actor }),
          ]
        : [
            ...(retitle
              ? [
                  db
                    .update(items)
                    .set({ title: retitle })
                    .where(and(eq(items.id, item.id), eq(items.title, item.title ?? ""))),
                ]
              : []),
            db
              .insert(printJobs)
              .values({
                ...job,
                attemptId,
                placed: "new",
                reasons: [],
                itemId: item.id,
                ownTitle: retitle ?? item.title,
                asking: true,
              })
              .onConflictDoNothing(),
          ],
  };
}

/** The daily cron: downloads older than a month say nothing about any print to come. */
export async function pruneDownloads(db: Db, now = Date.now()) {
  await db.delete(fileDownloads).where(lte(fileDownloads.at, new Date(now - DOWNLOADS_KEPT_MS)));
}

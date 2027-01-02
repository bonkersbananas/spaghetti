import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type {
  AttemptHit,
  FacetsResponse,
  FixHit,
  ItemHit,
  Recipe,
  SearchResponse,
  Spool,
  Twist,
  WhatWorkedResponse,
} from "../../shared/api.ts";
import {
  type AttemptSettings,
  BUILT_IN_TAGS,
  byPrintTime,
  describeChanges,
  OUTCOMES,
  type Outcome,
  TAG_SLUG_MAX,
  type TagKind,
  tagLabel,
} from "../../shared/attempts.ts";
import { bestPhoto } from "../../shared/cover.ts";
import { findFixes, isFailure } from "../../shared/fixes.ts";
import { tagKey } from "../../shared/idea-tags.ts";
import { OUTCOME_FILTERS, outcomesFor } from "../../shared/journal.ts";
import { attemptPartsLabel } from "../../shared/parts.ts";
import { recipesFor } from "../../shared/recipes.ts";
import { isPhotographed } from "../../shared/same-print.ts";
import {
  ftsQuery,
  highlight,
  matchesTerm,
  type SearchTerm,
  SNIPPET_CLOSE,
  SNIPPET_OPEN,
  searchTerms,
  words,
} from "../../shared/search.ts";
import {
  correctTerms,
  type Intent,
  isFiller,
  markTerms,
  parseQuery,
  splitNames,
  textMatchesTerms,
  type When,
} from "../../shared/search-intent.ts";
import type { Db } from "../db/index.ts";
import {
  type Attempt,
  amsSlots,
  attemptFiles,
  attempts,
  coachRuns,
  itemFiles,
  items,
  type Photo,
  parts,
  photos,
  printJobs,
  spools,
  tags,
  users,
} from "../db/schema.ts";
import type { AppEnv } from "../env.ts";
import { apiError, toApiPhoto } from "../http.ts";
import { gramsFor } from "../ledger.ts";
import { linkTitles } from "../link-titles.ts";
import { creditedSql, itemCreditedSql, printerAgents } from "../prints.ts";
import { tagsFor } from "./item-tags.ts";
import { liveRecipes } from "./recipes.ts";
import { toApiSpool } from "./spools.ts";
import { liveTwists } from "./twists.ts";

/** A filament type as people type it: "petg " → "PETG". */
export const material = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .transform((value) => value.toUpperCase());

/** Filters shared by the journal and search. */
export const filters = z.object({
  outcome: z.enum(OUTCOME_FILTERS).optional(),
  material: material.optional(),
  person: z.string().max(64).optional(),
});

const whatWorkedQuery = z.object({ item: z.uuid(), material: material.optional() });
const searchQuery = filters.extend({
  q: z.string().max(200).optional(),
  /** "1": when nothing has every word, answer with what has the most of them (the app asks; agents get the strict answer). */
  closest: z.literal("1").optional(),
  tag: z
    .string()
    .max(TAG_SLUG_MAX)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .optional(),
});

/** SQL and its parameters, built up piece by piece. */
export interface Clause {
  sql: string;
  params: unknown[];
}

/**
 * Conditions on an attempt (alias `a`) and its item (`i`): outcome, material,
 * failure tag or success note, person. Every clause starts with " AND".
 */
export function attemptFilters(f: {
  outcome?: z.infer<typeof filters>["outcome"];
  material?: string;
  person?: string;
  tag?: string;
}): Clause {
  let sql = "";
  const params: unknown[] = [];
  if (f.outcome) {
    const outcomes = outcomesFor(f.outcome);
    sql += ` AND a.outcome IN (${outcomes.map(() => "?").join(", ")})`;
    params.push(...outcomes);
  }
  if (f.material) {
    sql +=
      " AND EXISTS (SELECT 1 FROM json_each(a.settings, '$.filaments') AS f WHERE upper(trim(json_extract(f.value, '$.type'))) = ?)";
    params.push(f.material);
  }
  if (f.tag) {
    sql +=
      " AND (EXISTS (SELECT 1 FROM json_each(a.failure_tags) WHERE value = ?) OR EXISTS (SELECT 1 FROM json_each(a.success_notes) WHERE value = ?))";
    params.push(f.tag, f.tag);
  }
  if (f.person) {
    // Theirs as the app shows it: a print from the printer is whoever a person said started it (decision 0076).
    sql += ` AND ${creditedSql("a")} = ?`;
    params.push(f.person);
  }
  return { sql, params };
}

async function all<T>(env: Env, clause: Clause): Promise<T[]> {
  return (
    await env.DB.prepare(clause.sql)
      .bind(...clause.params)
      .all<T>()
  ).results;
}

/** Photos of these items that are shown: not removed, and not of a removed attempt. */
export async function livePhotos(db: Db, itemIds: string[], liveAttemptIds: Set<string>): Promise<Photo[]> {
  if (!itemIds.length) return [];
  const rows = await db
    .select()
    .from(photos)
    .where(and(inArray(photos.itemId, itemIds), isNull(photos.deletedAt)))
    .orderBy(asc(photos.position), asc(photos.createdAt));
  return rows.filter((photo) => photo.attemptId === null || liveAttemptIds.has(photo.attemptId));
}

/** The live attempts of these items. */
export function liveAttempts(db: Db, itemIds: string[]): Promise<Attempt[]> {
  if (!itemIds.length) return Promise.resolve([]);
  return db
    .select()
    .from(attempts)
    .where(and(inArray(attempts.itemId, itemIds), isNull(attempts.deletedAt)));
}

/** What a build or idea leads with: the one cover rule (shared/cover.ts bestPhoto), its attempts in print order. */
export function itemPhoto(itemPhotos: Photo[], itemAttempts: Attempt[], coverPhotoId: string | null): Photo | null {
  const ordered = byPrintTime(
    itemAttempts.map((row) => ({ ...row, printedAt: row.printedAt.getTime(), createdAt: row.createdAt.getTime() })),
  );
  const timed = itemPhotos.map((photo) => ({
    photo,
    id: photo.id,
    attemptId: photo.attemptId,
    fromPrinter: photo.fromPrinter,
    createdAt: +photo.createdAt,
  }));
  return bestPhoto(timed, ordered, coverPhotoId)?.photo ?? null;
}

const unique = <T>(list: T[]) => [...new Set(list)];

/** The names of model files and of the objects in them, for a result to say which one a word was found in. */
const fileNamesOf = (files: Array<{ name: string; objects: string | null }>) =>
  unique(files.flatMap((file) => [file.name, ...objectNames(file.objects)]).filter(Boolean));

/** The column as stored text, so one row that isn't JSON can't fail the whole search (drizzle would throw parsing it). */
const rawObjects = (column: unknown) => sql<string | null>`${column}`;

function objectNames(raw: string | null): string[] {
  try {
    const list: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(list) ? list.filter((one): one is string => typeof one === "string") : [];
  } catch {
    return [];
  }
}

/** Attempts (by id, in this order) with their number, their build and a photo. */
export async function attemptHits(db: Db, ids: string[]): Promise<AttemptHit[]> {
  if (!ids.length) return [];
  const rows = await db.select().from(attempts).where(inArray(attempts.id, ids));
  const itemIds = unique(rows.map((row) => row.itemId));
  const [itemRows, siblings, partRows, printer, jobRows] = await Promise.all([
    db.select().from(items).where(inArray(items.id, itemIds)),
    liveAttempts(db, itemIds),
    db.select().from(parts).where(inArray(parts.itemId, itemIds)),
    printerAgents(db),
    db
      .select({ attemptId: printJobs.attemptId, name: printJobs.name, plate: printJobs.plate })
      .from(printJobs)
      .where(inArray(printJobs.attemptId, ids)),
  ]);
  const itemPhotos = await livePhotos(db, itemIds, new Set(siblings.map((row) => row.id)));
  const fileRows = await db
    .select({ attemptId: attemptFiles.attemptId, name: attemptFiles.name, objects: rawObjects(attemptFiles.objects) })
    .from(attemptFiles)
    .where(and(inArray(attemptFiles.attemptId, ids), isNull(attemptFiles.deletedAt)));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const attempt = byId.get(id);
    const item = itemRows.find((row) => row.id === attempt?.itemId);
    if (!attempt || !item) return [];
    const ordered = byPrintTime(
      siblings
        .filter((row) => row.itemId === item.id)
        .map((row) => ({ id: row.id, printedAt: row.printedAt.getTime(), createdAt: row.createdAt.getTime() })),
    );
    const ownPhotos = itemPhotos.filter((photo) => photo.itemId === item.id);
    const photo =
      ownPhotos.find((p) => p.attemptId === attempt.id) ??
      itemPhoto(
        ownPhotos,
        siblings.filter((row) => row.itemId === item.id),
        item.coverPhotoId,
      );
    return [
      {
        attempt: {
          id: attempt.id,
          itemId: attempt.itemId,
          outcome: attempt.outcome,
          printedAt: attempt.printedAt.getTime(),
          finishedAt: attempt.finishedAt?.getTime() ?? null,
          endedAt: attempt.endedAt?.getTime() ?? null,
          suggestedFailureTag: attempt.suggestedFailureTag,
          note: attempt.note,
          failureTags: attempt.failureTags,
          successNotes: attempt.successNotes,
          settings: attempt.settings,
          parts: attempt.parts,
          createdBy: attempt.createdBy,
          createdVia: attempt.createdVia,
          finishedBy: attempt.finishedBy,
          finishedVia: attempt.finishedVia,
          fromPrinter: !!attempt.createdVia && printer.has(attempt.createdVia),
          startedBy: attempt.startedBy,
          createdAt: attempt.createdAt.getTime(),
          updatedAt: attempt.updatedAt.getTime(),
        },
        number: ordered.findIndex((row) => row.id === attempt.id) + 1,
        item: { id: item.id, title: item.title, stage: item.stage },
        partsLabel: attemptPartsLabel(
          attempt,
          partRows.filter((part) => part.itemId === item.id),
        ),
        photo: photo ? toApiPhoto(photo) : null,
        printName: jobRows.find((job) => job.attemptId === attempt.id)?.name || null,
        printPlate: jobRows.find((job) => job.attemptId === attempt.id)?.plate ?? null,
        photographed: isPhotographed(ownPhotos, attempt.id),
        fileNames: fileNamesOf(fileRows.filter((file) => file.attemptId === attempt.id)),
      },
    ];
  });
}

/** Items (by id, in this order) with their photo and how their last attempt went. */
async function itemHits(
  db: Db,
  found: Array<Pick<ItemHit, "snippet" | "comment"> & { id: string }>,
): Promise<ItemHit[]> {
  if (!found.length) return [];
  const ids = found.map((row) => row.id);
  const [rows, itemAttempts] = await Promise.all([
    db.select().from(items).where(inArray(items.id, ids)),
    liveAttempts(db, ids),
  ]);
  // By build, not by attempt: a build can have many prints, and D1 takes at most 100 bound values in a query.
  const jobs = await db
    .select({ attemptId: printJobs.attemptId, name: printJobs.name })
    .from(printJobs)
    .innerJoin(attempts, eq(attempts.id, printJobs.attemptId))
    .where(inArray(attempts.itemId, ids));
  // Model files of the idea or build itself, and of its live attempts (by build, for the same 100-values reason).
  const [ownFiles, attemptFileRows] = await Promise.all([
    db
      .select({ itemId: itemFiles.itemId, name: itemFiles.name, objects: rawObjects(itemFiles.objects) })
      .from(itemFiles)
      .where(and(inArray(itemFiles.itemId, ids), isNull(itemFiles.deletedAt))),
    db
      .select({ itemId: attempts.itemId, name: attemptFiles.name, objects: rawObjects(attemptFiles.objects) })
      .from(attemptFiles)
      .innerJoin(attempts, eq(attempts.id, attemptFiles.attemptId))
      .where(and(inArray(attempts.itemId, ids), isNull(attemptFiles.deletedAt), isNull(attempts.deletedAt))),
  ]);
  const [itemPhotos, pageTitles, itemTagLabels] = await Promise.all([
    livePhotos(db, ids, new Set(itemAttempts.map((row) => row.id))),
    linkTitles(db, rows),
    tagsFor(db, ids),
  ]);
  return found.flatMap(({ id, snippet, comment }) => {
    const item = rows.find((row) => row.id === id);
    if (!item) return [];
    const own = itemAttempts.filter((row) => row.itemId === id);
    const last = byPrintTime(
      own.map((row) => ({ row, id: row.id, printedAt: row.printedAt.getTime(), createdAt: row.createdAt.getTime() })),
    ).at(-1);
    const photo = itemPhoto(
      itemPhotos.filter((p) => p.itemId === id),
      own,
      item.coverPhotoId,
    );
    return [
      {
        item: {
          id: item.id,
          stage: item.stage,
          title: item.title,
          note: item.note,
          createdBy: item.createdBy,
          createdAt: item.createdAt.getTime(),
          startedAt: item.startedAt?.getTime() ?? null,
          finishedAt: item.finishedAt?.getTime() ?? null,
          archivedAt: item.archivedAt?.getTime() ?? null,
          linkTitle: pageTitles.get(item.id) ?? null,
        },
        tags: itemTagLabels.get(item.id) ?? [],
        attempts: own.length,
        lastOutcome: (last?.row.outcome ?? null) as Outcome | null,
        lastEndedAt: last?.row.endedAt?.getTime() ?? null,
        snippet,
        comment,
        photo: photo ? toApiPhoto(photo) : null,
        printNames: unique(
          [...own]
            .sort((a, b) => b.printedAt.getTime() - a.printedAt.getTime())
            .flatMap((row) => jobs.filter((job) => job.attemptId === row.id).map((job) => job.name ?? ""))
            .filter(Boolean),
        ),
        fileNames: fileNamesOf([...ownFiles, ...attemptFileRows].filter((file) => file.itemId === id)),
      },
    ];
  });
}

/**
 * bm25 weights per column (kind, ref_id, item_id, title, body, tags,
 * materials, settings, printed): a title, a tag or the name a print was
 * given (or a model file's name, which `printed` holds too) says more than a word in a note.
 */
const RANK = "bm25(search, 0, 0, 0, 8.0, 3.0, 5.0, 5.0, 2.0, 6.0)";
/**
 * Ideas and builds run to more than the rest: at an event a tag like "40C3" can name dozens of ideas, a material or
 * a word like "box" dozens of builds, and Search is where they are looked through (the page folds each group to a
 * dozen with "Show all N" and counts them all). Attempts run to nearly as many, so a group never counts its cap: a
 * failure tag can sit on thirty prints (Year says "noted on 31 prints"). Not 100: D1 binds at most 100 variables a
 * query and the hits' ids go into some of them.
 */
const LIMIT = { items: 12, found: 100, attempts: 90 };

const hasHits = (r: SearchResponse) =>
  r.builds.length + r.ideas.length + r.attempts.length + r.recipes.length + r.twists.length + r.spools.length > 0;

/**
 * One search per word, merged: a hit that came up for more of the words comes first, then the word with the fewest
 * hits (the more telling one), then each search's own order.
 */
function mergeClosest(each: SearchResponse[]): SearchResponse {
  const ordered = [...each].sort(
    (a, b) =>
      b.builds.length + b.ideas.length + b.attempts.length - (a.builds.length + a.ideas.length + a.attempts.length),
  );
  ordered.reverse();
  const merge = <T>(pick: (r: SearchResponse) => T[], id: (hit: T) => string, limit: number) => {
    const seen = new Map<string, { hit: T; words: number }>();
    for (const r of ordered)
      for (const hit of pick(r)) {
        const known = seen.get(id(hit));
        if (known) known.words += 1;
        else seen.set(id(hit), { hit, words: 1 });
      }
    return [...seen.values()]
      .sort((a, b) => b.words - a.words) // stable: ties keep the order above
      .slice(0, limit)
      .map((entry) => entry.hit);
  };
  return {
    builds: merge(
      (r) => r.builds,
      (h) => h.item.id,
      LIMIT.found,
    ),
    ideas: merge(
      (r) => r.ideas,
      (h) => h.item.id,
      LIMIT.found,
    ),
    attempts: merge(
      (r) => r.attempts,
      (h) => h.attempt.id,
      LIMIT.attempts,
    ),
    recipes: merge(
      (r) => r.recipes,
      (h) => h.id,
      LIMIT.items,
    ),
    twists: merge(
      (r) => r.twists,
      (h) => h.id,
      LIMIT.items,
    ),
    spools: merge(
      (r) => r.spools,
      (h) => h.id,
      LIMIT.items,
    ),
  };
}

interface SearchInput {
  terms: SearchTerm[];
  intent: Intent | null;
  when: When | null;
  outcome?: z.infer<typeof filters>["outcome"];
  material?: string;
  person?: string;
  tag?: string;
}

/** Whether the typed words name a spool on the shelf: every one starts a word of its material, brand, colour, finish or note. */
function spoolMatches(spool: Spool, terms: readonly SearchTerm[]) {
  if (!terms.length) return false;
  const haystack = words(
    [spool.material, spool.brand, spool.colorName, spool.finish, spool.note, spool.slot ? "loaded ams" : ""].join(" "),
  );
  return textMatchesTerms(haystack.join(" "), terms);
}

/** The words the notebook knows, most used first: what a mistyped word is corrected to. */
async function vocabulary(db: Db, custom: Array<{ label: string }>): Promise<{ words: string[]; short: string[] }> {
  const [itemRows, spoolRows, printRows] = await Promise.all([
    db.select({ title: items.title, note: items.note }).from(items).where(isNull(items.deletedAt)).limit(2000),
    db
      .select({ material: spools.material, brand: spools.brand, color: spools.colorName, finish: spools.finish })
      .from(spools)
      .where(isNull(spools.deletedAt)),
    db.select({ name: printJobs.name }).from(printJobs).limit(2000),
  ]);
  const counts = new Map<string, number>();
  const short = new Set<string>();
  const add = (text: string | null | undefined, weight = 1) => {
    for (const word of words(text ?? "")) {
      if (word.length >= 4) counts.set(word, (counts.get(word) ?? 0) + weight);
      else if (word.length === 3 && /^[a-z]+$/.test(word)) short.add(word);
    }
  };
  for (const row of itemRows) {
    add(row.title, 3);
    add(row.note);
  }
  for (const row of printRows) add(row.name);
  for (const row of spoolRows) add(`${row.material} ${row.brand} ${row.color} ${row.finish}`, 2);
  for (const tag of [...BUILT_IN_TAGS.failure, ...BUILT_IN_TAGS.success, ...custom]) add(tag.label, 5);
  add(KNOWN_WORDS, 4);
  return { words: [...counts].sort((a, b) => b[1] - a[1]).map(([word]) => word), short: [...short] };
}

/** The failure coach's suggestion that a search matched, shown under the attempt it was made for. */
async function withCoachIdeas(db: Db, hits: AttemptHit[], terms: readonly SearchTerm[]): Promise<AttemptHit[]> {
  if (!hits.length) return hits;
  const runs = await db
    .select()
    .from(coachRuns)
    .where(
      and(
        inArray(
          coachRuns.attemptId,
          hits.map((hit) => hit.attempt.id),
        ),
        eq(coachRuns.status, "done"),
      ),
    );
  return hits.map((hit) => {
    const run = runs.find((row) => row.attemptId === hit.attempt.id);
    const idea = run?.suggestions.find(
      (suggestion) =>
        !run.dismissed.includes(suggestion.id) &&
        words(`${suggestion.title} ${suggestion.why}`).some((word) => matchesTerm(word, markTerms(terms))),
    );
    return idea ? { ...hit, coachIdea: idea.title } : hit;
  });
}

/** What an attempt says about how it went: its failure tags (as their labels, with the slugs) and its note. */
interface ProblemWords {
  failureTags: string[];
  note: string;
  settings: AttemptSettings;
}

/**
 * The words of a search that name an attempt's problem: those that match one of its failure tags, else those that
 * match its note, leaving out what describes the print itself (its filaments: "PETG" in "PETG wants the textured
 * sheet" is not the problem). Empty when the search found it by its title or settings.
 */
function problemTerms(
  attempt: ProblemWords,
  terms: readonly SearchTerm[],
  custom: Array<{ kind: TagKind; slug: string; label: string }>,
): SearchTerm[] {
  const failureTags = custom.filter((tag) => tag.kind === "failure");
  const tagWords = words(attempt.failureTags.map((slug) => tagLabel("failure", slug, failureTags)).join(" "));
  const matching = (found: string[]) =>
    terms.filter((term) => found.some((word) => matchesTerm(word, markTerms([term]))));
  const byTag = matching(tagWords);
  if (byTag.length) return byTag;
  const material = words(
    (attempt.settings.filaments ?? []).map((f) => [f.type, f.brand, f.colorName].filter(Boolean).join(" ")).join(" "),
  );
  return matching(words(attempt.note)).filter((term) => !matching(material).includes(term));
}

/** Whether an attempt had this problem: a failure tag or a word of its note that the problem's words match. */
function hasProblem(
  attempt: ProblemWords,
  problem: readonly SearchTerm[],
  custom: Array<{ kind: TagKind; slug: string; label: string }>,
) {
  const failureTags = custom.filter((tag) => tag.kind === "failure");
  const text = `${attempt.failureTags.map((slug) => tagLabel("failure", slug, failureTags)).join(" ")} ${attempt.note}`;
  return words(text).some((word) => matchesTerm(word, markTerms(problem)));
}

/** Most fixes an answer carries. */
const MAX_FIXES = 6;

/**
 * "What fixed it": for the failures found whose problem the words name (a failure tag, or their note), the later
 * attempt on each build that went better without that problem (`findFixes`), with what changed since the failure.
 */
async function fixesFor(
  db: Db,
  found: AttemptHit[],
  terms: readonly SearchTerm[],
  custom: Array<{ kind: TagKind; slug: string; label: string }>,
): Promise<FixHit[]> {
  const failures = found.flatMap((hit) => {
    if (!isFailure(hit.attempt.outcome)) return [];
    const problem = problemTerms(hit.attempt, terms, custom);
    return problem.length ? [{ hit, problem }] : [];
  });
  if (!failures.length) return [];
  const siblings = await liveAttempts(db, unique(failures.map(({ hit }) => hit.item.id)));
  const rows = siblings.map((row) => ({
    ...row,
    id: row.id,
    outcome: row.outcome as Outcome | null,
    printedAt: row.printedAt.getTime(),
    createdAt: row.createdAt.getTime(),
  }));
  type Row = (typeof rows)[number];
  const problemOf = new Map(failures.map(({ hit, problem }) => [hit.attempt.id, problem]));
  // The failures found, as rows of their builds (each keeps the words that name its problem).
  const failed = failures.flatMap(({ hit }) => rows.filter((row) => row.id === hit.attempt.id));
  const fixes: Array<{ fix: Row; after: Row[] }> = [];
  for (const failure of failed) {
    const problem = problemOf.get(failure.id) ?? [];
    const [found] = findFixes(
      [failure],
      (one) => rows.filter((row) => row.itemId === one.itemId),
      (row) => hasProblem(row, problem, custom),
    );
    if (!found) continue;
    const known = fixes.find((fix) => fix.fix.id === found.fix.id);
    if (known) known.after = byPrintTime([...known.after, failure]);
    else fixes.push(found);
  }
  if (!fixes.length) return [];
  const kept = fixes.slice(0, MAX_FIXES);
  const hits = await attemptHits(
    db,
    kept.map(({ fix }) => fix.id),
  );
  const numbers = new Map(found.map((hit) => [hit.attempt.id, hit.number]));
  return kept.flatMap(({ fix, after }) => {
    const hit = hits.find((one) => one.attempt.id === fix.id);
    const last = after.at(-1);
    if (!hit || !last || !isFailure(last.outcome)) return [];
    const problem = problemOf.get(last.id) ?? [];
    return [
      {
        ...hit,
        after: {
          attemptId: last.id,
          number: numbers.get(last.id) ?? 0,
          outcome: last.outcome,
          printedAt: last.printedAt,
          tags: last.failureTags.filter((slug) =>
            hasProblem({ failureTags: [slug], note: "", settings: {} }, problem, custom),
          ),
        },
        failures: after.length,
        changes: describeChanges(last.settings, fix.settings).map((change) => change.text),
      },
    ];
  });
}

/** What anyone prints about, so a typo in "warping" is mended even in an empty notebook. */
const KNOWN_WORDS =
  "petg nozzle bed plate temperature warping stringing adhesion brim supports support layer infill filament spool " +
  "silk matte printer first dried drying wet clog overhang seam banding purge surface holes scruffy brittle";

/** One search for these terms and filters. */
async function searchWith(
  env: Env,
  db: Db,
  input: SearchInput,
  custom: Array<{ kind: TagKind; slug: string; label: string }>,
): Promise<SearchResponse> {
  const { terms, intent, when, ...f } = input;
  // "what worked" with nothing else asked is the outcome filter (unless one is chosen).
  const outcome =
    f.outcome ??
    (!terms.length && intent === "worked" ? "success" : !terms.length && intent === "failed" ? "failures" : undefined);
  const narrowsAttempts = !!(outcome || f.material || f.tag);
  const empty: SearchResponse = { builds: [], ideas: [], attempts: [], recipes: [], twists: [], spools: [] };
  const recipeFilters = !outcome && !f.tag;
  const findRecipes = async (): Promise<Recipe[]> => {
    if (!recipeFilters) return [];
    let list = await liveRecipes(db);
    if (f.material) list = recipesFor(list, { material: f.material });
    if (f.person) list = list.filter((recipe) => recipe.createdBy === f.person);
    return terms.length
      ? list.filter((recipe) =>
          textMatchesTerms(`${recipe.name} ${recipe.note} ${recipe.material} ${recipe.finish ?? ""}`, terms),
        )
      : list;
  };
  // Twists are found by a plain match over their words (there are few), and never by a filter that is about prints.
  const findTwists = async (): Promise<Twist[]> => {
    if (!terms.length || narrowsAttempts || when) return [];
    let list = await liveTwists(db);
    if (f.person) list = list.filter((twist) => twist.createdBy === f.person);
    return list.filter((twist) =>
      textMatchesTerms(
        [
          twist.name,
          twist.note,
          twist.source.title,
          twist.source.designer,
          twist.source.place,
          ...twist.changes.flatMap((change) => [change.label, change.value, change.note]),
        ]
          .filter(Boolean)
          .join(" "),
        terms,
      ),
    );
  };
  const findSpools = async (): Promise<Spool[]> => {
    if (!terms.length || narrowsAttempts || f.person || when) return [];
    const rows = await db
      .select({ spool: spools, slot: amsSlots.slot })
      .from(spools)
      .leftJoin(amsSlots, eq(amsSlots.spoolId, spools.id))
      .where(isNull(spools.deletedAt));
    const hits = rows.map((row) => toApiSpool(row.spool, row.slot)).filter((spool) => spoolMatches(spool, terms));
    if (!hits.length) return [];
    const grams = await gramsFor(
      db,
      env.DB,
      rows.filter((row) => hits.some((hit) => hit.id === row.spool.id)).map((row) => row.spool),
    );
    return hits.slice(0, 6).map((hit) => {
      const row = rows.find((r) => r.spool.id === hit.id);
      return row ? toApiSpool(row.spool, row.slot, grams.get(hit.id)) : hit;
    });
  };
  if (!terms.length && !narrowsAttempts && !f.person && !when) return empty;

  const filter = attemptFilters({ ...f, outcome });
  const span = when
    ? { sql: " AND a.printed_at >= ? AND a.printed_at < ?", params: [when.from, when.to] }
    : { sql: "", params: [] };
  if (!terms.length) {
    // Filters alone: the newest attempts that pass them.
    const rows = await all<{ id: string }>(env, {
      sql: `SELECT a.id FROM attempts AS a JOIN items AS i ON i.id = a.item_id
        WHERE a.deleted_at IS NULL AND i.deleted_at IS NULL${filter.sql}${span.sql}
        ORDER BY a.printed_at DESC LIMIT ${LIMIT.attempts}`,
      params: [...filter.params, ...span.params],
    });
    return {
      ...empty,
      attempts: await attemptHits(
        db,
        rows.map((row) => row.id),
      ),
      recipes: f.material ? await findRecipes() : [],
    };
  }

  const match = ftsQuery(terms, custom);
  const itemSpan = when
    ? { sql: " AND i.created_at >= ? AND i.created_at < ?", params: [when.from, when.to] }
    : { sql: "", params: [] };
  const commentSpan = when
    ? { sql: " AND c.created_at >= ? AND c.created_at < ?", params: [when.from, when.to] }
    : { sql: "", params: [] };
  // A question about what worked puts attempts that worked first (and about what failed, the ones that didn't).
  const prefers = intent === "failed" ? FAILED_FIRST : WORKED_FIRST;
  const [attemptRows, itemRows, commentRows] = await Promise.all([
    all<{ id: string }>(env, {
      sql: `SELECT a.id FROM search
        JOIN attempts AS a ON a.id = search.ref_id
        JOIN items AS i ON i.id = a.item_id
        WHERE search MATCH ? AND search.kind = 'attempt' AND a.deleted_at IS NULL AND i.deleted_at IS NULL${filter.sql}${span.sql}
        ORDER BY ${RANK} * ${prefers}, a.printed_at DESC LIMIT ${LIMIT.attempts}`,
      params: [match, ...filter.params, ...span.params],
    }),
    // Outcome, material and tag describe attempts: with one of them on, only attempts are found.
    narrowsAttempts
      ? Promise.resolve([])
      : all<{ id: string; snippet: string | null }>(env, {
          sql: `SELECT i.id, snippet(search, 4, ?, ?, '…', 16) AS snippet FROM search
            JOIN items AS i ON i.id = search.ref_id
            WHERE search MATCH ? AND search.kind = 'item' AND i.deleted_at IS NULL${f.person ? ` AND ${itemCreditedSql("i")} = ?` : ""}${itemSpan.sql}
            ORDER BY ${RANK}, i.created_at DESC LIMIT ${LIMIT.found * 2}`,
          params: [SNIPPET_OPEN, SNIPPET_CLOSE, match, ...(f.person ? [f.person] : []), ...itemSpan.params],
        }),
    // What the two of you said in a thread (migrations/0022_comment-search.sql): found as the item it belongs to.
    narrowsAttempts
      ? Promise.resolve([])
      : all<{
          id: string;
          item_id: string;
          author_id: string;
          via: string | null;
          created_at: number;
          snippet: string;
        }>(env, {
          sql: `SELECT c.id, c.item_id, c.author_id, c.via, c.created_at, snippet(search, 4, ?, ?, '…', 16) AS snippet FROM search
            JOIN comments AS c ON c.id = search.ref_id
            JOIN items AS i ON i.id = c.item_id
            WHERE search MATCH ? AND search.kind = 'comment' AND c.deleted_at IS NULL AND i.deleted_at IS NULL${f.person ? ` AND (${itemCreditedSql("i")} = ? OR c.author_id = ?)` : ""}${commentSpan.sql}
            ORDER BY ${RANK}, c.created_at DESC LIMIT ${LIMIT.items * 2}`,
          params: [
            SNIPPET_OPEN,
            SNIPPET_CLOSE,
            match,
            ...(f.person ? [f.person, f.person] : []),
            ...commentSpan.params,
          ],
        }),
  ]);
  // An item that matched on its own words keeps its note's snippet; one found only by a comment shows the best comment.
  const found: Array<Pick<ItemHit, "snippet" | "comment"> & { id: string }> = itemRows.map((row) => ({
    id: row.id,
    snippet: row.snippet || null,
    comment: null,
  }));
  const seen = new Set(found.map((row) => row.id));
  for (const row of commentRows) {
    if (seen.has(row.item_id)) continue;
    seen.add(row.item_id);
    found.push({
      id: row.item_id,
      snippet: row.snippet || null,
      comment: { id: row.id, authorId: row.author_id, via: row.via, createdAt: row.created_at },
    });
  }
  // Whether any attempt that went wrong has these words, whatever the few listed are: a common word can fill the list
  // with successes. Only a question about what went wrong, with no outcome picked, asks.
  const failureFound =
    intent === "failed" && !f.outcome
      ? await (async () => {
          const wrong = attemptFilters({ ...f, outcome: "failures" });
          const rows = await all<{ one: number }>(env, {
            sql: `SELECT 1 AS one FROM search
              JOIN attempts AS a ON a.id = search.ref_id
              JOIN items AS i ON i.id = a.item_id
              WHERE search MATCH ? AND search.kind = 'attempt' AND a.deleted_at IS NULL AND i.deleted_at IS NULL${wrong.sql}${span.sql} LIMIT 1`,
            params: [match, ...wrong.params, ...span.params],
          });
          return rows.length > 0;
        })()
      : undefined;
  const [attemptList, itemList, recipeList, twistList, spoolList] = await Promise.all([
    withCoachIdeas(
      db,
      await attemptHits(
        db,
        attemptRows.map((row) => row.id),
      ),
      terms,
    ),
    itemHits(db, found),
    findRecipes(),
    findTwists(),
    findSpools(),
  ]);
  // A word in the title says more than one in a note, however rare it is there (bm25 weighs a word by how rare it is in
  // its column, and "hook" is common in titles): within what was found, titles that match come first, order kept.
  const inTitle = <T extends { item: { title: string | null }; attempt?: { outcome: string | null } }>(
    hits: T[],
  ): T[] => {
    const titled = (hit: T) => (highlight(hit.item.title ?? "", terms).some((piece) => piece.match) ? 0 : 1);
    // An attempt's place by outcome stays as the query ordered it (what worked, or failed, leads by its weight): the
    // attempts of one outcome only trade places among themselves, titles first.
    const groups = new Map<string | null, T[]>();
    for (const hit of hits) {
      const key = hit.attempt ? hit.attempt.outcome : null;
      groups.set(key, [...(groups.get(key) ?? []), hit]);
    }
    for (const [key, group] of groups) {
      groups.set(
        key,
        group
          .map((hit, order) => ({ hit, order }))
          .sort((x, y) => titled(x.hit) - titled(y.hit) || x.order - y.order)
          .map(({ hit }) => hit),
      );
    }
    const next = new Map<string | null, number>();
    return hits.map((hit) => {
      const key = hit.attempt ? hit.attempt.outcome : null;
      const at = next.get(key) ?? 0;
      next.set(key, at + 1);
      return groups.get(key)?.[at] as T;
    });
  };
  return {
    builds: inTitle(itemList.filter((hit) => hit.item.stage !== "idea")).slice(0, LIMIT.found),
    ideas: inTitle(itemList.filter((hit) => hit.item.stage === "idea")).slice(0, LIMIT.found),
    attempts: inTitle(attemptList),
    recipes: recipeList,
    twists: twistList,
    spools: spoolList,
    ...(failureFound === undefined ? {} : { failureFound }),
  };
}

/**
 * How much more an attempt's score counts for its outcome (bm25 is negative: more is better). Worked attempts
 * come before partly and failed ones, so a settings question leads with what to copy.
 */
const WORKED_FIRST = "CASE a.outcome WHEN 'success' THEN 1.5 WHEN 'partial' THEN 1.0 ELSE 0.8 END";
const FAILED_FIRST = "CASE a.outcome WHEN 'failed' THEN 1.5 WHEN 'partial' THEN 1.2 ELSE 0.8 END";

/**
 * Words that are exactly a tag ("Maker Faire", "#40C3") ask for that tag's ideas and builds: every one of them is as
 * relevant as the next (the ranking would only weigh how long their notes are), so they list newest first, the way
 * they were caught at the event, ahead of anything else the words found, which keeps its order.
 */
export function tagHitsNewestFirst<T extends { item: { createdAt: number }; tags?: string[] }>(
  hits: T[],
  q: string,
): T[] {
  const key = tagKey(q);
  if (!key) return hits;
  const tagged = hits.filter((hit) => hit.tags?.some((tag) => tagKey(tag) === key));
  if (!tagged.length) return hits;
  return [
    ...tagged.sort((a, b) => b.item.createdAt - a.item.createdAt),
    ...hits.filter((hit) => !tagged.includes(hit)),
  ];
}

/**
 * Search, filter chips and "what worked last time". Search runs on the FTS5
 * index (migrations/0003_search.sql), which triggers keep up to date.
 */
export const searchRoutes = new Hono<AppEnv>()
  .get("/search", async (c) => {
    const parsed = searchQuery.safeParse(c.req.query());
    if (!parsed.success) return apiError(c, 400, "invalid", "That search couldn't be read.");
    const { q = "", closest: wantClosest, ...f } = parsed.data;
    const db = c.var.db;
    const people = await db.select({ id: users.id, name: users.name }).from(users);
    const forWhom = await db.selectDistinct({ name: items.forWhom }).from(items).where(isNull(items.deletedAt));
    // A "for" line is free text ("the kitchen"): only its words that aren't filler count as names, or "the" would stay in every question.
    const known = [
      ...words(people.map((row) => row.name ?? "").join(" ")),
      ...words(forWhom.map((row) => row.name ?? "").join(" ")).filter((word) => !isFiller(word)),
    ];
    const read = parseQuery(q, Date.now(), known);
    // Every word of a name counts ("Carl Oscar's idea": carl and oscar are both Carl Oscar).
    const nameWords = people.map((person) => ({ id: person.id, words: words(person.name) }));
    const named = splitNames(
      read.terms,
      nameWords.flatMap((person) => person.words),
    );
    // "Marie's idea about the coffee clips": a first name narrows to what that person wrote, unless that finds nothing.
    const whose = nameWords.filter((person) => person.words.some((word) => named.names.includes(word)));
    // Only a name beside other words narrows; "Sam" alone is a word to find (a build called "Sam's coaster").
    const personFromWords = whose.length === 1 && named.terms.length > 0 ? whose[0]?.id : undefined;
    const custom = await db.select({ kind: tags.kind, slug: tags.slug, label: tags.label }).from(tags);
    const ask = (terms: SearchTerm[], narrowTo?: string) =>
      searchWith(
        c.env,
        db,
        { terms, intent: read.intent, when: read.when, ...f, person: f.person ?? narrowTo },
        custom,
      );

    let terms = read.terms;
    let result: SearchResponse | null = null;
    if (personFromWords && !f.person) {
      const narrowed = await ask(named.terms, personFromWords);
      if (hasHits(narrowed)) {
        terms = named.terms;
        result = narrowed;
      }
    }
    result ??= await ask(read.terms);
    let corrected: string | null = null;
    if (!hasHits(result) && read.terms.length) {
      // Nothing found: a typo, maybe. Correct the words from what the notebook knows.
      const known = await vocabulary(db, custom);
      const fixed = correctTerms(read.terms, known.words, known.short);
      if (fixed) {
        const retry = await ask(fixed);
        if (hasHits(retry)) {
          result = retry;
          terms = fixed;
          corrected = fixed.map((term) => term.text).join(" ");
        }
      }
    }
    // Still nothing with every word: the closest are what has the most of them, one search per word, merged.
    let closest: string[] | null = null;
    if (wantClosest && !hasHits(result) && read.terms.length > 1) {
      const each = await Promise.all(read.terms.map((term) => ask([term])));
      if (each.some(hasHits)) {
        result = mergeClosest(each);
        terms = read.terms;
        closest = read.terms.map((term) => term.text);
      }
    }
    // A problem's words ("warping", or the Warping chip): the later attempts that fixed it lead the answer. Not while
    // an outcome is picked: "Only failures" asks for the failures.
    const failureTag = f.tag
      ? [...BUILT_IN_TAGS.failure, ...custom.filter((tag) => tag.kind === "failure")].find((tag) => tag.slug === f.tag)
      : undefined;
    const problem = failureTag ? [...terms, ...searchTerms(failureTag.label)] : terms;
    const fixes = f.outcome ? [] : await fixesFor(db, result.attempts, problem, custom);
    return c.json<SearchResponse>({
      ...result,
      ideas: tagHitsNewestFirst(result.ideas, q),
      builds: tagHitsNewestFirst(result.builds, q),
      fixes,
      terms: markTerms(terms),
      corrected,
      closest,
      intent: read.intent,
      when: read.when ? { label: read.when.label, weekMonday: read.when.weekMonday } : null,
    });
  })

  /** Materials and tags in use, most used first: the journal's and search's chips. */
  .get("/facets", async (c) => {
    const live = "a.deleted_at IS NULL AND i.deleted_at IS NULL";
    const [materials, tagRows] = await Promise.all([
      all<{ material: string; count: number }>(c.env, {
        // Named "material", not "value": GROUP BY would read json_each's own value column.
        sql: `SELECT upper(trim(json_extract(f.value, '$.type'))) AS material, count(DISTINCT a.id) AS count
          FROM attempts AS a JOIN items AS i ON i.id = a.item_id, json_each(a.settings, '$.filaments') AS f
          WHERE ${live} AND trim(coalesce(json_extract(f.value, '$.type'), '')) != ''
          GROUP BY material ORDER BY count DESC, material LIMIT 12`,
        params: [],
      }),
      all<{ kind: TagKind; slug: string; count: number }>(c.env, {
        sql: `SELECT kind, slug, count(*) AS count FROM (
            SELECT 'failure' AS kind, t.value AS slug FROM attempts AS a JOIN items AS i ON i.id = a.item_id, json_each(a.failure_tags) AS t WHERE ${live}
            UNION ALL
            SELECT 'success' AS kind, t.value AS slug FROM attempts AS a JOIN items AS i ON i.id = a.item_id, json_each(a.success_notes) AS t WHERE ${live}
          ) GROUP BY kind, slug ORDER BY count DESC, slug LIMIT 24`,
        params: [],
      }),
    ]);
    return c.json<FacetsResponse>({
      materials: materials.map((row) => ({ value: row.material, count: row.count })),
      tags: tagRows,
    });
  })

  /**
   * The latest attempts that worked with this material, the build's own
   * first: what to start from. Without a material, only the build's own.
   */
  .get("/what-worked", async (c) => {
    const parsed = whatWorkedQuery.safeParse(c.req.query());
    if (!parsed.success) return apiError(c, 400, "invalid", "That question couldn't be read.");
    const { item, material: type } = parsed.data;
    const rows = await all<{ id: string; same: number }>(c.env, {
      sql: `SELECT a.id, a.item_id = ? AS same FROM attempts AS a JOIN items AS i ON i.id = a.item_id
        WHERE a.deleted_at IS NULL AND i.deleted_at IS NULL AND a.outcome = '${OUTCOMES[0]}'
        ${type ? "" : "AND a.item_id = ?"}${attemptFilters({ material: type }).sql}
        ORDER BY same DESC, a.printed_at DESC LIMIT 3`,
      params: [item, ...(type ? [] : [item]), ...attemptFilters({ material: type }).params],
    });
    const hits = await attemptHits(
      c.var.db,
      rows.map((row) => row.id),
    );
    return c.json<WhatWorkedResponse>({
      matches: hits.map((hit) => ({ ...hit, sameBuild: hit.item.id === item })),
      recipes: type ? recipesFor(await liveRecipes(c.var.db), { material: type }).slice(0, 3) : [],
    });
  });

/** For the OpenAPI document (worker/openapi). */
export { searchQuery, whatWorkedQuery };

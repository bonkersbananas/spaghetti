/**
 * Which build a print the printer bridge saw belongs to (decision 0076). Pure: the Worker runs it when the bridge
 * files a print and when someone asks "which build is this?"; the screens use its words for the reason.
 *
 * Everything it knows is something a person could check: the print's name against the builds' files and titles, a
 * file downloaded or opened in Bambu Studio just before the print began, the printer's estimate against the file's,
 * and a build that was started moments before with nothing printed yet. Each counts for points; the reasons are kept
 * with the score so the app can say why it guessed. One build well ahead of the rest is a match and the print goes
 * there; a few close ones are suggestions to pick from; nothing is nothing, and the print starts a build of its own.
 */
import type { ItemStage } from "./api.ts";

const MINUTE = 60_000;

/** What the printer said about a print. */
export interface PrintFacts {
  /** The job's name as the printer reports it ("UOBF-fit-test-ring(2)"), or a file's name. */
  name: string | null;
  /** When it began, epoch ms. */
  startedAt: number;
  /** The printer's own estimate at the start, minutes (newer bridges send it). */
  estimateMinutes?: number | null;
  /** The id of the Spaghetti file the print's .gcode.3mf says it came from (only when the bridge read the file). */
  fileId?: string | null;
}

/** A file a candidate holds: kept with it, or printed in one of its attempts. */
export interface CandidateFile {
  id: string;
  name: string;
  /** The slicer's estimate, when the file said. */
  estimatedMinutes?: number | null;
  /** Set for an attempt's file: which attempt printed it. */
  attempt?: number;
  /** When it was added to the build or idea (kept files only, epoch ms). */
  addedAt?: number | null;
}

/** A file of a candidate that someone took away to print: downloaded, or opened in Bambu Studio. */
export interface CandidateSend {
  fileId: string;
  at: number;
  how: SendHow;
}

export type SendHow = "download" | "studio";

/** An idea or a build in progress that a print might belong to. */
export interface MatchCandidate {
  id: string;
  title: string | null;
  stage: ItemStage;
  /** When it became a build. */
  startedAt: number | null;
  /** When it was made (an idea's age, for "made just before"). */
  madeAt?: number | null;
  /**
   * When a person last put one of the printer's prints in it (answered "which build?" or moved it here), while that
   * print is still in it: the next print of a run goes where the last one went.
   */
  placedAt?: number | null;
  /** How many attempts it has, not counting deleted ones. */
  attempts: number;
  files: CandidateFile[];
  sends: CandidateSend[];
  /**
   * The names the printer gave the prints already in it, newest first: only prints a person placed or kept here, or
   * the app filed here, never one still asking which build it is.
   */
  prints?: CandidatePrint[];
  /** A build the printer made for a print that still asks which build it is: offered, never matched into. */
  unplaced?: boolean;
  /** Still `unplaced`, but a person has put a model in it (decision 0093): a print may be matched into it. */
  reopened?: boolean;
}

/** A print already in a candidate: the job's name as the printer said it, and which attempt it is. */
export interface CandidatePrint {
  name: string;
  attempt: number;
  /**
   * The printer's own print in the build it made for it, which still asks which build that is (decision 0107): its name
   * is no evidence for the build, except for a reprint of exactly that name soon after, which joins it.
   */
  own?: true;
  /** When it began: an `own` print only counts as repeated within `OWN_REPRINT_WITHIN_MS`. */
  at?: number;
}

/**
 * How long after a print that still asks which build it is an exact reprint joins its build (decision 0107): about the
 * life of the question on Today. A reprint after longer may be another thing from a file of the same name.
 */
export const OWN_REPRINT_WITHIN_MS = 7 * 24 * 60 * 60_000;

/** One reason a print may belong to a build, as a person would check it. */
export type MatchReason =
  /** The print's file says it is this one of ours (sliced here, the bridge read it). */
  | { kind: "marker"; file: string }
  /** The same file by name (copies such as "(2)" count): kept with the build, or printed in attempt N. */
  | { kind: "file"; file: string; attempt?: number }
  /** A file whose name shares most of its words with the print's. */
  | { kind: "like-file"; file: string }
  /** An earlier print in this build had the same name (copies and versions aside), or (`like`) one much like it. */
  | { kind: "printed"; name: string; attempt: number; like?: boolean; exact?: true; own?: true; plate?: number | null }
  /** Claude's pick when the matcher wasn't sure (decision 0080): never scored, never placed without a person's yes. */
  | { kind: "claude"; why: string }
  /** The build's title is the print's name. */
  | { kind: "title"; exact?: true }
  /** The build's title shares most of its words with the print's name. */
  | { kind: "words" }
  /**
   * One of its files was downloaded or opened in Bambu Studio this long before the print began; `unrelated` when its
   * name has nothing in common with the print's (likely another print's file, so it counts for little).
   */
  | { kind: "sent"; file: string; how: SendHow; minutes: number; unrelated?: boolean }
  /** The printer's estimate is the file's, give or take a little. */
  | { kind: "estimate"; file: string; minutes: number }
  /** Started (or last touched) just before the print, with nothing printed yet. */
  /** `idea`: only an idea made moments before (not a build started, nor a model added): no firm reason on its own. */
  | { kind: "fresh"; idea?: true }
  /**
   * A person put an earlier print of the printer's in this build this long before the print began; `waiting` when
   * nobody did: it is the printer's own build for another print, still asking which build that is.
   */
  | { kind: "run"; minutes: number; after?: boolean; waiting?: boolean }
  /**
   * The build's title (or a file of it) has one word in common with the print's name; `phrase` when it is more than
   * one: two words next to each other in both ("bow tie"), or one name's word written as two in the other
   * ("teabag", "tea bag"). Enough to ask with, never to file.
   */
  | { kind: "kin"; word: string; phrase?: true };

export interface ScoredCandidate {
  itemId: string;
  score: number;
  /** Strongest first. */
  reasons: MatchReason[];
}

/** Where a print goes: straight into one build, a few to choose from, or none that fits. */
export type Placement =
  { kind: "match"; best: ScoredCandidate } | { kind: "ask"; suggestions: ScoredCandidate[] } | { kind: "none" };

/** The points each reason is worth. A name and a fresh start (70) is a match; a name alone (60) asks. */
export const POINTS = {
  marker: 100,
  file: 60,
  /** A copy whose name only adds a number ("ring-2"): very likely, not certain. */
  fileVariant: 50,
  likeFile: 25,
  /** An earlier print of the build had the same name, or one much like it. */
  printed: 55,
  likePrinted: 30,
  title: 45,
  words: 20,
  sentSoon: 45,
  sentHours: 25,
  sentDay: 10,
  /** A file taken away just before whose name has nothing in common with the print's: it was likely another. */
  sentUnrelated: 10,
  estimate: 15,
  fresh: 10,
  /** A person put the last print of the run in this build: likely where the next goes, with a word or a name to back it. */
  run: 15,
  /** One word in common with the build's title or file: little alone, enough to ask with a fresh build or a run. */
  kin: 15,
  /** Two words in a row, or a compound and its two words, in common: enough to offer the build as a question. */
  kinPhrase: 25,
} as const;

/** A print put in a build by a person is part of the run for this long, before or after the print began. */
const RUN_WITHIN_MINUTES = 6 * 60;

/** A match needs this many points, and this lead over the next build. */
export const MATCH_SCORE = 70;
export const MATCH_LEAD = 30;
/** A suggestion needs this many points; at most this many are offered. */
export const SUGGEST_SCORE = 25;
export const MAX_SUGGESTIONS = 3;

/** The plate number a job's name ends with ("Taca_-_amendoins_plate_2"), or null. */
export function plateIn(name: string): number | null {
  const bare = name
    .trim()
    .replace(/\.(gcode\.3mf|3mf|gcode|bgcode)$/i, "")
    .replace(/\s*\(\d{1,3}\)$/, "");
  const found = /[\s_-]*plate[\s_-]*(\d{1,3})$/i.exec(bare);
  return found?.[1] ? Number(found[1]) : null;
}

/** Names that say nothing about what is printed. */
const MEANINGLESS = new Set(["", "untitled", "model", "plate", "print", "project", "new project", "object", "part"]);

/** The endings of the files a name may come from. */
const FILE_ENDING = /\.(gcode\.3mf|3mf|gcode|bgcode|stl|step|stp|obj)$/i;

/**
 * The last part of a file path, and any other name whole. A print's name is the printer's job name, and MakerWorld
 * titles often hold " / " ("Scraper for P1S / P2S / X2D"): only a real path is cut, one that starts at a root, a
 * drive or "./", or that names a file ("cache/bath-boat.gcode.3mf") with no space beside the slash.
 */
export function lastPart(name: string): string {
  const rooted = /^(?:[a-z]:)?[\\/]|^\.{1,2}[\\/]|^~[\\/]/i.test(name);
  const filePath = FILE_ENDING.test(name.trim()) && /\S[\\/]\S/.test(name);
  return rooted || filePath ? (name.split(/[\\/]/).pop() ?? name) : name;
}

/**
 * A print's or a file's name as one comparable key: the last part of a path, no extension (.gcode.3mf, .3mf, .gcode,
 * .stl, .step, .obj), no copy suffix ("(2)", " (1)", " copy"), no "_plate_2", no accents (UÖBF → uobf), lower case,
 * and any run of separators one space. "UOBF-fit-test-ring(2)" and "UOBF-fit-test-ring.3mf" are both
 * "uobf fit test ring".
 */
export function printKey(name: string | null | undefined): string {
  if (!name) return "";
  // A copy's number in parentheses goes wherever it is ("shelf-peg-v5(2)-print" is "shelf-peg-v5-print").
  let key = lastPart(name)
    .replace(/\s*\(\d{1,3}\)/g, " ")
    .trim();
  for (let round = 0; round < 4; round++) {
    const before = key;
    key = key
      .replace(/\.(gcode\.3mf|3mf|gcode|bgcode|stl|step|stp|obj)$/i, "")
      .replace(/\s*\(\d{1,3}\)$/, "")
      .replace(/[\s_-]*copy(\s*\d{1,3})?$/i, "")
      .replace(/[\s_-]*plate[\s_-]*\d{1,3}$/i, "")
      .trim();
    if (key === before) break;
  }
  return key
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** "uobf fit test ring 2" → "uobf fit test ring": a trailing small number some browsers add to a copy ("ring-2"). */
const withoutCopyNumber = (key: string) => key.replace(/ (\d{1,2})$/, "");

/**
 * Whether `copy` is `name` with a browser's copy number (one digit: "-2") added after a number that is part of the
 * name, or after two: "ring 12 2" of "ring 12" and of "ring". One way only, and a two-digit tail is never one, so
 * "gear 12" is never "gear 24" and a size pair "box 20 10" is not "box 20".
 */
function isCopyOf(copy: string, name: string): boolean {
  const once = copy.replace(/ \d$/, "");
  if (once === copy) return false;
  return once === name || once.replace(/ \d{1,2}$/, "") === name;
}

/** One-word names of things everyone prints: a model of that name added just before says nothing about a print's. */
const GENERIC = new Set(["benchy", "3dbenchy", "cube", "cylinder", "sphere", "calibration", "benchmark"]);

/**
 * A name that says which thing it is: at least two words that are not function words or parts ("robot head base"),
 * or one long word that is not a common one ("organizer"). "base", "lid", "cube" and "3dbenchy" are in every project.
 */
function distinctName(key: string): boolean {
  const words = coreKey(key)
    .split(" ")
    .filter((word) => word && !/^\d+[a-z]*$/.test(word) && !STOPWORDS.has(word));
  if (words.length >= 2) return true;
  const only = words[0];
  return !!only && only.length >= 8 && !GENERIC.has(only);
}

/**
 * A title long enough that the same name is no coincidence (decision 0091): two words or twelve letters once its
 * filler is gone. "Ring" and "Test" are in every project and still ask.
 */
function distinctTitle(loose: string): boolean {
  return loose.split(" ").filter(Boolean).length >= 2 || loose.replace(/ /g, "").length >= 12;
}

/** A name that says nothing about the thing: "Untitled", "Model", "Part 2" (a copy of one is no better). */
const meaningless = (key: string) => MEANINGLESS.has(key) || MEANINGLESS.has(withoutCopyNumber(key));

/** Words a print's name gains on the way to the printer that say nothing about what it is ("…-print", "…_final"). */
const FILLER = new Set(["print", "prints", "printing", "printed", "final", "copy", "gcode"]);

/**
 * A key without its filler words: "shelf peg v5 print" (from "Shelf-peg-v5(2)-print", whose copy number printKey
 * drops) is "shelf peg v5", the name of the file it was sliced from.
 */
export function looseKey(key: string): string {
  return key
    .split(" ")
    .filter((word) => word && !FILLER.has(word))
    .join(" ");
}

/** "hooks" → "hook", "boxes" → "box", "trays" → "tray", "assemblies" → "assembly"; "brass" stays. */
function stem(word: string): string {
  if (word.length <= 3 || /\d/.test(word)) return word;
  if (word.endsWith("ies") && word.length > 4) return `${word.slice(0, -3)}y`;
  if (/(x|ch|sh|ss)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith("s") && !/(ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

/** A version ("v3", "v2b", "rev2", "ver3"): what changes between tries of the same thing. */
const versionish = (word: string) => /^(v|rev|ver)\d+[a-z]?$/.test(word);

/**
 * A number in a name ("24", "20mm", "2025"): a size, a count or a year says which thing it is, so two names with
 * different numbers are different things ("gear 24" is not "gear 12").
 */
const numberish = (word: string) => /^\d+[a-z]*$/.test(word);

/** Both names have numbers, and not the same ones: whatever else they share, they are different things. */
function numbersDiffer(a: string, b: string): boolean {
  const left = [...new Set(a.split(" ").filter(numberish))].sort().join(" ");
  const right = [...new Set(b.split(" ").filter(numberish))].sort().join(" ");
  return !!left && !!right && left !== right;
}

/**
 * What a name is about, as words: no filler or versions, each word in its simplest form (numbers stay). "Lamp shades"
 * and "Lamp-shade-v5(2)-print" are both "lamp shade".
 */
export function coreKey(key: string): string {
  return looseKey(key)
    .split(" ")
    .filter((word) => word && !versionish(word) && !FILLER.has(word))
    .map(stem)
    .join(" ");
}

/** Whether two names share at least one word of what they are about (no filler or versions). */
function related(a: string, b: string): boolean {
  const words = new Set(coreKey(a).split(" ").filter(Boolean));
  return coreKey(b)
    .split(" ")
    .some((word) => word && words.has(word));
}

/**
 * Words that are in many names and say nothing about which thing it is: function words (English, and Swedish folded
 * to plain letters: "för" is "for"), the names that stand for no thing (see MEANINGLESS), materials, units, sizes and
 * the parts every print has. They never make two names kin.
 */
const STOPWORDS = new Set(
  (
    "the and for with from into onto over under your our my his her its this that these those are was has have not but " +
    "och med till for att det den ett som har pa av om fran till pla petg abs asa tpu pet pc nylon pva hips " +
    "mm cm inch inches gram grams plate plates base bases test tests part parts piece pieces set kit model models " +
    "print prints project object new old copy final small large medium big mini tiny top bottom side left right " +
    "front back one two three four five six seven eight nine ten " +
    "eller efter mellan about other where which there their after before red blue green yellow black white grey gray " +
    "orange purple pink brown silver gold"
  ).split(" "),
);

/** A word of the print's name this long is one written without separators ("letrasbubblecursivaa1"), not a word. */
const GLUED_LENGTH = 14;

/** A word that may be one half of a compound or one word of a phrase: letters only, three or more, and not a stop word. */
const phraseWord = (word: string) => word.length >= 3 && /^\p{L}+$/u.test(word) && !STOPWORDS.has(word);

/**
 * A job name with its camelCase split into words ("LidTeabagBox" is "Lid Teabag Box"): a name written that way holds
 * words printKey would glue together. Only for finding words in common: never for comparing whole names.
 */
export function spacedName(name: string | null | undefined): string {
  return name ? shownName(name).replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2") : "";
}

/** One thing a print's name has in common with a title or a file's name. */
interface SharedWord {
  word: string;
  /** More than one word: two in a row, or a compound against its two words. */
  phrase?: true;
}

/**
 * What a print's name has in common with any of these names, the strongest first: two words in a row ("bow tie"), a
 * compound against its two words ("teabag" for "tea bag", either way round), else the first single word (a letter word
 * of three or more letters, in its simplest form). Null when there is none.
 */
function sharedWord(printKeyValue: string, names: ReadonlyArray<string | null | undefined>): SharedWord | null {
  const ours = coreKey(printKeyValue).split(" ").filter(Boolean);
  const all = ours.filter((word) => word.length >= 3 && /^\p{L}/u.test(word) && !STOPWORDS.has(word));
  const words = all.filter((word) => !/\d/.test(word));
  if (!all.length) return null;
  const keys = names.flatMap((name) => {
    const key = printKey(name);
    return key && !meaningless(key) && !numbersDiffer(printKeyValue, key) ? [coreKey(key).split(" ")] : [];
  });
  const pairs = (list: string[]) => list.slice(1).map((word, i) => [list[i] as string, word] as const);
  /** Each two words in a row of a name that may be a compound written apart, with the compound. */
  const compounds = (list: string[]) =>
    pairs(list).flatMap(([a, b]) =>
      phraseWord(a) && phraseWord(b) && a.length + b.length >= 6 ? [{ glued: a + b, spaced: `${a} ${b}` }] : [],
    );
  for (const theirs of keys) {
    // Two words in a row in both.
    for (const [a, b] of pairs(ours)) {
      if (phraseWord(a) && phraseWord(b) && pairs(theirs).some(([x, y]) => x === a && y === b)) {
        return { word: `${a} ${b}`, phrase: true };
      }
    }
    // A compound in one, its two words in the other: "teabag" and "tea bag".
    for (const { glued, spaced } of compounds(theirs)) if (ours.includes(glued)) return { word: spaced, phrase: true };
    for (const { glued } of compounds(ours)) if (theirs.includes(glued)) return { word: glued, phrase: true };
  }
  for (const theirs of keys) {
    const found = words.find((word) => theirs.includes(word));
    if (found) return { word: found };
  }
  // A name written without separators ("letrasbubblecursivaa1") holds a long word of theirs ("bubble") whole.
  for (const theirs of keys) {
    for (const word of theirs) {
      if (word.length < 5 || !/^\p{L}+$/u.test(word) || STOPWORDS.has(word)) continue;
      if (all.some((glued) => glued.length >= GLUED_LENGTH && glued.includes(word))) return { word };
    }
  }
  return null;
}

/** How many of the words two keys have in common, over all their words (0–1). */
function overlap(a: string, b: string): number {
  const left = new Set(a.split(" ").filter(Boolean));
  const right = new Set(b.split(" ").filter(Boolean));
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared++;
  return shared / (left.size + right.size - shared);
}

/**
 * How well two names agree: the same key; the same but for a copy's number or filler ("ring-2", "ring-print"); or
 * about the same thing (the same words but for versions and plurals, or most words in common). Names with different
 * numbers never agree.
 */
function nameMatch(print: string, other: string, share: number): "same" | "variant" | "like" | null {
  if (!print || !other) return null;
  if (print === other) return "same";
  // A copy's number comes first: "multicolor-12-2" is a copy of "multicolor-12" even though they have numbers.
  if (isCopyOf(print, other) || isCopyOf(other, print)) return "variant";
  // Different sizes, counts or years are different things, never a match.
  if (numbersDiffer(print, other)) return null;
  if (withoutCopyNumber(print) === other || print === withoutCopyNumber(other)) return "variant";
  const loose = looseKey(print);
  if (loose && loose === looseKey(other)) return "variant";
  const core = coreKey(print);
  const otherCore = coreKey(other);
  if (core && core === otherCore) return "like";
  if (alike(print, other, share) || (core && otherCore && alike(core, otherCore, share))) return "like";
  return null;
}

/** Shares most words: at least two of them, and three quarters of all (for a title, three fifths). */
function alike(a: string, b: string, share: number): boolean {
  const shared = a.split(" ").filter((word) => word && b.split(" ").includes(word)).length;
  return shared >= 2 && overlap(a, b) >= share;
}

/** A file taken away this long before the print, whose name agrees with the print's (or the print has none). */
function sendPoints(minutes: number, unrelated = false): number {
  if (unrelated) return minutes <= 30 ? POINTS.sentUnrelated : 0;
  if (minutes <= 30) return POINTS.sentSoon;
  if (minutes <= 3 * 60) return POINTS.sentHours;
  if (minutes <= 24 * 60) return POINTS.sentDay;
  return 0;
}

const reasonWeight = (reason: MatchReason): number => {
  switch (reason.kind) {
    case "marker":
      return POINTS.marker;
    case "file":
      return POINTS.file;
    case "sent":
      return sendPoints(reason.minutes, reason.unrelated);
    case "printed":
      return reason.like ? POINTS.likePrinted : POINTS.printed;
    case "claude":
      return 1000;
    case "title":
      return POINTS.title;
    case "like-file":
      return POINTS.likeFile;
    case "words":
      return POINTS.words;
    case "estimate":
      return POINTS.estimate;
    case "fresh":
      return POINTS.fresh;
    case "run":
      return POINTS.run;
    case "kin":
      return reason.phrase ? POINTS.kinPhrase : POINTS.kin;
  }
};

/** One candidate's score and reasons for this print. */
export function scoreCandidate(print: PrintFacts, candidate: MatchCandidate): ScoredCandidate {
  const key = printKey(print.name);
  const named = !meaningless(key);
  // A printer's build a person has put a model in is still named after its own print, which says nothing of another.
  const title = candidate.reopened ? null : candidate.title;
  const reasons: MatchReason[] = [];
  let score = 0;

  // When the file that has the print's name was added: a model added just before the print is what is being printed.
  let namedFileAddedAt: number | null = null;
  const marked = print.fileId ? candidate.files.find((file) => file.id === print.fileId) : undefined;
  if (marked) {
    reasons.push({ kind: "marker", file: marked.name });
    score += POINTS.marker;
  }

  // The best name among its files: the same file beats a copy of it, which beats one named much like it.
  if (named && !marked) {
    let best: { file: CandidateFile; how: "same" | "variant" | "like" } | null = null;
    const rank = { same: 3, variant: 2, like: 1 } as const;
    for (const file of candidate.files) {
      const fileKey = printKey(file.name);
      if (meaningless(fileKey)) continue;
      const how = nameMatch(key, fileKey, 0.75);
      // A file kept with the build counts before an attempt's, and a later attempt before an earlier one.
      if (how && (!best || rank[how] > rank[best.how])) best = { file, how };
    }
    if (best?.how === "same" || best?.how === "variant") {
      namedFileAddedAt = best.file.addedAt ?? null;
      reasons.push({
        kind: "file",
        file: best.file.name,
        ...(best.file.attempt ? { attempt: best.file.attempt } : {}),
      });
      score += best.how === "same" ? POINTS.file : POINTS.fileVariant;
    } else if (best?.how === "like") {
      reasons.push({ kind: "like-file", file: best.file.name });
      score += POINTS.likeFile;
    }
  }

  // The prints already in it, as the printer named them: a print named like them is very likely the next of them.
  if (named && candidate.prints?.length) {
    let best: { print: CandidatePrint; like: boolean; exact: boolean } | null = null;
    for (const earlier of candidate.prints) {
      const earlierKey = printKey(earlier.name);
      if (meaningless(earlierKey)) continue;
      // The same key to the letter, not a copy or a version of it (decision 0096): a reprint of the same plate.
      const exact = earlierKey === key;
      // The printer's own print in a build nobody has placed says nothing, but when it is the very same plate, soon
      // after, with a name of its own (decision 0107): nothing else about it counts.
      // A build a person put a model in is judged by what they added alone (decision 0093), so its own print says nothing.
      if (
        earlier.own &&
        (candidate.reopened ||
          !(exact && distinctTitle(looseKey(key)) && print.startedAt - (earlier.at ?? 0) <= OWN_REPRINT_WITHIN_MS))
      ) {
        continue;
      }
      const how = nameMatch(key, earlierKey, 0.75);
      // The newest of the best: they come newest first. But the print that asks here, repeated to the letter, before
      // any a person moved in: it is what a reprint joins (decision 0108).
      if (how && (!best || (best.like && how !== "like") || (earlier.own && !best.print.own)))
        best = { print: earlier, like: how === "like", exact };
    }
    if (best) {
      reasons.push({
        kind: "printed",
        name: best.print.name,
        attempt: best.print.attempt,
        ...(best.like ? { like: true } : {}),
        // A distinctive name: `placePrint` files the print here when nothing else is firm anywhere.
        ...(best.exact && distinctTitle(looseKey(key)) ? { exact: true as const } : {}),
        ...(best.print.own ? { own: true as const } : {}),
        // Another plate of the same file (printKey drops the plate): it joins, but it is not "the same print".
        ...(best.exact && plateIn(best.print.name) !== plateIn(print.name!) ? { plate: plateIn(print.name!) } : {}),
      });
      score += best.like ? POINTS.likePrinted : POINTS.printed;
    }
  }

  if (named) {
    const titleKey = printKey(title);
    if (titleKey && !meaningless(titleKey)) {
      const how = nameMatch(key, titleKey, 0.6);
      // The same words but for versions and plurals ("Lamp shades" for "lamp-shade-v3") is its name.
      if (how && (how !== "like" || coreKey(key) === coreKey(titleKey))) {
        // An idea with nothing printed in it whose title is the print's name to the letter (decision 0091): `placePrint`
        // files the print there when nothing else scores.
        const exact =
          candidate.stage === "idea" && candidate.attempts === 0 && how === "same" && distinctTitle(looseKey(key));
        reasons.push(exact ? { kind: "title", exact: true } : { kind: "title" });
        score += POINTS.title;
      } else if (how) {
        reasons.push({ kind: "words" });
        score += POINTS.words;
      }
    }
  }

  // The last print of a run went here, put by a person: the next one likely goes with it.
  if (candidate.placedAt != null && Math.abs(print.startedAt - candidate.placedAt) <= RUN_WITHIN_MINUTES * MINUTE) {
    // Before the print began, or (asked again later, once the next ones were answered) after it.
    const gap = Math.round(Math.abs(print.startedAt - candidate.placedAt) / MINUTE);
    reasons.push({
      kind: "run",
      minutes: gap,
      ...(candidate.placedAt > print.startedAt + MINUTE ? { after: true } : {}),
      ...(candidate.unplaced ? { waiting: true } : {}),
    });
    score += POINTS.run;
  }

  // One word in common with the title or a file, when no name agreed more (a part's name has a thing's name in it).
  if (named && !reasons.some((one) => one.kind !== "run")) {
    const shared = sharedWord(printKey(spacedName(print.name)), [title, ...candidate.files.map((file) => file.name)]);
    if (shared) {
      reasons.push({ kind: "kin", word: shared.word, ...(shared.phrase ? { phrase: true as const } : {}) });
      score += shared.phrase ? POINTS.kinPhrase : POINTS.kin;
    }
  }

  // Its file taken away before the print began that says the most (a minute's leeway for the two clocks): one whose
  // name has nothing in common with a named print's was most likely meant for another print, and counts for little.
  let sent: { send: CandidateSend; file: CandidateFile; minutes: number; unrelated: boolean; points: number } | null =
    null;
  for (const send of candidate.sends) {
    const file = candidate.files.find((one) => one.id === send.fileId);
    if (!file || send.at > print.startedAt + MINUTE) continue;
    const minutes = Math.max(0, Math.round((print.startedAt - send.at) / MINUTE));
    const fileKey = printKey(file.name);
    const unrelated = named && !meaningless(fileKey) && !related(key, fileKey);
    const points = sendPoints(minutes, unrelated);
    if (points && (!sent || points > sent.points || (points === sent.points && send.at > sent.send.at))) {
      sent = { send, file, minutes, unrelated, points };
    }
  }
  if (sent) {
    reasons.push({
      kind: "sent",
      file: sent.file.name,
      how: sent.send.how,
      minutes: sent.minutes,
      ...(sent.unrelated ? { unrelated: true } : {}),
    });
    score += sent.points;
  }

  const estimate = print.estimateMinutes;
  if (estimate && estimate > 0) {
    const close = candidate.files.find(
      (file) =>
        file.estimatedMinutes && Math.abs(file.estimatedMinutes - estimate) <= Math.max(2, file.estimatedMinutes * 0.1),
    );
    if (close?.estimatedMinutes) {
      reasons.push({ kind: "estimate", file: close.name, minutes: close.estimatedMinutes });
      score += POINTS.estimate;
    }
  }

  // A build (or an idea) made moments before, with nothing printed in it yet, is what someone is about to print.
  // The same goes for a file of the print's name added in those 2 hours (the model was just put in).
  const startedOrMade = candidate.stage === "building" ? candidate.startedAt : (candidate.madeAt ?? null);
  const fileAdded =
    namedFileAddedAt !== null && distinctName(key) && namedFileAddedAt <= print.startedAt + MINUTE
      ? namedFileAddedAt
      : 0;
  const madeAt = Math.max(startedOrMade ?? 0, fileAdded) || null;
  if (
    candidate.attempts === 0 &&
    !candidate.unplaced &&
    madeAt !== null &&
    madeAt <= print.startedAt + MINUTE &&
    print.startedAt - madeAt <= 2 * 60 * MINUTE &&
    score > 0
  ) {
    reasons.push(
      candidate.stage === "idea" && madeAt === startedOrMade ? { kind: "fresh", idea: true } : { kind: "fresh" },
    );
    score += POINTS.fresh;
  }

  // At equal weight a waiting print comes after a word the names share: it is the weaker thing to say.
  const waiting = (reason: MatchReason) => (reason.kind === "run" && reason.waiting ? 1 : 0);
  reasons.sort((a, b) => reasonWeight(b) - reasonWeight(a) || waiting(a) - waiting(b));
  return { itemId: candidate.id, score, reasons };
}

/**
 * Every candidate with something going for it, best first. Ties: a build in progress before an idea, then the one
 * started last, then the one with fewer attempts, then by id (so the order never changes between two looks).
 */
export function scorePrint(print: PrintFacts, candidates: readonly MatchCandidate[]): ScoredCandidate[] {
  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const building = (id: string) => (byId.get(id)?.stage === "building" ? 1 : 0);
  const started = (id: string) => byId.get(id)?.startedAt ?? 0;
  // A build the printer made for another print that still asks is offered after every build with as much going for it:
  // it holds no more than the other print's name, and the print belongs with whatever that one is put in.
  const tier = (scored: ScoredCandidate) =>
    scored.score >= SUGGEST_SCORE && byId.get(scored.itemId)?.unplaced ? 1 : scored.score >= SUGGEST_SCORE ? 0 : 2;
  return candidates
    .map((candidate) => scoreCandidate(print, candidate))
    .filter((scored) => scored.score > 0)
    .sort(
      (a, b) =>
        tier(a) - tier(b) ||
        b.score - a.score ||
        building(b.itemId) - building(a.itemId) ||
        started(b.itemId) - started(a.itemId) ||
        (byId.get(a.itemId)?.attempts ?? 0) - (byId.get(b.itemId)?.attempts ?? 0) ||
        a.itemId.localeCompare(b.itemId),
    );
}

/**
 * What a build has going for it without a shared word or a run: those only help to ask, never to file. A fresh start
 * (a build made moments before) is no more than that either: it is only given on top of something, so with nothing
 * but a word or a run under it, it is nothing firm (decision 0093).
 */
const firmScore = (scored: ScoredCandidate, soft: ReadonlyArray<MatchReason["kind"]> = ["kin", "run"]) => {
  const weight = (counts: (reason: MatchReason) => boolean) =>
    scored.reasons.reduce((sum, reason) => sum + (counts(reason) ? reasonWeight(reason) : 0), 0);
  const base = scored.score - weight((reason) => soft.includes(reason.kind));
  return base === weight((reason) => reason.kind === "fresh" && !!reason.idea) ? 0 : base;
};

/**
 * Whether a build stands in the way of an exact name filed for good (decisions 0091 and 0096): anything firm, but for a
 * file that takes about as long (decision 0108). Among a few dozen builds one nearly always does, whatever is printed.
 * The estimate still counts towards a match by points, where it backs up a name.
 */
const rivals = (scored: ScoredCandidate) => firmScore(scored, ["kin", "run", "estimate"]) > 0;

/**
 * Whether a build has the print's own name (a file, its title or an earlier print, copies aside) or its file's mark:
 * all that keeps an exact reprint from the printer's build that still asks (decision 0108). That join settles nothing,
 * so a name only like it, or some file taken away before the print, is no reason to ask a second time.
 */
const hasTheName = (scored: ScoredCandidate) =>
  scored.reasons.some(
    (reason) =>
      reason.kind === "marker" ||
      reason.kind === "file" ||
      reason.kind === "title" ||
      (reason.kind === "printed" && !reason.like),
  );

/** When the print that asks in a printer's build began, or null: the build's age among others of the same name. */
const ownPrintAt = (candidate: MatchCandidate) => candidate.prints?.find((print) => print.own)?.at ?? null;

/**
 * One build well ahead is a match; a few with something going for them are suggestions; else nothing. A printer's
 * build still asking which build its own print is (`unplaced`) is never matched into: nobody has said what it is. The
 * exception is an exact reprint of that print, which joins it; `candidates` says which of several such builds is oldest.
 */
export function placePrint(
  scored: readonly ScoredCandidate[],
  unplaced: ReadonlySet<string> = new Set(),
  candidates: readonly MatchCandidate[] = [],
): Placement {
  // Only builds nobody is asking about can take the print, and only they count as rivals: a printer's build that
  // still asks holds nothing but another print's name. The best is chosen, and judged, without a shared word or a run.
  const open = scored.filter((one) => !unplaced.has(one.itemId));
  let best: ScoredCandidate | undefined;
  for (const one of open) if (!best || firmScore(one) > firmScore(best)) best = one;
  if (best) {
    const next = Math.max(0, ...open.filter((one) => one !== best).map((one) => firmScore(one)));
    if (firmScore(best) >= MATCH_SCORE && firmScore(best) - next >= MATCH_LEAD) return { kind: "match", best };
  }
  // An idea named exactly like the print, with nothing printed in it, when no other idea or build has anything firm
  // going for it (a shared word or a run only ever helps to ask, as above): the print is that idea's (decision 0091).
  const exact = open.find((one) => {
    const first = one.reasons[0];
    return first?.kind === "title" && first.exact;
  });
  if (exact && open.every((one) => one === exact || !rivals(one))) return { kind: "match", best: exact };
  // The printer's own builds for a print of exactly this name, whose question is still open (decision 0107).
  const own = scored.filter(
    (one) => unplaced.has(one.itemId) && one.reasons.some((reason) => reason.kind === "printed" && reason.own),
  );
  // A build whose earlier print had the print's name to the letter (a reprint, decision 0096), under the same terms. A
  // build of the printer's that asks about the name is a rival too.
  const reprint = open.find((one) => one.reasons.some((reason) => reason.kind === "printed" && reason.exact));
  if (reprint && !own.length && open.every((one) => one === reprint || !rivals(one)))
    return { kind: "match", best: reprint };
  // Else the reprint joins the printer's build that asks, and the build's one question stays, unless another build has
  // the name. Several that ask are the same thing filed apart, no rivals of each other: the oldest takes it (0108).
  if (own.length && !open.some(hasTheName)) {
    const began = new Map(candidates.map((one) => [one.id, ownPrintAt(one)]));
    const at = (one: ScoredCandidate) => began.get(one.itemId) ?? Infinity;
    const oldest = own.reduce((a, b) => (at(b) < at(a) || (at(b) === at(a) && b.itemId < a.itemId) ? b : a));
    return { kind: "match", best: oldest };
  }
  const suggestions = scored.filter((candidate) => candidate.score >= SUGGEST_SCORE).slice(0, MAX_SUGGESTIONS);
  return suggestions.length ? { kind: "ask", suggestions } : { kind: "none" };
}

/** "2 min", "1 h 10 min", "a minute": how long before the print. */
function before(minutes: number): string {
  if (minutes < 1) return "just before it began";
  if (minutes === 1) return "a minute before it began";
  if (minutes < 60) return `${minutes} min before it began`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${hours} h${rest ? ` ${rest} min` : ""} before it began`;
}

/** "5 min after it began": a print put in a build after this one began. */
function after(minutes: number): string {
  if (minutes < 1) return "as it began";
  if (minutes < 60) return `${minutes} min after it began`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${hours} h${rest ? ` ${rest} min` : ""} after it began`;
}

const sentWords = (how: SendHow) => (how === "studio" ? "opened in Bambu Studio" : "downloaded");

/**
 * A file's name as people see it: no folder and no slicer's ending, its own spelling kept. "UOBF-fit-test-ring.3mf"
 * is "UOBF-fit-test-ring", "/cache/bath-boat.gcode.3mf" is "bath-boat".
 */
export function shownName(name: string): string {
  const last = lastPart(name);
  return last.replace(/\.(gcode\.3mf|3mf|gcode|bgcode|stl|step|stp|obj)$/i, "").trim() || last;
}

/**
 * A build's title from a print's name, as a person would write it, for the build the printer makes: no folder, no
 * slicer's ending and no copy number Bambu Studio adds ("(2)"), hyphens and underscores as spaces, the first letter a
 * capital and every other letter as it was. "UOBF-fit-test-ring(2)" is "UOBF fit test ring",
 * "spaghetti-mascot-tomato-40mm-v2(2)" is "Spaghetti mascot tomato 40mm v2". Only a number in parentheses at the end
 * is a copy: "Smiley Box (print in place)" stays as it is. Null when nothing is left (titles are optional). Only the
 * title: the print is matched on its name as the printer said it (`printKey`).
 */
export function readableTitle(name: string): string | null {
  return titleFrom(name, true);
}

/**
 * The title `readableTitle` made before '+' between words read as a space: a printer bridge not yet reinstalled still
 * makes these, so the Worker recognizes them to retitle its fresh build. Not for anything else.
 */
export function bridgeTitle(name: string): string | null {
  return titleFrom(name, false);
}

function titleFrom(name: string, plus: boolean): string | null {
  const copies = /(\s*\(\d+\))+\s*$/;
  let last = lastPart(name);
  if (plus) {
    // Copy numbers, the real extension and the '+' ending come in any order ("x+3mf(4)", "x(4).3mf", "x.3mf(4)"):
    // peel them off the end until none is left. Model sites name words with '+', and the printer's name for "x.3mf"
    // can come as "x+3+mf": that tail is the ending.
    for (let round = 0; round < 4; round++) {
      const before = last;
      last = last
        .replace(copies, "")
        .replace(/\.(gcode\.3mf|3mf|gcode|bgcode|stl|step|stp|obj)$/i, "")
        .replace(/(\+gcode)?\+3\+?mf$/i, "");
      if (last === before) break;
    }
    last = last.replace(/(?<=[^\s+])\+(?=[^\s+])/g, " ");
  } else {
    last = last.replace(/\.(gcode\.3mf|3mf|gcode|bgcode|stl|step|stp|obj)$/i, "");
  }
  const words = last
    .replace(copies, "")
    .replace(/[-_\s]+/g, " ")
    .trim();
  return words ? words.charAt(0).toLocaleUpperCase() + words.slice(1) : null;
}

/** The file names a reason names, as people see them (for keeping each whole on a line). */
export function namesIn(reasons: readonly MatchReason[]): string[] {
  return reasons.flatMap((reason) =>
    "file" in reason ? [shownName(reason.file)] : reason.kind === "printed" ? [shownName(reason.name)] : [],
  );
}

/**
 * Why the app filed a print in the build it is in, as one sentence: "Filed here: it printed bath-boat, this build's
 * file." The strongest reason, and with it when that same file was taken away just before ("…, opened in Bambu Studio
 * just before it began."). A matching estimate or a fresh start only backs a name up, so they are never said alone.
 */
export function filedWords(reasons: readonly MatchReason[]): string {
  const [first, second] = reasons;
  if (!first) return "";
  let lead: string;
  switch (first.kind) {
    case "marker":
      lead = `it printed ${shownName(first.file)}, sliced here for this build`;
      break;
    case "file":
      lead = first.attempt
        ? `it printed ${shownName(first.file)}, as attempt ${first.attempt} did`
        : `it printed ${shownName(first.file)}, this build's file`;
      break;
    case "like-file":
      lead = `its file is named much like ${shownName(first.file)}, this build's`;
      break;
    case "printed":
      // The printer's own build that still asks (decision 0107): one short line, the question is that print's.
      if (first.own) {
        const named = first.plate === undefined ? "Same print" : "Same file";
        const plate = first.plate ? `, plate ${first.plate}` : first.plate === null ? ", another plate" : "";
        return `${named} as attempt ${first.attempt}${plate}. It moves with that one.`;
      }
      lead = first.like
        ? `its name is much like attempt ${first.attempt}'s, ${shownName(first.name)}`
        : `attempt ${first.attempt} had the same name, ${shownName(first.name)}`;
      break;
    case "claude":
      lead = `Claude thought so, ${claudeWhy(first.why)}`;
      break;
    case "title":
      lead = "it has this build's name";
      break;
    case "words":
      lead = "its name is much like this build's";
      break;
    case "sent":
      lead = `${shownName(first.file)} was ${sentWords(first.how)} ${before(first.minutes)}`;
      break;
    case "estimate":
      lead = `it takes as long as ${shownName(first.file)}`;
      break;
    case "fresh":
      lead = "this build was started just before";
      break;
    case "run":
      lead = first.waiting
        ? `another print is waiting for its build here, ${before(first.minutes)}`
        : first.after
          ? `a print of the same run was put in this build ${after(first.minutes)}`
          : `an earlier print was put in this build ${before(first.minutes)}`;
      break;
    case "kin":
      lead = `its name has “${first.word}” in it, like this build's`;
      break;
  }
  if (second?.kind === "sent" && (first.kind === "file" || first.kind === "marker") && second.file === first.file) {
    lead += `, ${sentWords(second.how)} ${before(second.minutes)}`;
  }
  return `Filed here: ${lead}.`;
}

/** Claude's few words of why, to follow a colon: no full stop, the first letter small unless it starts a name. */
export function claudeWhy(why: string): string {
  const words = why.trim().replace(/[.!]+$/, "");
  return /^\p{Lu}\p{Ll}/u.test(words) ? words.charAt(0).toLowerCase() + words.slice(1) : words;
}

/** Why a build is offered for a print, in a few words for its row: "Same file: planter-v2", "Same name". */
export function rowWords(reasons: readonly MatchReason[]): string {
  const first = reasons[0];
  if (!first) return "";
  switch (first.kind) {
    case "marker":
      return `Sliced here: ${shownName(first.file)}`;
    case "file":
      return first.attempt
        ? `Attempt ${first.attempt} printed ${shownName(first.file)}`
        : `Same file: ${shownName(first.file)}`;
    case "like-file":
      return `A file named like it: ${shownName(first.file)}`;
    case "printed":
      return first.like ? `Named like attempt ${first.attempt}` : `Same name as attempt ${first.attempt}`;
    case "claude":
      return `Claude thinks so: ${claudeWhy(first.why)}`;
    case "title":
      return "Same name";
    case "words":
      return "A name much like it";
    case "sent":
      return `${first.how === "studio" ? "Opened in Bambu Studio" : "Downloaded"} ${before(first.minutes)}`;
    case "estimate":
      return `As long as ${shownName(first.file)}`;
    case "fresh":
      return "Started just before";
    case "run":
      if (first.waiting) {
        return first.after
          ? `Another print waiting for its build, ${after(first.minutes)}`
          : `Another print waiting for its build, ${before(first.minutes)}`;
      }
      return first.after
        ? `A print of the same run went here ${after(first.minutes)}`
        : `An earlier print went here ${before(first.minutes)}`;
    case "kin":
      return `Has “${first.word}” in its name`;
  }
}

/**
 * What every offered build has going for it, said once over all of them ("Both print planter-v2.", "All three have
 * its name."), so each row can say what sets it apart; null when their strongest reasons differ.
 */
export function sharedWords(offers: ReadonlyArray<{ reasons: readonly MatchReason[] }>): string | null {
  if (offers.length < 2) return null;
  const firsts = offers.map((offer) => offer.reasons[0]);
  const who = offers.length === 2 ? "Both" : offers.length === 3 ? "All three" : `All ${offers.length}`;
  const head = firsts[0];
  if (!head) return null;
  const fileOf = (reason: MatchReason | undefined) =>
    reason && (reason.kind === "file" || reason.kind === "marker") ? shownName(reason.file).toLowerCase() : null;
  const file = fileOf(head);
  if (file && firsts.every((reason) => fileOf(reason) === file)) return `${who} print ${shownName(firstFile(head))}.`;
  if (firsts.every((reason) => reason?.kind === "title")) return `${who} have its name.`;
  return null;
}

const firstFile = (reason: MatchReason) => ("file" in reason ? reason.file : "");

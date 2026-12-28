/** Printer upkeep: print hours, what is due, and the starting list of tasks. Pure, so the Worker, the app and the tests agree. */
import type { Outcome } from "./attempts.ts";

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** An attempt the bridge saw end can't have run longer than this (a forgotten bridge message shouldn't add weeks). */
const MAX_BRIDGE_MINUTES = 7 * 24 * 60;

/** What the hours need from an attempt. */
export interface HoursAttempt {
  /** When it started, epoch ms. */
  printedAt: number;
  /** When the printer bridge saw it come off the bed, epoch ms. */
  endedAt: number | null;
  outcome: Outcome | null;
  settings: { actualMinutes?: number; estimatedMinutes?: number; failedAtPercent?: number };
}

/**
 * How long an attempt kept the printer busy, in minutes. People's own actual time wins, then the bridge's
 * (started to off the bed: the printer's own clock), then the slicer's estimate (only as far as a failed print
 * got). A print still going has run for as long as it has been, never past its estimate.
 */
export function attemptMinutes(attempt: HoursAttempt, now: number): number {
  const { actualMinutes, estimatedMinutes, failedAtPercent } = attempt.settings;
  if (actualMinutes !== undefined && actualMinutes >= 0) return actualMinutes;
  if (attempt.endedAt !== null) {
    const minutes = (attempt.endedAt - attempt.printedAt) / MINUTE;
    if (minutes > 0) return Math.min(minutes, MAX_BRIDGE_MINUTES);
  }
  if (attempt.outcome === null && attempt.endedAt === null) {
    const elapsed = Math.max(0, (now - attempt.printedAt) / MINUTE);
    return estimatedMinutes !== undefined ? Math.min(elapsed, estimatedMinutes) : 0;
  }
  if (estimatedMinutes !== undefined && estimatedMinutes > 0) {
    const ran = failedAtPercent === undefined ? 1 : Math.min(1, Math.max(0, failedAtPercent / 100));
    return estimatedMinutes * ran;
  }
  return 0;
}

/** The printer's running total, in hours, of the attempts that started before `until` (default: all of them). */
export function printHours(attempts: readonly HoursAttempt[], now: number, until = Number.POSITIVE_INFINITY): number {
  let minutes = 0;
  for (const attempt of attempts) {
    if (attempt.printedAt < until) minutes += attemptMinutes(attempt, now);
  }
  return minutes / 60;
}

export interface UpkeepInterval {
  intervalHours: number | null;
  intervalDays: number | null;
}

export interface UpkeepStatus {
  /** How far through the interval, 0 and up (1 is due). The larger of the hours' and the days' share. */
  fraction: number;
  due: boolean;
  /** Which limit is nearer: what the meter and the words talk about. */
  by: "hours" | "days" | null;
}

/** Where a task stands: `sinceHours` of printing and `sinceDays` of calendar since it was last done (or began). */
export function upkeepStatus(task: UpkeepInterval, sinceHours: number, sinceDays: number): UpkeepStatus {
  const hours = task.intervalHours ? sinceHours / task.intervalHours : null;
  const days = task.intervalDays ? sinceDays / task.intervalDays : null;
  if (hours === null && days === null) return { fraction: 0, due: false, by: null };
  const byHours = hours !== null && (days === null || hours >= days);
  const fraction = Math.max(0, byHours ? (hours ?? 0) : (days ?? 0));
  return { fraction, due: fraction >= 1, by: byHours ? "hours" : "days" };
}

export const daysBetween = (from: number, to: number) => Math.max(0, (to - from) / DAY);

export interface UpkeepBase extends UpkeepInterval {
  /** The printer's hours when it was last done, or null if never. */
  lastHours: number | null;
  lastAt: number | null;
  createdAt: number;
}

/**
 * How long since a task was done: from its last "Done", or, for one never done, from when it was added
 * (so a new list doesn't start with everything due after years of printing).
 */
export function sinceDone(task: UpkeepBase, attempts: readonly HoursAttempt[], now: number) {
  const nowHours = printHours(attempts, now);
  const baseHours = task.lastHours ?? printHours(attempts, now, task.createdAt);
  return {
    sinceHours: Math.max(0, nowHours - baseHours),
    sinceDays: daysBetween(task.lastAt ?? task.createdAt, now),
  };
}

/** "42 print hours since" or "63 days since": whichever limit the task is nearer to. */
export function sinceWords(status: UpkeepStatus, sinceHours: number, sinceDays: number): string {
  if (status.by === "days") {
    const days = Math.floor(sinceDays);
    return days === 0 ? "since today" : `${days} ${days === 1 ? "day" : "days"} since`;
  }
  const hours = Math.floor(sinceHours);
  return `${hours} print ${hours === 1 ? "hour" : "hours"} since`;
}

/** How far through the nearer limit, for the row under the name: "12 of 20 print hours", "30 of 60 days". */
export function progressWords(
  task: UpkeepInterval,
  status: UpkeepStatus,
  sinceHours: number,
  sinceDays: number,
): string {
  if (status.by === "hours" && task.intervalHours) {
    return `${Math.floor(sinceHours)} of ${task.intervalHours} print ${task.intervalHours === 1 ? "hour" : "hours"}`;
  }
  if (status.by === "days" && task.intervalDays) {
    return `${Math.floor(sinceDays)} of ${task.intervalDays} ${task.intervalDays === 1 ? "day" : "days"}`;
  }
  return "";
}

/** "42 print hours", "1 h", "3 days": the meter's label for a task. */
export function formatHours(hours: number): string {
  if (hours < 10) return `${Math.round(hours * 10) / 10}\u00A0h`;
  return `${Math.round(hours).toLocaleString("en")}\u00A0h`;
}

/** "Clean the build plate" → "clean the build plate", for use inside a sentence. */
export const lowerFirst = (text: string) => (text ? text[0]?.toLowerCase() + text.slice(1) : text);

/** What a task needs to say how far off it is. */
export interface UpkeepGapTask extends UpkeepInterval {
  by: "hours" | "days" | null;
  sinceHours: number;
  sinceDays: number;
}

/** How far past (positive) or short of (negative) its interval a task is, in the unit of its nearer limit. */
function gap(task: UpkeepGapTask): { amount: number; unit: "h" | "days" } {
  if (task.by === "hours" && task.intervalHours) return { amount: task.sinceHours - task.intervalHours, unit: "h" };
  return { amount: task.sinceDays - (task.intervalDays ?? 0), unit: "days" };
}

const hoursWord = (n: number) => `${n} print ${n === 1 ? "hour" : "hours"}`;
const daysWord = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** How late a due task is, short: "110 print hours overdue", "10 days overdue", "12 months overdue", "due now" in its first hour or day. */
export function overdueWords(task: UpkeepGapTask): string {
  const { amount, unit } = gap(task);
  const n = Math.floor(amount);
  if (n < 1) return "due now";
  if (unit === "h") return `${hoursWord(n)} overdue`;
  // A long neglect reads as months, not as a number that means nothing.
  return n >= 60 ? `${Math.round(n / 30)} months overdue` : `${daysWord(n)} overdue`;
}

/** The same, shorter, for a line with little room: "25 h overdue" for "25 print hours overdue" (days and "due now" are already short). */
export function overdueWordsShort(task: UpkeepGapTask): string {
  const { amount, unit } = gap(task);
  const n = Math.floor(amount);
  return unit === "h" && n >= 1 ? `${n}\u00A0h overdue` : overdueWords(task);
}

/** How long a task that is not due has left, short: "in 40 print hours", "in 5 days", "in 3 weeks", "in 4 months". */
export function comingWords(task: UpkeepGapTask): string {
  const { amount, unit } = gap(task);
  const left = Math.max(1, Math.ceil(-amount));
  if (unit === "h") return `in ${hoursWord(left)}`;
  if (left < 14) return `in ${daysWord(left)}`;
  if (left < 70) return `in ${Math.round(left / 7)} weeks`;
  return `in ${Math.round(left / 30)} months`;
}

/**
 * The one quiet line for Today, or null when nothing is due: "Clean the build plate: 19 days overdue" (the most
 * overdue first, the Printer page's words), and when more are due, `more` says so ("1 more due") for a second part.
 * `name` and `words` are the two halves of `text`, for a line that must keep the words whole and cut the name.
 */
export function dueLine(
  due: ReadonlyArray<UpkeepGapTask & { name: string; fraction: number }>,
): { text: string; name: string; words: string; shortWords: string; more: string | null } | null {
  const [first] = [...due].sort((a, b) => b.fraction - a.fraction);
  if (!first) return null;
  const more = due.length - 1;
  const words = overdueWords(first);
  return {
    text: `${first.name}: ${words}`,
    name: first.name,
    words,
    shortWords: overdueWordsShort(first),
    more: more > 0 ? `${more} more due` : null,
  };
}

/**
 * What a one-line due line says when room is short, most important last to go: first "· 2 more due" goes, then the
 * time words shorten ("25 h overdue"), and only then the name is cut, at a word boundary ("Clean the nozzle…: 25 h
 * overdue"). `fits` says whether a candidate fits the line. The name's first word is the least that is ever kept whole:
 * past it the line's own ellipsis takes over.
 */
export function fitDueLine(
  line: { name: string; words: string; shortWords: string; more: string | null },
  fits: (text: string) => boolean,
) {
  const candidates = [
    ...(line.more ? [{ name: line.name, words: line.words, more: line.more }] : []),
    { name: line.name, words: line.words, more: null },
    { name: line.name, words: line.shortWords, more: null },
  ];
  for (const candidate of candidates) {
    if (fits(`${candidate.name}: ${candidate.words}${candidate.more ? ` · ${candidate.more}` : ""}`)) return candidate;
  }
  const parts = line.name.split(" ");
  for (let count = parts.length - 1; count >= 1; count--) {
    const name = `${parts.slice(0, count).join(" ")}…`;
    if (fits(`${name}: ${line.shortWords}`)) return { name, words: line.shortWords, more: null };
  }
  return { name: line.name, words: line.shortWords, more: null };
}

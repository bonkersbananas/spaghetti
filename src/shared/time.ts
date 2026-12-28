import { dateFormat } from "./date-format.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * How long a date from another year can go without saying which: through one winter "24 Dec" can't be taken for any
 * other December.
 */
const YEARLESS_DAYS = 90;

/** Whether a date must be written with its year: another year's, and long enough ago to be taken for this one's. */
export function needsYear(time: number, now = Date.now()): boolean {
  return new Date(time).getFullYear() !== new Date(now).getFullYear() && Math.abs(now - time) >= YEARLESS_DAYS * DAY;
}

/**
 * Short, calm times for cards and detail: "Just now", "12 min ago",
 * "3 h ago", "Yesterday", "4 days ago", then a date ("12 Oct", "3 Mar 2025": see `needsYear`).
 */
export function relativeTime(time: number, now = Date.now()): string {
  const diff = Math.max(0, now - time);
  if (diff < MINUTE) return "Just now";
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}\u00A0min ago`;
  const date = new Date(time);
  const today = new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (time >= startOfToday) return `${Math.floor(diff / HOUR)}\u00A0h ago`;
  const days = Math.ceil((startOfToday - time) / DAY);
  if (days <= 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return dateFormat({
    day: "numeric",
    month: "short",
    ...(needsYear(time, now) ? { year: "numeric" } : {}),
  }).format(date);
}

/** "9:14 PM": a time of day, written like every other in the app (the Journal's, a print's "Done around"). */
export function clockTime(time: number): string {
  return dateFormat({ hour: "numeric", minute: "2-digit" }).format(time);
}

/**
 * When something happened, on a row under no heading with its day (Today's newest entries): "8:00 PM" today,
 * "Yesterday, 8:00 PM", then the day, "Thu, Dec 17" ("Mon, Sep 21, 2026": see `needsYear`). By the calendar's days,
 * not by 24 hours.
 */
export function rowTime(time: number, now = Date.now()): string {
  const today = new Date(now);
  const midnight = (daysBack: number) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysBack).getTime();
  if (time >= midnight(0)) return clockTime(time);
  if (time >= midnight(1)) return `Yesterday, ${clockTime(time)}`;
  return dateFormat({
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(needsYear(time, now) ? { year: "numeric" } : {}),
  }).format(time);
}

/** relativeTime for the middle of a sentence: "started yesterday", "done 12 Oct". */
export function inlineTime(time: number, now = Date.now()): string {
  const text = relativeTime(time, now);
  return text === "Just now" || text === "Yesterday" ? text.toLowerCase() : text;
}

/** "Saturday 31 October 2026, 18:04", for the detail screen. */
export function fullTime(time: number): string {
  return dateFormat({
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(time);
}

/** 130 → "2 h 10 min". */
export function formatDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  if (!hours) return `${rest}\u00A0min`;
  return rest ? `${hours}\u00A0h ${rest}\u00A0min` : `${hours}\u00A0h`;
}

/**
 * The compact form of `formatDuration`, only where a figure has about 40 px (a caption under a small picture): 222 →
 * "3 h 42", 35 → "35 min". Whoever shows it also gives the full time in the element's accessible label.
 */
export function formatDurationShort(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}\u00A0h ${Math.round(minutes % 60)}` : `${Math.max(1, Math.round(minutes))}\u00A0min`;
}

/** How long ago something was, in whole days, for a spool's "dried 12 d ago": "today", "1 d ago", "12 d ago". */
export function daysAgo(time: number, now = Date.now()): string {
  const days = Math.floor(Math.max(0, now - time) / DAY);
  return days === 0 ? "today" : `${days}\u00A0d ago`;
}

/**
 * How long ago, in words that stay readable for old things: "3 days ago", "5 weeks ago", "4 months ago".
 * Under a week it is relativeTime; Today's "On the back burner" uses it for ideas weeks old.
 */
export function ageWords(time: number, now = Date.now()): string {
  const days = Math.floor(Math.max(0, now - time) / DAY);
  if (days < 7) return relativeTime(time, now);
  if (days < 60) {
    const weeks = Math.floor(days / 7);
    return `${weeks} ${weeks === 1 ? "week" : "weeks"} ago`;
  }
  const months = Math.floor(days / 30);
  return months < 12 ? `${months} months ago` : `${Math.floor(months / 12)} ${months < 24 ? "year" : "years"} ago`;
}

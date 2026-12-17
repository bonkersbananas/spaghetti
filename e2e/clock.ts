import { startOfZonedDay, zonedParts } from "../src/shared/week.ts";

const SPREAD = 5 * 60_000;

/**
 * A moment about `ago` ms before now (at most five minutes) that is still in the workspace's (Stockholm) day, and so
 * in its week: a print seeded "a minute ago" at 00:00:30 there would otherwise be yesterday's, or last week's on a
 * Monday, and a test asking for today's or this week's prints finds nothing. Seeds keep their order: shortly after
 * midnight the moments are spread over what the day has so far.
 */
export function recently(ago: number, now = Date.now()): number {
  const p = zonedParts(now);
  const day = `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
  const room = Math.max(now - startOfZonedDay(day) - 1000, 0);
  return room >= SPREAD ? now - ago : now - Math.round((room * Math.min(ago, SPREAD)) / SPREAD);
}

/**
 * An IANA zone (a whole-hour offset) in which it is about midday right now. The app writes "5 h ago" only for a moment
 * inside the browser's own day, and the browser's zone is the runner's (UTC on CI), so a test asserting "5 h ago" fails
 * from 00:00 to 05:00 there ("Yesterday") unless it gives its browser a zone with the day well under way:
 * `test.use({ timezoneId: middayZone() })`.
 */
export function middayZone(now = Date.now()): string {
  const utcHour = new Date(now).getUTCHours() + new Date(now).getUTCMinutes() / 60;
  let offset = Math.round(12 - utcHour);
  if (offset > 12) offset -= 24;
  // Etc/GMT zones have the sign the other way round: Etc/GMT-3 is UTC+3.
  return offset === 0 ? "UTC" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
}

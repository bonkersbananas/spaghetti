/** What a week is called at the top of its page. Apart from week.ts, which every screen loads. */
import { dateFormat } from "./date-format.ts";
import { addWeeks, mondayOf, sundayOf, utcOf } from "./week.ts";

/**
 * The dates as a page's title, its months cut short: "Nov 9 – 15, 2026", "Dec 28, 2026 – Jan 3, 2027". Each of the
 * two dates holds together, so that a title too long for a phone's line turns at the dash.
 */
function weekTitle(monday: string): string {
  return dateFormat({ timeZone: "UTC", day: "numeric", month: "short", year: "numeric" })
    .formatRange(utcOf(monday), utcOf(sundayOf(monday)))
    .split(/\s*–\s*/)
    .map((date) => date.replace(/\s/g, "\u00A0"))
    .join("\u00A0– ");
}

/** "This week", "Last week", or the dates. */
export function weekName(monday: string, now = Date.now()): string {
  const current = mondayOf(now);
  if (monday === current) return "This week";
  if (monday === addWeeks(current, -1)) return "Last week";
  return weekTitle(monday);
}

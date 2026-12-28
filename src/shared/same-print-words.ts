/**
 * The words under a run of identical prints in the Journal (shared/same-print.ts folds it): how many more, and what
 * tells each apart. Apart from the folding, as only the run's row needs them (journal/SamePrints.tsx, lazy).
 */
import { dateFormat } from "./date-format.ts";

const clock = (time: number) => dateFormat({ hour: "numeric", minute: "2-digit" }).format(time);
/** "Wed 7": put together here, as English asked for the two together writes "7 Wed". */
const weekday = (time: number) => `${dateFormat({ weekday: "short" }).format(time)} ${new Date(time).getDate()}`;
const dayOf = (time: number) => new Date(time).toDateString();

/** "And 5 more today, the same print": the group's own span is said, as other prints of the run may be outside it. */
export function moreWords(count: number, at: number, group: "day" | "week", now = Date.now()): string {
  const span = group === "week" ? "that week" : dayOf(at) === dayOf(now) ? "today" : "that day";
  return `And ${count === 1 ? "once" : count} more ${span}, the same print`;
}

/**
 * What each print of the run is captioned: under a day its time; under a week its day, with the time where another
 * print of the run (the card's own, `head`, too) shares that day.
 */
export function runCaptions(
  times: readonly number[],
  head: number,
  group: "day" | "week",
): Array<{ day?: string; time?: string }> {
  if (group === "day") return times.map((time) => ({ time: clock(time) }));
  const days = [head, ...times].map(dayOf);
  return times.map((time) => ({
    day: weekday(time),
    ...(days.filter((day) => day === dayOf(time)).length > 1 ? { time: clock(time) } : {}),
  }));
}

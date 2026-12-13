import { ENDING_POLL_MS } from "./print-ending";

/** How often an open, visible page asks the change feed for news, wherever it is. */
export const POLL_MS = 10_000;
/**
 * While the Ideas list is open: an idea the other person captures should show within a few seconds, since that list
 * is where one looks for it (a "nothing new" answer is one indexed read).
 */
export const IDEAS_POLL_MS = 3000;
/** The feed's timer ticks this often and asks when the pace in force has passed since the last ask. */
export const TICK_MS = 1000;

/** The Ideas list itself, not an idea's page. */
const IDEAS_LIST = /^\/ideas\/?$/;

/** The pace in force: quickest while a print is ending, quicker on the Ideas list, else POLL_MS. */
export function pollPace(pathname: string, printEnding: boolean): number {
  if (printEnding) return ENDING_POLL_MS;
  return IDEAS_LIST.test(pathname) ? IDEAS_POLL_MS : POLL_MS;
}

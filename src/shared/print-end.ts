/**
 * When a print ended, if whoever says so wasn't listening then (decision 0111). The bridge stamps an end with the
 * moment it hears of it, and a Mac that naps hears a quarter of an hour late; the printer's last word ("76 min left")
 * still says when. Pure, so the Worker, the bridge and the tests agree.
 */

const MINUTE = 60_000;

/**
 * A silence longer than this means nobody was listening. The bridge speaks every minute, so five leaves room for a
 * slow line, a restart or a deploy; a napping Mac is silent for 15 minutes or more.
 */
export const NAP_GAP_MS = 5 * MINUTE;

/** Just after a silence the bridge can still be repeating what it knew before it: this long, its word is checked. */
const WAKING_MS = 2 * MINUTE;

/** The printer's last word on a print that can be trusted to tell the time by. */
export interface LastWord {
  attemptId: string;
  /** Epoch ms. */
  heardAt: number;
  remainingMinutes: number | null;
  paused: boolean;
}

/**
 * The last word once `report` has arrived. A bridge that just woke says again what it last knew, before it has heard
 * the printer: minutes left that didn't count down over the silence are that, and don't replace the word from before.
 */
export function lastWord(before: LastWord | undefined, report: LastWord, wokeAt: number | undefined): LastWord {
  const waking = wokeAt !== undefined && report.heardAt - wokeAt < WAKING_MS;
  if (!waking || before?.attemptId !== report.attemptId || before.paused || report.paused) return report;
  if (before.remainingMinutes === null || report.remainingMinutes === null) return report;
  const passed = report.heardAt - before.heardAt;
  const counted = (before.remainingMinutes - report.remainingMinutes) * MINUTE;
  return passed - counted > NAP_GAP_MS ? before : report;
}

/**
 * When the printer expected to be done, going by its last word. Null when that can't tell: it was about another
 * print, the print was paused, or the printer didn't say how long was left.
 */
export function expectedEnd(word: LastWord | undefined, attemptId: string): number | null {
  if (!word || word.attemptId !== attemptId || word.paused || word.remainingMinutes === null) return null;
  return word.heardAt + word.remainingMinutes * MINUTE;
}

/**
 * The end of a print that finished, when the news of it (`saidEnd`) came after a silence: when the printer expected
 * it, never later than said. Null when what was said stands.
 */
export function endAfterSilence(word: LastWord | undefined, attemptId: string, saidEnd: number): number | null {
  const expected = expectedEnd(word, attemptId);
  if (expected === null || !word || saidEnd - word.heardAt <= NAP_GAP_MS) return null;
  return Math.min(saidEnd, expected);
}

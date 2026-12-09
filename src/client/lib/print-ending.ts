import type { Item } from "@shared/api";
import type { BridgeProgress } from "@shared/bridge";
import { LIVE_FRESH_MS } from "@shared/print-progress";

/** While a print on the bed is about to end (or just should have), a page that is open asks the feed this often. */
export const ENDING_POLL_MS = 2000;
/** "About to end": due within this long, and for this long after the expected end (a print can run over). */
const ENDING_SOON_MS = 60_000;
const ENDING_LATE_MS = 30 * 60_000;
/** A print the printer ended is waited for its camera frame this long (it arrives seconds after the end). */
export const FRAME_WAIT_MS = 90_000;

/**
 * True while some print on the bed is due to end within about a minute, or should have ended lately: someone
 * standing at the printer wants the card to flip to "how did it go?" within seconds. Also for the minute and a half
 * after the printer ended a print that has no camera frame yet (the page only polls while it is visible). The printer's own remaining time
 * (when the bridge reported it lately) wins over the slicer's estimate.
 */
export function printEndingSoon(
  items: readonly Item[],
  bridge: BridgeProgress | null | undefined,
  now: number,
): boolean {
  const fresh = bridge && now - bridge.at <= LIVE_FRESH_MS ? bridge : null;
  for (const item of items) {
    if (item.stage !== "building") continue;
    for (const attempt of item.attempts) {
      // Just ended by the printer and no frame yet: the bridge sends the camera frame a few seconds later, and the
      // card should show it within a poll or two, not at the next ten-second one.
      if (
        attempt.fromPrinter &&
        attempt.outcome === null &&
        attempt.endedAt !== null &&
        now - attempt.endedAt <= FRAME_WAIT_MS &&
        !(item.photos ?? []).some((photo) => photo.attemptId === attempt.id)
      )
        return true;
      if (attempt.outcome !== null || attempt.endedAt !== null) continue;
      const left =
        fresh?.attemptId === attempt.id && fresh.remainingMinutes !== null
          ? fresh.at + fresh.remainingMinutes * 60_000 - now
          : attempt.settings.estimatedMinutes
            ? attempt.printedAt + attempt.settings.estimatedMinutes * 60_000 - now
            : null;
      if (left !== null && left <= ENDING_SOON_MS && left >= -ENDING_LATE_MS) return true;
    }
  }
  return false;
}

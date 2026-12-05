import type { ItemStage } from "./api";
import { asksWhichBuild, type Outcome } from "./attempts";

/**
 * Whether the answer sheet offers "Finish the build too" (decision 0090): the print being answered Worked, its build
 * is still being built, no other print of the build is on the bed or waiting for its answer (a build with more prints
 * coming is not done), and the printer is not still asking which build the print belongs to (it is often filed in a
 * stand-in build of its own: finishing that one would take the question away and the real build would never get the
 * print). Offline or while the attempt is still on this device the sheet doesn't ask at all (EditAttempt).
 */
export function offersFinishBuild(
  item: { stage: ItemStage; attempts: readonly { id: string; outcome: unknown }[] },
  attempt: { id: string; print?: { asking: boolean } | null },
  outcome: Outcome | null,
): boolean {
  if (outcome !== "success" || item.stage !== "building") return false;
  if (asksWhichBuild(item, attempt)) return false;
  return !item.attempts.some((other) => other.id !== attempt.id && other.outcome === null);
}

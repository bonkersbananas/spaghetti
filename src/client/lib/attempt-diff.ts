import { changesSince, type SettingChange } from "@shared/attempt-changes";
import type { AttemptView } from "./items";

/**
 * What an attempt changed since the one before it, as the chips say it. Worked out where the build page draws it:
 * the diff lives in shared/attempt-changes.ts, which the item cache in every screen's first load leaves out. An
 * attempt that was not numbered by `viewAttempts` keeps what it came with.
 */
export function changesOf(
  attempt: Pick<AttemptView, "before" | "settings" | "createdVia" | "changes">,
): readonly SettingChange[] {
  if (attempt.before === undefined) return attempt.changes;
  return attempt.before ? changesSince(attempt.before, attempt) : [];
}

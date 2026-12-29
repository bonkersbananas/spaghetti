import { fieldsFor, type SheetFields, toChanges, toFields, toValue } from "@shared/attempt-fields";
import type { Outcome } from "@shared/attempts";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import type { SaveState } from "@/components/ui/SaveStatus";
import { saveAttemptChanges } from "@/lib/attempt-saves";
import { type AttemptView, type ItemView, noteAttemptEdit, patchCachedItem } from "@/lib/items";
import { useReadOnly } from "@/lib/read-only";
import { useLiveFields } from "@/lib/use-autosave";
import { elapsedIfPlausible } from "./Estimate";

/** What was said here about a print answered together with others: an outcome, or (taken back) none. */
export interface Said {
  outcome: Outcome | null;
  /** What this screen said of it before: the only answers this one may replace. */
  over: Outcome[];
  /** Its finish waits in the outbox (answered with no connection): nothing more is sent from here. */
  queued?: boolean;
}

/** What has been put into a print's fields: a saver mounted again must not say an old answer over a newer one. */
const applied = new WeakSet<Said>();

/**
 * One print's own autosave for an answer given to several at once: the same way to the server as its own sheet
 * (docs/save-layer.md), so each print's answer is kept, retried and followed on its own, and taking one out sends
 * what it says now, never the answer it was taken out of. It draws nothing, and lives as long as the app: a retry
 * outlasts the sheet.
 */
export function AnswerSaver({
  item,
  attempt,
  said,
  onState,
  onRefused,
}: {
  item: ItemView;
  attempt: AttemptView;
  said: Said;
  onState: (attemptId: string, state: SaveState) => void;
  /** Someone else's answer stood: nothing of this one was written. */
  onRefused: (attemptId: string) => void;
}) {
  const queryClient = useQueryClient();
  const offline = useReadOnly(attempt.pending);
  const server = useMemo(() => toFields(attempt), [attempt]);
  const latestSettings = useRef(attempt.settings);
  latestSettings.current = attempt.settings;
  const latestSaid = useRef(said);
  latestSaid.current = said;
  const { change, saveState } = useLiveFields<SheetFields>(
    server,
    async (changes, { key }) => {
      const { changes: send, settingsMerge } = toChanges(changes, latestSettings.current);
      const { over } = latestSaid.current;
      const answer = await saveAttemptChanges(queryClient, item.id, attempt.id, send, settingsMerge, key, over);
      const { saved } = answer;
      // Someone else's answer stood (`over`): theirs is shown, also over a read asked before now.
      if (saved && send.outcome !== undefined && saved.outcome !== send.outcome) {
        const { outcome, failureTags, successNotes } = saved;
        noteAttemptEdit(attempt.id, { outcome, failureTags });
        patchCachedItem(queryClient, item.id, (cached) => ({
          ...cached,
          attempts: cached.attempts.map((one) =>
            one.id === attempt.id ? { ...one, outcome, failureTags, successNotes } : one,
          ),
        }));
        onRefused(attempt.id);
      }
      return answer;
    },
    // A tap, not typing: it goes at once. Offline it is held for the finish button, as in the print's own sheet.
    { delay: 0, hold: offline || !!said.queued, keepAs: said.queued ? undefined : `attempt:${attempt.id}` },
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per thing said (a new object each time).
  useEffect(() => {
    if (applied.has(said)) return;
    applied.add(said);
    change((current) => {
      const { settings } = toValue(current);
      // How long it took, if that's believable, as answering it on its own adds.
      const actual =
        said.outcome && settings.actualMinutes === undefined
          ? elapsedIfPlausible(attempt.printedAt, settings.estimatedMinutes)
          : undefined;
      return fieldsFor(current, {
        outcome: said.outcome,
        ...(actual !== undefined ? { settings: { ...settings, actualMinutes: actual } } : {}),
      });
    });
  }, [said]);
  useEffect(() => onState(attempt.id, saveState), [attempt.id, saveState, onState]);
  return null;
}

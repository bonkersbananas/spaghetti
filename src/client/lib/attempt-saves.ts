import type { AttemptResponse } from "@shared/api";
import type { SettingsMerge } from "@shared/attempt-fields";
import type { Outcome } from "@shared/attempts";
import type { QueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { itemKeys } from "./item-keys";
import { type AttemptView, noteAttemptEdit, patchCachedItem } from "./items";
import { outbox, type PendingAttemptChanges } from "./outbox";

/**
 * What the capture sheet and the attempt autosave write to an attempt, apart from lib/builds.ts: the shell's capture
 * sheet imports these on every screen, and must not pull the rest of the builds' code into every first load.
 */

/** What someone added to a note in a form that started from `base`: the rest after it, or all of it if it was rewritten. */
function addedNote(base: string, next: string): string {
  const before = base.trim();
  const after = next.trim();
  if (after === before) return "";
  return before && after.startsWith(before) ? after.slice(before.length).trim() : after;
}

/**
 * Finishes a print that is saved on the server while it can't be reached: the
 * finish waits in the outbox (outcome, when, note and tags) and goes up with
 * its photos when the connection is back. The server only fills what is empty,
 * so it can't overwrite what someone else did meanwhile.
 */
export function queueFinish(
  itemId: string,
  attempt: Pick<AttemptView, "id" | "note">,
  draft: { outcome: Outcome; note: string; failureTags: string[]; successNotes: string[] },
) {
  void outbox.addFinish(itemId, {
    attemptId: attempt.id,
    outcome: draft.outcome,
    finishedAt: Date.now(),
    note: addedNote(attempt.note, draft.note),
    failureTags: draft.failureTags,
    successNotes: draft.successNotes,
  });
}

/**
 * The print's question settled by an answer given here: shown at once, and remembered so an answer asked before the
 * write landed (a refetch) doesn't bring the question back for a moment.
 */
function settledHere(attemptId: string, print: NonNullable<AttemptView["print"]>) {
  noteAttemptEdit(attemptId, { print: { asking: false } });
  return { print: { ...print, asking: false } };
}

/** Saves edits to an attempt (autosave): the cache first, then the server or the outbox. */
export async function saveAttemptChanges(
  queryClient: QueryClient,
  itemId: string,
  attemptId: string,
  changes: PendingAttemptChanges,
  /** Which settings `changes.settings` changes, when only some did: the server applies just those to its own copy. */
  settingsMerge?: SettingsMerge,
  /** The change's own key, the same on its retries (lib/pending-key.ts); a new one for each call otherwise. */
  idempotencyKey?: string,
  /** Only over no answer or one of these (answers given to several prints at once). */
  over?: Outcome[],
) {
  const now = Date.now();
  noteAttemptEdit(attemptId, changes);
  patchCachedItem(queryClient, itemId, (item) => ({
    ...item,
    attempts: item.attempts.map((attempt) =>
      attempt.id === attemptId
        ? {
            ...attempt,
            ...changes,
            // Saying how it went answers "Which build is this?" too: it stays where it is (decision 0104).
            ...(changes.outcome && !attempt.outcome && attempt.print?.asking
              ? settledHere(attemptId, attempt.print)
              : {}),
            finishedAt:
              changes.outcome === undefined ? attempt.finishedAt : changes.outcome ? (attempt.finishedAt ?? now) : null,
          }
        : attempt,
    ),
  }));
  if (outbox.updatePendingAttempt(attemptId, changes)) return { replayed: false, refused: false };
  const { settings: _whole, ...rest } = changes;
  let replayed = false;
  const { attempt: saved } = await api<AttemptResponse>(`/attempts/${attemptId}`, {
    method: "PATCH",
    // Settings go as the settings that changed (merged on the server), unless the whole object is the change.
    json: { ...(settingsMerge ? { ...rest, settingsMerge } : changes), over },
    keepalive: true,
    idempotencyKey,
    onReplayed: () => {
      replayed = true;
    },
  });
  // An earlier send of these changes had landed (its answer was lost): the server may have newer words since.
  if (replayed) void queryClient.invalidateQueries({ queryKey: itemKeys.detail(itemId) });
  // The outcome, filaments or spools may have changed what a spool has left.
  void queryClient.invalidateQueries({ queryKey: ["spools"] });
  // Someone else's answer stood (`over`): theirs is shown, also over a read asked before now.
  const refused = !!over && changes.outcome !== undefined && saved.outcome !== changes.outcome;
  if (refused) noteAttemptEdit(attemptId, { outcome: saved.outcome, failureTags: saved.failureTags });
  // Only what the server works out itself: later local edits stay.
  patchCachedItem(queryClient, itemId, (item) => ({
    ...item,
    attempts: item.attempts.map((attempt) =>
      attempt.id === attemptId
        ? {
            ...attempt,
            finishedAt: saved.finishedAt,
            updatedAt: saved.updatedAt,
            coach: saved.coach,
            ...(refused
              ? { outcome: saved.outcome, failureTags: saved.failureTags, successNotes: saved.successNotes }
              : {}),
            // Whether it still asks which build is the server's to say (an answer settles it, a cleared one undoes that).
            ...(saved.print ? { print: saved.print } : {}),
          }
        : attempt,
    ),
  }));
  return { replayed, refused };
}

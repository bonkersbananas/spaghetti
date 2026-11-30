import type { Comment, CommentsResponse, UnreadCommentsResponse } from "@shared/comments";
import { conflictKind, editBase, isUnread, rebasedOn } from "@shared/comments";
import { type QueryClient, queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { toast } from "@/components/ui/Toast";
import { ApiError, api, wasAnswered } from "./api";
import { isOnline, subscribeConnection } from "./connection";
import { forgetLanded, keepBack, keptId, sentId } from "./kept-ids";
import { reactTo } from "./reactions";
import { canEdit } from "./read-only";
import { unreadQuery } from "./unread-comments";
import { keepUnsent, unsent } from "./unsent";

// --- queries --------------------------------------------------------------------------------------

/** One thread; the root "comments" is what the change feed refreshes and the offline copy keeps. */
export const commentsQuery = (itemId: string) =>
  queryOptions({
    queryKey: ["comments", itemId] as const,
    queryFn: async () => {
      const answer = await api<CommentsResponse>(`/items/${itemId}/comments`);
      // A send whose answer was lost but which landed: its id is spent, and if its words went back into the box
      // (it looked as if it had failed) they come out again, since the thread has them now.
      // A send that looked failed but is in the thread landed: it is edited and deleted like any other.
      for (const c of answer.comments) failedSends.delete(c.id);
      const prefix = `comment:${itemId}:`;
      for (const { what, back } of forgetLanded(answer.comments.map((c) => c.id))) {
        // Only words a failure put back: the same words typed fresh are for the next comment.
        if (!back || !what.startsWith(prefix)) continue;
        const body = what.slice(prefix.length);
        // Only as the failure put them back (alone, or ahead of what was typed then): words edited since stay.
        const draft = readDraft(itemId);
        const rest = withoutOnce(draft, body);
        if (rest !== draft) setDraft(itemId, rest);
      }
      // An answer that was on its way while a comment was sent (or one the server read before the send landed) doesn't
      // have it yet: it stays in the thread until its own answer comes.
      const unsent = [...unsentComments.values()].filter(
        (c) => c.itemId === itemId && !answer.comments.some((known) => known.id === c.id),
      );
      return unsent.length ? { ...answer, comments: [...answer.comments, ...unsent] } : answer;
    },
    staleTime: 30_000,
    gcTime: 7 * 24 * 60 * 60 * 1000,
  });

// --- drafts: a half-written comment survives navigation and reloads --------------------------------

const DRAFT_PREFIX = "spaghetti.comment-draft.";
const drafts = new Map<string, string>();
const draftListeners = new Set<() => void>();

function readDraft(itemId: string): string {
  const known = drafts.get(itemId);
  if (known !== undefined) return known;
  let text = "";
  try {
    text = localStorage.getItem(DRAFT_PREFIX + itemId) ?? "";
  } catch {
    // Storage blocked: the draft lives as long as the page.
  }
  // Sends this device never heard an answer to (the page was killed on them): their words are back in the box, as a
  // failure would have put them, so sending them again is the same send.
  const back = Object.entries(storedSends()).filter(([id, send]) => send.itemId === itemId && !sending.has(id));
  for (const [id, send] of back) {
    text = text ? `${send.body}\n${text}` : send.body;
    keepBack(send.what);
    dropSend(id);
  }
  drafts.set(itemId, text);
  if (back.length) {
    try {
      localStorage.setItem(DRAFT_PREFIX + itemId, text);
    } catch {
      // See above.
    }
  }
  return text;
}

/** Sends not yet answered, on this device: the words of one leave the box when it is sent, and must not die with the page. */
const SENDS = "comment-sends";
interface StoredSend {
  itemId: string;
  body: string;
  what: string;
}
const storedSends = () => unsent<Record<string, StoredSend>>(SENDS) ?? {};
function keepSend(id: string, send: StoredSend) {
  keepUnsent(SENDS, { ...storedSends(), [id]: send });
}
function dropSend(id: string) {
  const { [id]: _gone, ...rest } = storedSends();
  keepUnsent(SENDS, Object.keys(rest).length ? rest : undefined);
}

/** Takes the words of a send out of a draft once: the first place they stand alone, or else the first place they appear. */
function withoutOnce(draft: string, body: string): string {
  if (draft === body) return "";
  if (draft.startsWith(`${body}\n`)) return draft.slice(body.length + 1);
  const at = draft.indexOf(`\n${body}`);
  if (at >= 0 && (draft.length === at + 1 + body.length || draft[at + 1 + body.length] === "\n"))
    return draft.slice(0, at) + draft.slice(at + 1 + body.length);
  return draft;
}

/** Sets (or, with an empty text, clears) the draft of a thread, on this device. */
export function setDraft(itemId: string, text: string) {
  drafts.set(itemId, text);
  try {
    if (text) localStorage.setItem(DRAFT_PREFIX + itemId, text);
    else localStorage.removeItem(DRAFT_PREFIX + itemId);
  } catch {
    // See above.
  }
  for (const listener of draftListeners) listener();
}

/** The thread's draft and its setter. Shared by every field showing the same thread (the inline one, the phone sheet). */
export function useDraft(itemId: string): [string, (text: string) => void] {
  const text = useSyncExternalStore(
    (listener) => {
      draftListeners.add(listener);
      return () => draftListeners.delete(listener);
    },
    () => readDraft(itemId),
    () => "",
  );
  return [text, (next) => setDraft(itemId, next)];
}

// --- writing ---------------------------------------------------------------------------------------

const withComments = (queryClient: QueryClient, itemId: string, change: (list: Comment[]) => Comment[]) =>
  queryClient.setQueryData<CommentsResponse>(commentsQuery(itemId).queryKey, (current) =>
    current ? { ...current, comments: change(current.comments) } : current,
  );

/** Comments sent and not yet answered, as they are in the thread now (an edit updates them): see commentsQuery. */
const unsentComments = new Map<string, Comment>();

const SEND_RETRIES = [1500, 4000];

/** Comments on their way to the server, by id: a change to one (edit, delete) goes after its send, or it would find nothing. */
const sending = new Map<string, Promise<void>>();
/** Sends that gave up: a delete waiting for one has nothing to do. */
const failedSends = new Set<string>();
class Skipped extends Error {}
const afterSend = (id: string) => sending.get(id) ?? Promise.resolve();

/** Comments whose first send failed and wait to be retried: their text is only in memory until they land. */
const retrying = new Map<string, { itemId: string; body: string; what: string; restored?: boolean }>();

if (typeof window !== "undefined") {
  // A page that goes away between retries (a reload, a phone app switch) would lose them: back into the draft they go.
  window.addEventListener("pagehide", () => {
    for (const [id, entry] of retrying) {
      const { itemId, body } = entry;
      const typed = readDraft(itemId);
      if (entry.restored) continue;
      setDraft(itemId, typed ? `${body}\n${typed}` : body);
      keepBack(entry.what);
      dropSend(id);
      entry.restored = true;
    }
  });
}

/**
 * Sends a comment: it is in the thread at once, the draft is cleared, and the request goes in the
 * background (retried twice). If it still can't be sent the text goes back into the draft, so nothing
 * typed is ever lost.
 */
export function sendComment(queryClient: QueryClient, itemId: string, me: string, text: string) {
  const body = text.trim();
  if (!body || !canEdit()) return false;
  // The same words sent again after no answer came go under the same id: the server may have them already.
  const what = `comment:${itemId}:${body}`;
  const id = keptId(what, true);
  // Sent again under the id of a send that failed: it is a live send now, to be edited and deleted like any other.
  failedSends.delete(id);
  const comment: Comment = { id, itemId, authorId: me, via: null, body, createdAt: Date.now(), editedAt: null };
  unsentComments.set(id, comment);
  // Before the thread has loaded there is no copy to add to: it starts as this one comment, and the answer joins it.
  if (!queryClient.getQueryData(commentsQuery(itemId).queryKey)) {
    queryClient.setQueryData<CommentsResponse>(commentsQuery(itemId).queryKey, { comments: [comment], readAt: null });
  } else withComments(queryClient, itemId, (list) => (list.some((c) => c.id === id) ? list : [...list, comment]));
  setDraft(itemId, "");
  keepSend(id, { itemId, body, what });
  const done = (async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        const { comment: saved } = await api<{ comment: Comment }>(`/items/${itemId}/comments`, {
          method: "POST",
          json: { id, body },
        });
        sentId(what, id, true);
        const sent = retrying.get(id);
        retrying.delete(id);
        // The page came back (back/forward cache) and the retry landed: it is not unsent any more.
        dropSend(id);
        if (sent?.restored) setDraft(itemId, withoutOnce(readDraft(itemId), body));
        // Edited meanwhile: the new words stay (the answer still has the first ones).
        withComments(queryClient, itemId, (list) =>
          list.map((c) =>
            c.id === id ? (c.body === body ? saved : { ...saved, body: c.body, editedAt: c.editedAt }) : c,
          ),
        );
        // Writing counts as reading the thread; the server did the same.
        queryClient.setQueryData<CommentsResponse>(commentsQuery(itemId).queryKey, (current) =>
          current ? { ...current, readAt: Math.max(current.readAt ?? 0, saved.createdAt) } : current,
        );
        void queryClient.invalidateQueries({ queryKey: unreadQuery.queryKey });
        return;
      } catch (error) {
        const wait = SEND_RETRIES[attempt];
        const final = (error as { status?: number }).status !== undefined && (error as { status: number }).status < 500;
        if (wait === undefined || final) {
          sentId(what, id, wasAnswered(error));
          dropSend(id);
          const restored = retrying.get(id)?.restored;
          retrying.delete(id);
          failedSends.add(id);
          withComments(queryClient, itemId, (list) => list.filter((c) => c.id !== id));
          // Back in the box, ahead of anything typed since.
          const typed = readDraft(itemId);
          if (!restored) setDraft(itemId, typed ? `${body}\n${typed}` : body);
          keepBack(what);
          toast.error("Couldn't send that", "Your message is back in the box.");
          return;
        }
        if (!retrying.has(id)) retrying.set(id, { itemId, body, what });
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
  })();
  sending.set(id, done);
  void done.finally(() => {
    sending.delete(id);
    unsentComments.delete(id);
  });
  return true;
}

const EDITS = "comment-edits";
/**
 * An edit not yet on the server: the words, and when the copy they were typed over was last changed (its edit time, else
 * its sending time; 0 when unknown), so the server can refuse words that would undo a newer edit made elsewhere.
 */
interface KeptEdit {
  body: string;
  base: number;
  /** The words of every send tried for this comment (any may have landed with its answer lost): a conflict with those is no conflict. */
  sent?: string[];
}
/** Waiting edits live in memory too: where localStorage is blocked or full the edit is still sent. */
const editsHere = new Map<string, KeptEdit>();
/** What is kept on this device, for a page that was closed first (the first version kept plain words). */
const storedEdits = (): Record<string, KeptEdit | string> => unsent<Record<string, KeptEdit | string>>(EDITS) ?? {};
const asEdit = (kept: KeptEdit | string | undefined): KeptEdit | undefined =>
  typeof kept === "string" ? { body: kept, base: 0 } : kept;
const keptEdit = (id: string): KeptEdit | undefined => editsHere.get(id) ?? asEdit(storedEdits()[id]);
function keepEdit(id: string, edit: KeptEdit | undefined) {
  if (edit) editsHere.set(id, edit);
  else editsHere.delete(id);
  const stored = { ...storedEdits() };
  if (edit) stored[id] = edit;
  else delete stored[id];
  keepUnsent(EDITS, Object.keys(stored).length ? stored : undefined);
  editsVersion++;
  for (const listener of editsListeners) listener();
}
const editsSending = new Set<string>();
/** Moves on whenever the waiting edits change, so a thread drawing them over the server's copy draws again. */
let editsVersion = 0;
const editsListeners = new Set<() => void>();
const subscribeEdits = (listener: () => void) => {
  editsListeners.add(listener);
  return () => void editsListeners.delete(listener);
};

/** What was typed into a comment and not sent yet, over the server's copy. */
const withKeptEdits = (list: Comment[]): Comment[] =>
  list.map((c) => {
    const kept = keptEdit(c.id);
    return kept ? { ...c, body: kept.body } : c;
  });

/**
 * Sends the edit kept for a comment. A refusal puts the old words back (the server's copy is fetched again) with a toast,
 * and a conflict (the comment was edited elsewhere since) quietly takes the newer words; anything else (no connection, a
 * server error) keeps the words and tries again when the connection returns or the thread next opens.
 */
async function sendEdit(queryClient: QueryClient, comment: Comment) {
  if (editsSending.has(comment.id) || !isOnline()) return;
  editsSending.add(comment.id);
  // A comment still on its way to the server has nothing to change yet: its edit goes after its send.
  await afterSend(comment.id);
  editsSending.delete(comment.id);
  if (failedSends.has(comment.id)) return;
  const kept = keptEdit(comment.id);
  if (!kept) return;
  const { body, base } = kept;
  // Remember what is being sent: if it lands and the answer is lost, the next edit's conflict with it is no conflict.
  keepEdit(comment.id, { ...kept, sent: [...new Set([...(kept.sent ?? []), body])].slice(-5) });
  editsSending.add(comment.id);
  let answered: Comment | undefined;
  let again = false;
  try {
    const { comment: saved } = await api<{ comment: Comment }>(`/comments/${comment.id}`, {
      method: "PATCH",
      json: { body, ...(base ? { basedOn: base } : {}) },
    });
    answered = saved;
    // Edited again since: that newer text stays kept, and goes next.
    if (keptEdit(comment.id)?.body === body) keepEdit(comment.id, undefined);
    // After a reload the copy here still has the old words: the answer replaces it unless newer words wait.
    withComments(queryClient, comment.itemId, (list) =>
      list.map((c) => (c.id === comment.id && !keptEdit(comment.id) ? saved : c)),
    );
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 409) again = await settleConflict(queryClient, comment);
    else if (status !== undefined && status < 500 && status !== 429) {
      keepEdit(comment.id, undefined);
      void queryClient.invalidateQueries({ queryKey: commentsQuery(comment.itemId).queryKey });
      toast.error("Couldn't change that comment", "It's back as it was.");
    } else setTimeout(() => void sendEdit(queryClient, comment), 15_000);
  } finally {
    editsSending.delete(comment.id);
  }
  const newer = keptEdit(comment.id);
  if (newer && newer.body !== body) {
    // Typed while the first was on its way: now over the server's answer to it (a failed first send keeps its base).
    if (answered) keepEdit(comment.id, { ...newer, base: rebasedOn(answered) });
    void sendEdit(queryClient, comment);
  } else if (again) void sendEdit(queryClient, comment);
}

/**
 * The server says the comment was edited after the copy the waiting words were typed over. Looks at the comment as it is:
 * the same words, or the words this device sent last (that send landed, its answer was lost), are no conflict (the edit
 * is rebased and sent again, true); words from the other device are the newer ones, and the refused words are put in the
 * message box, with a toast saying so, so nothing typed is thrown away. Where the comment can't be fetched the words wait.
 */
async function settleConflict(queryClient: QueryClient, comment: Comment): Promise<boolean> {
  const waiting = keptEdit(comment.id);
  if (!waiting) return false;
  let current: Comment | undefined;
  try {
    const answer = await api<CommentsResponse>(`/items/${comment.itemId}/comments`);
    current = answer.comments.find((c) => c.id === comment.id);
  } catch {
    // No connection to look with: the words keep waiting, and are shown as waiting, not as saved.
    setTimeout(() => void sendEdit(queryClient, comment), 15_000);
    return false;
  }
  const settled = (copy: Comment | undefined) => {
    keepEdit(comment.id, undefined);
    if (copy) withComments(queryClient, comment.itemId, (list) => list.map((c) => (c.id === comment.id ? copy : c)));
    void queryClient.invalidateQueries({ queryKey: commentsQuery(comment.itemId).queryKey });
  };
  // Deleted meanwhile: nothing to edit.
  if (!current) {
    settled(undefined);
    return false;
  }
  const kind = conflictKind({ serverBody: current.body, waiting });
  if (kind === "saved") {
    settled(current);
    return false;
  }
  if (kind === "own") {
    keepEdit(comment.id, { ...waiting, base: rebasedOn(current) });
    return true;
  }
  settled(current);
  const typed = readDraft(comment.itemId);
  setDraft(comment.itemId, typed ? `${waiting.body}\n${typed}` : waiting.body);
  toast.error(
    "Your edit wasn't saved",
    "The comment was changed on another device. Your words are in the message box.",
  );
  return false;
}

/** Changes the text of your own comment, at once. Words that can't be sent yet wait on this device and go when they can. */
export function editComment(queryClient: QueryClient, comment: Comment, text: string) {
  const body = text.trim();
  if (!body || body === comment.body) return;
  // "(edited)" shows at once; the time is the copy's own, never this device's clock (it is a base for the server to check).
  const edited = { ...comment, body, editedAt: comment.editedAt ?? comment.createdAt };
  // Still waiting words keep the base they were typed over: it is the server's copy that counts, not an earlier edit.
  const base = editBase({
    waiting: keptEdit(comment.id),
    sending: editsSending.has(comment.id),
    unsent: unsentComments.has(comment.id),
    comment,
  });
  if (unsentComments.has(comment.id)) unsentComments.set(comment.id, edited);
  withComments(queryClient, comment.itemId, (list) => list.map((c) => (c.id === comment.id ? edited : c)));
  keepEdit(comment.id, { body, base, sent: keptEdit(comment.id)?.sent });
  void sendEdit(queryClient, comment);
}

/** Deletes your comment at once and offers Undo. */
export function deleteComment(queryClient: QueryClient, comment: Comment) {
  if (!canEdit()) return;
  unsentComments.delete(comment.id);
  withComments(queryClient, comment.itemId, (list) => list.filter((c) => c.id !== comment.id));
  const put = () =>
    withComments(queryClient, comment.itemId, (list) =>
      list.some((c) => c.id === comment.id) ? list : [...list, comment].sort((a, b) => a.createdAt - b.createdAt),
    );
  const deleted = afterSend(comment.id)
    .then(() => {
      // The send it waited for failed: the comment is already out of the thread and its words are back in the box.
      if (failedSends.delete(comment.id)) throw new Skipped();
      return api(`/comments/${comment.id}`, { method: "DELETE" });
    })
    .catch((error) => {
      if (error instanceof Skipped) throw error;
      // Gone already: an earlier delete of it landed while its answer was lost.
      if (error instanceof ApiError && error.status === 404) return;
      put();
      toast.error("Couldn't delete that comment", "It's back where it was.");
      throw error;
    });
  deleted.catch(() => undefined);
  toast.undo("Comment deleted", {
    description: comment.body.length > 60 ? `${comment.body.slice(0, 59)}…` : comment.body,
    onUndo: async () => {
      try {
        await deleted;
      } catch (error) {
        // Refused, or its send failed: never deleted. With no answer it may have been: bring it back all the same.
        if (error instanceof Skipped || wasAnswered(error)) return;
      }
      put();
      try {
        const { comment: restored } = await api<{ comment: Comment }>(`/comments/${comment.id}/restore`, {
          method: "POST",
        });
        withComments(queryClient, comment.itemId, (list) => list.map((c) => (c.id === comment.id ? restored : c)));
      } catch {
        withComments(queryClient, comment.itemId, (list) => list.filter((c) => c.id !== comment.id));
        toast.error("Couldn't bring it back", "Try again in a moment.");
      }
    },
  });
}

/** Gives or takes back your reaction to a comment, at once (lib/reactions.ts). */
export function reactToComment(queryClient: QueryClient, comment: Comment, kind: string, me: string) {
  reactTo(
    {
      path: `/comments/${comment.id}`,
      read: () =>
        queryClient
          .getQueryData<CommentsResponse>(commentsQuery(comment.itemId).queryKey)
          ?.comments.find((c) => c.id === comment.id)?.reactions,
      write: (reactions) =>
        withComments(queryClient, comment.itemId, (list) =>
          list.map((c) => (c.id === comment.id ? { ...c, reactions } : c)),
        ),
    },
    kind,
    me,
    queryClient,
  );
}

// --- reading ---------------------------------------------------------------------------------------

/**
 * Follows a thread, and says "I've read this" while it is open. `dividerAt` is how far the person had read when the
 * thread opened: the "new" divider is computed from it and stays put while they read what is under it, even though
 * the server's read time moves on at once.
 */
export function useThread(itemId: string, me: string | undefined) {
  const queryClient = useQueryClient();
  const query = useQuery(commentsQuery(itemId));
  const data = query.data;
  // Fixed once the thread has been asked about (not from an old copy kept on the device) or can't be.
  const settled = query.isFetchedAfterMount || query.isError || (!!data && !isOnline());
  const dividerRef = useRef<{ at: number | null } | null>(null);
  if (!dividerRef.current && data && settled) dividerRef.current = { at: data.readAt };

  const unread = !!me && !!data?.comments.some((comment) => isUnread(comment, me, data.readAt));
  const marking = useRef(false);
  useEffect(() => {
    if (!unread || !settled || marking.current || !isOnline() || document.visibilityState === "hidden") return;
    marking.current = true;
    const readAt = Date.now();
    queryClient.setQueryData<CommentsResponse>(commentsQuery(itemId).queryKey, (current) =>
      current ? { ...current, readAt: Math.max(current.readAt ?? 0, readAt) } : current,
    );
    queryClient.setQueryData<UnreadCommentsResponse>(unreadQuery.queryKey, (current) =>
      current ? { threads: current.threads.filter((thread) => thread.itemId !== itemId) } : current,
    );
    api(`/items/${itemId}/comments/read`, { method: "POST" })
      .catch(() => queryClient.invalidateQueries({ queryKey: unreadQuery.queryKey }))
      .finally(() => {
        marking.current = false;
      });
  }, [unread, settled, itemId, queryClient]);

  // Edits waiting on this device: shown over the server's copy, and sent once the thread is the server's and online.
  // The waiting edits are drawn over the thread: it draws again when they change.
  useSyncExternalStore(subscribeEdits, () => editsVersion);
  const loaded = data?.comments;
  useEffect(() => {
    if (!loaded || !settled) return;
    const replay = () => {
      for (const comment of loaded) {
        // The copy here may already show the words (it is edited at once), so being equal says nothing: send.
        if (keptEdit(comment.id)) void sendEdit(queryClient, comment);
      }
    };
    replay();
    const stop = subscribeConnection(replay);
    return () => void stop();
  }, [loaded, settled, queryClient]);

  return {
    comments: data ? withKeptEdits(data.comments) : [],
    isPending: query.isPending,
    dividerAt: dividerRef.current ? dividerRef.current.at : null,
    ready: !!dividerRef.current,
  };
}

import type { Comment, CommentsResponse, UnreadCommentsResponse } from "@shared/comments";
import { conflictKind, editBase, isUnread, rebasedOn } from "@shared/comments";
import { type QueryClient, queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { toast } from "@/components/ui/Toast";
import { couldnt } from "@/lib/couldnt";
import { ApiError, api, wasAnswered } from "./api";
import { boxes, withoutWords } from "./box";
import { isOnline, subscribeConnection } from "./connection";
import {
  claim,
  forgetLanded,
  isOld,
  type KeptSend,
  keptId,
  keptSend,
  sentId,
  takeId,
  unsettled,
  updateKept,
} from "./kept-ids";
import { putBack, takeWaiting } from "./put-back";
import { sessionQuery } from "./queries";
import { reactTo } from "./reactions";
import { canEdit } from "./read-only";
import { unreadQuery } from "./unread-comments";
import { keepUnsent, unsent } from "./unsent";

// --- queries --------------------------------------------------------------------------------------

/** One thread; the root "comments" is what the change feed refreshes and the offline copy keeps. */
export const commentsQuery = (itemId: string) =>
  queryOptions({
    queryKey: ["comments", itemId] as const,
    queryFn: async ({ client }) => {
      // Only the person who wrote them sends them (a shared device: whoever is signed in now may be the other one).
      const me = client.getQueryData(sessionQuery.queryKey)?.id;
      const mine = () => unsettled(`comment:${itemId}:`).filter((kept) => kept.by === me);
      let answer: CommentsResponse;
      const asked = Date.now();
      try {
        answer = await api<CommentsResponse>(`/items/${itemId}/comments`);
      } catch (error) {
        // The idea or build is gone: nothing waiting for this thread can be sent. Words still to send go back into the
        // box, where the thread shows them again if it is brought back.
        // A delete still to make is kept: the idea or build may be brought back (Undo, Recently deleted), and the
        // thread's next answer then deletes the comment.
        if (error instanceof ApiError && error.status === 404 && error.code === "not_found") {
          for (const send of mine()) {
            if (!send.deleted && !send.back && send.words !== undefined) putBack(drafts, itemId, send.id, send.words);
          }
        }
        throw error;
      }
      const ids = new Set(answer.comments.map((c) => c.id));
      // A send that looked failed but is in the thread landed: it is edited and deleted like any other.
      for (const id of ids) failedSends.delete(id);
      // Sends no page here is making (a page went before their answer came, docs/decisions/0083): the thread says
      // whether they landed. One deleted meanwhile goes now if it did; one that didn't land is sent again under its id.
      const gone = new Set<string>();
      for (const send of mine()) {
        if (send.deleted) {
          // Deleted on this page, its delete on its way: hidden, and never deleted a second time.
          if (deletingHere.has(send.id)) gone.add(send.id);
          // Not there: never landed, unless a page's send of it is still on its way. A day on, it surely isn't.
          else if (!ids.has(send.id)) {
            if (isOld(send)) sentId(send.id, true);
          } else if (claim(send.id)) {
            gone.add(send.id);
            void deleteKept(send.id);
          }
        } else if (!send.back && !ids.has(send.id) && send.words !== undefined) resumeSend(client, itemId, send);
      }
      // Landed ones are settled; words that had gone back into the box come out again, since the thread has them now.
      // Words waiting for the box (it was busy) are kept nowhere else: they go as an edit if they are one.
      for (const send of forgetLanded(ids)) {
        if (!send.back || send.words === undefined) continue;
        const typed = readDraft(itemId);
        const rest = withoutWords(typed, send.words);
        if (rest === typed && !send.waiting) continue;
        if (rest !== typed) setDraft(itemId, rest);
        // Words edited here before it landed, the server still with the first ones (never edited since): they go as an
        // edit of it. Edited on another device since: the newer words win.
        const landed = answer.comments.find((c) => c.id === send.id);
        if (landed && send.edited && landed.body !== send.words && landed.editedAt === null && !keptEdit(send.id)) {
          keepEdit(send.id, { body: send.words, base: landed.createdAt });
          void sendEdit(client, landed);
        }
      }
      // The box may be free now: words waiting behind come in.
      takeWaitingWords(itemId, me);
      // An answer that was on its way while a comment was sent (or one the server read before the send landed) doesn't
      // have it yet: it stays in the thread until its own answer comes.
      const unsent = [...unsentComments.values()].filter((c) => c.itemId === itemId && !ids.has(c.id));
      // Likewise one that landed after this answer was asked for: the server read the thread before it (a slow answer),
      // and the copy here, if it is still in the thread, is the newest.
      const current = client.getQueryData(commentsQuery(itemId).queryKey)?.comments;
      for (const [id, landed] of landedAt) {
        if (landed.itemId !== itemId) continue;
        if (landed.at < asked) landedAt.delete(id);
        else if (!ids.has(id) && !unsent.some((c) => c.id === id)) {
          const kept = current?.find((c) => c.id === id);
          if (kept && kept.itemId === itemId) unsent.push(kept);
        }
      }
      const comments = answer.comments.filter((c) => !gone.has(c.id));
      return unsent.length || gone.size ? { ...answer, comments: [...comments, ...unsent] } : answer;
    },
    staleTime: 30_000,
    gcTime: 7 * 24 * 60 * 60 * 1000,
  });

// --- drafts: a half-written comment survives navigation and reloads --------------------------------

const DRAFT_PREFIX = "spaghetti.comment-draft.";
const drafts = boxes({
  key: (itemId) => DRAFT_PREFIX + itemId,
  load: (itemId) => localStorage.getItem(DRAFT_PREFIX + itemId) ?? "",
  save: (itemId, text) => {
    if (text) localStorage.setItem(DRAFT_PREFIX + itemId, text);
    else localStorage.removeItem(DRAFT_PREFIX + itemId);
  },
});
const readDraft = drafts.read;

/**
 * The thread's message box took or lost the focus. Left, it takes words that couldn't be sent and waited for it (it
 * held other words, or someone was typing in it then): never while it has the focus. Only the signed-in person's.
 */
export function boxFocus(itemId: string, focused: boolean, me: string | undefined) {
  drafts.focus(itemId, focused);
  // After the next frame: a field made anew (the thread's first message changes its layout) takes the focus back then,
  // and the person goes on typing in it.
  if (!focused) requestAnimationFrame(() => setTimeout(() => takeWaitingWords(itemId, me)));
}

/** Words that wait for the box go into it, if it is empty and not focused: when the thread opens, or the box is left. */
export const takeWaitingWords = (itemId: string, me: string | undefined) =>
  takeWaiting(drafts, itemId, `comment:${itemId}:`, me);

/** Sets (or, with an empty text, clears) the draft of a thread, on this device. */
export const setDraft = drafts.set;

/** The thread's draft and its setter. Shared by every field showing the same thread (the inline one, the phone sheet). */
export const useDraft = drafts.use;

// --- writing ---------------------------------------------------------------------------------------

const withComments = (queryClient: QueryClient, itemId: string, change: (list: Comment[]) => Comment[]) =>
  queryClient.setQueryData<CommentsResponse>(commentsQuery(itemId).queryKey, (current) =>
    current ? { ...current, comments: change(current.comments) } : current,
  );

/** Comments sent and not yet answered, as they are in the thread now (an edit updates them): see commentsQuery. */
const unsentComments = new Map<string, Comment>();
/** When each comment sent from this page landed: an answer asked for before then may lack it (see commentsQuery). */
const landedAt = new Map<string, { at: number; itemId: string }>();

const SEND_RETRIES = [1500, 4000];

/** Comments on their way to the server, by id: a change to one (edit, delete) goes after its send, or it would find nothing. */
const sending = new Map<string, Promise<void>>();
/** Sends that gave up: a delete waiting for one has nothing to do. */
const failedSends = new Set<string>();
class Skipped extends Error {}
/** Sends that failed while their comment was deleted here: its words go back into the box only if it is undone. */
const heldBack = new Set<string>();
/** Comments deleted on this page whose delete hasn't been answered: a fetch of the thread never deletes them again. */
const deletingHere = new Set<string>();
const afterSend = (id: string) => sending.get(id) ?? Promise.resolve();

const what = (itemId: string, body: string) => `comment:${itemId}:${body}`;

/**
 * The kept send to put words back under: the comment's own while it is still kept, else one made for them now, so
 * words that find the box busy wait in it rather than go nowhere (an Undo after a fetch settled the send, a refused edit).
 */
function keptFor(itemId: string, id: string | undefined, by: string, words: string): string {
  if (id && keptSend(id)) return id;
  const made = keptId(what(itemId, words), { words, by, box: true });
  sentId(made, false);
  return made;
}

/**
 * Sends a comment: it is in the thread at once, the draft is cleared, and the request goes in the
 * background (retried twice). If it still can't be sent the text goes back into the draft, so nothing
 * typed is ever lost.
 */
export function sendComment(queryClient: QueryClient, itemId: string, me: string, text: string) {
  const body = text.trim();
  if (!body || !canEdit()) return false;
  post(queryClient, itemId, me, body);
  setDraft(itemId, "");
  // Sent with the mouse or a tap, the box is left as it empties: words waiting for it come in.
  takeWaitingWords(itemId, me);
  return true;
}

/** Puts the person's words in the thread at once and sends them. */
function post(queryClient: QueryClient, itemId: string, me: string, body: string) {
  // Kept on the device until an answer comes. The same words sent again while an earlier send of them is unsettled
  // (they came back into the box, or its page went and they looked lost) go under its id: the server may have them.
  // Not when that comment has other words in the thread by now (edited before the thread answered): under its id the
  // server would answer with it, and this one would be nowhere.
  const shown = queryClient.getQueryData(commentsQuery(itemId).queryKey)?.comments;
  const { id, before } = takeId(what(itemId, body), { words: body, by: me, box: true }, (kept) => {
    const words = keptEdit(kept)?.body ?? shown?.find((c) => c.id === kept)?.body;
    return words === undefined || words === body;
  });
  // Sent again under the id of a send that failed: it is a live send now, to be edited and deleted like any other.
  failedSends.delete(id);
  const comment: Comment = { id, itemId, authorId: me, via: null, body, createdAt: Date.now(), editedAt: null };
  unsentComments.set(id, comment);
  // Before the thread has loaded there is no copy to add to: it starts as this one comment, and the answer joins it.
  if (!queryClient.getQueryData(commentsQuery(itemId).queryKey)) {
    queryClient.setQueryData<CommentsResponse>(commentsQuery(itemId).queryKey, { comments: [comment], readAt: null });
  } else withComments(queryClient, itemId, (list) => (list.some((c) => c.id === id) ? list : [...list, comment]));
  startSend(queryClient, itemId, id, body, before && !before.back ? "again" : "sent");
}

/** A send a page left unanswered, made again from this one: it shows in the thread as it did there (commentsQuery). */
function resumeSend(queryClient: QueryClient, itemId: string, send: KeptSend) {
  if (send.words === undefined || !claim(send.id)) return;
  const body = send.words;
  unsentComments.set(send.id, {
    id: send.id,
    itemId,
    authorId: send.by ?? "",
    via: null,
    body,
    createdAt: send.at,
    editedAt: null,
  });
  startSend(queryClient, itemId, send.id, body);
}

/** Deletes a comment deleted here whose page went before its send was answered, once the thread shows it landed. */
async function deleteKept(id: string) {
  try {
    await api(`/comments/${id}`, { method: "DELETE" });
    sentId(id, true);
  } catch (error) {
    sentId(id, wasAnswered(error));
  }
}

/**
 * Sends a comment under its id, three tries. `byPerson`: the person sent these words just now (not a send made again
 * for a page that went), so a refusal saying that id's comment was deleted is a new comment asked for. `again`: typed
 * again under the id of a send its page left; if that comment has been edited elsewhere since, these are new words too
 * (words that came back into the box and are sent from there are that comment, and the newer words win).
 */
function startSend(queryClient: QueryClient, itemId: string, id: string, body: string, byPerson?: "sent" | "again") {
  const done = (async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        const { comment: saved } = await api<{ comment: Comment }>(`/items/${itemId}/comments`, {
          method: "POST",
          json: { id, body },
        });
        landedAt.set(id, { at: Date.now(), itemId });
        const before = keptSend(id);
        // Deleted here meanwhile: kept until its delete is answered, so a page that goes first still deletes it.
        const kept = sentId(id, !before?.deleted);
        // Its words had gone back into the box meanwhile (another page gave up on it): they come out again, once.
        if (kept?.back) {
          setDraft(itemId, withoutWords(readDraft(itemId), kept.words ?? body));
          takeWaitingWords(itemId, kept.by);
        }
        const untouched = !before?.deleted && !before?.edited && !keptEdit(id);
        if (byPerson === "again" && kept?.by && untouched && saved.body !== body && saved.editedAt !== null) {
          withComments(queryClient, itemId, (list) => list.map((c) => (c.id === id ? saved : c)));
          post(queryClient, itemId, kept.by, body);
          return;
        }
        // The server had it already, with other words. Words edited here before an earlier send of it landed (the server
        // has the first ones, never edited) go as an edit of it; otherwise it was edited since, and the newer words win.
        const asEdit = saved.body !== body && !!before?.edited && saved.editedAt === null;
        // Edited meanwhile here: the new words stay (the answer has the ones sent) and go as their own edit.
        withComments(queryClient, itemId, (list) =>
          list.map((c) => {
            if (c.id !== id) return c;
            if (asEdit) return { ...saved, body };
            return c.body === body ? saved : { ...saved, body: c.body, editedAt: c.editedAt };
          }),
        );
        if (asEdit && !keptEdit(id)) {
          keepEdit(id, { body, base: saved.createdAt });
          void sendEdit(queryClient, { ...saved, body });
        }
        // Writing counts as reading the thread; the server did the same.
        queryClient.setQueryData<CommentsResponse>(commentsQuery(itemId).queryKey, (current) =>
          current ? { ...current, readAt: Math.max(current.readAt ?? 0, saved.createdAt) } : current,
        );
        void queryClient.invalidateQueries({ queryKey: unreadQuery.queryKey });
        return;
      } catch (error) {
        const wait = SEND_RETRIES[attempt];
        const answered = wasAnswered(error);
        if (wait !== undefined && !answered) {
          await new Promise((resolve) => setTimeout(resolve, wait));
          continue;
        }
        failedSends.add(id);
        // The words as they are now: an edit made while it was on its way is part of them.
        const words = keptEdit(id)?.body ?? unsentComments.get(id)?.body ?? body;
        withComments(queryClient, itemId, (list) => list.filter((c) => c.id !== id));
        // Kept, whatever the answer: the words may have to wait for the box, and a refused id was never used.
        const kept = sentId(id, false);
        // Another page had the answer first (it sent it too): the thread says how it ended, and the words are its.
        if (!kept) {
          void queryClient.invalidateQueries({ queryKey: commentsQuery(itemId).queryKey });
          return;
        }
        // It landed and its author deleted it since (on another device). Sent again by the person, the words are asked
        // for again: a new comment. Sent again for a page that went, it is settled: deleted.
        if (answered && (error as ApiError).code === "deleted") {
          sentId(id, true);
          if (byPerson && kept.by && !kept.deleted) post(queryClient, itemId, kept.by, words);
          return;
        }
        // Deleted here: nothing to put back. Kept, if no answer came, so that it is deleted once the thread shows it landed.
        if (kept.deleted) {
          heldBack.add(id);
          return;
        }
        // Another page that sent it too gave up first: the words are back in the box already.
        if (kept.back) return;
        // Back in the box if it is empty and nobody is typing in it; otherwise they wait until it is left (never joined
        // to other words: one send would make one comment of two). Sent again from there, they are the same comment.
        keepEdit(id, undefined);
        const inBox = putBack(drafts, itemId, id, words, {
          what: what(itemId, words),
          edited: kept.edited || words !== body,
        });
        const wherever = inBox ? "Your message is back in the box." : "It'll be back in the box when you leave it.";
        couldnt(error, "Couldn't send that", wherever, wherever);
        return;
      }
    }
  })();
  sending.set(id, done);
  void done.finally(() => {
    sending.delete(id);
    unsentComments.delete(id);
  });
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
  // Its send was left unanswered by a page that went, and isn't being made here yet (the thread shown is the device's
  // copy): the thread's answer sends it again or finds it landed, and the edit goes after that.
  if (keptSend(comment.id) && !sending.has(comment.id)) return;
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
      couldnt(error, "Couldn't change that comment", "It's back as it was.");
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
  // Into the message box, or waiting for it to be free: kept as words to send, never joined to what is typed there.
  const inBox = putBack(
    drafts,
    comment.itemId,
    keptFor(comment.itemId, undefined, comment.authorId, waiting.body),
    waiting.body,
  );
  toast.error(
    "Your edit wasn't saved",
    inBox
      ? "The comment was changed on another device. Your words are in the message box."
      : "The comment was changed on another device. Your words will be in the message box when you leave it.",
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
    // Not on the server yet, also one a page left unanswered and the device's copy shows: nothing to check against.
    unsent: unsentComments.has(comment.id) || !!keptSend(comment.id),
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
  landedAt.delete(comment.id);
  withComments(queryClient, comment.itemId, (list) => list.filter((c) => c.id !== comment.id));
  const put = () =>
    withComments(queryClient, comment.itemId, (list) =>
      list.some((c) => c.id === comment.id) ? list : [...list, comment].sort((a, b) => a.createdAt - b.createdAt),
    );
  // Still on its way: kept as deleted, so that a page that goes before its answer deletes it rather than send it again.
  updateKept(comment.id, { deleted: true });
  deletingHere.add(comment.id);
  const deleted = afterSend(comment.id)
    .then(() => {
      // The send it waited for failed: the comment is already out of the thread.
      if (failedSends.delete(comment.id)) throw new Skipped();
      return api(`/comments/${comment.id}`, { method: "DELETE" });
    })
    .then(() => void sentId(comment.id, true))
    .catch((error) => {
      if (error instanceof Skipped) throw error;
      // Its send landed: nothing is left to settle, whatever the delete's answer.
      sentId(comment.id, true);
      // Gone already: an earlier delete of it landed while its answer was lost.
      if (error instanceof ApiError && error.status === 404) return;
      put();
      couldnt(error, "Couldn't delete that comment", "It's back where it was.");
      throw error;
    });
  deleted.catch(() => undefined).finally(() => deletingHere.delete(comment.id));
  toast.undo("Comment deleted", {
    description: comment.body.length > 60 ? `${comment.body.slice(0, 59)}…` : comment.body,
    onUndo: async () => {
      updateKept(comment.id, { deleted: false });
      try {
        await deleted;
      } catch (error) {
        // Its send failed while it was deleted: its words go back into the box now, as they would have then.
        if (error instanceof Skipped && heldBack.delete(comment.id)) {
          putBack(
            drafts,
            comment.itemId,
            keptFor(comment.itemId, comment.id, comment.authorId, comment.body),
            comment.body,
          );
        }
        // Refused, or its send failed: never deleted. With no answer it may have been: bring it back all the same.
        if (error instanceof Skipped || wasAnswered(error)) return;
      }
      put();
      try {
        const { comment: restored } = await api<{ comment: Comment }>(`/comments/${comment.id}/restore`, {
          method: "POST",
        });
        withComments(queryClient, comment.itemId, (list) => list.map((c) => (c.id === comment.id ? restored : c)));
      } catch (error) {
        withComments(queryClient, comment.itemId, (list) => list.filter((c) => c.id !== comment.id));
        couldnt(error, "Couldn't bring it back", "Try again in a moment.");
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

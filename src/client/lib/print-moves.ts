/**
 * Which build a print belongs to (decision 0076), on this device: the builds and ideas it may belong to, moving an
 * attempt to another build (or a new one) with its photos, and the answer "it's new" to the printer's question. The
 * caches change at once; the server follows, and a failure puts everything back. One toast undoes a move.
 */
import type { Item, MoveAttemptResponse, PrintSuggestionsResponse } from "@shared/api";
import { type MatchReason, namesIn, readableTitle, rowWords, sharedWords } from "@shared/print-match";
import { inlineTime } from "@shared/time";
import { type QueryClient, queryOptions, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "@/components/ui/Toast";
import { couldnt } from "@/lib/couldnt";
import { ApiError, api, wasAnswered } from "./api";
import {
  type AttemptView,
  cachedItem,
  type ItemView,
  insertCachedItem,
  patchCachedItem,
  withEditedAttempts,
} from "./items";
import { keptId, sentId } from "./kept-ids";
import { canEdit } from "./read-only";
import { itemName } from "./recent";

/** The builds and ideas an attempt's print may belong to, best first, with why (the server's matcher). */
export function suggestionsQuery(attemptId: string) {
  return queryOptions({
    queryKey: ["print-suggestions", attemptId],
    queryFn: async () => (await api<PrintSuggestionsResponse>(`/attempts/${attemptId}/suggestions`)).suggestions,
    staleTime: 60_000,
  });
}

/** What tells one offered build from another: when it was saved or started, and how far it got. */
function apart(build: ItemView): string {
  if (build.stage === "idea") return `Saved ${inlineTime(build.createdAt)}`;
  const tries = build.attempts.length;
  const started = `Started ${inlineTime(build.startedAt ?? build.createdAt)}`;
  return tries ? `${started} · ${tries} ${tries === 1 ? "attempt" : "attempts"}` : started;
}

/**
 * The guesses for a print, as they read: what they all have in common said once ("Both print planter-v2."), and for
 * each a line of what sets it apart; when their reasons differ, each line is its own reason ("Same file: ring").
 */
export function offerLines(offers: ReadonlyArray<{ build: ItemView; reasons: MatchReason[] }>): {
  shared: string | null;
  /** They all lead with the same file, so its plate would be the same picture on every row. */
  sameFile: boolean;
  lines: string[];
  names: string[];
} {
  const shared = sharedWords(offers);
  const fileFirst = (reasons: MatchReason[]) => reasons[0]?.kind === "file" || reasons[0]?.kind === "marker";
  return {
    shared,
    sameFile: !!shared && offers.every((offer) => fileFirst(offer.reasons)),
    lines: offers.map(({ build, reasons }) => (shared ? apart(build) : rowWords(reasons))),
    names: offers.flatMap(({ reasons }) => namesIn(reasons)),
  };
}

/** Where an attempt goes: a build (or idea) there is, or a new build. */
export type MoveTarget = { item: ItemView } | { newBuild: { title: string | null } };

/**
 * Whether the build an attempt leaves goes with it, as the server decides: the build the printer made for this very
 * print, still with the printer's title and nothing else in it or given to it. Comments, reactions and live links the
 * server checks too; a build with them stays, which the answer corrects.
 */
function goesWith(from: ItemView, attempt: AttemptView): boolean {
  const print = attempt.print;
  const along = new Set(reprintsOf(from, attempt).map((one) => one.id));
  return (
    !!print &&
    print.ownItemId === from.id &&
    from.title === print.ownTitle &&
    !from.note.trim() &&
    !from.forWhom &&
    !from.twistId &&
    !from.parts.length &&
    !from.files?.length &&
    !from.reactions?.length &&
    from.attempts.every((other) => other.id === attempt.id || along.has(other.id)) &&
    from.photos.every((photo) => photo.attemptId === attempt.id || along.has(photo.attemptId ?? ""))
  );
}

/**
 * The identical reprints that joined a printer's build for a print that still asks (decision 0107): the build's one
 * question is that print's, and they go where it goes (the server moves them in the same request).
 */
export function reprintsOf(from: ItemView, attempt: AttemptView): AttemptView[] {
  if (!attempt.print?.asking && !attempt.print?.unsure) return [];
  return from.attempts.filter(
    (one) =>
      one.id !== attempt.id &&
      one.print?.placed === "matched" &&
      one.print.ownItemId !== from.id &&
      one.print.reasons.some((reason) => reason.kind === "printed" && reason.own),
  );
}

/** What the move's toast says of the build the print left when that went with it. */
export const goneWords = (name: string) => `${name} was empty, so it's gone from Builds.`;

/** The newest move of each attempt, so that a late answer of an older one can't speak over it. */
const latestMove = new Map<string, number>();
let moveSeq = 0;

/** Whether a build is gone: its address answers for another build (a merged one) or not at all. */
async function whenGone(id: string): Promise<boolean> {
  try {
    return (await api<{ item: { id: string } }>(`/items/${id}`)).item.id !== id;
  } catch (error) {
    return error instanceof ApiError && (error.status === 404 || error.status === 410);
  }
}

/** A build made for a moved attempt, as the cache shows it until the server's copy arrives. */
function newBuildItem(id: string, title: string | null, attempt: AttemptView, photos: Item["photos"]): Item {
  const now = Date.now();
  return {
    id,
    stage: "building",
    title,
    note: "",
    createdBy: attempt.createdBy,
    createdVia: null,
    createdAt: now,
    updatedAt: now,
    startedAt: now,
    finishedAt: null,
    coverPhotoId: null,
    upNext: null,
    forWhom: null,
    twistId: null,
    parts: [],
    photos,
    files: [],
    attempts: [],
    draft: null,
    reactions: [],
  };
}

interface MoveOptions {
  attempt: AttemptView;
  /** The build it is in now. */
  from: ItemView;
  to: MoveTarget;
  /** Opens a build (the toast's View, and where a page goes when its build went with the print). */
  go: (itemId: string, attemptId: string) => void;
  /** Called with where it went once the move is under way. */
  onMoved?: (result: { toId: string; fromGoes: boolean }) => void;
  /** The answer says the build it left is gone though the guess didn't: follow the print (a page of that build). */
  onGone?: (toId: string) => void;
}

/**
 * Moves an attempt to another build, an idea (which becomes a build) or a new build, with its photos, note, outcome
 * and settings. A printer's build left empty goes with it. "A new build" for a print the app matched brings back the
 * printer's own build. The toast says where it went, with View and Undo.
 */
export function moveAttempt(
  queryClient: QueryClient,
  { attempt, from, to, go, onMoved, onGone }: MoveOptions,
): boolean {
  if (!canEdit(attempt.pending || from.pending)) return false;
  const own = attempt.print?.ownItemId;
  // A new build for it, made again after no answer came, is the one the server may have made already.
  const newWhat = `move-new:${attempt.id}:${from.id}`;
  const targetId = "item" in to ? to.item.id : own && own !== from.id ? own : keptId(newWhat);
  const made = "newBuild" in to && targetId !== own;
  const printName = attempt.print?.name;
  const newTitle = "newBuild" in to ? (to.newBuild.title ?? (printName ? readableTitle(printName) : null)) : null;
  const fromBefore = cachedItem(queryClient, from.id) ?? (from as Item);
  const toBefore = "item" in to ? (cachedItem(queryClient, to.item.id) ?? (to.item as Item)) : null;
  const fromGoes = goesWith(from, attempt);
  const along = reprintsOf(from, attempt);
  const alongIds = new Set(along.map((one) => one.id));

  // The attempt and its photos, as they will be in the build they go to.
  const photos = from.photos.filter((photo) => photo.attemptId === attempt.id);
  const base = (toBefore?.photos ?? []).reduce((top, photo) => Math.max(top, photo.position), -1) + 1;
  const moving = photos.map((photo, index) => ({ ...photo, itemId: targetId, position: base + index }));
  // The reprints go along, their photos after the print's.
  const alongPhotos = from.photos
    .filter((photo) => photo.attemptId && alongIds.has(photo.attemptId))
    .map((photo, index) => ({ ...photo, itemId: targetId, position: base + moving.length + index }));
  const alongMoved = along.map((one) => {
    const { number: _n, pending: _p, finishQueued: _q, ...rest } = one;
    return { ...rest, itemId: targetId, parts: [], file: one.file } as Item["attempts"][number];
  });
  const { number: _number, pending: _pending, finishQueued: _queued, ...plain } = attempt;
  // Answered: the question goes at once, on whichever card shows the print now (the server says the same).
  const print = plain.print ? { ...plain.print, asking: false, reasons: [] } : plain.print;
  const moved = { ...plain, itemId: targetId, parts: [], file: attempt.file, print } as Item["attempts"][number];

  const show = () => {
    if (fromGoes) patchCachedItem(queryClient, from.id, () => null);
    else {
      patchCachedItem(queryClient, from.id, (cached) => ({
        ...cached,
        attempts: cached.attempts.filter((one) => one.id !== attempt.id && !alongIds.has(one.id)),
        photos: cached.photos.filter(
          (photo) => photo.attemptId !== attempt.id && !(photo.attemptId && alongIds.has(photo.attemptId)),
        ),
      }));
    }
    if (toBefore) {
      patchCachedItem(queryClient, targetId, (cached) => ({
        ...cached,
        // An idea becomes a build by its first print.
        ...(cached.stage === "idea"
          ? { stage: "building", startedAt: Date.now(), upNext: null, archivedAt: null }
          : {}),
        attempts: [...cached.attempts.filter((one) => one.id !== attempt.id), moved, ...alongMoved],
        photos: [...cached.photos, ...moving, ...alongPhotos],
        updatedAt: Date.now(),
      }));
    } else {
      insertCachedItem(queryClient, {
        ...newBuildItem(targetId, newTitle, attempt, [...moving, ...alongPhotos]),
        attempts: [moved, ...alongMoved],
      });
    }
  };
  // The builds as the move's answer (or the copies from before it) have them, but never over what was said about a
  // print since it was sent: "How did it go?" is answered while the move is still on its way.
  const sentAt = Date.now();
  const keep = (item: Item, since = sentAt) => insertCachedItem(queryClient, withEditedAttempts(item, since));
  const putBack = () => {
    keep(fromBefore);
    if (toBefore) keep(toBefore);
    else patchCachedItem(queryClient, targetId, () => null);
  };
  // Undone, or moved again since: a late "it's gone" (the GET below) must change nothing and say nothing.
  const mine = ++moveSeq;
  latestMove.set(attempt.id, mine);
  let undone = false;
  const current = () => !undone && latestMove.get(attempt.id) === mine;
  const settle = (
    { from: left, to: there }: MoveAttemptResponse,
    leftId: string,
    goneExpected = true,
    undoing = false,
    since = sentAt,
  ) => {
    keep(there, since);
    if (left) keep(left, since);
    // No build left behind: it went with the print, or (a move sent again after its answer was lost) the print was
    // there already and nothing moved. A build the guess expected to go is taken out; otherwise (the server's rule is
    // wider than the guess: a printer's build goes with the last print that leaves it) the build is asked for, and
    // is taken out, and the print followed, only if it is gone.
    else if (goneExpected) patchCachedItem(queryClient, leftId, () => null);
    else {
      void queryClient.invalidateQueries({ queryKey: ["items"] });
      if (!undoing)
        void whenGone(leftId).then((gone) => {
          if (!gone || !current()) return;
          patchCachedItem(queryClient, leftId, () => null);
          say(true);
          onGone?.(there.id);
        });
    }
    void queryClient.invalidateQueries({ queryKey: ["print-suggestions"] });
  };

  show();
  const sent = api<MoveAttemptResponse>(`/attempts/${attempt.id}/move`, {
    method: "POST",
    json: "item" in to ? { targetId } : { newBuild: { id: targetId, title: newTitle } },
  }).then(
    (answer) => {
      if (made) sentId(targetId, true);
      settle(answer, from.id, fromGoes);
      return true;
    },
    (error) => {
      if (made) sentId(targetId, wasAnswered(error));
      putBack();
      couldnt(error, "Couldn't move that", "It's back where it was.");
      return false;
    },
  );

  const fromName = itemName(fromBefore, "build");
  const name =
    "item" in to ? itemName(to.item, to.item.stage === "idea" ? "idea" : "build") : newTitle || "its own build";
  const toastId = `moved-${attempt.id}`;
  const say = (gone: boolean) =>
    current() &&
    toast.undo(`Moved to ${name}`, {
      id: toastId,
      // The build the print left, when it left with it: said by its name, as the Builds list showed it.
      description: gone ? goneWords(fromName) : undefined,
      view: { label: "View", onClick: () => go(targetId, attempt.id) },
      onUndo: undo,
    });
  const undo = async () => {
    undone = true;
    if (!(await sent)) return;
    putBack();
    const undoneAt = Date.now();
    try {
      settle(
        await api<MoveAttemptResponse>(`/attempts/${attempt.id}/unmove`, { method: "POST" }),
        targetId,
        true,
        true,
        undoneAt,
      );
    } catch (error) {
      couldnt(error, "Couldn't move it back", "Try again in a moment.");
      void queryClient.invalidateQueries({ queryKey: ["items"] });
    }
  };
  say(fromGoes);
  onMoved?.({ toId: targetId, fromGoes });
  return true;
}

/** Sets the printer's question on an attempt in the caches. */
function setAsking(queryClient: QueryClient, itemId: string, attemptId: string, asking: boolean) {
  patchCachedItem(queryClient, itemId, (cached) => ({
    ...cached,
    attempts: cached.attempts.map((one) =>
      one.id === attemptId && one.print ? { ...one, print: { ...one.print, asking } } : one,
    ),
  }));
}

/** "Its own build": the print stays in the build the printer made for it and the question goes; Undo asks again. */
export function keepAsNew(queryClient: QueryClient, item: ItemView, attempt: AttemptView): boolean {
  if (!canEdit(attempt.pending)) return false;
  const send = (asking: boolean) =>
    api(`/attempts/${attempt.id}/print`, { method: "PUT", json: { asking } }).catch((error) => {
      setAsking(queryClient, item.id, attempt.id, !asking);
      couldnt(error, "Couldn't save that", "Try again in a moment.");
    });
  setAsking(queryClient, item.id, attempt.id, false);
  const sent = send(false);
  toast.undo("Kept in its own build", {
    description: itemName(item, "build"),
    onUndo: async () => {
      await sent;
      setAsking(queryClient, item.id, attempt.id, true);
      void send(true);
    },
  });
  return true;
}

/**
 * Moving this attempt from where the screen shows it: the toast's View opens the build it went to, and the page of a
 * build that went with it follows the print there (or `follow` does, always).
 */
export function useMoveAttempt(
  item: ItemView,
  attempt: AttemptView,
  /** Follows the print wherever it went, instead (the attempt's sheet, which reopens there). */
  follow?: (toId: string, fromGoes: boolean) => void,
) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const go = (buildId: string, attemptId: string) =>
    void navigate({ to: "/builds/$buildId", params: { buildId }, search: { attempt: attemptId } });
  // The page of a build that went with the print takes the place of that page in the history: back from the build the
  // print went to must not lead to the build that is gone (it would say its old name and open this page again).
  const follows = (buildId: string, attemptId: string) =>
    void navigate({ to: "/builds/$buildId", params: { buildId }, search: { attempt: attemptId }, replace: true });
  return {
    move: (to: MoveTarget) =>
      moveAttempt(queryClient, {
        attempt,
        from: item,
        to,
        go,
        onGone: (toId) => {
          if (follow) return follow(toId, true);
          if (window.location.pathname === `/builds/${item.id}`) follows(toId, attempt.id);
        },
        onMoved: ({ toId, fromGoes }) => {
          if (follow) return follow(toId, fromGoes);
          // Read where the page is when the move goes, not as a hook: the printing card on any screen calls this.
          if (fromGoes && window.location.pathname === `/builds/${item.id}`) follows(toId, attempt.id);
        },
      }),
    keep: () => keepAsNew(queryClient, item, attempt),
  };
}

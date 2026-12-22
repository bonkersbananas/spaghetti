import type { Photo, Twist, TwistResponse } from "@shared/api";
import { modelMarkOf, modelPlace } from "@shared/model-mark";
import type { TwistChange } from "@shared/twists";
import { type QueryClient, useQuery } from "@tanstack/react-query";
import { toast } from "@/components/ui/Toast";
import { couldnt } from "@/lib/couldnt";
import { ApiError, api } from "./api";
import { patchCachedItem } from "./items";
import { modelAsked } from "./twist-model-writes";
import { twistsQuery } from "./twists-query";

export { twistsQuery };

export function useTwists() {
  const { data, isPending } = useQuery(twistsQuery);
  return { twists: data, isPending };
}

function patchTwists(queryClient: QueryClient, change: (twists: Twist[]) => Twist[]) {
  queryClient.setQueryData<Twist[]>(twistsQuery.queryKey, (twists) => (twists ? change(twists) : twists));
}

/**
 * A write the screen shows before the server has it. A list fetch already on its way was asked before the write and
 * would put the old list back over it, so it is called off first (the write's own answer refreshes the cache).
 */
function showFirst(queryClient: QueryClient, change: (twists: Twist[]) => Twist[]) {
  void queryClient.cancelQueries({ queryKey: twistsQuery.queryKey });
  queryClient.setQueryData<Twist[]>(twistsQuery.queryKey, (twists) => change(twists ?? []));
}

/** Twists still being made, by id: a change to one waits for the add (the server doesn't have it before). */
const making = new Map<string, Promise<unknown>>();
/** How many times each twist was changed here: an answer to an older change mustn't overwrite a newer one. */
const edits = new Map<string, number>();
const bump = (id: string) => {
  const count = (edits.get(id) ?? 0) + 1;
  edits.set(id, count);
  return count;
};
/** An answer for a twist changed here since it was asked: what the server works out, over what is shown. */
const keepShown = (shown: Twist, saved: Twist): Twist => ({
  ...shown,
  updatedAt: saved.updatedAt,
  model: saved.model ?? shown.model,
});

/** The twist's model as the list shows it now (lib/twist-model.ts changes it on its own, not through a PATCH). */
const shownModel = (queryClient: QueryClient, id: string) =>
  queryClient.getQueryData<Twist[]>(twistsQuery.queryKey)?.find((t) => t.id === id)?.model ?? null;

/** What a twist made from an idea is called until someone renames it: the idea's title, else where the model lives. */
export function suggestedTwistName(idea: { title: string | null }, modelUrl: string | null): string {
  const title = idea.title?.trim();
  if (title) return title;
  const mark = modelUrl ? modelMarkOf(modelUrl) : null;
  return mark ? `A twist on a ${modelPlace(mark)} model` : "A new twist";
}

export interface NewTwist {
  name: string;
  note?: string;
  /** The idea it is made from: the server takes its model link, title and cover along. */
  from?: { id: string; photo: Photo | null; modelUrl: string | null; title: string | null };
  sourceUrl?: string;
}

/**
 * Makes a twist. It shows at once (the list and its page read the cache), the server's copy replaces it, and a failure
 * takes it back out. Returns the new id so the caller can open it.
 */
export function makeTwist(queryClient: QueryClient, input: NewTwist, userId: string, whenSaved?: () => void): string {
  const id = crypto.randomUUID();
  const url = input.sourceUrl ?? input.from?.modelUrl ?? null;
  const mark = url ? modelMarkOf(url) : null;
  const now = Date.now();
  const optimistic: Twist = {
    id,
    name: input.name,
    note: input.note ?? "",
    source: {
      url,
      title: input.from?.title?.trim() || null,
      designer: null,
      license: null,
      place: mark ? modelPlace(mark) : null,
      photo: input.from?.photo ?? null,
    },
    changes: [],
    fromItemId: input.from?.id ?? null,
    recipeId: null,
    model: null,
    createdBy: userId,
    createdAt: now,
    updatedAt: now,
  };
  // The list may not have loaded yet: a twist opened straight away still finds itself.
  showFirst(queryClient, (twists) => [optimistic, ...twists]);
  const made = api<TwistResponse>("/twists", {
    method: "POST",
    json: {
      id,
      name: input.name,
      ...(input.note ? { note: input.note } : {}),
      ...(input.from ? { fromItemId: input.from.id } : {}),
      ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}),
    },
  }).then(
    ({ twist }) => {
      // Changed since it was asked (a rename on its page): that change stays.
      patchTwists(queryClient, (twists) =>
        twists.map((t) => (t.id === id ? (edits.has(id) ? keepShown(t, twist) : twist) : t)),
      );
      // Called-off list fetches may have left the cache with only this twist: ask for the whole list again.
      // A change waiting for this create asks again once it has gone out, or the list could answer with the old name.
      if (!edits.has(id)) void queryClient.invalidateQueries({ queryKey: twistsQuery.queryKey });
      whenSaved?.();
    },
    (error) => {
      patchTwists(queryClient, (twists) => twists.filter((t) => t.id !== id));
      couldnt(error, "Couldn't make the twist", error instanceof ApiError ? error.message : "Try again in a moment.");
    },
  );
  making.set(id, made);
  void made.then(
    () => making.delete(id),
    () => making.delete(id),
  );
  return id;
}

export interface TwistChanges {
  name?: string;
  note?: string;
  sourceUrl?: string;
  designer?: string;
  license?: string;
  changes?: TwistChange[];
}

/** Changes a twist; the screen shows the change first and the server's copy replaces it. Resolves once the server has it. */
export async function updateTwist(queryClient: QueryClient, id: string, changes: TwistChanges) {
  const mine = bump(id);
  showFirst(queryClient, (twists) =>
    twists.map((t) => {
      if (t.id !== id) return t;
      const { sourceUrl, designer, license, ...rest } = changes;
      return {
        ...t,
        ...rest,
        source: {
          ...t.source,
          ...(sourceUrl !== undefined && { url: sourceUrl || null }),
          ...(designer !== undefined && { designer: designer || null }),
          ...(license !== undefined && { license: license || null }),
        },
      };
    }),
  );
  // A twist still being made isn't on the server yet: the change follows it, or it would answer "not found".
  const waited = making.get(id);
  await waited?.catch(() => undefined);
  const askedModel = shownModel(queryClient, id)?.id;
  const asked = modelAsked(id);
  const { twist } = await api<TwistResponse>(`/twists/${id}`, { method: "PATCH", json: changes });
  if (waited) void queryClient.invalidateQueries({ queryKey: twistsQuery.queryKey });
  // A model still on its way to the server isn't in its answer yet: it stays on the page. Changed again since: that
  // newer change stays, and only what the server works out is taken.
  patchTwists(queryClient, (twists) =>
    twists.map((t) => {
      if (t.id !== id) return t;
      const next =
        edits.get(id) !== mine
          ? keepShown(t, twist)
          : { ...twist, model: twist.model ?? (t.model && "pending" in t.model ? t.model : null) };
      // The model was kept, replaced or taken off since this was asked, or its write was still on its way then (the
      // server may read this change first): the answer may still name the one before, and it mustn't put that back
      // over the page. Nor may it take the place of a model still on its way, which the server can't know yet.
      const sameModel = (t.model?.id ?? null) === (askedModel ?? null);
      const onItsWay = t.model && "pending" in t.model && twist.model?.id !== t.model.id;
      return sameModel && asked.trusted() && !onItsWay ? next : { ...next, model: t.model };
    }),
  );
}

/** Deletes a twist at once, with Undo. */
export function deleteTwist(queryClient: QueryClient, twist: Twist) {
  const before = queryClient.getQueryData<Twist[]>(twistsQuery.queryKey);
  showFirst(queryClient, (twists) => twists.filter((t) => t.id !== twist.id));
  const deleted = api(`/twists/${twist.id}`, { method: "DELETE" }).catch((error) => {
    if (error instanceof ApiError && error.status === 404) return;
    if (before) queryClient.setQueryData(twistsQuery.queryKey, before);
    couldnt(error, "Couldn't delete that twist", "It's back where it was.");
  });
  toast.undo("Twist deleted", {
    description: twist.name,
    onUndo: async () => {
      await deleted;
      // Back where it was: the list is newest first by when each was made, as the server sorts it.
      patchTwists(queryClient, (twists) =>
        [...twists.filter((t) => t.id !== twist.id), twist].sort((a, b) => b.createdAt - a.createdAt),
      );
      try {
        await api<TwistResponse>(`/twists/${twist.id}/restore`, { method: "POST" });
      } catch (error) {
        couldnt(error, "Couldn't bring the twist back", "Try again in a moment.");
      }
    },
  });
}

/**
 * "Save as twist" on a build that was printed from someone else's model: a twist from the build (its model link, title
 * and cover come along) that the build is then marked as printing. Returns the twist's id so its page can open.
 */
export function twistFromBuild(
  queryClient: QueryClient,
  build: { id: string; title: string | null; note: string; photo: Photo | null; modelUrl: string | null },
  userId: string,
): string {
  // The build is linked only once the twist is on the server, and shown linked only once that is saved too: a twist
  // that failed, or a link that did, leaves nothing dangling.
  const id: string = makeTwist(
    queryClient,
    {
      name: suggestedTwistName({ title: build.title }, build.modelUrl),
      from: { id: build.id, photo: build.photo, modelUrl: build.modelUrl, title: build.title },
    },
    userId,
    () => {
      api(`/items/${build.id}`, { method: "PATCH", json: { twistId: id } }).then(
        () => patchCachedItem(queryClient, build.id, (item) => ({ ...item, twistId: id })),
        () => undefined,
      );
    },
  );
  return id;
}

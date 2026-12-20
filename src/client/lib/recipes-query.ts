import type { Recipe, RecipesResponse } from "@shared/api";
import { queryOptions } from "@tanstack/react-query";
import { api } from "./api";

/**
 * Saves and deletes made here that a read of the list may not have, by recipe id: what was done, and when its answer
 * came (by count; null while it is on its way). A read asked before that answer may be from before the write landed.
 */
const writes = new Map<string, { kind: "saved" | "deleted"; answeredAt: number | null }>();
let answers = 0;

/** A save or delete sent: until its answer (and a read asked after it), a read of the list doesn't undo it. */
export function writing(id: string, kind: "saved" | "deleted") {
  writes.set(id, { kind, answeredAt: null });
}

/** The server answered the save or delete: reads asked from now on have it. */
export function written(id: string) {
  const write = writes.get(id);
  if (write) write.answeredAt = ++answers;
}

/** The save or delete failed: the server's list is right about it. */
export function unwritten(id: string) {
  writes.delete(id);
}

/** Every recipe, newest first. Kept apart from lib/recipes (saving, deleting) so a screen can ask "are there any?" cheaply. */
export const recipesQuery = queryOptions({
  queryKey: ["recipes"] as const,
  queryFn: async ({ client }) => {
    const asked = answers;
    const { recipes } = await api<RecipesResponse>("/recipes");
    // A list asked for before a save or delete here was answered may not have it: what the screen shows wins for those.
    const missed = (id: string) => {
      const write = writes.get(id);
      return write && (write.answeredAt === null || write.answeredAt > asked) ? write.kind : null;
    };
    const ids = new Set(recipes.map((recipe) => recipe.id));
    const here = client.getQueryData<Recipe[]>(["recipes"]) ?? [];
    const saved = here.filter((recipe) => !ids.has(recipe.id) && missed(recipe.id) === "saved");
    const list = [...saved, ...recipes.filter((recipe) => missed(recipe.id) !== "deleted")];
    // Answered before this list was asked for: the server's list says it, now and from now on.
    for (const [id, write] of writes) if (write.answeredAt !== null && write.answeredAt <= asked) writes.delete(id);
    return list;
  },
  staleTime: 60_000,
});

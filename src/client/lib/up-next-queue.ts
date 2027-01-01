import type { Item } from "@shared/api";

/** The queued ideas in queue order, and the ideas that aren't queued in the order they came in. */
export function splitQueue<T extends Pick<Item, "id" | "upNext">>(ideas: T[]): { queue: T[]; rest: T[] } {
  const queue = ideas
    .filter((idea) => idea.upNext !== null)
    .sort((a, b) => (a.upNext ?? 0) - (b.upNext ?? 0) || (a.id > b.id ? 1 : -1));
  return { queue, rest: ideas.filter((idea) => idea.upNext === null) };
}

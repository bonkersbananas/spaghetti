import { beganAsIdea } from "@shared/deleted";
import type { ItemView } from "@/lib/items";

/** The ideas that were started, newest start first: builds that were captured as an idea before. */
export function startedIdeas(builds: ItemView[]): ItemView[] {
  return builds
    .filter((build) => beganAsIdea(build))
    .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0) || (b.id > a.id ? 1 : -1));
}

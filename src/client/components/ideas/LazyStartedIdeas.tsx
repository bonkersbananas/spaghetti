import { useEffect } from "react";
import type { ItemView } from "@/lib/items";
import { preloaded } from "@/lib/preloaded";
import { startedIdeas } from "./started";

// The "Started" rows come after the whole inbox, so their code is not part of the screen's first load: it is fetched as
// soon as the screen has drawn, when there are started ideas, and drawn straight from the loaded module (not through
// React.lazy: see lib/preloaded.ts). A chunk that can't load (offline, a new build) leaves the section out for now.
const rows = preloaded(() => import("./StartedIdeas"));

/** Whether the rows have drawn (or can): the line that points at them waits for it, so it never points at nothing. */
export const useStartedDrawn = () => !!rows.use();

export function LazyStartedIdeas({ builds }: { builds: ItemView[] }) {
  const any = startedIdeas(builds).length > 0;
  useEffect(() => {
    if (any) void rows.start();
  }, [any]);
  const loaded = rows.use();
  return any && loaded ? <loaded.StartedIdeas builds={builds} /> : null;
}

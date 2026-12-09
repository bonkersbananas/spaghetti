import { useQueryClient } from "@tanstack/react-query";
import { type LinkProps, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { itemQuery } from "@/lib/items";

/** How many of the answers on screen are made ready: the first few are what a tap or Enter opens. */
const WARM = 3;
/** Typing changes the answers with every letter; only a pause is worth fetching for. */
const PAUSE_MS = 250;

interface Hit {
  /** The build or idea the answer opens. */
  itemId: string;
  link: LinkProps;
}

/**
 * Makes the first answers of a search ready to open: the build's own data is asked for (so its page draws whole in the
 * first frame, not a skeleton until the answer comes) and the code of its page is fetched. A tap or Enter on a result
 * then has nothing left to wait for; the list's `initialData` can't help, as a hit is only a few of an item's fields.
 */
export function useWarmHits(hits: ReadonlyArray<Hit>) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const key = hits
    .slice(0, WARM)
    .map((hit) => hit.itemId)
    .join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the first hits.
  useEffect(() => {
    if (!key) return;
    const timer = setTimeout(() => {
      const routes = new Set<string>();
      for (const hit of hits.slice(0, WARM)) {
        // Fresh data (30 s) makes this a no-op.
        void queryClient.prefetchQuery(itemQuery(hit.itemId));
        const to = String(hit.link.to);
        if (routes.has(to)) continue;
        routes.add(to);
        void router.preloadRoute(hit.link as never).catch(() => undefined);
      }
    }, PAUSE_MS);
    return () => clearTimeout(timer);
  }, [key, queryClient, router]);
}

import "@fontsource-variable/figtree";
import "./styles/app.css";

import { QueryCache, QueryClient } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { createRouter, RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { focusContentAfterMoves } from "./lib/focus-content";
import { itemKeys } from "./lib/item-keys";
import { startWhenIdle } from "./lib/lazy-start";
import { followTextSize, stopPageZoom } from "./lib/no-page-zoom";
import { MAX_AGE, persistOptions, recordFetch, refetchRestored, saveWhenLeaving } from "./lib/persist";
import { isBackMove, trackMoves } from "./lib/previous-path";
import { createRoot } from "./lib/react-root";
import { RouterError, RouterNotFound } from "./lib/router-error";
import { initTheme } from "./lib/theme";
import { followTouchPress } from "./lib/touch-press";
import { trackVisibleViewport } from "./lib/viewport";
import { routeTree } from "./routeTree.gen";

// Warming photos for offline starts a moment after a list arrives, once the app is idle: its code stays out of the first
// load, and what arrived before it loaded is handed over then.
let warmPhotosFor: ((queryKey: readonly unknown[], data: unknown) => void) | undefined;
const arrived: Array<[readonly unknown[], unknown]> = [];
startWhenIdle(
  () => import("./lib/warm-photos"),
  (warm) => {
    warmPhotosFor = warm.warmPhotosFor;
    for (const [queryKey, data] of arrived.splice(0)) warmPhotosFor(queryKey, data);
    return undefined;
  },
);

const queryClient = new QueryClient({
  // Only answers from the server date what was seen (optimistic edits don't).
  queryCache: new QueryCache({
    onSuccess: (data, query) => {
      recordFetch(query);
      if (query.queryKey[0] !== itemKeys.all[0]) return;
      if (warmPhotosFor) warmPhotosFor(query.queryKey, data);
      else arrived.push([query.queryKey, data]);
    },
  }),
  defaultOptions: {
    // "always": without a connection a query fails at once and the screen can say so,
    // rather than waiting forever behind a skeleton.
    // gcTime: what is saved to the device must outlive the five-minute default, or it is dropped from the copy too.
    queries: { staleTime: 30_000, refetchOnWindowFocus: true, retry: 1, networkMode: "always", gcTime: MAX_AGE },
  },
});

const router = createRouter({
  routeTree,
  // `router` is only read once the app runs, by which time it exists.
  context: {
    queryClient,
    // A page answers it: the catch-all not-found route (_app/$) doesn't count, so sign-in still goes home from a dead link.
    knows: (pathname: string): boolean => {
      const page = router.getMatchedRoutes(pathname)[2];
      return !!page && page.id !== "/_app/$";
    },
  },
  defaultPreload: "intent",
  defaultPreloadStaleTime: 0,
  scrollRestoration: true,
  // Stepping back in history (the back arrow, pull-to-go, the browser's back button) slides the page away
  // (app.css); forward moves and tab switches don't animate unless the link asks for it (a card's photo travelling).
  defaultViewTransition: { types: () => (isBackMove() ? ["back"] : false) },
  defaultErrorComponent: RouterError,
  defaultNotFoundComponent: RouterNotFound,
});

trackMoves(router);
focusContentAfterMoves(router);

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

// A chunk of this build is gone (a deploy): the app takes the new version once (lib/stale-build.ts, loaded only now).
// The error still reaches the router's error screen, which does the same (and says what is happening).
// One at a time: that file may not load either, which is a preload error too.
let recovering: Promise<unknown> | undefined;
/** Not even that file is there (and no service worker kept it): reloads as it would, if the server has a new build. */
async function reloadWithoutIt() {
  if (Date.now() - Number(sessionStorage.getItem("sg-stale-reload")) < 60_000) return;
  const shell = await fetch("/?shell", { cache: "no-store" });
  const entry = document.querySelector("script[type=module][src]")?.getAttribute("src");
  if (!shell.ok || !entry || (await shell.text()).includes(entry)) return;
  if (!document.dispatchEvent(new Event("sg-reload", { cancelable: true }))) return;
  sessionStorage.setItem("sg-stale-reload", String(Date.now()));
  location.reload();
}
addEventListener("vite:preloadError", (event) => {
  // The router would reload for a missing screen whatever the page still holds: it takes it that it has already.
  sessionStorage.setItem(`tanstack_router_reload:${(event as Event & { payload: Error }).payload.message}`, "1");
  recovering ??= import("./lib/stale-build")
    .then((m) => m.reloadIntoNewBuild())
    .catch(reloadWithoutIt)
    .catch(() => undefined)
    .finally(() => {
      recovering = undefined;
    });
});
initTheme();
trackVisibleViewport();
stopPageZoom();
followTouchPress();
followTextSize();
// The service worker's code (lib/service-worker.ts) is not part of the first load: it comes once the page has loaded.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void import("./lib/service-worker").then((worker) => worker.registerServiceWorker());
  });
}
saveWhenLeaving(queryClient);

const root = document.getElementById("root");
if (!root) throw new Error("#root is missing from index.html");

createRoot(root, {
  onCaughtError: (error, info) => {
    (window as { __crash?: { error: unknown; stack?: string } }).__crash = { error, stack: info.componentStack };
  },
}).render(
  <StrictMode>
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={persistOptions}
      // What was kept is shown at once, but the network always has the first word.
      onSuccess={() => refetchRestored(queryClient)}
    >
      <RouterProvider router={router} />
    </PersistQueryClientProvider>
  </StrictMode>,
);

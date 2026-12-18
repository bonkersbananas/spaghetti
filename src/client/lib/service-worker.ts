import { toast } from "@/components/ui/Toast";

// Loaded once the page has loaded (main.tsx), not with the first screen: nothing draws from it.

/**
 * Registers the service worker (built apps only; `vite dev` has none) and
 * watches for a new version: it installs in the background, then a quiet
 * toast offers "Refresh". Without a tap, it takes over once the app has been
 * closed and opened again.
 */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;

  let refreshing = false;
  // The first worker claiming the page is not an update; only reload after a tap.
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (refreshing) location.reload();
  });
  // The toast waits at most a second for the note about what changed (lib/whats-new.ts, loaded only now); without
  // one it says what it always said.
  const offerRefresh = async (worker: ServiceWorker) => {
    const sentence = await import("./whats-new").then(
      (m) => m.fetchSentence(),
      () => undefined,
    );
    toast.update(() => {
      refreshing = true;
      worker.postMessage("SKIP_WAITING");
    }, sentence);
  };
  navigator.serviceWorker
    .register("/sw.js", { updateViaCache: "none" })
    .then((registration) => {
      if (registration.waiting && navigator.serviceWorker.controller) void offerRefresh(registration.waiting);
      registration.addEventListener("updatefound", () => {
        const worker = registration.installing;
        worker?.addEventListener("statechange", () => {
          if (worker.state === "installed" && navigator.serviceWorker.controller) void offerRefresh(worker);
        });
      });
      // Look for a new version when the app comes back to the front.
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") void registration.update().catch(() => undefined);
      });
    })
    .catch((error) => console.error("The service worker didn't register", error));
}

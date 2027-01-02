import { show } from "@/components/ui/Toast";

/**
 * A page still running an old build (the Home Screen app stays suspended in memory for days) imports a route chunk
 * the new deploy no longer has. The Worker answers that with a 404 (src/worker/spa.ts); here the app takes the
 * new version once instead of showing an error. At most one reload a minute (sessionStorage), so a chunk that is
 * really broken can't loop. Nothing is lost: drafts and the outbox live on the server and in IndexedDB, and while
 * something is only in the page's memory it doesn't reload (`nothingOnlyHere`).
 */
const KEY = "sg-stale-reload";
const GAP_MS = 60_000;

/**
 * Whether the server's app is a different build from this page's: its index.html names another entry script. A chunk
 * that failed with no new build out (no connection, a blocked request) is not for a reload: the screen that asked for it
 * says what went wrong itself ("needs a connection", Try again).
 */
async function isNewBuildOut() {
  try {
    const entry = document.querySelector<HTMLScriptElement>("script[type=module][src]")?.getAttribute("src");
    const html = await (await fetch("/?shell", { cache: "no-store" })).text();
    return !!entry && !html.includes(entry);
  } catch {
    return false;
  }
}

/**
 * Whether something waits in this page's memory alone: the outbox then cancels this event. An import would make it a
 * file of its own in every screen's first load.
 */
const onlyHere = () => !document.dispatchEvent(new Event("sg-reload", { cancelable: true }));

/**
 * Resolves once nothing waits in this page's memory alone (the device couldn't keep it, and the person was asked to
 * leave the app open): a reload before that would lose it.
 */
async function nothingOnlyHere() {
  while (onlyHere()) await new Promise((resolve) => setTimeout(resolve, 1000));
}

let attempt: Promise<boolean> | undefined;
let started = false;
const onStarts = new Set<() => void>();

/**
 * Reloads into the new version unless it just did or there is no new build; resolves to whether it is reloading (in
 * practice, only when it isn't: the page is gone by then). `onStart` is called as soon as a reload is decided on, so
 * a screen can say so during the waits below. Every caller shares one attempt (the preload listener and the error
 * screen both ask). The old service worker would serve the old shell again, so a new one takes over first: update()
 * resolves when it starts installing, so wait (up to 5 s) until it is installed, tell it to take over, and wait (up
 * to 3 s) for it to become the controller.
 */
export function reloadIntoNewBuild(onStart?: () => void): Promise<boolean> {
  if (onStart) {
    if (started) onStart();
    else onStarts.add(onStart);
  }
  attempt ??= run().then((reloading) => {
    // Only an attempt in flight is shared: a "no" (offline, no new build yet) must not outlive the moment, or a
    // later chunk error in this long-lived page would never be looked at again.
    if (!reloading) {
      attempt = undefined;
      onStarts.clear();
    }
    return reloading;
  });
  return attempt;
}

async function run(): Promise<boolean> {
  if (Date.now() - Number(sessionStorage.getItem(KEY)) < GAP_MS) return false;
  if (!(await isNewBuildOut())) return false;
  await nothingOnlyHere();
  sessionStorage.setItem(KEY, String(Date.now()));
  started = true;
  for (const onStart of onStarts) onStart();
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    await registration?.update();
    const installing = registration?.installing;
    if (installing) {
      await new Promise<void>((done) => {
        setTimeout(done, 5000);
        installing.addEventListener("statechange", () => installing.state !== "installing" && done());
      });
    }
    const waiting = registration?.waiting;
    if (waiting) {
      await new Promise<void>((done) => {
        setTimeout(done, 3000);
        navigator.serviceWorker.addEventListener("controllerchange", () => done(), { once: true });
        waiting.postMessage("SKIP_WAITING");
      });
    }
  } catch {
    // No service worker, or no network: reload anyway.
  }
  // Captured during the waits above.
  await nothingOnlyHere();
  location.reload();
  return true;
}

/** The update toast's words when there is no note about what changed. */
const UPDATE_TEXT = "Refresh to get it. Nothing you captured is lost.";

/**
 * A new version of the app is installed and waiting: stays until it is taken or dismissed. `sentence` says what
 * changed (lib/whats-new.ts); calling this again with the same id swaps the words in place.
 */
export const updateToast = (onRefresh: () => void, sentence?: string) =>
  show((t) =>
    t("A new version is ready", {
      id: "app-update",
      description: sentence ?? UPDATE_TEXT,
      duration: Number.POSITIVE_INFINITY,
      dismissible: true,
      action: { label: "Refresh", onClick: onRefresh },
    }),
  );

/**
 * Offers a new version that is installed and waiting; `onTaken` runs as it is taken. The toast waits at most a second
 * for the note about what changed (lib/whats-new.ts, loaded only now); without one it says what it always said. While
 * something is only in this page's memory it isn't offered: the reload would lose that.
 */
export async function offerRefresh(worker: ServiceWorker, onTaken: () => void) {
  const sentence = await import("./whats-new").then(
    (m) => m.fetchSentence(),
    () => undefined,
  );
  await nothingOnlyHere();
  // A newer version came meanwhile, with an offer of its own.
  if (worker.state === "redundant") return;
  updateToast(() => {
    // Since the offer: it comes again once that is kept or sent.
    if (onlyHere()) return void offerRefresh(worker, onTaken);
    onTaken();
    worker.postMessage("SKIP_WAITING");
  }, sentence);
}

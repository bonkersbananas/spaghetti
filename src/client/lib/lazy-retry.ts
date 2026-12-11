import { type ComponentType, lazy } from "react";

const RETRY_MS = 3000;
const MAX_ONLINE_FAILURES = 2;

/**
 * `React.lazy` for a component that may be asked for while the connection is down (the page was open, then the signal
 * went): a chunk that can't be fetched makes plain lazy throw to the root error screen, and it remembers the failure.
 * This one stays suspended (the page shows its fallback) and tries again when the device is back online, or after a
 * few seconds. A chunk that keeps failing while online is broken (a module that throws, a file gone after a deploy):
 * that reaches the error screen, as with plain lazy.
 */
// biome-ignore lint/suspicious/noExplicitAny: the same bound as React.lazy's, so any component's props are kept
export function lazyRetry<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  let failedOnline = 0;
  const attempt = (): ReturnType<typeof load> =>
    load().catch((error: unknown) => {
      if (navigator.onLine && ++failedOnline > MAX_ONLINE_FAILURES) throw error;
      return new Promise<void>((resolve) => {
        const done = () => {
          window.removeEventListener("online", done);
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(done, RETRY_MS);
        window.addEventListener("online", done);
      }).then(attempt);
    });
  return lazy(attempt);
}

import { preloaded } from "@/lib/preloaded";

/**
 * The `TagField`'s code (idea page, capture sheet), drawn straight from where it is held rather than through
 * `React.lazy`: lazy suspends once even with the chunk in, and React holds a Suspense reveal back for up to 300 ms, so a
 * "+ Tag" tap whose code was long here still showed its field ~340 ms later.
 */
export const tagField = preloaded(() => import("./TagField"));
export const loadTagField = () => tagField.start();

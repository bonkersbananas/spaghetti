import { preloaded } from "@/lib/preloaded";

/** The names under the "for" line, loaded before the line is tapped (as `tag-field-load`). */
export const forNames = preloaded(() => import("./ForNames"));
export const loadForNames = () => forNames.start();

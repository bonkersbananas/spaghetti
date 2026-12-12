import { useWarmSoon } from "@/lib/warm-soon";

/** Warms what a build's attempt entries load on demand, from a screen that opens builds (the tap then asks for less). */
export function useWarmAttemptParts() {
  useWarmSoon(() => import("@/components/builds/warm-attempt-parts").then((entry) => entry.warmAttemptParts()));
}

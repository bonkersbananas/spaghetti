/**
 * Whether the bridge's computer naps while prints run, for the Printer page to say so: two silences or more during
 * one print. A print followed without one takes the word back.
 */
import type { BridgePrinterState, BridgeStatusData } from "../shared/bridge.ts";
import { expectedEnd, NAP_GAP_MS } from "../shared/print-end.ts";

/** A print followed for less than this says nothing about whether the computer naps. */
const TELLING_MS = 10 * 60_000;
const GAPS_ARE_NAPS = 2;

const DONE: ReadonlySet<BridgePrinterState> = new Set(["finished", "failed", "idle"]);

export function watchNaps(
  before: BridgeStatusData,
  message: {
    now: number;
    lastSeenAt: number | undefined;
    attemptId: string | undefined;
    state: BridgePrinterState | null;
  },
): Pick<BridgeStatusData, "naps" | "nappedAt"> {
  const { now, lastSeenAt, attemptId, state } = message;
  let { naps, nappedAt } = before;
  const judge = () => {
    if (naps && !naps.over && naps.gaps === 0 && now - naps.since >= TELLING_MS) nappedAt = undefined;
  };

  // A silence that began while the print had time left to run.
  if (naps && !naps.over && lastSeenAt !== undefined && now - lastSeenAt > NAP_GAP_MS) {
    const due = expectedEnd(before.lastPrint, naps.attemptId);
    if (due !== null && due > lastSeenAt) {
      naps = { ...naps, gaps: naps.gaps + 1 };
      if (naps.gaps >= GAPS_ARE_NAPS) nappedAt = now;
    }
  }
  if (attemptId && attemptId !== naps?.attemptId) {
    judge();
    naps = { attemptId, since: now, gaps: 0 };
  } else if (naps && !naps.over && state !== null && DONE.has(state)) {
    judge();
    naps = { ...naps, over: true };
  }
  return { naps, nappedAt };
}

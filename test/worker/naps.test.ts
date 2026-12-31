import { describe, expect, it } from "vitest";
import { type BridgeStatus, type BridgeStatusData, macNaps } from "../../src/shared/bridge.ts";
import { watchNaps } from "../../src/worker/naps.ts";

/** Whether the bridge's Mac naps while it prints: the silences during one print. */

const MIN = 60_000;
const T = 1_800_000_000_000;

/** A bridge's messages: `[minute, what]`, where "print a" is progress for print a with `left` minutes to go. */
function hear(messages: Array<[number, "a" | "b" | "offline" | "finished", number?]>, from?: BridgeStatusData) {
  let status: BridgeStatusData = from ?? { printerState: null, progress: null, unknownTrays: [] };
  let lastSeenAt: number | undefined;
  for (const [minute, what, left = 100] of messages) {
    const now = T + minute * MIN;
    const printing = what === "a" || what === "b";
    const lastPrint = printing
      ? { attemptId: what, heardAt: now, remainingMinutes: left, paused: false }
      : status.lastPrint;
    const state = printing ? "printing" : what;
    const naps = watchNaps(status, { now, lastSeenAt, attemptId: printing ? what : undefined, state });
    status = { ...status, ...naps, lastPrint };
    lastSeenAt = now;
  }
  return status;
}

const minutes = (from: number, to: number): Array<[number, "a" | "b", number]> =>
  Array.from({ length: to - from + 1 }, (_, i) => [from + i, "b", 100 - i]);

describe("the Mac's naps", () => {
  it("are found when two silences fall within one print", () => {
    expect(
      hear([
        [0, "a"],
        [16, "offline"],
      ]).nappedAt,
    ).toBeUndefined();
    const napped = hear([
      [0, "a"],
      [16, "offline"],
      [16.5, "a", 84],
      [32, "offline"],
    ]);
    expect(napped.nappedAt).toBe(T + 32 * MIN);
  });

  it("aren't silences after the print ended, or was due to", () => {
    expect(
      hear([
        [0, "a", 5],
        [20, "offline"],
        [40, "offline"],
      ]).nappedAt,
    ).toBeUndefined();
    expect(
      hear([
        [0, "a"],
        [1, "finished"],
        [20, "offline"],
        [40, "offline"],
      ]).nappedAt,
    ).toBeUndefined();
  });

  it("are forgotten once a print is followed without one, not after a glimpse of one", () => {
    const napped = hear([
      [0, "a"],
      [16, "a", 84],
      [32, "a", 68],
    ]);
    expect(hear([...minutes(40, 45), [46, "finished"]], napped).nappedAt).toBeDefined();
    expect(hear([...minutes(40, 55), [56, "finished"]], napped).nappedAt).toBeUndefined();
  });

  it("are only a Mac's, and only news for a week", () => {
    const status = { nappedAt: T, platform: "darwin-arm64" } as BridgeStatus;
    expect(macNaps(status, T + MIN)).toBe(true);
    expect(macNaps(status, T + 8 * 24 * 60 * MIN)).toBe(false);
    expect(macNaps({ ...status, platform: "linux-arm64" }, T + MIN)).toBe(false);
    expect(macNaps(null, T)).toBe(false);
  });
});

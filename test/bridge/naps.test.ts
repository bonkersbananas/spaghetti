/** A Mac that sleeps while it prints: what the bridge says when it sees a print late, and what it holds. */
import { describe, expect, it } from "vitest";
import { JobMachine } from "../../bridge/job-machine.ts";
import { caffeinate } from "../../bridge/keep-awake.ts";
import { emptyState, foldReport } from "../../bridge/printer-state.ts";
import { fullReport } from "./fixtures.ts";

const MIN = 60_000;
const T = 1_800_000_000_000;

const report = (state: string, percent: number, remaining: number, more: { layer?: number; error?: number } = {}) =>
  foldReport(emptyState(), fullReport({ state, job: "1", name: "clip", percent, remaining, layer: 10, ...more }));

/** Feeds reports at their minutes, and gives the start and end the bridge tells. */
function follow(...reports: Array<[number, ReturnType<typeof report>]>) {
  const machine = new JobMachine();
  let started: { startedAt: number; estimateMinutes?: number | null } | undefined;
  let ended: number | undefined;
  for (const [minute, state] of reports) {
    for (const event of machine.feed(state, T + minute * MIN)) {
      if (event.type === "started") started = event.job;
      if (event.type === "ended") ended = (event.endedAt - T) / MIN;
    }
  }
  return {
    start: started ? (started.startedAt - T) / MIN : undefined,
    estimate: started?.estimateMinutes,
    end: ended,
  };
}

describe("a print first seen part-way", () => {
  it("is given the start its percent and minutes left point to", () => {
    expect(follow([0, report("RUNNING", 80, 3)])).toEqual({ start: -12, estimate: 15, end: undefined });
  });

  it("starts now when it was seen from the start, or the numbers don't say", () => {
    expect(follow([0, report("RUNNING", 2, 100)])).toMatchObject({ start: 0, estimate: 100 });
    // While it prepares, the percent and layer can still be the last print's.
    expect(follow([0, report("PREPARE", 80, 3)])).toMatchObject({ start: 0, estimate: 3 });
    expect(follow([0, report("RUNNING", 100, 0)])).toMatchObject({ start: 0, estimate: null });
  });
});

describe("a print whose end is heard after a nap", () => {
  const printing: [number, ReturnType<typeof report>] = [0, report("RUNNING", 0, 19, { layer: 0 })];
  const later: [number, ReturnType<typeof report>] = [4, report("RUNNING", 20, 15)];

  it("ended when the printer expected to", () => {
    expect(follow(printing, later, [33, report("FINISH", 100, 0)]).end).toBe(19);
  });

  it("isn't taken to be done at once from a preparing printer's 0 minutes", () => {
    expect(follow([0, report("PREPARE", 100, 0)], [33, report("FINISH", 100, 0)]).end).toBe(33);
  });

  it("is as heard when it was heard promptly, or it failed, was cancelled or had paused", () => {
    expect(follow(printing, later, [8, report("FINISH", 100, 0)]).end).toBe(8);
    expect(follow(printing, later, [33, report("FAILED", 40, 9)]).end).toBe(33);
    expect(follow(printing, later, [33, report("IDLE", 40, 9)]).end).toBe(33);
    expect(follow(printing, [4, report("PAUSE", 20, 15)], [33, report("FINISH", 100, 0)]).end).toBe(33);
  });
});

describe("keeping a Mac awake", () => {
  function mac(platform: NodeJS.Platform = "darwin") {
    const spawned: string[] = [];
    const listeners: Record<string, (error?: unknown) => void> = {};
    let killed = 0;
    const logs: string[] = [];
    const awake = caffeinate({
      platform,
      pid: 42,
      log: (line) => logs.push(line),
      spawn: (command, args) => {
        spawned.push([command, ...args].join(" "));
        return { on: (event, listener) => (listeners[event] = listener), kill: () => killed++ };
      },
    });
    return { awake, spawned, listeners, logs, killed: () => killed };
  }

  it("holds one caffeinate tied to the bridge, and lets it go", () => {
    const { awake, spawned, killed } = mac();
    awake?.set(true);
    awake?.set(true);
    expect(spawned).toEqual(["/usr/bin/caffeinate -i -s -w 42"]);
    awake?.set(false);
    awake?.set(false);
    expect(killed()).toBe(1);
  });

  it("asks again if it ended by itself, and not at all if it can't be run", () => {
    const { awake, spawned, listeners, logs } = mac();
    awake?.set(true);
    listeners.exit?.();
    awake?.set(true);
    expect(spawned).toHaveLength(2);
    listeners.error?.(new Error("ENOENT"));
    awake?.set(true);
    expect(spawned).toHaveLength(2);
    expect(logs[0]).toContain("ENOENT");
  });

  it("does nothing outside macOS", () => {
    expect(mac("linux").awake).toBeNull();
  });
});

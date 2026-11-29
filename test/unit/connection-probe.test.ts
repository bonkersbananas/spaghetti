import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** lib/connection.ts: after a request fails, the probe asks soon, then less often; only an answer brings it back. */
let fetchAnswer: "ok" | "down";
let asked: number[];

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal("navigator", { onLine: true });
  asked = [];
  fetchAnswer = "ok";
  vi.stubGlobal("fetch", async () => {
    asked.push(Date.now());
    if (fetchAnswer === "down") throw new TypeError("Failed to fetch");
    return { ok: true };
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the connection probe", () => {
  it("brings the app back a second after one failed request when the server answers", async () => {
    const { isOnline, reportUnreachable } = await import("../../src/client/lib/connection.ts");
    reportUnreachable();
    expect(isOnline()).toBe(false);
    await vi.advanceTimersByTimeAsync(900);
    expect(isOnline()).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(isOnline()).toBe(true);
    expect(asked).toHaveLength(1);
  });

  it("stays offline on a connection that is really down, and slows its probing", async () => {
    fetchAnswer = "down";
    const { isOnline, reportUnreachable } = await import("../../src/client/lib/connection.ts");
    const start = Date.now();
    reportUnreachable();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(isOnline()).toBe(false);
    // 1 s, 4 s, 12 s, 20 s, ...: a handful of requests in a minute.
    expect(asked.map((at) => at - start).slice(0, 4)).toEqual([1000, 4000, 12_000, 20_000]);
    expect(asked.length).toBeLessThanOrEqual(9);
  });

  it("is back as soon as the server answers after a stretch down, without flapping", async () => {
    fetchAnswer = "down";
    const { isOnline, reportUnreachable, subscribeConnection } = await import("../../src/client/lib/connection.ts");
    const changes: boolean[] = [];
    subscribeConnection(() => changes.push(isOnline()));
    reportUnreachable();
    await vi.advanceTimersByTimeAsync(30_000);
    fetchAnswer = "ok";
    await vi.advanceTimersByTimeAsync(10_000);
    expect(changes).toEqual([false, true]);
  });
});

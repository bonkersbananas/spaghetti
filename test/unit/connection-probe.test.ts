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

  it("keeps slowing down while the connection flaps (small requests get through, big ones fail)", async () => {
    const { isOnline, isFlapping, reportReachable, reportUnreachable } = await import(
      "../../src/client/lib/connection.ts"
    );
    const gaps: number[] = [];
    for (let round = 0; round < 3; round += 1) {
      const failedAt = Date.now();
      reportUnreachable();
      const before = asked.length;
      await vi.advanceTimersByTimeAsync(12_000);
      expect(isOnline()).toBe(true);
      gaps.push((asked[before] ?? 0) - failedAt);
      // Online for a moment, then the next big request fails again.
      reportReachable();
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(gaps).toEqual([1000, 3000, 8000]);
    expect(isFlapping()).toBe(true);
  });

  it("is not flapping after a long spell offline, even if the spell online before it was short", async () => {
    fetchAnswer = "down";
    const { isFlapping, reportReachable, reportUnreachable } = await import("../../src/client/lib/connection.ts");
    reportUnreachable();
    await vi.advanceTimersByTimeAsync(2_000);
    fetchAnswer = "ok";
    reportReachable(); // back for a moment
    await vi.advanceTimersByTimeAsync(1_000);
    fetchAnswer = "down";
    reportUnreachable();
    await vi.advanceTimersByTimeAsync(10 * 60_000); // an hour's worth, scaled
    fetchAnswer = "ok";
    await vi.advanceTimersByTimeAsync(10_000);
    expect(isFlapping()).toBe(false);
  });

  it("starts over at 1 s once it has been back for a while", async () => {
    const { reportUnreachable } = await import("../../src/client/lib/connection.ts");
    reportUnreachable();
    await vi.advanceTimersByTimeAsync(1100);
    await vi.advanceTimersByTimeAsync(40_000);
    const failedAt = Date.now();
    reportUnreachable();
    await vi.advanceTimersByTimeAsync(1100);
    expect((asked.at(-1) ?? 0) - failedAt).toBe(1000);
  });

  it("ignores a probe sent before the state flipped (a slow answer can't set the app online over a newer failure)", async () => {
    let answerLate!: () => void;
    let first = true;
    vi.stubGlobal("fetch", async () => {
      asked.push(Date.now());
      if (first) {
        first = false;
        await new Promise<void>((resolve) => (answerLate = resolve));
      }
      return { ok: true };
    });
    const { isOnline, reportReachable, reportUnreachable } = await import("../../src/client/lib/connection.ts");
    reportUnreachable();
    await vi.advanceTimersByTimeAsync(1100); // probe 1 is sent and hangs
    reportReachable(); // another request got through
    reportUnreachable(); // and another failed
    expect(isOnline()).toBe(false);
    answerLate(); // the hung probe answers now, from before that failure
    await vi.advanceTimersByTimeAsync(0);
    expect(isOnline()).toBe(false);
    // Only the newer chain goes on: it asks and brings the app back.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(isOnline()).toBe(true);
    expect(asked).toHaveLength(2);
  });

  it("counts a probe that is never answered as failed, and asks again", async () => {
    const abort = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(abort.signal);
    vi.stubGlobal(
      "fetch",
      (_url: string, init: { signal: AbortSignal }) =>
        new Promise((_, reject) => {
          asked.push(Date.now());
          init.signal.addEventListener("abort", () => reject(new DOMException("timeout", "TimeoutError")));
        }),
    );
    const { reportUnreachable } = await import("../../src/client/lib/connection.ts");
    reportUnreachable();
    await vi.advanceTimersByTimeAsync(1100);
    expect(asked).toHaveLength(1);
    abort.abort();
    await vi.advanceTimersByTimeAsync(3100);
    expect(asked).toHaveLength(2);
  });
});

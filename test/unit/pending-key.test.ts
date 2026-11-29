import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** lib/pending-key.ts: one key per pending change, kept for its retries, dropped once the server answered. */
beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

const { ApiError } = await import("../../src/client/lib/api.ts");
const { pendingKey, sendPending } = await import("../../src/client/lib/pending-key.ts");

describe("sendPending", () => {
  it("keeps the key for a retry after a lost answer", async () => {
    const keys = pendingKey("item:a");
    const used: string[] = [];
    await expect(
      sendPending(keys, { title: "A" }, async (key) => {
        used.push(key);
        throw new TypeError("Failed to fetch");
      }),
    ).rejects.toThrow();
    await sendPending(keys, { title: "A" }, async (key) => {
      used.push(key);
    });
    expect(used[1]).toBe(used[0]);
  });

  it("drops the key after a refusal: the retry is a new request, not the same refusal again", async () => {
    const keys = pendingKey("item:b");
    const used: string[] = [];
    await expect(
      sendPending(keys, { title: "B" }, async (key) => {
        used.push(key);
        throw new ApiError(409, "conflict", "Not now");
      }),
    ).rejects.toThrow();
    await sendPending(keys, { title: "B" }, async (key) => {
      used.push(key);
    });
    expect(used[1]).not.toBe(used[0]);
  });

  it("drops the key once done, and keeps it across a reload while pending", async () => {
    const first = pendingKey("item:c");
    const kept = first.for({ note: "x" });
    expect(pendingKey("item:c").for({ note: "x" })).toBe(kept);
    await sendPending(first, { note: "x" }, async () => undefined);
    expect(pendingKey("item:c").for({ note: "x" })).not.toBe(kept);
  });
});

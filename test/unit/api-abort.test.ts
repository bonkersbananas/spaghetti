import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** lib/api.ts: a request the caller cancelled says nothing about the connection. */
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
});
afterEach(() => vi.unstubAllGlobals());

describe("api() and the connection", () => {
  it("a cancelled request doesn't make the app offline", async () => {
    const controller = new AbortController();
    vi.stubGlobal("fetch", async () => {
      controller.abort();
      throw new DOMException("The operation was aborted.", "AbortError");
    });
    const { api } = await import("../../src/client/lib/api.ts");
    const { isOnline } = await import("../../src/client/lib/connection.ts");
    await expect(api("/search?q=a", { signal: controller.signal })).rejects.toThrow();
    expect(isOnline()).toBe(true);
  });

  it("a request that failed on the network does", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch");
    });
    const { api } = await import("../../src/client/lib/api.ts");
    const { isOnline } = await import("../../src/client/lib/connection.ts");
    await expect(api("/search?q=a")).rejects.toThrow();
    expect(isOnline()).toBe(false);
  });
});

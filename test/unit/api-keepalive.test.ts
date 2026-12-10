import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * lib/api.ts sizes every keepalive, an explicit one too: Chromium refuses a keepalive body over 64 KiB outright
 * ("Failed to fetch"), which reads as offline, so a kept 70,000-character note could never be saved again.
 */
let asked: RequestInit[];

beforeEach(() => {
  asked = [];
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      asked.push(init);
      return new Response(null, { status: 204 });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const { api } = await import("../../src/client/lib/api.ts");

describe("api() and keepalive", () => {
  it("sends a small write that asks for keepalive with it", async () => {
    await api("/items/abc", { method: "PATCH", json: { note: "short" }, keepalive: true });
    expect(asked[0]?.keepalive).toBe(true);
  });

  it("sends a big write that asks for keepalive as a normal fetch", async () => {
    await api("/items/abc", { method: "PATCH", json: { note: "x".repeat(70_000) }, keepalive: true });
    expect(asked[0]?.keepalive).toBe(false);
  });

  it("keeps an explicit false", async () => {
    await api("/items/abc", { method: "PATCH", json: { note: "short" }, keepalive: false });
    expect(asked[0]?.keepalive).toBe(false);
  });
});

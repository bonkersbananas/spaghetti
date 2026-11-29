import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * lib/api.ts keys and resends only what the server answers from memory: a resend of a write the middleware never
 * sees (signing in, a password change, a token) would be done twice or refused. And a key belongs to one call.
 */
type Sent = { path: string; key: string | null };
let sent: Sent[];
let failFirst: boolean;
let failAll = false;

beforeEach(() => {
  sent = [];
  failFirst = true;
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      sent.push({ path: url.replace(/^\/api/, ""), key: headers.get("Idempotency-Key") });
      if (failAll) throw new TypeError("Failed to fetch");
      if (failFirst) {
        failFirst = false;
        throw new TypeError("Failed to fetch");
      }
      return new Response(null, { status: 204 });
    }),
  );
});
afterEach(() => {
  failAll = false;
  vi.unstubAllGlobals();
});

const { api } = await import("../../src/client/lib/api.ts");

describe("api() keys", () => {
  it("resends a lost write once under the same key", async () => {
    await api("/items/abc", { method: "PATCH", json: { title: "A" } });
    expect(sent).toHaveLength(2);
    expect(sent[0]?.key).toBeTruthy();
    expect(sent[1]?.key).toBe(sent[0]?.key);
  });

  it.each([
    ["PUT", "/account/password"],
    ["POST", "/join"],
    ["POST", "/session/link"],
    ["POST", "/agents/abc/tokens"],
    ["POST", "/webhooks/abc/test"],
    ["POST", "/bridge/pair"],
  ])("neither keys nor resends %s %s", async (method, path) => {
    await expect(api(path, { method, json: {} })).rejects.toThrow(TypeError);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.key).toBeNull();
  });

  it("gives a new call its own key, even the same request after both its sends lost their answers", async () => {
    failAll = true;
    await expect(api("/shopping-items/abc", { method: "PATCH", json: { bought: true } })).rejects.toThrow(TypeError);
    failAll = false;
    failFirst = false;
    // The person ticks it again (the other device had unticked it meanwhile): a new action, done again.
    await api("/shopping-items/abc", { method: "PATCH", json: { bought: true } });
    expect(sent).toHaveLength(3);
    expect(sent[2]?.key).not.toBe(sent[0]?.key);
  });

  it("uses the caller's key for that action's own resend", async () => {
    failFirst = false;
    await api("/items/abc", { method: "PATCH", json: { note: "x" }, idempotencyKey: "kept-key-1234" });
    expect(sent[0]?.key).toBe("kept-key-1234");
  });
});

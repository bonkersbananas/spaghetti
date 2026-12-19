import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { app } from "../../src/worker/app.ts";

/** What a request gets when something under it throws: one plain answer, the same whatever was thrown. */
describe("a server error", () => {
  const brokenDb = (thrown: unknown) =>
    ({
      ...env,
      DB: {
        prepare() {
          throw thrown;
        },
      },
    }) as unknown as typeof env;

  const ask = (thrown: unknown) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    return app.request("/api/items", { headers: { Authorization: "Bearer spg_whatever" } }, brokenDb(thrown));
  };

  it("is a 500 with the app's own body and the usual headers when an Error is thrown", async () => {
    const response = await ask(new Error("the database is gone"));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: { code: "server_error", message: "Something went wrong on our side." },
    });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("is the same 500 when something that isn't an Error is thrown", async () => {
    const response = await ask("just a string");
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: { code: "server_error", message: "Something went wrong on our side." },
    });
  });
});

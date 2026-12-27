import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NewTokenResponse } from "../../../src/shared/agents.ts";
import { inventedDocument } from "../../../src/shared/wrapped/invented.ts";
import { addUser, request, resetDb, signIn } from "../helpers.ts";

const story = inventedDocument((name) => name);
const tell = () =>
  env.DB.prepare("INSERT INTO wrapped (year, data, created_at) VALUES (2026, ?, ?)")
    .bind(JSON.stringify(story), Date.now())
    .run();

describe("GET /api/wrapped/2026", () => {
  const at = (moment: string) => vi.spyOn(Date, "now").mockReturnValue(Date.parse(moment));
  let cookie: string;
  beforeEach(async () => {
    await resetDb();
    await env.DB.prepare("DELETE FROM wrapped").run();
    await addUser("alex", "al-dente-1");
    // A day the story is on, whenever the tests run.
    at("2026-12-30T12:00:00Z");
    cookie = await signIn("alex", "al-dente-1");
  });
  afterEach(() => vi.restoreAllMocks());

  it("answers a signed-in person with the document as it was made", async () => {
    await tell();
    const response = await request("/api/wrapped/2026", { cookie });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual(story);
  });

  it("is nothing without its row, and for a year nobody told", async () => {
    expect((await request("/api/wrapped/2026", { cookie })).status).toBe(404);
    await tell();
    expect((await request("/api/wrapped/2025", { cookie })).status).toBe(404);
    expect((await request("/api/wrapped/last-year", { cookie })).status).toBe(404);
  });

  it("is for people: not for someone signed out, nor for an agent with every scope", async () => {
    await tell();
    expect((await request("/api/wrapped/2026")).status).toBe(401);
    const { token } = (await (
      await request("/api/agents", {
        method: "POST",
        cookie,
        json: { name: "Everything", scopes: ["read", "capture", "attempts", "printer"] },
      })
    ).json()) as NewTokenResponse;
    const response = await request("/api/wrapped/2026", { headers: { Authorization: `Bearer ${token}` } });
    expect(response.status).toBe(403);
  });

  it("goes at midnight after January 6, Stockholm time, row or no row", async () => {
    await tell();
    at("2027-01-06T22:59:59Z");
    expect((await request("/api/wrapped/2026", { cookie })).status).toBe(200);
    at("2027-01-06T23:00:00Z");
    expect((await request("/api/wrapped/2026", { cookie })).status).toBe(404);
  });
});

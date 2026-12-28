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
    expect(await response.json()).toEqual({ ...story, video: null });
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

describe("the film at /api/wrapped/2026/video", () => {
  const at = (moment: string) => vi.spyOn(Date, "now").mockReturnValue(Date.parse(moment));
  const path = "/api/wrapped/2026/video";
  /** As much of an MP4 as the Worker looks at, and enough after it to tell one byte from the next. */
  const film = new Uint8Array(200_000).map((_, i) => (i * 7) % 251);
  film.set([0, 0, 0, 24, ...new TextEncoder().encode("ftypisom")]);
  const md5 = async (bytes: Uint8Array) =>
    [...new Uint8Array(await crypto.subtle.digest("MD5", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
  let cookie: string;
  let token: string;
  const bring = (body: Uint8Array | ReadableStream, headers: Record<string, string> = {}) =>
    request(path, {
      method: "PUT",
      body,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "video/mp4", ...headers },
    });
  const seen = (headers: Record<string, string> = {}, method = "GET") => request(path, { method, cookie, headers });
  const bytesOf = async (response: Response) => new Uint8Array(await response.arrayBuffer());

  beforeEach(async () => {
    await resetDb();
    await env.DB.prepare("DELETE FROM wrapped").run();
    await env.PHOTOS.delete("wrapped/2026.mp4");
    await addUser("alex", "al-dente-1");
    at("2026-12-30T12:00:00Z");
    cookie = await signIn("alex", "al-dente-1");
    const made = await request("/api/agents", {
      method: "POST",
      cookie,
      json: { name: "2026 Wrapped film", scopes: ["capture"] },
    });
    ({ token } = (await made.json()) as NewTokenResponse);
  });
  afterEach(() => vi.restoreAllMocks());

  it("is nothing until it is brought, and the story says so", async () => {
    await tell();
    expect((await seen()).status).toBe(404);
    const story = async () =>
      ((await (await request("/api/wrapped/2026", { cookie })).json()) as { video: number | null }).video;
    expect(await story()).toBe(null);
    const kept = await bring(film);
    expect(kept.status).toBe(200);
    expect(await kept.json()).toEqual({ bytes: film.length, md5: await md5(film) });
    expect(await story()).toBe(film.length);
  });

  it("is a file with a name, for signed-in people only", async () => {
    await bring(film);
    const response = await seen();
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("video/mp4");
    expect(response.headers.get("Content-Length")).toBe(String(film.length));
    expect(response.headers.get("Content-Disposition")).toContain('attachment; filename="2026 Wrapped.mp4"');
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await bytesOf(response)).toEqual(film);
    const head = await seen({}, "HEAD");
    expect([head.status, head.headers.get("Content-Length")]).toEqual([200, String(film.length)]);
    expect((await request(path)).status).toBe(401);
    expect((await request(path, { method: "PUT", body: film })).status).toBe(401);
    // Whoever may bring it still can't look at it.
    expect((await request(path, { headers: { Authorization: `Bearer ${token}` } })).status).toBe(403);
  });

  it("answers the part an iPhone asks for", async () => {
    await bring(film);
    const part = async (range: string) => {
      const response = await seen({ Range: range });
      return [response.status, response.headers.get("Content-Range"), await bytesOf(response)];
    };
    expect(await part("bytes=0-1")).toEqual([206, `bytes 0-1/${film.length}`, film.slice(0, 2)]);
    expect(await part("bytes=199990-")).toEqual([206, `bytes 199990-199999/${film.length}`, film.slice(199_990)]);
    expect(await part("bytes=-3")).toEqual([206, `bytes 199997-199999/${film.length}`, film.slice(-3)]);
    const past = await seen({ Range: "bytes=200000-" });
    expect([past.status, past.headers.get("Content-Range")]).toEqual([416, `bytes */${film.length}`]);
  });

  it("keeps one film: the last that came whole", async () => {
    await bring(film);
    const shorter = film.slice(0, 5000);
    expect((await bring(shorter)).status).toBe(200);
    expect(await bytesOf(await seen())).toEqual(shorter);
    // Not an MP4, by its name or by its bytes, and one that is too long: what was there stays.
    expect((await bring(film, { "Content-Type": "video/quicktime" })).status).toBe(415);
    expect((await bring(film.slice(100))).status).toBe(415);
    expect((await bring(new Uint8Array(3))).status).toBe(415);
    expect((await bring(film, { "Content-Length": String(60 * 1024 * 1024 + 1) })).status).toBe(413);
    expect(await bytesOf(await seen())).toEqual(shorter);
  });

  it("tells a film that was cut off from a bucket that didn't take it, and keeps the one it had", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await bring(film);
    const part = new ReadableStream({
      start(controller) {
        controller.enqueue(film.slice(0, 90_000));
        controller.close();
      },
    });
    const short = await bring(part, { "Content-Length": String(film.length) });
    expect([short.status, await short.json()]).toEqual([
      400,
      { error: { code: "invalid", message: "The video didn't come whole." } },
    ]);
    vi.spyOn(env.PHOTOS, "put").mockRejectedValueOnce(new Error("put: Internal error"));
    const refused = await bring(film);
    expect([refused.status, ((await refused.json()) as { error: { code: string } }).error.code]).toEqual([
      502,
      "storage",
    ]);
    expect(log).toHaveBeenCalledTimes(2);
    expect(await bytesOf(await seen())).toEqual(film);
  });

  it("goes with the story: nothing comes in or out after January 6, and there is one year", async () => {
    await bring(film);
    expect((await request("/api/wrapped/2025/video", { cookie })).status).toBe(404);
    at("2027-01-06T23:00:00Z");
    expect((await seen()).status).toBe(404);
    expect((await bring(film)).status).toBe(404);
  });
});

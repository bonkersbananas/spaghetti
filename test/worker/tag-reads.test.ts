import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ItemResponse } from "../../src/shared/api.ts";
import { TAG_READS_PER_DAY } from "../../src/shared/tag-suggest.ts";
import { getDb } from "../../src/worker/db/index.ts";
import { resumeTagReads, runTagRead, startTagRead } from "../../src/worker/tag-read/run.ts";
import { addUser, request, resetDb, signIn, uploadPhoto } from "./helpers.ts";

type Answer = { tag?: string | null; why?: string; status?: number };

/** Stubs the Anthropic API for the tag read (the naming job is off in these tests). */
function stubClaude(answer: Answer = { tag: "40C3", why: "the 40C3 logo on the badge" }) {
  const bodies: Array<Record<string, unknown>> = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname !== "api.anthropic.com") return new Response("nope", { status: 404 });
    bodies.push(JSON.parse(String(init?.body)));
    if (answer.status)
      return Response.json({ type: "error", error: { type: "api_error", message: "no" } }, { status: answer.status });
    return Response.json({
      id: "msg_test",
      type: "message",
      role: "assistant",
      model: "claude-haiku-5-5",
      content: [{ type: "text", text: JSON.stringify({ tag: answer.tag ?? null, why: answer.why ?? "nothing" }) }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 10 },
    });
  });
  return { bodies };
}

let cookie: string;
beforeEach(async () => {
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  cookie = await signIn("alex", "correct horse");
  env.TAG_READS_ON_SAVE = "on";
});
afterEach(() => {
  env.TAG_READS_ON_SAVE = "off";
  vi.restoreAllMocks();
});

const uuid = () => crypto.randomUUID();
const getItem = async (itemId: string) =>
  (await (await request(`/api/items/${itemId}`, { cookie })).json<ItemResponse>()).item;
const reads = async () => (await env.DB.prepare("SELECT * FROM tag_reads").all()).results;
const settled = () =>
  vi.waitFor(
    async () => {
      const all = await reads();
      expect(all.length).toBeGreaterThan(0);
      expect(all.every((row) => row.status !== "reading")).toBe(true);
      return all;
    },
    { timeout: 8000, interval: 100 },
  );

async function idea(fields: Record<string, unknown> = { title: "Lanyard clip" }) {
  const id = uuid();
  expect((await request("/api/items", { method: "POST", cookie, json: { id, ...fields } })).status).toBe(201);
  return id;
}

describe("Claude offers a tag from an idea's photo", () => {
  it("offers one after the first photo, telling it the tags in use, and never applies it", async () => {
    const web = stubClaude();
    const tagged = await idea({ title: "Badge", tags: ["40C3", "Gifts"] });
    expect(tagged).toBeTruthy();
    const itemId = await idea();
    // No photo: nothing to look at.
    expect(await reads()).toEqual([]);
    expect((await uploadPhoto(itemId, uuid(), cookie)).status).toBe(201);
    await settled();
    const item = await getItem(itemId);
    expect(item.tags).toEqual([]);
    expect(item.tagOffers).toEqual([{ label: "40C3", why: "the 40C3 logo on the badge" }]);
    const body = web.bodies[0] as {
      model: string;
      messages: Array<{ content: Array<{ type: string; text?: string }> }>;
    };
    expect(body.model).toBe("claude-haiku-5-5");
    expect(body.messages[0]?.content.map((block) => block.type)).toEqual(["image", "text"]);
    expect(body.messages[0]?.content[1]?.text).toContain("Tags they use: 40C3, Gifts");
    // A second photo doesn't read it again: an idea is read once.
    await uploadPhoto(itemId, uuid(), cookie);
    expect(web.bodies).toHaveLength(1);
    const [row] = await reads();
    expect(row).toMatchObject({ status: "offered", run_outcome: "offered" });
  });

  it("records why a run proposed nothing, where it can be read", async () => {
    stubClaude({ tag: null, why: "a plain bracket, no logo or name" });
    const itemId = await idea();
    await uploadPhoto(itemId, uuid(), cookie);
    const [row] = await settled();
    expect(row).toMatchObject({ status: "none", run_outcome: "none" });
    expect(JSON.parse(String(row?.detail))).toMatchObject({ why: "a plain bracket, no logo or name", photos: 1 });
    expect((await getItem(itemId)).tagOffers).toEqual([]);
  });

  it("offers nothing the idea has, or that was dismissed there, and records a failure", async () => {
    stubClaude();
    const has = await idea({ title: "Has it", tags: ["40c3"] });
    await uploadPhoto(has, uuid(), cookie);
    const dismissed = await idea();
    await request(`/api/items/${dismissed}/dismissed-tags/40C3?source=burst`, { method: "PUT", cookie });
    await uploadPhoto(dismissed, uuid(), cookie);
    const rows = await settled();
    expect(rows.map((row) => row.run_outcome).sort()).toEqual(["dismissed", "tagged"]);
    vi.restoreAllMocks();
    stubClaude({ status: 529 });
    const broken = await idea();
    await uploadPhoto(broken, uuid(), cookie);
    await vi.waitFor(async () => expect((await reads()).find((row) => row.item_id === broken)?.status).toBe("failed"), {
      timeout: 8000,
      interval: 100,
    });
  });

  it("waits at the day's cap for the next day, and the cron picks up a job a Worker lost", async () => {
    stubClaude();
    const db = getDb(env.DB);
    const now = Date.now();
    for (let n = 0; n < TAG_READS_PER_DAY; n++) {
      const id = await idea();
      await env.DB.prepare("INSERT INTO tag_reads (item_id, status, created_at, ran_at) VALUES (?, 'none', ?, ?)")
        .bind(id, now, now)
        .run();
    }
    const capped = await idea();
    env.TAG_READS_ON_SAVE = "off";
    await uploadPhoto(capped, uuid(), cookie);
    expect(await startTagRead(db, capped)).toBe(true);
    await runTagRead(env, capped, db, { settleMs: 0 });
    // Not given up on: it waits, unclaimed, for a day with room.
    expect((await reads()).find((row) => row.item_id === capped)).toMatchObject({
      status: "reading",
      run_outcome: "cap",
      claimed_at: null,
    });
    // A new day: the cron reads it.
    await env.DB.prepare("UPDATE tag_reads SET ran_at = ? WHERE status = 'none'")
      .bind(now - 2 * 86_400_000)
      .run();
    await resumeTagReads(env);
    expect((await getItem(capped)).tagOffers).toEqual([{ label: "40C3", why: "the 40C3 logo on the badge" }]);
    // A lost job (claimed long ago) is taken up by the cron.
    await env.DB.prepare("DELETE FROM tag_reads").run();
    const lost = await idea();
    await uploadPhoto(lost, uuid(), cookie);
    await startTagRead(db, lost);
    await env.DB.prepare("UPDATE tag_reads SET claimed_at = ? WHERE item_id = ?")
      .bind(now - 3_600_000, lost)
      .run();
    expect(await resumeTagReads(env)).toBe(1);
    expect((await getItem(lost)).tagOffers).toEqual([{ label: "40C3", why: "the 40C3 logo on the badge" }]);
  });

  it("reads only the first photo, and doesn't call Claude for an idea that has a tag", async () => {
    const web = stubClaude();
    const tagged = await idea({ title: "Tagged", tags: ["Gifts"] });
    await uploadPhoto(tagged, uuid(), cookie);
    const [row] = await settled();
    expect(row).toMatchObject({ status: "none", run_outcome: "tagged" });
    expect(web.bodies).toHaveLength(0);
  });

  it("reads an iPhone Shortcut's capture, and a provisional photo once a browser resized it", async () => {
    stubClaude();
    const shortcut = await request("/api/agents", {
      method: "POST",
      cookie,
      json: { name: "Shortcut", scopes: ["capture"] },
    });
    const { token } = await shortcut.json<{ token: string }>();
    const form = new FormData();
    form.set("text", "Lanyard clip");
    form.set(
      "image",
      new File(
        [new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 0x11, 8, 4, 0xb0, 6, 0x40, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])],
        "IMG.jpg",
        { type: "image/jpeg" },
      ),
    );
    const captured = await request("/api/capture", {
      method: "POST",
      body: form,
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    expect(captured.status).toBe(201);
    const { id: capturedId } = await captured.json<{ id: string }>();
    await settled();
    expect((await getItem(capturedId)).tagOffers).toEqual([{ label: "40C3", why: "the 40C3 logo on the badge" }]);

    // An original too big to read waits; the browser's resized copy starts the read.
    await env.DB.prepare("DELETE FROM tag_reads").run();
    const itemId = await idea();
    const photoId = uuid();
    const big = new FormData();
    big.set("width", "4000");
    big.set("height", "3000");
    big.set("color", "#A08060");
    big.set("needsResize", "1");
    big.set("large", new File([new Uint8Array(6 * 1024 * 1024)], "large.jpg", { type: "image/jpeg" }));
    big.set("thumb", new File([new Uint8Array(6 * 1024 * 1024)], "thumb.jpg", { type: "image/jpeg" }));
    expect((await request(`/api/items/${itemId}/photos/${photoId}`, { method: "PUT", body: big, cookie })).status).toBe(
      201,
    );
    await vi.waitFor(async () => expect(await reads()).toEqual([]), { timeout: 8000, interval: 100 });
    expect((await uploadPhoto(itemId, photoId, cookie)).status).toBeLessThan(300);
    await settled();
    expect((await getItem(itemId)).tagOffers).toEqual([{ label: "40C3", why: "the 40C3 logo on the badge" }]);
  });
});

describe("dismissing a suggested tag", () => {
  it("keeps it from being offered again there, and its Undo brings Claude's offer back", async () => {
    stubClaude();
    const itemId = await idea();
    await uploadPhoto(itemId, uuid(), cookie);
    await settled();
    const put = await request(`/api/items/${itemId}/dismissed-tags/40c3?source=claude`, { method: "PUT", cookie });
    expect(await put.json()).toEqual({ tagOffers: [], dismissedTags: ["40c3"] });
    expect(await getItem(itemId)).toMatchObject({ tagOffers: [], dismissedTags: ["40c3"] });
    // Again: harmless.
    expect((await request(`/api/items/${itemId}/dismissed-tags/40C3`, { method: "PUT", cookie })).status).toBe(200);
    const undo = await request(`/api/items/${itemId}/dismissed-tags/40C3`, { method: "DELETE", cookie });
    expect(await undo.json()).toEqual({
      tagOffers: [{ label: "40C3", why: "the 40C3 logo on the badge" }],
      dismissedTags: [],
    });
    // A words or burst dismissal simply goes with its Undo.
    await request(`/api/items/${itemId}/dismissed-tags/Gifts?source=words`, { method: "PUT", cookie });
    expect((await getItem(itemId)).dismissedTags).toEqual(["gifts"]);
    await request(`/api/items/${itemId}/dismissed-tags/Gifts`, { method: "DELETE", cookie });
    expect((await getItem(itemId)).dismissedTags).toEqual([]);
    expect((await request(`/api/items/${itemId}/dismissed-tags/%20`, { method: "PUT", cookie })).status).toBe(400);
  });

  it("taking off a tag Claude offered keeps it from coming back", async () => {
    stubClaude();
    const itemId = await idea();
    await uploadPhoto(itemId, uuid(), cookie);
    await settled();
    await request(`/api/items/${itemId}/tags/40C3`, { method: "PUT", cookie });
    await request(`/api/items/${itemId}/tags/40C3`, { method: "DELETE", cookie });
    expect(await getItem(itemId)).toMatchObject({ tags: [], tagOffers: [], dismissedTags: ["40c3"] });
  });

  it("taking off a tag the idea doesn't have records nothing", async () => {
    const itemId = await idea();
    expect((await request(`/api/items/${itemId}/tags/Kitchen`, { method: "DELETE", cookie })).status).toBe(200);
    expect(await getItem(itemId)).toMatchObject({ tags: [], dismissedTags: [] });
  });

  it("keeps what the capture sheet dismissed with the new idea", async () => {
    const id = uuid();
    const made = await request("/api/items", {
      method: "POST",
      cookie,
      json: { id, note: "Kitchen jar", tags: ["Jars"], dismissedTags: ["Kitchen", "kitchen", 3] },
    });
    expect(made.status).toBe(201);
    expect(await getItem(id)).toMatchObject({ tags: ["Jars"], dismissedTags: ["kitchen"] });
  });
});

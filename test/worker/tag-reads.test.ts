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
    expect(rows.map((row) => row.run_outcome).sort()).toEqual(["dismissed", "had_it"]);
    vi.restoreAllMocks();
    stubClaude({ status: 529 });
    const broken = await idea();
    await uploadPhoto(broken, uuid(), cookie);
    await vi.waitFor(async () => expect((await reads()).find((row) => row.item_id === broken)?.status).toBe("failed"), {
      timeout: 8000,
      interval: 100,
    });
  });

  it("stops at the day's cap, and the cron picks up a job a Worker lost", async () => {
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
    expect((await reads()).find((row) => row.item_id === capped)).toMatchObject({
      status: "failed",
      run_outcome: "cap",
    });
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
});

import { beforeEach, describe, expect, it } from "vitest";
import type { ItemResponse, ItemsResponse, SearchResponse } from "../../src/shared/api.ts";
import type { ChangesResponse } from "../../src/shared/changes.ts";
import { addUser, request, resetDb, signIn } from "./helpers.ts";

let alex: string;
let sam: string;

beforeEach(async () => {
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  await addUser("sam", "battery staple", "Sam Okafor", "sea");
  alex = await signIn("alex", "correct horse");
  sam = await signIn("sam", "battery staple");
});

const enc = encodeURIComponent;
const uuid = () => crypto.randomUUID();

async function idea(json: Record<string, unknown> = {}, as = alex) {
  const id = uuid();
  const response = await request("/api/items", { method: "POST", cookie: as, json: { id, title: "Tugboat", ...json } });
  expect(response.status).toBe(201);
  return { id, item: (await response.json<ItemResponse>()).item };
}

async function tag(itemId: string, typed: string, on = true, as = alex) {
  const response = await request(`/api/items/${itemId}/tags/${enc(typed)}`, {
    method: on ? "PUT" : "DELETE",
    cookie: as,
  });
  return { status: response.status, tags: response.ok ? (await response.json<{ tags: string[] }>()).tags : null };
}

const tagsOf = async (itemId: string) =>
  (await (await request(`/api/items/${itemId}`, { cookie: alex })).json<ItemResponse>()).item.tags;

describe("tags on ideas", () => {
  it("an idea has none until someone adds one", async () => {
    const { item } = await idea();
    expect(item.tags).toEqual([]);
  });

  it("adds a tag as typed, once, and takes it off in any spelling", async () => {
    const { id } = await idea();
    expect(await tag(id, " #40C3 ")).toEqual({ status: 200, tags: ["40C3"] });
    expect(await tag(id, "40c3")).toEqual({ status: 200, tags: ["40C3"] });
    expect(await tag(id, "Gifts")).toEqual({ status: 200, tags: ["40C3", "Gifts"] });
    expect(await tag(id, "40c3", false)).toEqual({ status: 200, tags: ["Gifts"] });
    // Taking off one it doesn't have changes nothing.
    expect(await tag(id, "kitchen", false)).toEqual({ status: 200, tags: ["Gifts"] });
    expect(await tagsOf(id)).toEqual(["Gifts"]);
  });

  it("reads a tag as its first spelling, whoever types it next", async () => {
    const first = await idea();
    const second = await idea({}, sam);
    await tag(first.id, "40C3");
    expect(await tag(second.id, "40c3", true, sam)).toEqual({ status: 200, tags: ["40C3"] });
  });

  it("comes with a capture, and a retried capture doesn't add them again", async () => {
    const id = uuid();
    const send = () =>
      request("/api/items", {
        method: "POST",
        cookie: alex,
        json: { id, note: "A lanyard clip", tags: ["40C3", "40c3", " "] },
      });
    const response = await send();
    expect(response.status).toBe(201);
    expect((await response.json<ItemResponse>()).item.tags).toEqual(["40C3"]);
    await tag(id, "40C3", false);
    await send();
    expect(await tagsOf(id)).toEqual([]);
  });

  it("never refuses a capture over its tags: keeps the first 12, cut to 32 characters, in the order given", async () => {
    const id = uuid();
    const tags = [`${"x".repeat(40)}`, ...Array.from({ length: 19 }, (_, n) => `tag ${String(n).padStart(2, "0")}`)];
    const response = await request("/api/items", {
      method: "POST",
      cookie: alex,
      json: { id, note: "Twenty tags", tags: ["Zebra", ...tags, 7] },
    });
    expect(response.status).toBe(201);
    const kept = (await response.json<ItemResponse>()).item.tags ?? [];
    expect(kept).toHaveLength(12);
    expect(kept[0]).toBe("Zebra");
    expect(kept[1]).toBe("x".repeat(32));
    expect(kept[2]).toBe("tag 00");
  });

  it("goes with an idea moved into a build, and a deleted idea's spelling doesn't count", async () => {
    const { id: ideaId } = await idea({ title: "Clip" });
    const build = await idea({ title: "Lanyard", stage: "building" });
    await tag(ideaId, "40C3");
    await tag(build.id, "Gifts");
    const moved = await request(`/api/items/${ideaId}/move`, {
      method: "POST",
      cookie: alex,
      json: { targetId: build.id },
    });
    expect(moved.status).toBe(200);
    expect(await tagsOf(build.id)).toEqual(["Gifts", "40C3"]);
    // The undo takes off what the move gave, and leaves the build's own.
    const undone = await request(`/api/items/${ideaId}/unmove`, {
      method: "POST",
      cookie: alex,
      json: { targetId: build.id, photos: [], note: "" },
    });
    expect(undone.status).toBe(200);
    expect(await tagsOf(build.id)).toEqual(["Gifts"]);
    expect(await tagsOf(ideaId)).toEqual(["40C3"]);
    const { id: gone } = await idea();
    await tag(gone, "kitchen");
    await request(`/api/items/${gone}`, { method: "DELETE", cookie: alex });
    const { id: next } = await idea();
    expect((await tag(next, "Kitchen")).tags).toEqual(["Kitchen"]);
  });

  it("a move gives a build only as many tags as it has room for", async () => {
    const { id: ideaId } = await idea({ title: "Clip" });
    const build = await idea({ title: "Lanyard", stage: "building" });
    for (let n = 0; n < 8; n++) await tag(build.id, `build ${n}`);
    for (let n = 0; n < 8; n++) await tag(ideaId, `idea ${n}`);
    await tag(ideaId, "build 1");
    await request(`/api/items/${ideaId}/move`, { method: "POST", cookie: alex, json: { targetId: build.id } });
    const tags = (await tagsOf(build.id)) ?? [];
    expect(tags).toHaveLength(12);
    expect(tags.slice(8)).toEqual(["idea 0", "idea 1", "idea 2", "idea 3"]);
  });

  it("refuses an empty tag, too many, and an idea that is gone", async () => {
    const { id } = await idea();
    expect((await tag(id, "   ")).status).toBe(400);
    expect(
      (await request("/api/items", { method: "POST", cookie: alex, json: { id: uuid(), note: "x", tags: [".."] } }))
        .status,
    ).toBe(201);
    for (let n = 0; n < 12; n++) expect((await tag(id, `tag ${n}`)).status).toBe(200);
    expect((await tag(id, "one more")).status).toBe(400);
    // One it has already is fine.
    expect((await tag(id, "TAG 3")).status).toBe(200);
    await request(`/api/items/${id}`, { method: "DELETE", cookie: alex });
    expect((await tag(id, "Gifts")).status).toBe(404);
  });

  it("stays with the idea when it becomes a build, and lists with the ideas", async () => {
    const { id } = await idea();
    await tag(id, "Kitchen");
    const list = await (await request("/api/items?stage=idea", { cookie: alex })).json<ItemsResponse>();
    expect(list.items.find((item) => item.id === id)?.tags).toEqual(["Kitchen"]);
    await request(`/api/items/${id}`, { method: "PATCH", cookie: alex, json: { stage: "building" } });
    expect(await tagsOf(id)).toEqual(["Kitchen"]);
  });

  it("records a change only when the tags changed", async () => {
    const { id } = await idea();
    const end = (await (await request("/api/changes", { cookie: alex })).json<ChangesResponse>()).cursor;
    await tag(id, "40C3");
    await tag(id, "40c3");
    await tag(id, "Gifts", false);
    const feed = await (await request(`/api/changes?after=${end}`, { cookie: sam })).json<ChangesResponse>();
    expect(feed.changes.map((change) => [change.entity, change.id, change.action])).toEqual([["item", id, "updated"]]);
  });

  it("finds an idea by its tag in search", async () => {
    const { id } = await idea({ title: "Lanyard clip" });
    await idea({ title: "Cable comb" });
    await tag(id, "40C3");
    const hits = async () =>
      (await (await request("/api/search?q=40c3", { cookie: alex })).json<SearchResponse>()).ideas.map(
        (hit) => hit.item.id,
      );
    expect(await hits()).toEqual([id]);
    await tag(id, "40C3", false);
    expect(await hits()).toEqual([]);
  });
});

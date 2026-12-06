import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { ItemResponse, ItemsResponse, SearchResponse } from "../../src/shared/api.ts";
import { addUser, request, resetDb, signIn } from "./helpers.ts";

let cookie: string;

beforeEach(async () => {
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  cookie = await signIn("alex", "correct horse");
});

const idea = async (note: string) => {
  const id = crypto.randomUUID();
  await request("/api/items", { method: "POST", json: { id, note }, cookie });
  return id;
};
const patch = (id: string, json: unknown) => request(`/api/items/${id}`, { method: "PATCH", json, cookie });
const notes = async (query: string) =>
  (await (await request(`/api/items${query}`, { cookie })).json<ItemsResponse>()).items.map((item) => item.note).sort();

describe("Archiving an idea", () => {
  it("leaves it out of the lists unless asked, and brings it back where its date puts it", async () => {
    const [a, b] = [await idea("kept"), await idea("put away")];
    const archived = await patch(b, { archived: true });
    expect(archived.status).toBe(200);
    const { item } = await archived.json<ItemResponse>();
    expect(item.archivedAt).toBeGreaterThan(0);
    expect(item.archivedBy).toBeTruthy();
    expect(await notes("?stage=idea")).toEqual(["kept"]);
    expect(await notes("")).toEqual(["kept"]);
    expect(await notes("?stage=idea&archived=include")).toEqual(["kept", "put away"]);
    expect(await notes("?stage=idea&archived=only")).toEqual(["put away"]);
    // Its own page still opens, and says so.
    const page = await (await request(`/api/items/${b}`, { cookie })).json<ItemResponse>();
    expect(page.item.archivedAt).toBe(item.archivedAt);
    const back = await (await patch(b, { archived: false })).json<ItemResponse>();
    expect(back.item.archivedAt).toBeNull();
    expect(await notes("?stage=idea")).toEqual(["kept", "put away"]);
    expect(a).not.toBe(b);
  });

  it("takes the idea off Up next, and the undo can put it back in its place", async () => {
    const id = await idea("queued");
    await patch(id, { upNext: true });
    const { item } = await (await patch(id, { archived: true })).json<ItemResponse>();
    expect(item.upNext).toBeNull();
    const back = await (await patch(id, { archived: false, upNext: 1 })).json<ItemResponse>();
    expect(back.item.upNext).toBe(1);
  });

  it("never queues an archived idea, however the change is asked", async () => {
    const id = await idea("away");
    const both = await (await patch(id, { archived: true, upNext: true })).json<ItemResponse>();
    expect(both.item.upNext).toBeNull();
    const later = await (await patch(id, { upNext: true })).json<ItemResponse>();
    expect(later.item.upNext).toBeNull();
  });

  it("is found by search, marked archived", async () => {
    const id = await idea("tangerine peeler");
    await patch(id, { archived: true });
    const found = await (await request("/api/search?q=tangerine", { cookie })).json<SearchResponse>();
    expect(found.ideas.map((hit) => hit.item.id)).toEqual([id]);
    expect(found.ideas[0]?.item.archivedAt).toBeGreaterThan(0);
  });

  it("is only for ideas, and starting one brings it back", async () => {
    const id = await idea("to start");
    await patch(id, { archived: true });
    const started = await (await patch(id, { stage: "building" })).json<ItemResponse>();
    expect(started.item.archivedAt).toBeNull();
    expect((await patch(id, { archived: true })).status).toBe(409);
  });

  it("keeps the first archive's time when archived again", async () => {
    const id = await idea("twice");
    const first = await (await patch(id, { archived: true })).json<ItemResponse>();
    const second = await (await patch(id, { archived: true })).json<ItemResponse>();
    expect(second.item.archivedAt).toBe(first.item.archivedAt);
  });

  it("clears archived_at on anything that is not an idea, even when the archive write lands after the start", async () => {
    const id = await idea("raced");
    await patch(id, { stage: "building" });
    // The race: the archive's write reaches a row the other person has already started.
    await env.DB.prepare("UPDATE items SET archived_at = ?, archived_by = NULL WHERE id = ?")
      .bind(Date.now(), id)
      .run();
    const { item } = await (await request(`/api/items/${id}`, { cookie })).json<ItemResponse>();
    expect(item.stage).toBe("building");
    expect(item.archivedAt).toBeNull();
    expect((await patch(id, { archived: true })).status).toBe(409);
    expect(await notes("?stage=building")).toEqual(["raced"]);
  });

  it("leaves an archived idea out of the Up next order, even when a reorder names it", async () => {
    const [a, b] = [await idea("a"), await idea("b")];
    await patch(a, { upNext: true });
    await patch(b, { upNext: true });
    await patch(b, { archived: true });
    // A queue place put there behind the app's back must not be handed on by a reorder.
    await env.DB.prepare("UPDATE items SET up_next = 9 WHERE id = ?").bind(b).run();
    await request("/api/items/up-next/order", { method: "PUT", json: { ids: [b, a] }, cookie });
    const row = await env.DB.prepare("SELECT up_next FROM items WHERE id = ?")
      .bind(b)
      .first<{ up_next: number | null }>();
    expect(row?.up_next).toBe(9);
  });

  it("refuses to put an archived idea on a wishlist", async () => {
    const id = await idea("away");
    await patch(id, { archived: true });
    const added = await request(`/api/wishlists/me/items/${id}`, { method: "PUT", json: {}, cookie });
    expect(added.status).toBe(409);
  });
});

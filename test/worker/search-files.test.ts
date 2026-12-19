import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { AttemptResponse, ItemResponse, SearchResponse } from "../../src/shared/api.ts";
import { addUser, request, resetDb, signIn } from "./helpers.ts";

let cookie: string;

beforeEach(async () => {
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  cookie = await signIn("alex", "correct horse");
});

const uuid = () => crypto.randomUUID();

async function makeItem(body: Record<string, unknown> = {}) {
  const response = await request("/api/items", { method: "POST", cookie, json: { id: uuid(), note: "x", ...body } });
  expect(response.status).toBe(201);
  return (await response.json<ItemResponse>()).item;
}

function form(name: string, objects: string[] = [], id?: string) {
  const body = new FormData();
  if (id) body.set("id", id);
  body.set("name", name);
  body.set("size", "4");
  body.set("plate", "1");
  body.set("plateCount", "1");
  body.set("prefill", "{}");
  body.set("objects", JSON.stringify(objects));
  body.set("file", new File([new Uint8Array([0x50, 0x4b, 3, 4])], name));
  return body;
}

/** Keeps a model file on an idea; returns its id. */
async function addFile(itemId: string, name: string, objects: string[] = []) {
  const id = uuid();
  const response = await request(`/api/items/${itemId}/files/${id}`, {
    method: "PUT",
    body: form(name, objects),
    cookie,
  });
  expect(response.status).toBe(201);
  return id;
}

async function search(q: string) {
  const response = await request(`/api/search?${new URLSearchParams({ q })}`, { cookie });
  expect(response.status).toBe(200);
  return response.json<SearchResponse>();
}

const found = async (q: string) => {
  const result = await search(q);
  return [...result.ideas, ...result.builds].map((hit) => hit.item.id);
};

describe("search finds an idea by its model files", () => {
  it("finds ideas by words of a file name, with its separators and without its extension", async () => {
    const box = await makeItem({ title: "Gingerbread box for house" });
    await addFile(box.id, "Pepparkakslada-kompakt-lock.3mf");
    await addFile(box.id, "Pepparkakslada-kompakt-botten.3mf");
    const globe = await makeItem({ title: "Snöglob" });
    await addFile(globe.id, "House23_snowglobe_print.3mf", ["House 23"]);
    const spire = await makeItem({ title: "Kamino spire toppers" });
    await addFile(spire.id, "Kamino star toppers yellow.3mf", ["Star - Spire", "Star - Tower"]);

    expect(await found("pepparkaks")).toEqual([box.id]); // the start of a word finds it
    expect(await found("pepparkakslada")).toEqual([box.id]);
    expect(await found("botten")).toEqual([box.id]);
    expect(await found("snowglobe")).toEqual([globe.id]);
    expect(await found("House23")).toEqual([globe.id]);
    expect(await found("tower")).toEqual([spire.id]);
    // The extension is no word to find by.
    expect(await found("3mf")).toEqual([]);
  });

  it("finds an idea by an object's name, accents folded", async () => {
    const ornament = await makeItem({ title: "Twisted ornament pair, black" });
    await addFile(ornament.id, "band-orhangen.3mf", ["Bandörhängen"]);
    expect(await found("bandörhängen")).toEqual([ornament.id]);
    expect(await found("bandorhangen")).toEqual([ornament.id]);
    expect(await found("orhangen")).toEqual([ornament.id]);
  });

  it("tells which names matched, for the result to say why it came up", async () => {
    const globe = await makeItem({ title: "Snöglob" });
    await addFile(globe.id, "House23_snowglobe_print.3mf", ["House 23"]);
    const result = await search("snowglobe");
    expect(result.ideas[0]?.fileNames).toEqual(["House23_snowglobe_print.3mf", "House 23"]);
  });

  it("follows a removed file, its restore and a rename", async () => {
    const box = await makeItem({ title: "Gingerbread box" });
    const id = await addFile(box.id, "Pepparkakslada-lock.3mf");
    expect(await found("pepparkakslada")).toEqual([box.id]);

    expect((await request(`/api/items/${box.id}/files/${id}`, { method: "DELETE", cookie })).status).toBe(204);
    expect(await found("pepparkakslada")).toEqual([]);
    expect((await request(`/api/items/${box.id}/files/${id}/restore`, { method: "POST", cookie })).ok).toBe(true);
    expect(await found("pepparkakslada")).toEqual([box.id]);

    // The same file read again with another name.
    const renamed = await request(`/api/items/${box.id}/files/${id}`, {
      method: "PUT",
      body: form("Julhus-lock.3mf", ["Tak"]),
      cookie,
    });
    expect(renamed.ok).toBe(true);
    expect(await found("pepparkakslada")).toEqual([]);
    expect(await found("julhus")).toEqual([box.id]);
    expect(await found("tak")).toEqual([box.id]);
  });

  it("ranks a title match above a file name match", async () => {
    const named = await makeItem({ title: "Snowglobe base" });
    const filed = await makeItem({ title: "Winter village" });
    await addFile(filed.id, "snowglobe_print.3mf");
    expect(await found("snowglobe")).toEqual([named.id, filed.id]);
  });
});

describe("search finds a build by the files of its attempts", () => {
  async function build() {
    const item = await makeItem({ title: "Reindeer", stage: "building" });
    const response = await request(`/api/items/${item.id}/attempts`, {
      method: "POST",
      cookie,
      json: { id: uuid(), settings: {}, outcome: "success" },
    });
    expect(response.status).toBe(201);
    return { item, attempt: (await response.json<AttemptResponse>()).attempt };
  }

  it("finds the build and the attempt, and loses them when the file is removed", async () => {
    const { item, attempt } = await build();
    const put = await request(`/api/attempts/${attempt.id}/file`, {
      method: "PUT",
      body: form("Kamino star toppers.gcode.3mf", ["Star - Spire"], uuid()),
      cookie,
    });
    expect(put.ok).toBe(true);

    const hit = await search("spire");
    expect(hit.builds.map((one) => one.item.id)).toEqual([item.id]);
    expect(hit.attempts.map((one) => one.attempt.id)).toEqual([attempt.id]);
    expect(hit.attempts[0]?.fileNames).toEqual(["Kamino star toppers.gcode.3mf", "Star - Spire"]);
    expect(await found("gcode")).toEqual([]);

    await request(`/api/attempts/${attempt.id}/file`, { method: "DELETE", cookie });
    expect((await search("toppers")).builds).toEqual([]);
    await request(`/api/attempts/${attempt.id}/file/restore`, { method: "POST", cookie });
    expect((await search("toppers")).builds.map((one) => one.item.id)).toEqual([item.id]);
  });

  it("keeps a removed attempt's file words in its own row through a rebuild, so restoring finds it again", async () => {
    const { item, attempt } = await build();
    const put = await request(`/api/attempts/${attempt.id}/file`, {
      method: "PUT",
      body: form("Kamino star toppers.gcode.3mf", [], uuid()),
      cookie,
    });
    expect(put.ok).toBe(true);
    expect((await request(`/api/attempts/${attempt.id}`, { method: "DELETE", cookie })).ok).toBe(true);
    expect((await search("toppers")).builds).toEqual([]);
    // Something rebuilds the removed attempt's row (a note edit, a coach run, a print's name).
    await env.DB.prepare("UPDATE attempts SET note = 'edited' WHERE id = ?").bind(attempt.id).run();
    expect((await request(`/api/attempts/${attempt.id}/restore`, { method: "POST", cookie })).ok).toBe(true);
    const back = await search("toppers");
    expect(back.builds.map((one) => one.item.id)).toEqual([item.id]);
    expect(back.attempts.map((one) => one.attempt.id)).toEqual([attempt.id]);
  });
});

describe("a file whose objects are not JSON", () => {
  it("costs only its own object words: other writes and the file's name still work", async () => {
    const idea = await makeItem({ title: "Gnome" });
    const id = await addFile(idea.id, "Gnome-hat.3mf", ["Hat"]);
    await env.DB.prepare("UPDATE item_files SET objects = 'not json {' WHERE id = ?").bind(id).run();
    // Writes that rebuild the build's words, and a new file, still go through.
    const other = await makeItem({ title: "Lamp", stage: "building" });
    const logged = await request(`/api/items/${other.id}/attempts`, {
      method: "POST",
      cookie,
      json: { id: uuid(), settings: {}, outcome: "success" },
    });
    expect(logged.status).toBe(201);
    await addFile(idea.id, "Gnome-beard.3mf", ["Beard"]);
    expect(await found("beard")).toEqual([idea.id]);
    expect(await found("gnome")).toEqual([idea.id]);
    expect(await found("hat")).toEqual([idea.id]); // from the file's name
    expect(await found("hat")).toHaveLength(1);
  });
});

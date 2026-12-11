import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { DeletedResponse, Item, ItemResponse } from "../../src/shared/api.ts";
import { PURGE_AFTER_MS, purgeDeleted } from "../../src/worker/photos.ts";
import { addUser, request, resetDb, signIn, uploadPhoto } from "./helpers.ts";

let cookie: string;
let samCookie: string;

beforeEach(async () => {
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  await addUser("sam", "battery staple", "Sam Lund", "basil");
  cookie = await signIn("alex", "correct horse");
  samCookie = await signIn("sam", "battery staple");
});

const uuid = () => crypto.randomUUID();
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function idea(title = "Yellow robot head case"): Promise<Item> {
  const response = await request("/api/items", { method: "POST", cookie, json: { id: uuid(), title, note: "x" } });
  expect(response.status).toBe(201);
  return (await response.json<ItemResponse>()).item;
}

const listed = async (as = cookie) =>
  (await (await request("/api/deleted", { cookie: as })).json<DeletedResponse>()).things;
const remove = (path: string, as = cookie) => request(path, { method: "DELETE", cookie: as });

function fileForm(name: string, kind = "slicer") {
  const body = new FormData();
  body.set("kind", kind);
  body.set("name", name);
  body.set("size", "4");
  body.set("plate", "1");
  body.set("plateCount", "1");
  body.set("prefill", "{}");
  body.set("file", new File([new Uint8Array([0x50, 0x4b, 3, 4])], name));
  body.set("thumb", new File([PNG], "plate_1.png", { type: "image/png" }));
  return body;
}

describe("recently deleted: everything else", () => {
  it("lists a photo, a file, a comment, a spool, a twist and an upkeep task, with where they lived", async () => {
    const item = await idea();
    const photoId = uuid();
    expect((await uploadPhoto(item.id, photoId, cookie)).status).toBe(201);
    const fileId = uuid();
    expect(
      (await request(`/api/items/${item.id}/files/${fileId}`, { method: "PUT", body: fileForm("shell.3mf"), cookie }))
        .status,
    ).toBe(200 + 1);
    const commentId = uuid();
    await request(`/api/items/${item.id}/comments`, {
      method: "POST",
      cookie,
      json: { id: commentId, body: "Try 0.12" },
    });
    const spoolId = uuid();
    await request("/api/spools", { method: "POST", cookie, json: { id: spoolId, material: "PLA", colorName: "Jade" } });
    const twistId = uuid();
    await request("/api/twists", { method: "POST", cookie, json: { id: twistId, name: "42 mm bin" } });
    await request("/api/printer/upkeep", {
      method: "POST",
      cookie,
      json: { id: "lid", name: "Wipe the lid", intervalDays: 30 },
    });
    expect(await listed()).toEqual([]);

    for (const path of [
      `/api/photos/${photoId}`,
      `/api/items/${item.id}/files/${fileId}`,
      `/api/comments/${commentId}`,
      `/api/spools/${spoolId}`,
      `/api/twists/${twistId}`,
      "/api/printer/upkeep/lid",
    ]) {
      expect((await remove(path)).status).toBe(204);
    }
    const things = await listed();
    expect(things.map((thing) => thing.kind).sort()).toEqual(["comment", "file", "photo", "spool", "twist", "upkeep"]);
    const home = { type: "item", id: item.id, stage: "idea", title: "Yellow robot head case", note: "x" };
    expect(things.find((t) => t.kind === "photo")).toMatchObject({ id: photoId, home });
    expect(things.find((t) => t.kind === "file")).toMatchObject({
      id: fileId,
      name: "shell.3mf",
      from: "item",
      ownerId: item.id,
      home,
      hasThumb: true,
    });
    expect(things.find((t) => t.kind === "comment")).toMatchObject({ id: commentId, body: "Try 0.12", home });
    expect(things.find((t) => t.kind === "spool")).toMatchObject({ id: spoolId, title: "Jade" });
    expect(things.find((t) => t.kind === "twist")).toMatchObject({ id: twistId, name: "42 mm bin" });
    expect(things.find((t) => t.kind === "upkeep")).toMatchObject({ id: "lid", name: "Wipe the lid" });

    // Its plate picture is still served for the page, its bytes are not.
    expect((await request(`/api/files/${fileId}/thumb`, { cookie })).status).toBe(200);
    expect((await request(`/api/files/${fileId}/file`, { cookie })).status).toBe(404);

    // Each comes back through its own restore endpoint, and is no longer listed.
    for (const path of [
      `/api/photos/${photoId}/restore`,
      `/api/items/${item.id}/files/${fileId}/restore`,
      `/api/comments/${commentId}/restore`,
      `/api/spools/${spoolId}/restore`,
      `/api/twists/${twistId}/restore`,
      "/api/printer/upkeep/lid/restore",
    ]) {
      expect((await request(path, { method: "POST", cookie })).status).toBe(200);
    }
    expect(await listed()).toEqual([]);
  });

  it("lists an attempt's file and a twist's model with where they lived", async () => {
    const started = await request("/api/items", {
      method: "POST",
      cookie,
      json: { id: uuid(), title: "Tugboat", stage: "building" },
    });
    const build = (await started.json<ItemResponse>()).item;
    const attemptId = uuid();
    await request(`/api/items/${build.id}/attempts`, {
      method: "POST",
      cookie,
      json: { id: attemptId, outcome: null },
    });
    const attemptFile = new FormData();
    attemptFile.set("id", uuid());
    attemptFile.set("name", "hull.gcode.3mf");
    attemptFile.set("size", "4");
    attemptFile.set("plate", "1");
    attemptFile.set("plateCount", "1");
    attemptFile.set("prefill", "{}");
    attemptFile.set("file", new File([new Uint8Array([0x50, 0x4b, 3, 4])], "hull.gcode.3mf"));
    expect((await request(`/api/attempts/${attemptId}/file`, { method: "PUT", body: attemptFile, cookie })).ok).toBe(
      true,
    );
    expect((await remove(`/api/attempts/${attemptId}/file`)).status).toBe(204);

    const twistId = uuid();
    await request("/api/twists", { method: "POST", cookie, json: { id: twistId, name: "Bin" } });
    const twistFileId = uuid();
    expect(
      (
        await request(`/api/twists/${twistId}/file/${twistFileId}`, {
          method: "PUT",
          body: fileForm("bin.3mf", "model"),
          cookie,
        })
      ).ok,
    ).toBe(true);
    expect((await remove(`/api/twists/${twistId}/file/${twistFileId}`)).status).toBe(204);

    const things = await listed();
    expect(things.find((t) => t.kind === "file" && t.from === "attempt")).toMatchObject({
      name: "hull.gcode.3mf",
      ownerId: attemptId,
      home: { type: "item", id: build.id, title: "Tugboat" },
    });
    expect(things.find((t) => t.kind === "file" && t.from === "twist")).toMatchObject({
      id: twistFileId,
      ownerId: twistId,
      home: { type: "twist", id: twistId, name: "Bin" },
    });

    // The twist goes too: its model is no longer listed alone, the twist is.
    expect((await remove(`/api/twists/${twistId}`)).status).toBe(204);
    expect((await listed()).map((t) => t.kind).sort()).toEqual(["file", "twist"]);
  });

  it("leaves out what goes with a deleted parent, and the other person's comments", async () => {
    const item = await idea();
    const photoId = uuid();
    await uploadPhoto(item.id, photoId, cookie);
    const commentId = uuid();
    await request(`/api/items/${item.id}/comments`, {
      method: "POST",
      cookie: samCookie,
      json: { id: commentId, body: "Sam's" },
    });
    await remove(`/api/photos/${photoId}`);
    await remove(`/api/comments/${commentId}`, samCookie);
    expect((await listed()).map((t) => t.kind)).toEqual(["photo"]);
    // Sam's own comment is Sam's to bring back.
    expect((await listed(samCookie)).map((t) => t.kind).sort()).toEqual(["comment", "photo"]);
    await remove(`/api/items/${item.id}`);
    expect(await listed()).toEqual([]);
    expect((await (await request("/api/deleted", { cookie })).json<DeletedResponse>()).items).toHaveLength(1);
  });

  it("lists a deleted build that holds only a file, and its file stays hidden behind it", async () => {
    const made = await request("/api/items", { method: "POST", cookie, json: { id: uuid(), stage: "building" } });
    const build = (await made.json<ItemResponse>()).item;
    const fileId = uuid();
    expect(
      (
        await request(`/api/items/${build.id}/files/${fileId}`, {
          method: "PUT",
          body: fileForm("shell.3mf", "model"),
          cookie,
        })
      ).ok,
    ).toBe(true);
    await remove(`/api/items/${build.id}`);
    const body = await (await request("/api/deleted", { cookie })).json<DeletedResponse>();
    expect(body.items.map((entry) => entry.id)).toEqual([build.id]);
    expect(body.things).toEqual([]);
  });

  it("purges upkeep tasks after a month like the rest", async () => {
    await request("/api/printer/upkeep", {
      method: "POST",
      cookie,
      json: { id: "lid", name: "Wipe the lid", intervalDays: 30 },
    });
    await remove("/api/printer/upkeep/lid");
    await purgeDeleted(env);
    expect(await env.DB.prepare("SELECT id FROM upkeep_tasks WHERE id = 'lid'").first()).not.toBeNull();
    await purgeDeleted(env, Date.now() + PURGE_AFTER_MS + 1000);
    expect(await env.DB.prepare("SELECT id FROM upkeep_tasks WHERE id = 'lid'").first()).toBeNull();
    expect((await request("/api/printer/upkeep/lid/restore", { method: "POST", cookie })).status).toBe(200);
    expect((await listed()).length).toBe(0);
  });
});

describe("recently deleted: ideas and builds", () => {
  const items = async () => (await (await request("/api/deleted", { cookie })).json<DeletedResponse>()).items;

  it("shows a build by its print's photo when all its photos are of its attempts", async () => {
    const build = await idea("Purge bin");
    await request(`/api/items/${build.id}`, { method: "PATCH", cookie, json: { stage: "building" } });
    const attemptId = uuid();
    const made = await request(`/api/items/${build.id}/attempts`, {
      method: "POST",
      cookie,
      json: { id: attemptId, outcome: "success", printedAt: Date.now() - 60_000, settings: {} },
    });
    expect(made.status).toBe(201);
    const photoId = uuid();
    expect((await uploadPhoto(build.id, photoId, cookie, { attemptId })).status).toBe(201);
    expect((await remove(`/api/items/${build.id}`)).status).toBe(204);
    expect((await items()).find((entry) => entry.id === build.id)).toMatchObject({ photoId });
  });

  it("never shows a photo that was removed on its own", async () => {
    const thing = await idea("Hook");
    const photoId = uuid();
    await uploadPhoto(thing.id, photoId, cookie);
    await remove(`/api/photos/${photoId}`);
    await remove(`/api/items/${thing.id}`);
    expect((await items()).find((entry) => entry.id === thing.id)).toMatchObject({ photoId: null });
  });
});

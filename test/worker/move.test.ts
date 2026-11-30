import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Item, ItemResponse } from "../../src/shared/api.ts";
import { addUser, request, resetDb, signIn, uploadPhoto } from "./helpers.ts";

let alex: string;
let sam: string;

beforeEach(async () => {
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  await addUser("sam", "battery staple", "Sam Okafor", "blue");
  alex = await signIn("alex", "correct horse");
  sam = await signIn("sam", "battery staple");
});

const uuid = () => crypto.randomUUID();
const get = async (id: string) => (await request(`/api/items/${id}`, { cookie: alex })).json<ItemResponse>();

async function make(json: Record<string, unknown>, as = alex): Promise<Item> {
  const response = await request("/api/items", { method: "POST", cookie: as, json: { id: uuid(), ...json } });
  return (await response.json<ItemResponse>()).item;
}

async function attempt(itemId: string, note = ""): Promise<string> {
  const id = uuid();
  const response = await request(`/api/items/${itemId}/attempts`, {
    method: "POST",
    cookie: alex,
    json: { id, outcome: "failed", note },
  });
  expect(response.status).toBe(201);
  return id;
}

const move = (id: string, json: unknown, as = alex) =>
  request(`/api/items/${id}/move`, { method: "POST", cookie: as, json });

describe("moving a capture into a build", () => {
  it("takes the photos with their time and order and adds the note after the build's", async () => {
    const idea = await make({ note: "It warped at the corners" });
    const first = uuid();
    const second = uuid();
    await uploadPhoto(idea.id, first, alex, { takenAt: "1700000000000" });
    await uploadPhoto(idea.id, second, alex);
    const build = await make({ title: "Towel hook", note: "Printed in PETG", stage: "building" });
    await uploadPhoto(build.id, uuid(), alex);
    const before = (await get(idea.id)).item.photos;

    const response = await move(idea.id, { targetId: build.id });
    expect(response.status).toBe(200);
    const { item } = await response.json<ItemResponse>();
    expect(item.note).toBe("Printed in PETG\n\nIt warped at the corners");
    expect(item.photos.map((photo) => photo.id).slice(1)).toEqual([first, second]);
    expect(item.photos.slice(1).map((photo) => photo.attemptId)).toEqual([null, null]);
    const moved = item.photos.find((photo) => photo.id === first);
    expect(moved?.takenAt).toBe(1_700_000_000_000);
    expect(moved?.createdAt).toBe(before.find((photo) => photo.id === first)?.createdAt);
    expect((await request(`/api/items/${idea.id}`, { cookie: alex })).status).toBe(404);
  });

  it("puts them on an attempt, and the note on its note", async () => {
    const idea = await make({ title: "Lifted", note: "Corner lifted" });
    const photo = uuid();
    await uploadPhoto(idea.id, photo, alex);
    const build = await make({ title: "Towel hook", note: "Build note", stage: "building" });
    const attemptId = await attempt(build.id, "Attempt note");

    const { item } = await (await move(idea.id, { targetId: build.id, attemptId })).json<ItemResponse>();
    expect(item.note).toBe("Build note");
    expect(item.attempts[0]?.note).toBe("Attempt note\n\nLifted\n\nCorner lifted");
    expect(item.photos.find((p) => p.id === photo)?.attemptId).toBe(attemptId);
  });

  it("lets the other person do it too", async () => {
    const idea = await make({ note: "Sam's thought" }, sam);
    const build = await make({ stage: "building" });
    expect((await move(idea.id, { targetId: build.id }, alex)).status).toBe(200);
  });

  it("keeps an idea that has comments, and refuses what isn't an idea or a build", async () => {
    const idea = await make({ note: "Talked about" });
    const build = await make({ stage: "building" });
    await request(`/api/items/${idea.id}/comments`, {
      method: "POST",
      cookie: sam,
      json: { id: uuid(), body: "Nice" },
    });
    const refused = await move(idea.id, { targetId: build.id });
    expect(refused.status).toBe(409);
    expect((await get(idea.id)).item.note).toBe("Talked about");

    const other = await make({});
    expect((await move(other.id, { targetId: idea.id })).status).toBe(409);
    expect((await move(build.id, { targetId: build.id })).status).toBe(409);
    expect((await move(other.id, { targetId: uuid() })).status).toBe(404);
    expect((await move(other.id, { targetId: build.id, attemptId: uuid() })).status).toBe(404);
  });

  it("undoes: the idea, its note, its photos and the build's note are as they were", async () => {
    const idea = await make({ title: "Loose", note: "Warping" });
    const photos = [uuid(), uuid()];
    for (const id of photos) await uploadPhoto(idea.id, id, alex);
    const build = await make({ note: "Mine", stage: "building" });
    const attemptId = await attempt(build.id, "Tried");
    const places = (await get(idea.id)).item.photos.map((photo) => ({ id: photo.id, position: photo.position }));

    await move(idea.id, { targetId: build.id, attemptId });
    const undone = await request(`/api/items/${idea.id}/unmove`, {
      method: "POST",
      cookie: alex,
      json: { targetId: build.id, attemptId, photos: places, note: "Warping" },
    });
    expect(undone.status).toBe(200);
    const { item } = await undone.json<ItemResponse>();
    expect(item).toMatchObject({ title: "Loose", note: "Warping", stage: "idea" });
    expect(item.photos.map((photo) => [photo.id, photo.position, photo.attemptId])).toEqual(
      places.map((place) => [place.id, place.position, null]),
    );
    const after = (await get(build.id)).item;
    expect(after.attempts[0]?.note).toBe("Tried");
    expect(after.photos).toEqual([]);
  });
});

describe("the limits of a move", () => {
  it("won't make a note too long to save, and won't undo a move that didn't happen", async () => {
    const idea = await make({ note: "x".repeat(15_000) });
    const build = await make({ note: "y".repeat(10_000), stage: "building" });
    expect((await move(idea.id, { targetId: build.id })).status).toBe(409);
    expect((await get(idea.id)).item.note).toHaveLength(15_000);

    const unmove = (json: unknown) => request(`/api/items/${idea.id}/unmove`, { method: "POST", cookie: alex, json });
    // A live idea is not touched by an undo.
    expect((await unmove({ targetId: build.id, photos: [], note: "overwritten" })).status).toBe(404);
    expect((await get(idea.id)).item.note).toHaveLength(15_000);
  });

  it("undoes only once, and only with an attempt of the build", async () => {
    const idea = await make({ note: "Warping" });
    const build = await make({ stage: "building" });
    const other = await make({ stage: "building" });
    const elsewhere = await attempt(other.id, "Not this one");
    await move(idea.id, { targetId: build.id });
    const unmove = (json: unknown) => request(`/api/items/${idea.id}/unmove`, { method: "POST", cookie: alex, json });
    expect((await unmove({ targetId: build.id, attemptId: elsewhere, photos: [], note: "Warping" })).status).toBe(404);
    expect((await unmove({ targetId: build.id, photos: [], note: "Warping" })).status).toBe(200);
    expect((await unmove({ targetId: build.id, photos: [], note: "again" })).status).toBe(404);
    expect((await get(idea.id)).item.note).toBe("Warping");
  });
});

describe("an idea's retries, photos, files and prints after it moved into a build", () => {
  const post = (json: Record<string, unknown>) => request("/api/items", { method: "POST", cookie: alex, json });
  const ids = async (id: string) => (await get(id)).item.photos.map((p) => p.id);
  const unmove = (idea: string, json: unknown) =>
    request(`/api/items/${idea}/unmove`, { method: "POST", cookie: alex, json });
  const file = () => {
    const body = new FormData();
    body.set("name", "Bin.gcode.3mf");
    body.set("size", "4");
    body.set("plate", "1");
    body.set("plateCount", "1");
    body.set("file", new File([new Uint8Array([0x50, 0x4b, 3, 4])], "Bin.gcode.3mf"));
    body.set(
      "thumb",
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], "plate_1.png", {
        type: "image/png",
      }),
    );
    body.set("slicer", "BambuStudio 02.01.00.00");
    body.set("prefill", JSON.stringify({ estimatedMinutes: 75 }));
    return body;
  };

  it("answers a create retry with the build it went into, not 'deleted'", async () => {
    const idea = await make({ title: "Loose", note: "Warping" });
    const build = await make({ title: "Hook", stage: "building" });
    expect((await move(idea.id, { targetId: build.id })).status).toBe(200);
    const retry = await post({ id: idea.id, title: "Loose", note: "Warping" });
    expect(retry.status).toBe(200);
    expect((await retry.json<ItemResponse>()).item.id).toBe(build.id);
  });

  it("files a late photo after the build's own, also one that landed before the move", async () => {
    const idea = await make({ note: "Warping" });
    const early = uuid();
    await uploadPhoto(idea.id, early, alex);
    const build = await make({ title: "Hook", stage: "building" });
    const own = uuid();
    await uploadPhoto(build.id, own, alex);
    await move(idea.id, { targetId: build.id });
    const late = uuid();
    expect((await uploadPhoto(idea.id, late, alex, { position: "0" })).status).toBe(201);
    expect((await uploadPhoto(idea.id, early, alex)).status).toBe(200);
    expect(await ids(build.id)).toEqual([own, early, late]);
  });

  it("keeps a moved idea in Recently deleted and its address 404, as before the move kept a target", async () => {
    const idea = await make({ title: "Loose", note: "Warping" });
    const build = await make({ title: "Hook", stage: "building" });
    await move(idea.id, { targetId: build.id });
    expect((await request(`/api/items/${idea.id}`, { cookie: alex })).status).toBe(404);
    const listed = await (await request("/api/deleted", { cookie: alex })).json<{ items: Array<{ id: string }> }>();
    expect(listed.items.map((row) => row.id)).toContain(idea.id);
  });

  it("still answers 404 and 409 for an idea that was deleted, not moved", async () => {
    const idea = await make({ note: "Warping" });
    await request(`/api/items/${idea.id}`, { method: "DELETE", cookie: alex });
    expect((await uploadPhoto(idea.id, uuid(), alex)).status).toBe(404);
    expect((await post({ id: idea.id })).status).toBe(409);
  });

  it("takes the late photos and files back with the idea on undo; later ones land on the idea", async () => {
    const idea = await make({ title: "Loose", note: "Warping" });
    const p1 = uuid();
    await uploadPhoto(idea.id, p1, alex);
    const build = await make({ title: "Hook", stage: "building" });
    const places = (await get(idea.id)).item.photos.map((p) => ({ id: p.id, position: p.position }));
    await move(idea.id, { targetId: build.id });
    const p2 = uuid();
    await uploadPhoto(idea.id, p2, alex);
    const fileId = uuid();
    expect(
      (await request(`/api/items/${idea.id}/files/${fileId}`, { method: "PUT", body: file(), cookie: alex })).status,
    ).toBe(201);
    expect((await get(build.id)).item.files?.map((f) => f.id)).toEqual([fileId]);
    expect((await unmove(idea.id, { targetId: build.id, photos: places, note: "Warping" })).status).toBe(200);
    const p3 = uuid();
    await uploadPhoto(idea.id, p3, alex);
    expect(await ids(idea.id)).toEqual([p1, p2, p3]);
    expect(await ids(build.id)).toEqual([]);
    expect((await get(idea.id)).item.files?.map((f) => f.id)).toEqual([fileId]);
    expect((await post({ id: idea.id })).status).toBe(201);
  });

  it("stops following once the idea is restored from Recently deleted", async () => {
    const idea = await make({ title: "Loose", note: "Warping" });
    const build = await make({ title: "Hook", stage: "building" });
    await move(idea.id, { targetId: build.id });
    await request(`/api/items/${idea.id}/restore`, { method: "POST", cookie: alex });
    await uploadPhoto(idea.id, uuid(), alex);
    expect(await ids(idea.id)).toHaveLength(1);
    expect(await ids(build.id)).toEqual([]);
  });

  it("logs a print sent to the moved idea in the build, with its photo", async () => {
    const idea = await make({ note: "Warping" });
    const build = await make({ title: "Hook", stage: "building" });
    await move(idea.id, { targetId: build.id });
    const attemptId = uuid();
    const made = await request(`/api/items/${idea.id}/attempts`, {
      method: "POST",
      cookie: alex,
      json: { id: attemptId, outcome: "failed", note: "" },
    });
    expect(made.status).toBe(201);
    expect((await made.json<{ attempt: { itemId: string } }>()).attempt.itemId).toBe(build.id);
    const again = await request(`/api/items/${idea.id}/attempts`, {
      method: "POST",
      cookie: alex,
      json: { id: attemptId, outcome: "failed", note: "" },
    });
    expect(again.status).toBe(201);
    const photo = uuid();
    expect((await uploadPhoto(idea.id, photo, alex, { attemptId })).status).toBe(201);
    expect((await get(build.id)).item.photos.map((p) => [p.id, p.attemptId])).toEqual([[photo, attemptId]]);
    expect((await get(build.id)).item.attempts).toHaveLength(1);
  });

  it("carries a photo whose upload was racing the move: it isn't left on the deleted idea", async () => {
    const idea = await make({ note: "Warping" });
    const build = await make({ title: "Hook", stage: "building" });
    const put = env.PHOTOS.put.bind(env.PHOTOS);
    let raced = false;
    const spy = vi.spyOn(env.PHOTOS, "put").mockImplementation(async (...args: Parameters<typeof put>) => {
      // The idea was live when the upload checked; the move commits while the bytes are stored.
      if (!raced) {
        raced = true;
        expect((await move(idea.id, { targetId: build.id })).status).toBe(200);
      }
      return put(...args);
    });
    const photo = uuid();
    const response = await uploadPhoto(idea.id, photo, alex);
    spy.mockRestore();
    expect(response.status).toBe(201);
    expect(await ids(build.id)).toEqual([photo]);
    expect((await unmove(idea.id, { targetId: build.id, photos: [], note: "Warping" })).status).toBe(200);
    expect(await ids(idea.id)).toEqual([photo]);
  });
});

describe("what a move carried, typed words, races with the undo, and chains", () => {
  const ids = async (id: string) => (await get(id)).item.photos.map((p) => p.id);
  const unmove = (idea: string, json: unknown) =>
    request(`/api/items/${idea}/unmove`, { method: "POST", cookie: alex, json });
  const movedWords = (idea: string, json: unknown) =>
    request(`/api/items/${idea}/moved-words`, { method: "POST", cookie: alex, json });
  const patch = (id: string, json: unknown) => request(`/api/items/${id}`, { method: "PATCH", cookie: alex, json });

  it("takes back every photo the move carried, also ones the undoing phone hadn't heard of", async () => {
    const idea = await make({ title: "Loose", note: "Warping" });
    const [p1, p2, p3] = [uuid(), uuid(), uuid()];
    await uploadPhoto(idea.id, p1, alex);
    await uploadPhoto(idea.id, p2, alex);
    const build = await make({ title: "Hook", stage: "building" });
    // The other phone's copy only has the first photo when it moves the idea.
    const places = (await get(idea.id)).item.photos.slice(0, 1).map((p) => ({ id: p.id, position: p.position }));
    await move(idea.id, { targetId: build.id });
    await uploadPhoto(idea.id, p3, alex);
    expect((await unmove(idea.id, { targetId: build.id, photos: places, note: "Warping" })).status).toBe(200);
    expect((await ids(idea.id)).sort()).toEqual([p1, p2, p3].sort());
    expect(await ids(build.id)).toEqual([]);
  });

  it("takes a photo that reached the idea while the move was committing along, and back with the undo", async () => {
    const idea = await make({ note: "Warping" });
    const first = uuid();
    await uploadPhoto(idea.id, first, alex);
    const build = await make({ title: "Hook", stage: "building" });
    const leftover = uuid();
    const prepare = env.DB.prepare.bind(env.DB);
    let late = false;
    const spy = vi.spyOn(env.DB, "prepare").mockImplementation((sql: string) => {
      const statement = prepare(sql);
      // After the move has read the idea's photos, one more lands (its row is written before the move's batch).
      if (late || !/from "photos" where \("photos"\."item_id" = \?.*order by/s.test(sql)) return statement;
      late = true;
      return new Proxy(statement, {
        get: (target, key) => {
          const value = Reflect.get(target, key);
          if (key !== "bind") return typeof value === "function" ? value.bind(target) : value;
          return (...args: unknown[]) => {
            const bound = target.bind(...args);
            return new Proxy(bound, {
              get: (inner, innerKey) => {
                const fn = Reflect.get(inner, innerKey);
                if (typeof fn !== "function") return fn;
                if (innerKey !== "all" && innerKey !== "raw") return fn.bind(inner);
                return async (...rest: unknown[]) => {
                  const result = await fn.apply(inner, rest);
                  await prepare(
                    "INSERT INTO photos (id, item_id, position, width, height, color, content_type, created_by, created_at, needs_resize) SELECT ?, ?, 9, 1, 1, '#000000', 'image/webp', created_by, 1, 0 FROM items WHERE id = ?",
                  )
                    .bind(leftover, idea.id, idea.id)
                    .run();
                  return result;
                };
              },
            });
          };
        },
      });
    });
    expect((await move(idea.id, { targetId: build.id })).status).toBe(200);
    spy.mockRestore();
    expect(late).toBe(true);
    expect((await ids(build.id)).sort()).toEqual([first, leftover].sort());
    expect((await unmove(idea.id, { targetId: build.id, photos: [], note: "Warping" })).status).toBe(200);
    expect((await ids(idea.id)).sort()).toEqual([first, leftover].sort());
  });

  it("adds typed words to the build's note once, and the undo takes them off and gives them to the idea", async () => {
    const idea = await make({ title: "Loose", note: "Warping" });
    const build = await make({ title: "Hook", note: "Printed in PETG", stage: "building" });
    await move(idea.id, { targetId: build.id });
    const after = (await get(build.id)).item.note;
    const first = await movedWords(idea.id, { title: "Wide lip", note: null });
    expect(first.status).toBe(200);
    const withWords = `${after}\n\nWide lip`;
    expect((await get(build.id)).item.note).toBe(withWords);
    // The same words sent again (an answer was lost) change nothing, also after the build's note grew since.
    await patch(build.id, { note: `${withWords}\n\nMore from the other phone` });
    expect((await movedWords(idea.id, { title: "Wide lip", note: null })).status).toBe(200);
    const note = (await get(build.id)).item.note;
    expect(note.match(/Wide lip/g)).toHaveLength(1);
    await patch(build.id, { note: withWords });
    expect((await unmove(idea.id, { targetId: build.id, photos: [], note: "Warping" })).status).toBe(200);
    expect((await get(build.id)).item.note).toBe("Printed in PETG");
    expect((await get(idea.id)).item).toMatchObject({ title: "Wide lip", note: "Warping" });
  });

  it("takes typed words off the build's note on the undo of a move into an attempt too", async () => {
    const idea = await make({ title: "Loose", note: "Warping" });
    const build = await make({ title: "Hook", note: "Printed in PETG", stage: "building" });
    const attemptId = await attempt(build.id, "Tried");
    await move(idea.id, { targetId: build.id, attemptId });
    expect((await movedWords(idea.id, { title: "Wide lip", note: null })).status).toBe(200);
    expect((await get(build.id)).item.note).toBe("Printed in PETG\n\nWide lip");
    expect((await unmove(idea.id, { targetId: build.id, attemptId, photos: [], note: "Warping" })).status).toBe(200);
    const after = (await get(build.id)).item;
    expect(after.note).toBe("Printed in PETG");
    expect(after.attempts[0]?.note).toBe("Tried");
    expect((await get(idea.id)).item.title).toBe("Wide lip");
  });

  it("refuses typed words that would make the build's note too long, and answers 404 for an idea never moved", async () => {
    const idea = await make({ title: "Loose", note: "Warping" });
    const build = await make({ note: "y".repeat(19_970), stage: "building" });
    await move(idea.id, { targetId: build.id });
    const refused = await movedWords(idea.id, { title: null, note: "z".repeat(100) });
    expect(refused.status).toBe(409);
    expect((await refused.json<{ error: { code: string } }>()).error.code).toBe("too_long");
    const other = await make({ note: "Never moved" });
    expect((await movedWords(other.id, { title: "x", note: null })).status).toBe(404);
  });

  it("brings a photo whose upload raced the undo back to the idea, not the build", async () => {
    const idea = await make({ title: "Loose", note: "Warping" });
    const build = await make({ title: "Hook", stage: "building" });
    await move(idea.id, { targetId: build.id });
    const put = env.PHOTOS.put.bind(env.PHOTOS);
    let raced = false;
    const spy = vi.spyOn(env.PHOTOS, "put").mockImplementation(async (...args: Parameters<typeof put>) => {
      if (!raced) {
        raced = true;
        expect((await unmove(idea.id, { targetId: build.id, photos: [], note: "Warping" })).status).toBe(200);
      }
      return put(...args);
    });
    const photo = uuid();
    expect((await uploadPhoto(idea.id, photo, alex)).status).toBe(201);
    spy.mockRestore();
    expect(await ids(idea.id)).toEqual([photo]);
    expect(await ids(build.id)).toEqual([]);
  });

  it("follows a chain: the build was turned back into an idea and moved into another", async () => {
    const idea = await make({ title: "Loose", note: "Warping" });
    const middle = await make({ title: "Middle", stage: "building" });
    const last = await make({ title: "Last", stage: "building" });
    await move(idea.id, { targetId: middle.id });
    expect((await patch(middle.id, { stage: "idea" })).status).toBe(200);
    expect((await move(middle.id, { targetId: last.id })).status).toBe(200);
    const photo = uuid();
    expect((await uploadPhoto(idea.id, photo, alex)).status).toBe(201);
    expect(await ids(last.id)).toContain(photo);
    const retry = await request("/api/items", { method: "POST", cookie: alex, json: { id: idea.id } });
    expect(retry.status).toBe(200);
    expect((await retry.json<ItemResponse>()).item.id).toBe(last.id);
  });

  it("says a file is known when it landed in the build the idea was moved into", async () => {
    const idea = await make({ note: "Warping" });
    const build = await make({ title: "Hook", stage: "building" });
    await move(idea.id, { targetId: build.id });
    const fileId = uuid();
    const body = new FormData();
    body.set("name", "Bin.gcode.3mf");
    body.set("size", "4");
    body.set("plate", "1");
    body.set("plateCount", "1");
    body.set("file", new File([new Uint8Array([0x50, 0x4b, 3, 4])], "Bin.gcode.3mf"));
    body.set(
      "thumb",
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], "plate_1.png", {
        type: "image/png",
      }),
    );
    body.set("slicer", "BambuStudio 02.01.00.00");
    body.set("prefill", JSON.stringify({ estimatedMinutes: 75 }));
    const known = () =>
      request(`/api/items/${idea.id}/files/${fileId}/known`, { cookie: alex }).then((r) =>
        r.json<{ known: boolean }>(),
      );
    expect((await known()).known).toBe(false);
    expect((await request(`/api/items/${idea.id}/files/${fileId}`, { method: "PUT", body, cookie: alex })).status).toBe(
      201,
    );
    expect((await known()).known).toBe(true);
  });

  it("tells a device whether a gone idea was moved or deleted, for the files it kept", async () => {
    const moved = await make({ note: "Warping" });
    const deleted = await make({ note: "Gone" });
    const build = await make({ title: "Hook", stage: "building" });
    await move(moved.id, { targetId: build.id });
    await request(`/api/items/${deleted.id}`, { method: "DELETE", cookie: alex });
    const ask = (id: string) =>
      request(`/api/items/${id}/files/${uuid()}/known`, { cookie: alex }).then((r) =>
        r.json<{ known: boolean; moved: boolean }>(),
      );
    expect(await ask(moved.id)).toEqual({ known: false, moved: true });
    expect(await ask(deleted.id)).toEqual({ known: false, moved: false });
  });

  it("replaces words typed before by later words, and the build's note never holds both", async () => {
    const idea = await make({ title: "Loose", note: "Warping" });
    const build = await make({ title: "Hook", note: "Printed in PETG", stage: "building" });
    await move(idea.id, { targetId: build.id });
    await movedWords(idea.id, { title: null, note: "first words" });
    expect((await movedWords(idea.id, { title: null, note: "first words and more" })).status).toBe(200);
    const note = (await get(build.id)).item.note;
    expect(note).toContain("first words and more");
    expect(note.match(/first words/g)).toHaveLength(1);
    expect((await unmove(idea.id, { targetId: build.id, photos: [], note: "Warping" })).status).toBe(200);
    expect((await get(build.id)).item.note).toBe("Printed in PETG");
    expect((await get(idea.id)).item.note).toBe("first words and more");
  });

  it("gives the idea back what the move took joined with what was typed, when the other phone had edited it first", async () => {
    // This phone sent "Name" / "a"; the other phone made it "Name b" / "a b" before moving it; this phone typed more.
    const idea = await make({ title: "Name b", note: "a b" });
    const build = await make({ title: "Hook", note: "Printed in PETG", stage: "building" });
    await move(idea.id, { targetId: build.id });
    const sent = await movedWords(idea.id, {
      title: "Name c",
      note: "a c",
      from: { title: "Name", note: "a" },
    });
    expect(sent.status).toBe(200);
    expect((await unmove(idea.id, { targetId: build.id, photos: [], note: "a b" })).status).toBe(200);
    const back = (await get(idea.id)).item;
    expect(back.title).toBe("Name b");
    expect(back.note).toContain("a b");
    expect(back.note).toContain("a c");
    expect(back.note).toContain("Name c");
    expect((await get(build.id)).item.note).toBe("Printed in PETG");
  });

  it("undoes through a chain: words and photos come back from the last build", async () => {
    const idea = await make({ title: "Loose", note: "Warping" });
    const middle = await make({ title: "Middle", note: "m", stage: "building" });
    const last = await make({ title: "Last", note: "l", stage: "building" });
    await move(idea.id, { targetId: middle.id });
    await patch(middle.id, { stage: "idea" });
    await move(middle.id, { targetId: last.id });
    expect((await movedWords(idea.id, { title: null, note: "typed" })).status).toBe(200);
    const photo = uuid();
    await uploadPhoto(idea.id, photo, alex);
    expect(await ids(last.id)).toEqual([photo]);
    const lastNote = (await get(last.id)).item.note;
    expect(lastNote).toContain("typed");
    expect((await unmove(idea.id, { targetId: middle.id, photos: [], note: "Warping" })).status).toBe(200);
    expect(await ids(idea.id)).toEqual([photo]);
    expect(await ids(last.id)).toEqual([]);
    expect((await get(last.id)).item.note).not.toContain("typed");
  });

  it("brings back a photo that lands in the build between the undo's read and its batch", async () => {
    const idea = await make({ title: "Loose", note: "Warping" });
    const build = await make({ title: "Hook", stage: "building" });
    await move(idea.id, { targetId: build.id });
    const prepare = env.DB.prepare.bind(env.DB);
    const photo = uuid();
    let started = false;
    let fired = false;
    const spy = vi.spyOn(env.DB, "prepare").mockImplementation((sql: string) => {
      const statement = prepare(sql);
      // The undo's own read of the move's record: after it, an upload lands in the build and is noted there.
      if (!started || fired || !/from "idea_moves"/.test(sql) || /order by/.test(sql)) return statement;
      fired = true;
      return new Proxy(statement, {
        get: (target, key) => {
          const value = Reflect.get(target, key);
          if (key !== "bind") return typeof value === "function" ? value.bind(target) : value;
          return (...args: unknown[]) => {
            const bound = target.bind(...args);
            return new Proxy(bound, {
              get: (inner, innerKey) => {
                const fn = Reflect.get(inner, innerKey);
                if (typeof fn !== "function") return fn;
                if (innerKey !== "all" && innerKey !== "raw") return fn.bind(inner);
                return async (...rest: unknown[]) => {
                  const result = await fn.apply(inner, rest);
                  expect((await uploadPhoto(idea.id, photo, alex)).status).toBe(201);
                  return result;
                };
              },
            });
          };
        },
      });
    });
    started = true;
    expect((await unmove(idea.id, { targetId: build.id, photos: [], note: "Warping" })).status).toBe(200);
    spy.mockRestore();
    expect(fired).toBe(true);
    expect(await ids(idea.id)).toEqual([photo]);
    expect(await ids(build.id)).toEqual([]);
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import { addUser, request, resetDb, signIn } from "./helpers.ts";

let cookie: string;
const uuid = () => crypto.randomUUID();

beforeEach(async () => {
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  cookie = await signIn("alex", "correct horse");
});

const build = async (title: string) => {
  const id = uuid();
  await request("/api/items", { method: "POST", json: { id, title, stage: "building" }, cookie });
  return id;
};
const log = (itemId: string, id: string) =>
  request(`/api/items/${itemId}/attempts`, { method: "POST", json: { id, outcome: "failed" }, cookie });

describe("a retry of an attempt's POST (rule 13 of docs/save-layer.md)", () => {
  it("is answered 409 deleted when the build was deleted since, and 201 again after its Undo", async () => {
    const itemId = await build("Towel hook");
    const id = uuid();
    expect((await log(itemId, id)).status).toBe(201);
    expect((await request(`/api/items/${itemId}`, { method: "DELETE", cookie })).status).toBe(204);
    const refused = await log(itemId, id);
    expect(refused.status).toBe(409);
    expect((await refused.json<{ error: { code: string } }>()).error.code).toBe("deleted");
    expect((await request(`/api/items/${itemId}/restore`, { method: "POST", cookie })).status).toBe(200);
    expect((await log(itemId, id)).status).toBe(201);
  });

  it("is still answered 201 where the attempt is now, after it moved to a live build", async () => {
    const from = await build("Towel hook");
    const to = await build("Drawer divider");
    const id = uuid();
    expect((await log(from, id)).status).toBe(201);
    expect((await request(`/api/attempts/${id}/move`, { method: "POST", json: { targetId: to }, cookie })).status).toBe(
      200,
    );
    expect((await log(from, id)).status).toBe(201);
    // The build it left being deleted changes nothing: the attempt is not there any more.
    await request(`/api/items/${from}`, { method: "DELETE", cookie });
    expect((await log(from, id)).status).toBe(201);
    // But once the build it is in is deleted, it is gone with it.
    await request(`/api/items/${to}`, { method: "DELETE", cookie });
    expect((await log(from, id)).status).toBe(409);
  });
});

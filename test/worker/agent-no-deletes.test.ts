import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { AgentScope, NewTokenResponse } from "../../src/shared/agents.ts";
import type { ItemResponse, SpoolResponse, SpoolUsageResponse } from "../../src/shared/api.ts";
import { addUser, request, resetDb, signIn, uploadPhoto } from "./helpers.ts";

/**
 * The third security pass (docs/security.md): a token never deletes, and never undoes what a person removed. These
 * are the writes the scope table lets through whose routes did more than the scope says.
 */

let cookie: string;

beforeEach(async () => {
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  cookie = await signIn("alex", "correct horse");
});

async function tokenWith(scopes: AgentScope[]) {
  const response = await request("/api/agents", { method: "POST", json: { name: "Helper", scopes }, cookie });
  expect(response.status).toBe(201);
  return (await response.json<NewTokenResponse>()).token;
}

async function build() {
  const id = crypto.randomUUID();
  const made = await request("/api/items", {
    method: "POST",
    cookie,
    json: { id, title: "Bracket", stage: "building" },
  });
  expect(made.status).toBe(201);
  const attemptId = crypto.randomUUID();
  const logged = await request(`/api/items/${id}/attempts`, {
    method: "POST",
    cookie,
    json: { id: attemptId, outcome: "success" },
  });
  expect(logged.status).toBe(201);
  return { id, attemptId };
}

function fileForm(name: string, id = crypto.randomUUID()) {
  const body = new FormData();
  const bytes = new TextEncoder().encode(`solid ${name}\nendsolid\n`);
  body.set("id", id);
  body.set("name", name);
  body.set("size", String(bytes.length));
  body.set("plate", "1");
  body.set("plateCount", "1");
  body.set("prefill", "{}");
  body.set("kind", "model");
  body.set("file", new File([bytes], name));
  return { id, body };
}

const objectThere = async (key: string) => (await env.PHOTOS.head(key)) !== null;

describe("an agent's token", () => {
  it("doesn't erase a person's file that is in the bin by sending one of its own", async () => {
    const { id, attemptId } = await build();
    const mine = fileForm("mine.stl");
    expect((await request(`/api/attempts/${attemptId}/file`, { method: "PUT", body: mine.body, cookie })).status).toBe(
      201,
    );
    // The person removes it: it waits in Deleted, where restore brings it back.
    expect((await request(`/api/attempts/${attemptId}/file`, { method: "DELETE", cookie })).status).toBe(204);

    const token = await tokenWith(["attempts"]);
    const theirs = fileForm("agent.stl");
    const sent = await request(`/api/attempts/${attemptId}/file`, {
      method: "PUT",
      body: theirs.body,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(sent.status).toBe(201);
    const fileOf = async () =>
      (await (await request(`/api/items/${id}`, { cookie })).json<ItemResponse>()).item.attempts[0]?.file?.name;
    expect(await fileOf()).toBe("agent.stl");
    // The person's is still in Deleted, bytes and all.
    expect(await objectThere(`files/${mine.id}/file`)).toBe(true);
    const row = await env.DB.prepare("SELECT deleted_at FROM attempt_files WHERE id = ?").bind(mine.id).first();
    expect(row?.deleted_at).not.toBeNull();

    // Restoring brings theirs back, and the agent's goes to Deleted in its place (not erased either).
    expect((await request(`/api/attempts/${attemptId}/file/restore`, { method: "POST", cookie })).status).toBe(200);
    expect(await fileOf()).toBe("mine.stl");
    expect(await objectThere(`files/${theirs.id}/file`)).toBe(true);
    // And once more: the agent's is back, the person's in Deleted.
    expect((await request(`/api/attempts/${attemptId}/file/restore`, { method: "POST", cookie })).status).toBe(200);
    expect(await fileOf()).toBe("agent.stl");
  });

  it("restores the removed file asked for, and names it in the change feed", async () => {
    const { id, attemptId } = await build();
    const mine = fileForm("mine.stl");
    await request(`/api/attempts/${attemptId}/file`, { method: "PUT", body: mine.body, cookie });
    await request(`/api/attempts/${attemptId}/file`, { method: "DELETE", cookie });
    const token = await tokenWith(["attempts"]);
    const theirs = fileForm("agent.stl");
    await request(`/api/attempts/${attemptId}/file`, {
      method: "PUT",
      body: theirs.body,
      headers: { Authorization: `Bearer ${token}` },
    });
    // Both in Deleted now: the person's first, the agent's last.
    await request(`/api/attempts/${attemptId}/file`, { method: "DELETE", cookie });
    const picked = await request(`/api/attempts/${attemptId}/file/restore?file=${mine.id}`, {
      method: "POST",
      cookie,
    });
    expect(picked.status).toBe(200);
    const { item } = await (await request(`/api/items/${id}`, { cookie })).json<ItemResponse>();
    expect(item.attempts[0]?.file?.name).toBe("mine.stl");
    const change = await env.DB.prepare(
      "SELECT entity_id FROM changes WHERE entity = 'file' AND action = 'restored' ORDER BY seq DESC LIMIT 1",
    ).first<{ entity_id: string }>();
    expect(change?.entity_id).toBe(mine.id);
    const removal = await env.DB.prepare(
      "SELECT entity_id FROM changes WHERE entity = 'file' AND action = 'deleted' ORDER BY seq DESC LIMIT 1",
    ).first<{ entity_id: string }>();
    expect(removal?.entity_id).toBe(theirs.id);
  });

  it("leaves the file there alone when the file asked for can't come back", async () => {
    const { id, attemptId } = await build();
    const mine = fileForm("mine.stl");
    await request(`/api/attempts/${attemptId}/file`, { method: "PUT", body: mine.body, cookie });
    const missing = await request(`/api/attempts/${attemptId}/file/restore?file=${crypto.randomUUID()}`, {
      method: "POST",
      cookie,
    });
    expect(missing.status).toBe(404);
    const { item } = await (await request(`/api/items/${id}`, { cookie })).json<ItemResponse>();
    expect(item.attempts[0]?.file?.name).toBe("mine.stl");
  });

  it("erases only its own earlier file: another agent's goes to Deleted, and comes back", async () => {
    const { id, attemptId } = await build();
    const bridge = await tokenWith(["attempts"]);
    const helper = await tokenWith(["attempts"]);
    const send = (token: string, form: { body: FormData }) =>
      request(`/api/attempts/${attemptId}/file`, {
        method: "PUT",
        body: form.body,
        headers: { Authorization: `Bearer ${token}` },
      });
    const printed = fileForm("printed.gcode.3mf");
    expect((await send(bridge, printed)).status).toBe(201);
    // Another agent can't send the bridge's file again under its id (that would replace its bytes)...
    expect((await send(helper, fileForm("x.stl", printed.id))).status).toBe(409);
    // ...and its own file puts the bridge's in Deleted, not out of existence.
    const first = fileForm("first.stl");
    expect((await send(helper, first)).status).toBe(201);
    expect(await objectThere(`files/${printed.id}/file`)).toBe(true);
    const moved = await env.DB.prepare(
      "SELECT entity_id FROM changes WHERE entity = 'file' AND action = 'deleted' ORDER BY seq DESC LIMIT 1",
    ).first<{ entity_id: string }>();
    expect(moved?.entity_id).toBe(printed.id);
    // Its own earlier file it replaces as before: erased.
    const second = fileForm("second.stl");
    expect((await send(helper, second)).status).toBe(201);
    expect(await objectThere(`files/${first.id}/file`)).toBe(false);
    expect(await objectThere(`files/${printed.id}/file`)).toBe(true);
    // A person brings the bridge's back; the helper's goes to Deleted in its place.
    expect(
      (await request(`/api/attempts/${attemptId}/file/restore?file=${printed.id}`, { method: "POST", cookie })).status,
    ).toBe(200);
    const { item } = await (await request(`/api/items/${id}`, { cookie })).json<ItemResponse>();
    expect(item.attempts[0]?.file?.name).toBe("printed.gcode.3mf");
    const row = await env.DB.prepare("SELECT deleted_at FROM attempt_files WHERE id = ?").bind(second.id).first();
    expect(row?.deleted_at).not.toBeNull();
  });

  it("is still replaced whole by a person's new file, as before", async () => {
    const { id, attemptId } = await build();
    const first = fileForm("first.stl");
    await request(`/api/attempts/${attemptId}/file`, { method: "PUT", body: first.body, cookie });
    await request(`/api/attempts/${attemptId}/file`, { method: "DELETE", cookie });
    const second = fileForm("second.stl");
    expect(
      (await request(`/api/attempts/${attemptId}/file`, { method: "PUT", body: second.body, cookie })).status,
    ).toBe(201);
    const { item } = await (await request(`/api/items/${id}`, { cookie })).json<ItemResponse>();
    expect(item.attempts[0]?.file?.name).toBe("second.stl");
    expect(await objectThere(`files/${first.id}/file`)).toBe(false);
  });

  it("doesn't replace the pixels of a person's photo, or bring back one they removed", async () => {
    const { id } = await build();
    const photoId = crypto.randomUUID();
    expect((await uploadPhoto(id, photoId, cookie)).status).toBe(201);
    const before = new Uint8Array(
      await ((await env.PHOTOS.get(`photos/${photoId}/large`)) as R2ObjectBody).arrayBuffer(),
    );

    const token = await tokenWith(["capture"]);
    const form = new FormData();
    form.set("width", "10");
    form.set("height", "10");
    form.set("color", "#a08060");
    form.set("large", new File([new Uint8Array([9, 9, 9, 9, 9])], "large.webp", { type: "image/webp" }));
    form.set("thumb", new File([new Uint8Array([9, 9])], "thumb.webp", { type: "image/webp" }));
    const overwrite = await request(`/api/items/${id}/photos/${photoId}`, {
      method: "PUT",
      body: form,
      headers: { Authorization: `Bearer ${token}` },
    });
    // Answered as the photo that is there (a token's own upload sent again), with nothing written.
    expect(overwrite.status).toBe(200);
    const after = new Uint8Array(
      await ((await env.PHOTOS.get(`photos/${photoId}/large`)) as R2ObjectBody).arrayBuffer(),
    );
    expect([...after]).toEqual([...before]);

    // Removed by the person: the token's upload under its id doesn't restore it (restoring is for people).
    expect((await request(`/api/photos/${photoId}`, { method: "DELETE", cookie })).ok).toBe(true);
    const again = await request(`/api/items/${id}/photos/${photoId}`, {
      method: "PUT",
      body: form,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(again.status).toBe(409);
    const { item } = await (await request(`/api/items/${id}`, { cookie })).json<ItemResponse>();
    expect(item.photos.map((photo) => photo.id)).not.toContain(photoId);
  });

  it("still sends its own photo again under the same id (a retry)", async () => {
    const { id } = await build();
    const token = await tokenWith(["capture"]);
    const photoId = crypto.randomUUID();
    const send = () => {
      const form = new FormData();
      form.set("width", "10");
      form.set("height", "10");
      form.set("color", "#a08060");
      form.set("needsResize", "1");
      form.set("large", new File([new Uint8Array([1, 2, 3])], "large.jpg", { type: "image/jpeg" }));
      form.set("thumb", new File([new Uint8Array([1, 2])], "thumb.jpg", { type: "image/jpeg" }));
      return request(`/api/items/${id}/photos/${photoId}`, {
        method: "PUT",
        body: form,
        headers: { Authorization: `Bearer ${token}` },
      });
    };
    expect((await send()).status).toBe(201);
    expect((await send()).ok).toBe(true);
  });

  it("doesn't clear a spool's weighings by taking its net weight away", async () => {
    const spoolId = crypto.randomUUID();
    const made = await request("/api/spools", {
      method: "POST",
      cookie,
      json: { id: spoolId, material: "PLA", netGrams: 1000 },
    });
    expect(made.status).toBe(201);
    await request(`/api/spools/${spoolId}/weighings`, {
      method: "POST",
      cookie,
      json: { id: crypto.randomUUID(), gramsLeft: 200 },
    });
    const token = await tokenWith(["printer"]);
    const cleared = await request(`/api/spools/${spoolId}/weight`, {
      method: "PUT",
      json: { netGrams: null },
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(cleared.status).toBe(403);
    const usage = await (await request(`/api/spools/${spoolId}/usage`, { cookie })).json<SpoolUsageResponse>();
    expect(usage.weighings).toHaveLength(1);
    // A net weight it reads off a label is still its to set.
    const set = await request(`/api/spools/${spoolId}/weight`, {
      method: "PUT",
      json: { netGrams: 750 },
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(set.status).toBe(200);
    expect((await set.json<SpoolResponse>()).spool.netGrams).toBe(750);
  });
});

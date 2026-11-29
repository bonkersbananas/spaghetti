import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { ItemResponse } from "../../src/shared/api.ts";
import { getDb } from "../../src/worker/db/index.ts";
import { pruneIdempotent } from "../../src/worker/idempotency.ts";
import { addUser, request, resetDb, signIn } from "./helpers.ts";

let alex: string;
let sam: string;

beforeEach(async () => {
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  await addUser("sam", "battery staple", "Sam Okafor", "basil");
  alex = await signIn("alex", "correct horse");
  sam = await signIn("sam", "battery staple");
});

const keyed = (key: string) => ({ "Idempotency-Key": key });
/** The answer is kept after it has gone (waitUntil): waits until it is, as a resend a moment later would find it. */
async function kept(count = 1) {
  await expect
    .poll(async () => (await env.DB.prepare("SELECT count(*) AS n FROM idempotent_requests").first<{ n: number }>())?.n)
    .toBeGreaterThanOrEqual(count);
}

async function makeItem(title: string) {
  const id = crypto.randomUUID();
  const made = await request("/api/items", { method: "POST", cookie: alex, json: { id, title } });
  expect(made.status).toBe(201);
  return id;
}
const titleOf = async (id: string) =>
  (await (await request(`/api/items/${id}`, { cookie: alex })).json<ItemResponse>()).item.title;
const changesFor = async (id: string) =>
  (await env.DB.prepare("SELECT count(*) AS n FROM changes WHERE entity_id = ?").bind(id).first<{ n: number }>())?.n;

describe("Idempotency-Key", () => {
  it("answers a resend with the first answer and doesn't undo what changed since", async () => {
    const id = await makeItem("Start");
    const key = crypto.randomUUID();
    const first = await request(`/api/items/${id}`, {
      method: "PATCH",
      cookie: alex,
      headers: keyed(key),
      json: { title: "Mine" },
    });
    expect(first.status).toBe(200);
    expect(first.headers.get("Idempotent-Replayed")).toBeNull();
    const firstBody = await first.text();
    await kept();
    // The other person names it afterwards.
    await request(`/api/items/${id}`, { method: "PATCH", cookie: sam, json: { title: "Theirs" } });
    const changes = await changesFor(id);
    // The first answer was lost: the same request again.
    const again = await request(`/api/items/${id}`, {
      method: "PATCH",
      cookie: alex,
      headers: keyed(key),
      json: { title: "Mine" },
    });
    expect(again.status).toBe(200);
    expect(again.headers.get("Idempotent-Replayed")).toBe("true");
    expect(await again.text()).toBe(firstBody);
    expect(await titleOf(id)).toBe("Theirs");
    expect(await changesFor(id)).toBe(changes);
  });

  it("answers a resent delete with its 204, not a 404", async () => {
    const id = await makeItem("Gone");
    const key = crypto.randomUUID();
    const first = await request(`/api/items/${id}`, { method: "DELETE", cookie: alex, headers: keyed(key) });
    expect(first.status).toBe(204);
    await kept();
    const again = await request(`/api/items/${id}`, { method: "DELETE", cookie: alex, headers: keyed(key) });
    expect(again.status).toBe(204);
    expect(again.headers.get("Idempotent-Replayed")).toBe("true");
    // Without the key it is a second delete, as before.
    expect((await request(`/api/items/${id}`, { method: "DELETE", cookie: alex })).status).toBe(404);
  });

  it("keeps a refusal too, but not a server error", async () => {
    const key = crypto.randomUUID();
    const missing = crypto.randomUUID();
    const first = await request(`/api/items/${missing}`, {
      method: "PATCH",
      cookie: alex,
      headers: keyed(key),
      json: { title: "Nobody" },
    });
    expect(first.status).toBe(404);
    await kept();
    const again = await request(`/api/items/${missing}`, {
      method: "PATCH",
      cookie: alex,
      headers: keyed(key),
      json: { title: "Nobody" },
    });
    expect(again.status).toBe(404);
    expect(again.headers.get("Idempotent-Replayed")).toBe("true");
  });

  it("is each sender's own: the same key from someone else is their own request", async () => {
    const id = await makeItem("Start");
    const key = crypto.randomUUID();
    await request(`/api/items/${id}`, { method: "PATCH", cookie: alex, headers: keyed(key), json: { title: "A" } });
    const theirs = await request(`/api/items/${id}`, {
      method: "PATCH",
      cookie: sam,
      headers: keyed(key),
      json: { title: "S" },
    });
    expect(theirs.headers.get("Idempotent-Replayed")).toBeNull();
    expect(await titleOf(id)).toBe("S");
  });

  it("refuses the same key on another request, and a key that can't be one", async () => {
    const id = await makeItem("Start");
    const other = await makeItem("Other");
    const key = crypto.randomUUID();
    await request(`/api/items/${id}`, { method: "PATCH", cookie: alex, headers: keyed(key), json: { title: "A" } });
    await kept();
    const reused = await request(`/api/items/${other}`, {
      method: "PATCH",
      cookie: alex,
      headers: keyed(key),
      json: { title: "B" },
    });
    expect(reused.status).toBe(422);
    expect(await titleOf(other)).toBe("Other");
    const bad = await request(`/api/items/${id}`, {
      method: "PATCH",
      cookie: alex,
      headers: keyed("no spaces allowed"),
      json: { title: "C" },
    });
    expect(bad.status).toBe(400);
  });

  it("refuses the same key with another body instead of answering with the first", async () => {
    const id = await makeItem("Start");
    const key = crypto.randomUUID();
    await request(`/api/items/${id}`, { method: "PATCH", cookie: alex, headers: keyed(key), json: { title: "A" } });
    await kept();
    const other = await request(`/api/items/${id}`, {
      method: "PATCH",
      cookie: alex,
      headers: keyed(key),
      json: { title: "B" },
    });
    expect(other.status).toBe(422);
    expect(await titleOf(id)).toBe("A");
  });

  it("leaves a body that isn't JSON unread for its route (a raw image to capture, with no Content-Type)", async () => {
    // A JPEG's start with its size (1600 × 1200): read as text, its 0xff bytes would come out mangled.
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x04, 0xb0, 0x06, 0x40, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1,
    ]);
    const made = await request("/api/capture", {
      method: "POST",
      cookie: alex,
      headers: { ...keyed(crypto.randomUUID()), Accept: "application/json" },
      body: jpeg,
    });
    expect(made.status).toBe(201);
    const { id } = await made.json<{ id: string }>();
    const { item } = await (await request(`/api/items/${id}`, { cookie: alex })).json<ItemResponse>();
    expect(item.photos[0]).toMatchObject({ width: 1600, height: 1200 });
  });

  it("never keeps an answer that holds a secret shown once (an agent's token)", async () => {
    const key = crypto.randomUUID();
    const made = await request("/api/agents", {
      method: "POST",
      cookie: alex,
      headers: keyed(key),
      json: { name: "Helper", scopes: ["read"] },
    });
    expect(made.status).toBeLessThan(300);
    const kept = await env.DB.prepare("SELECT count(*) AS n FROM idempotent_requests").first<{ n: number }>();
    expect(kept?.n).toBe(0);
  });

  it("refuses the same key on another query", async () => {
    const id = await makeItem("Start");
    const key = crypto.randomUUID();
    const first = await request(`/api/items/${id}?a=1`, {
      method: "PATCH",
      cookie: alex,
      headers: keyed(key),
      json: { title: "A" },
    });
    expect(first.status).toBe(200);
    await kept();
    const other = await request(`/api/items/${id}?a=2`, {
      method: "PATCH",
      cookie: alex,
      headers: keyed(key),
      json: { title: "A" },
    });
    expect(other.status).toBe(422);
  });

  it("refuses the same key on an upload with other bytes, and answers it again for the same bytes", async () => {
    const send = (body: string) => {
      const form = new FormData();
      form.set("text", body);
      return request("/api/capture", {
        method: "POST",
        cookie: alex,
        headers: { ...keyed(key), Accept: "application/json" },
        body: form,
      });
    };
    const key = crypto.randomUUID();
    const first = await send("first idea");
    expect(first.status).toBe(201);
    const { id } = await first.json<{ id: string }>();
    await kept();
    // The same form built again has another boundary: it is the same request all the same, answered from memory.
    const again = await send("first idea");
    expect(again.status).toBe(201);
    expect(again.headers.get("Idempotent-Replayed")).toBe("true");
    expect((await again.json<{ id: string }>()).id).toBe(id);
    expect((await send("another idea entirely")).status).toBe(422);
  });

  it("gives the write its own answer when the bookkeeping can't be written or read", async () => {
    const id = await makeItem("Start");
    await env.DB.exec("ALTER TABLE idempotent_requests RENAME TO idempotent_requests_away");
    try {
      const answer = await request(`/api/items/${id}`, {
        method: "PATCH",
        cookie: alex,
        headers: keyed(crypto.randomUUID()),
        json: { title: "Landed" },
      });
      expect(answer.status).toBe(200);
      expect(await titleOf(id)).toBe("Landed");
    } finally {
      await env.DB.exec("ALTER TABLE idempotent_requests_away RENAME TO idempotent_requests");
    }
  });

  it("answers a photo upload sent again with a new form the same way", async () => {
    const id = await makeItem("Photos");
    const photoId = crypto.randomUUID();
    const key = crypto.randomUUID();
    const upload = () => {
      const form = new FormData();
      form.set("width", "2048");
      form.set("height", "1536");
      form.set("color", "#A08060");
      form.set("large", new File([new Uint8Array([1, 2, 3, 4])], "large", { type: "image/webp" }));
      form.set("thumb", new File([new Uint8Array([5, 6])], "thumb", { type: "image/webp" }));
      return request(`/api/items/${id}/photos/${photoId}`, {
        method: "PUT",
        body: form,
        cookie: alex,
        headers: keyed(key),
      });
    };
    expect((await upload()).status).toBeLessThan(300);
    await kept();
    // The other person deletes it before the retry: the retry is answered from memory and doesn't bring it back.
    expect((await request(`/api/photos/${photoId}`, { method: "DELETE", cookie: sam })).status).toBe(204);
    const again = await upload();
    expect(again.headers.get("Idempotent-Replayed")).toBe("true");
    const { item } = await (await request(`/api/items/${id}`, { cookie: alex })).json<ItemResponse>();
    expect(item.photos).toHaveLength(0);
  });

  it("forgets answers after two days", async () => {
    const id = await makeItem("Start");
    const key = crypto.randomUUID();
    await request(`/api/items/${id}`, { method: "PATCH", cookie: alex, headers: keyed(key), json: { title: "A" } });
    await pruneIdempotent(getDb(env.DB), Date.now() + 3 * 24 * 60 * 60 * 1000);
    await request(`/api/items/${id}`, { method: "PATCH", cookie: sam, json: { title: "S" } });
    const again = await request(`/api/items/${id}`, {
      method: "PATCH",
      cookie: alex,
      headers: keyed(key),
      json: { title: "A" },
    });
    expect(again.headers.get("Idempotent-Replayed")).toBeNull();
    expect(await titleOf(id)).toBe("A");
  });
});

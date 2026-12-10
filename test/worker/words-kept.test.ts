import { beforeEach, describe, expect, it } from "vitest";
import type { AttemptResponse, FinishAttemptResponse, ItemResponse } from "../../src/shared/api.ts";
import { MAX_KEPT_NOTE, MAX_NOTE, MAX_TITLE } from "../../src/shared/item-words.ts";
import { addUser, request, resetDb, signIn } from "./helpers.ts";

/**
 * A capture is never refused for what was typed in it (docs/save-layer.md): the outbox can't put a refused capture
 * back, so the server keeps what it can.
 */
let cookie: string;

beforeEach(async () => {
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  cookie = await signIn("alex", "correct horse");
});

const uuid = () => crypto.randomUUID();
const post = (json: Record<string, unknown>) =>
  request("/api/items", { method: "POST", cookie, json: { id: uuid(), ...json } });
const patch = (id: string, json: Record<string, unknown>) =>
  request(`/api/items/${id}`, { method: "PATCH", cookie, json });
/** An article's worth of words: sentences, so a cut would show. */
const article = (length: number) =>
  "The bracket held three kilos before it cracked. ".repeat(length / 48 + 1).slice(0, length);

describe("a capture's words", () => {
  it("keeps a note longer than the field's limit whole", async () => {
    const note = article(25_000);
    const response = await post({ note });
    expect(response.status).toBe(201);
    const { item } = await response.json<ItemResponse>();
    expect(item.note).toBe(note);
  });

  it("cuts a long title at a word and starts the note with the rest", async () => {
    const title = `${"Spool holder ".repeat(20)}for the shelf above the printer`;
    const response = await post({ title, note: "Measure the shelf first." });
    expect(response.status).toBe(201);
    const { item } = await response.json<ItemResponse>();
    expect(item.title?.length).toBeLessThanOrEqual(MAX_TITLE);
    expect(item.title?.endsWith("Spool holder")).toBe(true);
    // Every word is still there, in order: the title, then the rest of it, then the note.
    expect(`${item.title} ${item.note}`.replace(/\s+/g, " ")).toBe(
      `${title} Measure the shelf first.`.replace(/\s+/g, " "),
    );
  });

  it("cuts a title with no space at the limit, the rest going to an empty note", async () => {
    const { item } = await (await post({ title: "x".repeat(250) })).json<ItemResponse>();
    expect(item.title).toBe("x".repeat(MAX_TITLE));
    expect(item.note).toBe("x".repeat(50));
  });

  it("cuts only a runaway note, past what any capture holds", async () => {
    const { item } = await (await post({ note: "y".repeat(MAX_KEPT_NOTE + 10) })).json<ItemResponse>();
    expect(item.note).toHaveLength(MAX_KEPT_NOTE);
  });

  it("takes more than 100 photos to come as 100", async () => {
    expect((await post({ photos: 150 })).status).toBe(201);
  });

  it("makes a build of a twist that is gone without the link, and keeps the link to one in Deleted", async () => {
    const gone = await (await post({ stage: "building", twistId: uuid() })).json<ItemResponse>();
    expect(gone.item.twistId).toBeNull();
    const twistId = uuid();
    expect(
      (await request("/api/twists", { method: "POST", cookie, json: { id: twistId, name: "42 mm bin" } })).status,
    ).toBe(201);
    expect((await request(`/api/twists/${twistId}`, { method: "DELETE", cookie })).ok).toBe(true);
    const kept = await (await post({ stage: "building", twistId })).json<ItemResponse>();
    expect(kept.item.twistId).toBe(twistId);
  });
});

describe("a change of note", () => {
  it("may be up to the field's limit, and a kept longer note may shrink but not grow", async () => {
    const { item: short } = await (await post({ note: "short" })).json<ItemResponse>();
    expect((await patch(short.id, { note: "z".repeat(MAX_NOTE) })).status).toBe(200);
    const over = await patch(short.id, { note: "z".repeat(MAX_NOTE + 1) });
    expect(over.status).toBe(400);
    expect((await over.json<{ error: { code: string } }>()).error.code).toBe("too_long");

    const note = article(25_000);
    const { item: long } = await (await post({ note })).json<ItemResponse>();
    const shorter = await patch(long.id, { note: note.slice(0, -10) });
    expect(shorter.status).toBe(200);
    expect((await shorter.json<ItemResponse>()).item.note).toBe(note.slice(0, -10));
    expect((await patch(long.id, { note: `${note}!` })).status).toBe(400);
  });
});

describe("a print's words", () => {
  it("keeps a long note on a new attempt and on a finish, and lets a change shrink it", async () => {
    const { item: build } = await (await post({ stage: "building" })).json<ItemResponse>();
    const note = article(25_000);
    const logged = await request(`/api/items/${build.id}/attempts`, {
      method: "POST",
      cookie,
      json: { id: uuid(), note, successNotes: Array.from({ length: 45 }, (_, i) => `tag-${i}`) },
    });
    expect(logged.status).toBe(201);
    const { attempt } = await logged.json<AttemptResponse>();
    expect(attempt.note).toBe(note);
    // More tags than an attempt keeps: the first 40, not a refusal.
    expect(attempt.successNotes).toHaveLength(40);

    const finished = await request(`/api/attempts/${attempt.id}/finish`, {
      method: "POST",
      cookie,
      json: { outcome: "success", note: "Came off the plate clean." },
    });
    expect(finished.status).toBe(200);
    const after = (await finished.json<FinishAttemptResponse>()).attempt.note;
    expect(after).toContain(note);
    expect(after).toContain("Came off the plate clean.");

    const change = (json: Record<string, unknown>) =>
      request(`/api/attempts/${attempt.id}`, { method: "PATCH", cookie, json });
    expect((await change({ note: note.slice(0, 1000) })).status).toBe(200);
    expect((await change({ note: "w".repeat(MAX_NOTE + 1) })).status).toBe(400);
  });
});

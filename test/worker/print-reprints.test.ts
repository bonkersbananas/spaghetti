/**
 * Identical reprints in a notebook with other things in it (decision 0108): the bridge files the print, through the API,
 * among builds whose files take about as long.
 */
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { NewTokenResponse } from "../../src/shared/agents.ts";
import type { AttemptResponse, ItemResponse } from "../../src/shared/api.ts";
import { THINGS } from "../helpers/notebook.ts";
import { addUser, request, resetDb, signIn } from "./helpers.ts";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const GECKO = "Pocket_Gecko_Buddy";
const SLIDE_BOX = "Tuck-away slide box";

let cookie: string;
let token: string;
const uuid = () => crypto.randomUUID();
const asBridge = (path: string, method: string, json: unknown) =>
  request(path, { method, json, headers: { Authorization: `Bearer ${token}`, Origin: "http://printer.test" } });

/** A build of a person's, started days ago, with the files it keeps and the minutes each takes. */
async function build(title: string, files: ReadonlyArray<readonly [string, number]> = []) {
  const id = uuid();
  const made = await request("/api/items", { method: "POST", cookie, json: { id, title, stage: "building" } });
  expect(made.status).toBe(201);
  const then = Date.now() - 4 * DAY;
  await env.DB.batch([
    env.DB.prepare("UPDATE items SET started_at = ?, created_at = ? WHERE id = ?").bind(then, then, id),
  ]);
  for (const [name, estimatedMinutes] of files) {
    const body = new FormData();
    body.set("name", name);
    body.set("size", "4");
    body.set("plate", "1");
    body.set("plateCount", "1");
    body.set("prefill", JSON.stringify({ estimatedMinutes, weightGrams: 1 }));
    body.set("file", new File([new Uint8Array([0x50, 0x4b, 3, 4])], name));
    const kept = await request(`/api/items/${id}/files/${uuid()}`, { method: "PUT", body, cookie });
    expect(kept.status).toBe(201);
  }
  await env.DB.prepare("UPDATE item_files SET created_at = ? WHERE item_id = ?").bind(then, id).run();
  return id;
}

/** What the bridge does for a print: a build named after it, then the attempt in that build. */
async function bridgePrints(name: string, estimateMinutes: number) {
  const ownId = uuid();
  const made = await asBridge("/api/items", "POST", { id: ownId, title: name, stage: "building" });
  expect(made.status).toBe(201);
  const attemptId = uuid();
  const response = await asBridge(`/api/items/${ownId}/attempts`, "POST", {
    id: attemptId,
    printedAt: Date.now(),
    print: { name, estimateMinutes },
  });
  expect(response.status).toBe(201);
  return { ownId, attemptId, attempt: (await response.json<AttemptResponse>()).attempt };
}

const printedAgo = (attemptId: string, ago: number) =>
  env.DB.prepare("UPDATE attempts SET printed_at = ? WHERE id = ?")
    .bind(Date.now() - ago, attemptId)
    .run();

/** The state a missed join leaves: a print of the name in a printer's build of its own, asking, that long ago. */
async function askingBuild(name: string, ago: number) {
  // Another name while it is filed, so it joins nothing; then the name it is to have.
  const print = await bridgePrints(`Qx${uuid().slice(0, 8)}`, 400);
  expect(print.attempt.itemId).toBe(print.ownId);
  await env.DB.batch([
    env.DB.prepare("UPDATE items SET title = ? WHERE id = ?").bind(name, print.ownId),
    env.DB.prepare("UPDATE print_jobs SET name = ?, own_title = ? WHERE attempt_id = ?").bind(
      name,
      name,
      print.attemptId,
    ),
  ]);
  await printedAgo(print.attemptId, ago);
  return print;
}

beforeEach(async () => {
  await resetDb();
  await addUser("carl", "correct horse", "Carl Oscar", "sea");
  cookie = await signIn("carl", "correct horse");
  const made = await request("/api/agents", {
    method: "POST",
    json: { name: "Printer bridge", scopes: ["read", "attempts", "printer"] },
    cookie,
  });
  token = (await made.json<NewTokenResponse>()).token;
  const told = await asBridge("/api/printer/bridge", "PUT", { printerState: "idle", progress: null });
  expect(told.status).toBe(200);
  for (const thing of THINGS) await build(thing.title, thing.files);
});

describe("an identical reprint in a notebook with other builds in it (decision 0108)", () => {
  it("one gecko twice is one build that asks once", async () => {
    const first = await bridgePrints(GECKO, 54);
    expect(first.attempt.print).toMatchObject({ placed: "new", asking: true });
    const second = await bridgePrints(GECKO, 54);
    expect(second.attempt.itemId).toBe(first.ownId);
    expect(second.attempt.print).toMatchObject({ placed: "matched", asking: false });
  });

  it("one slide box three times, each plate with its own time, is one build that asks once", async () => {
    const first = await bridgePrints(SLIDE_BOX, 21);
    const second = await bridgePrints(SLIDE_BOX, 21);
    const third = await bridgePrints(SLIDE_BOX, 35);
    expect([second.attempt.itemId, third.attempt.itemId]).toEqual([first.ownId, first.ownId]);
    const { item } = await (await request(`/api/items/${first.ownId}`, { cookie })).json<ItemResponse>();
    expect(item.attempts?.filter((one) => one.print?.asking).map((one) => one.id)).toEqual([first.attemptId]);
  });

  it("joins the oldest of several builds that ask for the name already, and leaves the others as they are", async () => {
    const newer = await askingBuild(SLIDE_BOX, 2 * HOUR);
    const oldest = await askingBuild(SLIDE_BOX, 20 * HOUR);
    const newest = await askingBuild(SLIDE_BOX, HOUR);
    const next = await bridgePrints(SLIDE_BOX, 35);
    expect(next.attempt.itemId).toBe(oldest.ownId);
    for (const other of [newer, newest]) {
      const { item } = await (await request(`/api/items/${other.ownId}`, { cookie })).json<ItemResponse>();
      expect(item.id).toBe(other.ownId);
      expect(item.attempts).toHaveLength(1);
      expect(item.attempts?.[0]?.print?.asking).toBe(true);
    }
  });

  it("still asks when a person's build has a file of the name, or the name for its title", async () => {
    await askingBuild(GECKO, HOUR);
    await askingBuild(GECKO, 2 * HOUR);
    await build("Zoo", [[`${GECKO}.3mf`, 300]]);
    const gecko = await bridgePrints(GECKO, 54);
    expect(gecko.attempt.itemId).toBe(gecko.ownId);
    expect(gecko.attempt.print).toMatchObject({ placed: "new", asking: true });

    await askingBuild(SLIDE_BOX, HOUR);
    await build("Tuck-away slide box");
    const box = await bridgePrints(SLIDE_BOX, 21);
    expect(box.attempt.itemId).toBe(box.ownId);
    expect(box.attempt.print).toMatchObject({ placed: "new", asking: true });
  });

  it("still asks more than 7 days after", async () => {
    await askingBuild(GECKO, 8 * DAY);
    const later = await bridgePrints(GECKO, 54);
    expect(later.attempt.itemId).toBe(later.ownId);
    expect(later.attempt.print).toMatchObject({ placed: "new", asking: true });
  });
});

import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ItemResponse } from "../../src/shared/api.ts";
import { backfillModelTimes, MAX_TRIES, RETRY_AFTER_MS } from "../../src/worker/model-time.ts";
import { addUser, request, resetDb, signIn } from "./helpers.ts";

const link = (id: number) => `https://makerworld.com/en/models/${id}-thing`;
const api = (id: number) => `https://makerworld.com/api/v1/design-service/design/${id}`;

type Answer = { status?: number; json?: unknown };
const design = (id: number, instances: unknown[]) => ({ id, title: `Thing ${id}`, instances });

/** MakerWorld as the Worker meets it: its design API answers per model number; DNS says public. */
function stubMakerWorld(answers: Record<number, Answer>) {
  const asked: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "cloudflare-dns.com") {
      return Response.json({
        Status: 0,
        Answer: url.searchParams.get("type") === "A" ? [{ type: 1, data: "93.184.216.34" }] : [],
      });
    }
    asked.push(url.href);
    const id = Number(/(?:design|models)\/(\d+)/.exec(url.pathname)?.[1]);
    const answer = answers[id];
    if (!answer) return new Response("nope", { status: 404 });
    // Its page is never the one that answers here: only the design API gives JSON.
    if (url.pathname.startsWith("/en/")) return new Response("down", { status: answer.status ?? 404 });
    return Response.json(answer.json ?? {}, { status: answer.status ?? 200 });
  });
  return asked;
}

let cookie: string;
beforeEach(async () => {
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  cookie = await signIn("alex", "correct horse");
});
afterEach(() => vi.restoreAllMocks());

async function addIdea(note: string, extra: Record<string, unknown> = {}) {
  const id = crypto.randomUUID();
  await request("/api/items", { cookie, method: "POST", json: { id, note, ...extra } });
  return id;
}
const rows = async () =>
  (
    await env.DB.prepare("SELECT item_id, minutes, differs, reason, tries FROM model_times ORDER BY item_id").all<{
      item_id: string;
      minutes: number | null;
      differs: number;
      reason: string | null;
      tries: number;
    }>()
  ).results;
const reasonOf = async (id: string) => (await rows()).find((row) => row.item_id === id)?.reason;
const getItem = async (id: string) => (await (await request(`/api/items/${id}`, { cookie })).json<ItemResponse>()).item;

describe("the backfill of MakerWorld print times", () => {
  it("keeps the prediction of a linked model, and the idea says so", async () => {
    stubMakerWorld({ 1: { json: design(1, [{ prediction: 12600 }]) } });
    const id = await addIdea(link(1));
    expect(await backfillModelTimes(env)).toBe(1);
    expect(await rows()).toMatchObject([{ item_id: id, minutes: 210, differs: 0, reason: null }]);
    expect((await getItem(id)).modelTime).toEqual({ minutes: 210, from: false });
  });

  it("keeps 'from' when profiles differ and prefers the X2D's", async () => {
    stubMakerWorld({
      2: { json: design(2, [{ prediction: 6000 }, { prediction: 18000 }]) },
      3: {
        json: design(3, [
          { prediction: 600 },
          { prediction: 18000, extention: { modelInfo: { compatibility: { devProductName: "Bambu Lab X2D" } } } },
        ]),
      },
    });
    const a = await addIdea(link(2));
    const b = await addIdea(link(3));
    await backfillModelTimes(env);
    expect((await getItem(a)).modelTime).toEqual({ minutes: 100, from: true });
    expect((await getItem(b)).modelTime).toEqual({ minutes: 300, from: false });
  });

  it("visits a few ideas per run, oldest first, and leaves the rest for the next", async () => {
    const answers: Record<number, Answer> = {};
    for (let n = 10; n < 15; n++) answers[n] = { json: design(n, [{ prediction: 3600 }]) };
    const asked = stubMakerWorld(answers);
    for (let n = 10; n < 15; n++) await addIdea(link(n));
    expect(await backfillModelTimes(env, 3)).toBe(3);
    expect(await rows()).toHaveLength(3);
    expect(await backfillModelTimes(env, 3)).toBe(2);
    expect(await rows()).toHaveLength(5);
    expect(await backfillModelTimes(env, 3)).toBe(0);
    expect(asked).toHaveLength(5);
  });

  it("records why an idea got nothing", async () => {
    stubMakerWorld({
      20: { json: design(20, [{ title: "no time" }]) },
      21: { status: 404, json: {} },
      22: { status: 500, json: {} },
    });
    const none = await addIdea(link(20));
    const gone = await addIdea(link(21));
    const down = await addIdea(link(22));
    await backfillModelTimes(env, 10);
    expect(await reasonOf(none)).toBe("no_prediction");
    expect(await reasonOf(gone)).toBe("not_found");
    expect(await reasonOf(down)).toBe("http_500");
    expect((await getItem(none)).modelTime).toBeNull();
  });

  it("finds the link below the note a draft wrote above it", async () => {
    stubMakerWorld({ 31: { json: design(31, [{ prediction: 5400 }]) } });
    const id = await addIdea(`A tidy box.\n\n${link(31)}`);
    await backfillModelTimes(env);
    expect((await getItem(id)).modelTime).toEqual({ minutes: 90, from: false });
  });

  it("skips what isn't a MakerWorld idea: other sites, makerworld in words, builds, deleted ideas", async () => {
    const asked = stubMakerWorld({ 30: { json: design(30, [{ prediction: 600 }]) } });
    await addIdea("https://www.printables.com/model/123-thing");
    await addIdea("no link at all, just makerworld.com in words");
    const gone = await addIdea(link(30));
    await request(`/api/items/${gone}`, { cookie, method: "DELETE" });
    expect(await backfillModelTimes(env)).toBe(0);
    expect(asked).toEqual([]);
  });

  it("retries a failure that may pass after a day, three times at most, and never a settled one", async () => {
    stubMakerWorld({ 40: { status: 500, json: {} }, 41: { json: design(41, []) } });
    const flaky = await addIdea(link(40));
    const settled = await addIdea(link(41));
    const start = new Date("2026-12-20T10:00:00Z");
    expect(await backfillModelTimes(env, 10, start)).toBe(2);
    expect(await backfillModelTimes(env, 10, new Date(start.getTime() + 60_000))).toBe(0);
    const day = RETRY_AFTER_MS;
    expect(await backfillModelTimes(env, 10, new Date(start.getTime() + day))).toBe(1);
    expect(await backfillModelTimes(env, 10, new Date(start.getTime() + 2 * day))).toBe(1);
    expect((await rows()).find((row) => row.item_id === flaky)?.tries).toBe(MAX_TRIES);
    expect(await backfillModelTimes(env, 10, new Date(start.getTime() + 3 * day))).toBe(0);
    expect(await reasonOf(settled)).toBe("no_prediction");
  });

  it("reads again when the idea's link changes, and shows nothing for the old link meanwhile", async () => {
    stubMakerWorld({
      50: { json: design(50, [{ prediction: 3600 }]) },
      51: { json: design(51, [{ prediction: 7200 }]) },
    });
    const id = await addIdea(link(50));
    await backfillModelTimes(env);
    expect((await getItem(id)).modelTime).toEqual({ minutes: 60, from: false });
    await request(`/api/items/${id}`, { cookie, method: "PATCH", json: { note: link(51) } });
    expect((await getItem(id)).modelTime).toBeNull();
    await backfillModelTimes(env);
    expect((await getItem(id)).modelTime).toEqual({ minutes: 120, from: false });
  });
});

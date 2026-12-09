import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { AttemptResponse, Item, ItemResponse, SearchResponse } from "../../src/shared/api.ts";
import { addUser, request, resetDb, signIn } from "./helpers.ts";

/** Questions as the two of them type them (audit table in the pull request). */
let cookie: string;
let samCookie: string;

beforeEach(async () => {
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  await addUser("sam", "battery staple", "Sam Okafor", "sea");
  cookie = await signIn("alex", "correct horse");
  samCookie = await signIn("sam", "battery staple");
});

const DAY = 86_400_000;

async function createItem(body: Record<string, unknown> = {}, as = cookie): Promise<Item> {
  const response = await request("/api/items", {
    method: "POST",
    cookie: as,
    json: { id: crypto.randomUUID(), ...body },
  });
  expect(response.status).toBe(201);
  return (await response.json<ItemResponse>()).item;
}

async function logAttempt(itemId: string, body: Record<string, unknown> = {}, as = cookie) {
  const response = await request(`/api/items/${itemId}/attempts`, {
    method: "POST",
    cookie: as,
    json: { id: crypto.randomUUID(), settings: {}, ...body },
  });
  expect(response.status).toBe(201);
  return (await response.json<AttemptResponse>()).attempt;
}

async function search(q: string, extra: Record<string, string> = {}, as = cookie): Promise<SearchResponse> {
  const response = await request(`/api/search?${new URLSearchParams({ q, ...extra })}`, { cookie: as });
  expect(response.status).toBe(200);
  return response.json<SearchResponse>();
}

const ids = (hits: Array<{ attempt: { id: string } }>) => hits.map((hit) => hit.attempt.id);
const petg = (more: Record<string, unknown> = {}) => ({
  filaments: [{ type: "PETG", brand: "Bambu", colorName: "Blue" }],
  bedType: "Textured PEI Plate",
  ...more,
});

describe("settings as words", () => {
  it("finds temperatures, nozzle and layer height, and puts what worked first", async () => {
    const box = await createItem({ title: "Filament box", stage: "building" });
    const failed = await logAttempt(box.id, {
      outcome: "failed",
      failureTags: ["warping"],
      settings: petg({ bedTemperature: 70, nozzleTemperature: 250, nozzleDiameter: 0.4, layerHeight: 0.2 }),
    });
    const worked = await logAttempt(box.id, {
      outcome: "success",
      settings: petg({ bedTemperature: 75, nozzleTemperature: 250, nozzleDiameter: 0.4, layerHeight: 0.2 }),
    });
    const hot = await search("PETG bed temp");
    // Both used PETG and a bed temperature; the one that worked leads.
    expect(ids(hot.attempts)).toEqual([worked.id, failed.id]);
    expect(ids((await search("bed temperature 70")).attempts)).toEqual([failed.id]);
    expect(ids((await search("0.4 nozzle")).attempts).sort()).toEqual([failed.id, worked.id].sort());
    expect(ids((await search("0,4 nozzle")).attempts)).toHaveLength(2);
    expect(ids((await search("nozzle 0.6")).attempts)).toEqual([]);
    expect(ids((await search("layer height 0.2")).attempts)).toHaveLength(2);
    expect(ids((await search("250")).attempts)).toHaveLength(2);
  });

  it("follows an edited setting", async () => {
    const box = await createItem({ title: "Filament box", stage: "building" });
    const attempt = await logAttempt(box.id, { outcome: "success", settings: petg({ bedTemperature: 70 }) });
    expect(ids((await search("bed 70")).attempts)).toEqual([attempt.id]);
    const patch = await request(`/api/attempts/${attempt.id}`, {
      method: "PATCH",
      cookie,
      json: { settingsMerge: { set: { bedTemperature: 80 } } },
    });
    expect(patch.status).toBe(200);
    expect(ids((await search("bed 70")).attempts)).toEqual([]);
    expect(ids((await search("bed 80")).attempts)).toEqual([attempt.id]);
  });
});

describe("questions in words", () => {
  it("ignores filler and prefers what worked: 'what worked for the paddle steamer'", async () => {
    const boat = await createItem({ title: "Paddle steamer", stage: "building" });
    const failed = await logAttempt(boat.id, { outcome: "failed", failureTags: ["warping"], settings: petg() });
    const partly = await logAttempt(boat.id, { outcome: "partial", settings: petg() });
    const found = await search("what worked for the paddle steamer");
    expect(found.builds.map((hit) => hit.item.id)).toEqual([boat.id]);
    // Nothing worked yet, but the question still finds the build's attempts, the better ones first.
    expect(ids(found.attempts)).toEqual([partly.id, failed.id]);
    expect(found.intent).toBe("worked");
    expect(found.terms?.map((term) => term.text)).toEqual(["paddle", "steamer"]);
  });

  it("answers 'what worked' alone with the attempts that worked", async () => {
    const box = await createItem({ title: "Box", stage: "building" });
    await logAttempt(box.id, { outcome: "failed" });
    const worked = await logAttempt(box.id, { outcome: "success" });
    expect(ids((await search("what worked")).attempts)).toEqual([worked.id]);
    expect(ids((await search("vad fungerade")).attempts)).toEqual([worked.id]);
  });

  it("reads time phrases: 'spaghetti last week'", async () => {
    const box = await createItem({ title: "Box", stage: "building" });
    const lastWeek = Date.now() - 7 * DAY;
    const old = await logAttempt(box.id, {
      outcome: "failed",
      failureTags: ["spaghetti"],
      printedAt: Date.now() - 40 * DAY,
    });
    const recent = await logAttempt(box.id, { outcome: "failed", failureTags: ["spaghetti"], printedAt: lastWeek });
    const found = await search("spaghetti last week");
    expect(ids(found.attempts)).toEqual([recent.id]);
    expect(found.when?.label).toBe("last week");
    expect(found.when?.weekMonday).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(ids((await search("spaghetti")).attempts).sort()).toEqual([old.id, recent.id].sort());
    // Time alone lists what was printed in it.
    expect(ids((await search("last week")).attempts)).toEqual([recent.id]);
  });

  it("reads a first name as the person: 'Sam's idea about the coffee clips'", async () => {
    const mine = await createItem({ title: "Coffee clips", note: "For the desk" });
    const sams = await createItem({ title: "Coffee clips, round", note: "Thinner" }, samCookie);
    const found = await search("Sam's idea about the coffee clips");
    expect(found.ideas.map((hit) => hit.item.id)).toEqual([sams.id]);
    // Without a match for the person the name is just a word again.
    const titled = await createItem({ title: "Sam stand" });
    expect(
      (await search("sam stand")).builds.concat((await search("sam stand")).ideas).map((hit) => hit.item.id),
    ).toContain(titled.id);
    expect(mine.id).not.toBe(sams.id);
  });

  it("finds what a person said in a thread by their name", async () => {
    const clips = await createItem({ title: "Coffee clips" });
    const response = await request(`/api/items/${clips.id}/comments`, {
      method: "POST",
      cookie: samCookie,
      json: { id: crypto.randomUUID(), body: "Try 0.6 nozzle for chunkier clips" },
    });
    expect(response.status).toBeLessThan(300);
    const found = await search("what Sam said about chunkier");
    expect(found.ideas[0]?.comment?.authorId).toBeTruthy();
  });
});

describe("words people type", () => {
  it("finds a Swedish word by its English twin and the other way round", async () => {
    const box = await createItem({ title: "Box", stage: "building" });
    const attempt = await logAttempt(box.id, { outcome: "failed", failureTags: ["warping"], settings: petg() });
    expect(ids((await search("skevhet")).attempts)).toEqual([attempt.id]);
    expect(ids((await search("blå petg")).attempts)).toEqual([attempt.id]);
    expect(ids((await search("platta")).attempts)).toEqual([attempt.id]);
  });

  it("mends a typo when nothing matched, and says so", async () => {
    const box = await createItem({ title: "Box", stage: "building" });
    const attempt = await logAttempt(box.id, { outcome: "failed", failureTags: ["warping"], settings: petg() });
    const found = await search("wraping petg");
    expect(ids(found.attempts)).toEqual([attempt.id]);
    expect(found.corrected).toBe("warping petg");
    expect(found.terms?.map((term) => term.text).slice(0, 1)).toEqual(["warping"]);
    // A word that is known, or the start of one, is left alone.
    expect((await search("warpin")).corrected).toBeNull();
    // Too far gone: nothing.
    expect(ids((await search("qzxv")).attempts)).toEqual([]);
  });

  it("finds a word's start while it is being typed", async () => {
    const box = await createItem({ title: "Tugboat hull", stage: "building" });
    expect((await search("tugb")).builds.map((hit) => hit.item.id)).toEqual([box.id]);
    expect((await search("tu")).builds.map((hit) => hit.item.id)).toEqual([box.id]);
  });
});

describe("the failure coach's ideas", () => {
  it("finds the attempt by what was suggested, and forgets a dismissed suggestion", async () => {
    const box = await createItem({ title: "Hook", stage: "building" });
    const attempt = await logAttempt(box.id, { outcome: "failed", note: "Came loose" });
    const suggestions = [
      { id: "a", title: "Dry the filament first", why: "Wet filament strings", settings: {}, note: null },
      { id: "b", title: "Slow the outer wall", why: "Cleaner corners", settings: {}, note: null },
    ];
    await env.DB.prepare("UPDATE coach_runs SET status = 'done', suggestions = ? WHERE attempt_id = ?")
      .bind(JSON.stringify(suggestions), attempt.id)
      .run();
    const found = await search("dry filament");
    expect(ids(found.attempts)).toEqual([attempt.id]);
    expect(found.attempts[0]?.coachIdea).toBe("Dry the filament first");
    await env.DB.prepare("UPDATE coach_runs SET dismissed = ? WHERE attempt_id = ?")
      .bind(JSON.stringify(["a"]), attempt.id)
      .run();
    expect(ids((await search("dry filament")).attempts)).toEqual([]);
    expect(ids((await search("outer wall")).attempts)).toEqual([attempt.id]);
  });
});

describe("spools", () => {
  it("finds a spool by its colour, brand or finish, with the attempts on that filament", async () => {
    const response = await request("/api/spools", {
      method: "POST",
      cookie,
      json: { id: crypto.randomUUID(), material: "PLA", brand: "Polymaker", colorName: "Terracotta", finish: "silk" },
    });
    expect(response.status).toBe(201);
    for (const q of ["terracotta", "silk PLA", "polymaker", "terra"]) {
      expect((await search(q)).spools.map((spool) => spool.colorName)).toEqual(["Terracotta"]);
    }
    expect((await search("blue")).spools).toEqual([]);
  });
});

describe("people by name", () => {
  it("reads a two-word name: 'Carl Oscar's idea about the coffee clips'", async () => {
    await addUser("carl", "tabby cat fish", "Carl Oscar Aaro", "basil");
    const carlCookie = await signIn("carl", "tabby cat fish");
    const mine = await createItem({ title: "Coffee clips", note: "For the desk" });
    const carls = await createItem({ title: "Coffee clips, round", note: "Thinner" }, carlCookie);
    for (const q of ["Carl Oscar's idea about the coffee clips", "carl oscar coffee clips", "Oscar's coffee clips"]) {
      expect(
        (await search(q)).ideas.map((hit) => hit.item.id),
        q,
      ).toEqual([carls.id]);
    }
    expect(mine.id).not.toBe(carls.id);
  });

  it("finds a build called after a person when only the name is typed", async () => {
    const coaster = await createItem({ title: "Sam's coaster", stage: "building" });
    await logAttempt(coaster.id, { outcome: "success" }, samCookie);
    const found = await search("Sam");
    expect(found.builds.map((hit) => hit.item.id)).toEqual([coaster.id]);
    expect((await search("Sam's")).builds.map((hit) => hit.item.id)).toEqual([coaster.id]);
  });
});

describe("the closest results", () => {
  it("come only when asked, when nothing has every word, with the most-matching first", async () => {
    const box = await createItem({ title: "Filament box", stage: "building" });
    const blue = await logAttempt(box.id, { outcome: "failed", note: "Corners lifted", settings: petg() });
    const clean = await logAttempt(box.id, {
      outcome: "success",
      note: "Clean supports",
      settings: { filaments: [{ type: "PLA", brand: "Bambu" }] },
    });
    const strict = await search("petg supports");
    expect(strict.attempts).toEqual([]);
    expect(strict.closest).toBeNull();
    const near = await search("petg supports", { closest: "1" });
    expect(near.closest).toEqual(["petg", "supports"]);
    expect(ids(near.attempts).sort()).toEqual([blue.id, clean.id].sort());
    // Words with a whole match are answered as before.
    expect((await search("clean supports", { closest: "1" })).closest).toBeNull();
  });
});

describe("what fixed it", () => {
  const fixIds = (r: SearchResponse) => (r.fixes ?? []).map((fix) => fix.attempt.id);

  it("answers a problem with the later attempt that went better without it, and what changed", async () => {
    const box = await createItem({ title: "Swatch box", stage: "building" });
    const now = Date.now();
    const peeled = await logAttempt(box.id, {
      outcome: "failed",
      failureTags: ["warping", "bed-adhesion"],
      note: "Corners peeled. PETG wants the textured sheet.",
      settings: petg({ bedType: "Cool Plate", bedTemperature: 70 }),
      printedAt: now - 3 * DAY,
    });
    const curled = await logAttempt(box.id, {
      outcome: "partial",
      failureTags: ["warping"],
      settings: petg({ bedTemperature: 80, brim: true }),
      printedAt: now - 2 * DAY,
    });
    const flat = await logAttempt(box.id, {
      outcome: "success",
      note: "Flat as a board.",
      settings: petg({ bedTemperature: 80, brim: true, filamentDried: true }),
      printedAt: now - DAY,
    });
    const chain = await createItem({ title: "Cable chain", stage: "building" });
    await logAttempt(chain.id, { outcome: "failed", failureTags: ["warping"], settings: petg() });

    const found = await search("warping");
    // One fix for both failures on the box (the partly one still warped); none for the chain, which never got better.
    expect(fixIds(found)).toEqual([flat.id]);
    const [fix] = found.fixes ?? [];
    expect(fix?.after).toMatchObject({ attemptId: curled.id, number: 2, outcome: "partial", tags: ["warping"] });
    expect(fix?.failures).toBe(2);
    expect(fix?.changes).toEqual(["dried the filament"]);
    // The fix needn't match the words itself, and the failures are still answered.
    expect(ids(found.attempts)).not.toContain(flat.id);
    expect(ids(found.attempts)).toEqual(expect.arrayContaining([peeled.id, curled.id]));

    // Swedish and a material beside the problem: the same answer. Bed adhesion was fixed by the partly one.
    expect(fixIds(await search("PETG warping"))).toEqual([flat.id]);
    expect(fixIds(await search("skevhet"))).toEqual([flat.id]);
    expect(fixIds(await search("bed adhesion"))).toEqual([curled.id]);
  });

  it("follows the Warping chip without words, and stays out while an outcome is picked", async () => {
    const box = await createItem({ title: "Swatch box", stage: "building" });
    await logAttempt(box.id, {
      outcome: "failed",
      failureTags: ["warping"],
      settings: petg(),
      printedAt: Date.now() - DAY,
    });
    const flat = await logAttempt(box.id, { outcome: "success", settings: petg() });
    expect(fixIds(await search("", { tag: "warping" }))).toEqual([flat.id]);
    expect(fixIds(await search("warping", { outcome: "failures" }))).toEqual([]);
  });

  it("stays out when the words don't name a problem", async () => {
    const box = await createItem({ title: "Swatch box", stage: "building" });
    await logAttempt(box.id, {
      outcome: "failed",
      failureTags: ["warping"],
      settings: petg(),
      printedAt: Date.now() - DAY,
    });
    await logAttempt(box.id, { outcome: "success", settings: petg() });
    expect((await search("swatch")).fixes).toEqual([]);
    expect((await search("petg")).fixes).toEqual([]);
  });

  it("comes with the closest results too", async () => {
    const box = await createItem({ title: "Swatch box", stage: "building" });
    await logAttempt(box.id, {
      outcome: "failed",
      failureTags: ["warping"],
      settings: petg(),
      printedAt: Date.now() - DAY,
    });
    const flat = await logAttempt(box.id, { outcome: "success", settings: petg() });
    const near = await search("warping tugboat", { closest: "1" });
    expect(near.closest).toEqual(["warping", "tugboat"]);
    expect(fixIds(near)).toEqual([flat.id]);
  });
});

describe("a for line is not a name", () => {
  it("still drops 'the' from a question when an idea is for 'the kitchen'", async () => {
    const hook = await createItem({ title: "Towel hook", stage: "building" });
    await logAttempt(hook.id, { outcome: "failed", note: "Snapped at the base" });
    await createItem({ title: "Spice rack", forWhom: "the kitchen" });
    const found = await search("what went wrong with the hook");
    const words = (found.terms ?? []).map((term) => term.text);
    expect(words).toContain("hook");
    expect(words).not.toContain("the");
    expect(found.builds.map((hit) => hit.item.id)).toContain(hook.id);
  });
});

describe("Swedish forms", () => {
  it("finds the hook by 'kroken' and 'krokar', and the screws by 'skruvar'", async () => {
    const hook = await createItem({ title: "Towel hook", stage: "building" });
    const screws = await createItem({ title: "Screw box", stage: "building" });
    for (const word of ["kroken", "krokar", "krokarna"]) {
      expect((await search(word)).builds.map((hit) => hit.item.id)).toContain(hook.id);
    }
    expect((await search("skruvar")).builds.map((hit) => hit.item.id)).toContain(screws.id);
    expect((await search("kroppen")).builds).toHaveLength(0);
  });

  it("does not read a short stem or a look-alike as a Swedish word", async () => {
    const pink = await createItem({ title: "Pink gift box", stage: "building" });
    await logAttempt(pink.id, { outcome: "success", settings: { filaments: [{ type: "PLA", colorName: "Pink" }] } });
    const plate = await createItem({ title: "Build plate cover", stage: "building" });
    const purple = await createItem({ title: "Purple lamp", stage: "building" });
    await logAttempt(purple.id, {
      outcome: "success",
      settings: { filaments: [{ type: "PLA", colorName: "Purple" }] },
    });
    const lid = await createItem({ title: "Lid for the tub", stage: "building" });
    const found = async (word: string) =>
      [...(await search(word)).builds, ...(await search(word)).attempts.map((hit) => ({ item: hit.item }))].map(
        (hit) => hit.item.id,
      );
    for (const word of ["ros", "rost", "rosen", "rosor"]) expect(await found(word), word).not.toContain(pink.id);
    for (const word of ["lad", "laden"]) expect(await found(word), word).toHaveLength(0);
    for (const word of ["lil", "lilt"]) expect(await found(word), word).not.toContain(purple.id);
    expect(await found("platter")).not.toContain(plate.id);
    // What the list does know still works: plattan is the plate, locket the lid.
    expect(await found("plattan")).toContain(plate.id);
    expect(await found("locket")).toContain(lid.id);
  });

  it("finds a note written in Swedish from the English word", async () => {
    const holder = await createItem({ title: "Spool holder", stage: "building" });
    await logAttempt(holder.id, { outcome: "success", note: "Spolarna sitter fast nu" });
    const printer = await createItem({ title: "Printer shelf", stage: "building" });
    await logAttempt(printer.id, { outcome: "partial", note: "Hyllan vid skrivarna wobblar" });
    expect((await search("spool")).attempts.map((hit) => hit.item.id)).toContain(holder.id);
    expect((await search("printer")).attempts.map((hit) => hit.item.id)).toContain(printer.id);
  });
});

describe("did anything go wrong", () => {
  it("says whether any failure has the words, whatever the listed attempts are", async () => {
    const gate = await createItem({ title: "Gate hinge", stage: "building" });
    // More successes than the answer lists, so the one failure is not among them.
    for (let n = 0; n < 40; n++) await logAttempt(gate.id, { outcome: "success", note: "hinge swings" });
    expect((await search("what went wrong with the hinge")).failureFound).toBe(false);
    await logAttempt(gate.id, { outcome: "failed", note: "hinge snapped", failureTags: ["warping"] });
    const asked = await search("what went wrong with the hinge");
    expect(asked.failureFound).toBe(true);
    // With an outcome picked, or for any other question, the server doesn't say.
    expect((await search("what went wrong with the hinge", { outcome: "success" })).failureFound).toBeUndefined();
    expect((await search("hinge")).failureFound).toBeUndefined();
  });
});

describe("did it help", () => {
  it("reads 'did the brim help last time?' as the brim, not as the word 'help'", async () => {
    const box = await createItem({ title: "Drawer divider set", stage: "building" });
    const fixed = await logAttempt(box.id, {
      outcome: "success",
      note: "A 5 mm brim fixed the lifting",
      settings: petg({ brim: true }),
    });
    expect(ids((await search("did the brim help last time")).attempts)).toEqual([fixed.id]);
    expect(ids((await search("brim hjälpte")).attempts)).toEqual([fixed.id]);
    // Alone, the word is still searched for as typed.
    const alone = await logAttempt(box.id, { outcome: "success", note: "The fan helped" });
    expect(ids((await search("helped")).attempts)).toEqual([alone.id]);
  });
});

describe("title first", () => {
  it("ranks a build whose title has the word above one that only has it in a note, though the word is rarer there", async () => {
    const stand = await createItem({ title: "Headphone stand", stage: "building" });
    const standTry = await logAttempt(stand.id, {
      outcome: "success",
      note: "A hook, one hook only: the hook held the headphones, hook after hook",
    });
    // Several builds with the word in their titles make it common there, which is what bm25 then holds against it.
    const hallway = await createItem({ title: "Hook for the hallway", stage: "building" });
    const hallwayTry = await logAttempt(hallway.id, {
      outcome: "success",
      note: "Held a coat and a very long story about everything else that this print did and how it went on the bed that day",
    });
    for (const title of [
      "Towel hook",
      "Hook for the bike helmet",
      "Hook for the desiccant bag",
      "Hook two",
      "Hook three",
      "Hook four",
      "Hook five",
    ]) {
      const other = await createItem({ title, stage: "building" });
      await logAttempt(other.id, { outcome: "success", note: "Fine" });
    }
    const found = await search("hook");
    const titled = ids(found.attempts).indexOf(hallwayTry.id);
    const noted = ids(found.attempts).indexOf(standTry.id);
    expect(titled).toBeGreaterThanOrEqual(0);
    expect(titled).toBeLessThan(noted);
    expect(found.builds.at(-1)?.item.id).not.toBe(hallway.id);
    expect(found.builds.map((hit) => hit.item.id)).not.toContain(stand.id);
  });

  it("keeps what the question prefers first: a failed print on a titled build does not lead 'what worked'", async () => {
    const stand = await createItem({ title: "Headphone stand", stage: "building" });
    const worked = await logAttempt(stand.id, { outcome: "success", note: "The hook held" });
    const hook = await createItem({ title: "Hook for the hallway", stage: "building" });
    const failed = await logAttempt(hook.id, { outcome: "failed", note: "Snapped" });
    expect(ids((await search("what worked hook")).attempts)).toEqual([worked.id, failed.id]);
    expect(ids((await search("what failed hook")).attempts)[0]).toBe(failed.id);
  });
});

import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type {
  AttemptResponse,
  FacetsResponse,
  Item,
  ItemResponse,
  SearchResponse,
  WhatWorkedResponse,
} from "../../src/shared/api.ts";
import { addUser, request, resetDb, signIn, uploadPhoto } from "./helpers.ts";

let cookie: string;
let samCookie: string;
let samId: string;

beforeEach(async () => {
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  samId = await addUser("sam", "battery staple", "Sam Okafor", "sea");
  cookie = await signIn("alex", "correct horse");
  samCookie = await signIn("sam", "battery staple");
});

const minutesAgo = (minutes: number) => Date.now() - minutes * 60_000;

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

async function search(params: Record<string, string>, as = cookie): Promise<SearchResponse> {
  const response = await request(`/api/search?${new URLSearchParams(params)}`, { cookie: as });
  expect(response.status).toBe(200);
  return response.json<SearchResponse>();
}

const ids = (hits: Array<{ attempt: { id: string } }>) => hits.map((hit) => hit.attempt.id);
const itemIds = (hits: Array<{ item: { id: string } }>) => hits.map((hit) => hit.item.id);

const petg = { filaments: [{ type: "PETG", brand: "Bambu", colorName: "Blue" }], bedType: "Textured PEI Plate" };
const pla = { filaments: [{ type: "PLA", brand: "Polymaker", colorName: "Terracotta" }], bedType: "Cool Plate" };

describe("signed out", () => {
  it("returns nothing to anyone signed out", async () => {
    const item = await createItem({ title: "Tugboat" });
    await logAttempt(item.id, { outcome: "failed", failureTags: ["warping"], settings: petg });
    for (const path of [
      "/api/search?q=tugboat",
      "/api/facets",
      `/api/what-worked?item=${item.id}&material=PETG`,
      "/api/journal",
      "/api/journal/summary?from=0&to=9999999999999",
    ]) {
      const response = await request(path);
      expect(response.status, path).toBe(401);
      expect(await response.text(), path).not.toContain("Tugboat");
    }
  });
});

describe("search", () => {
  it("hands an idea found by its tag the tags it carries, so the result can say why", async () => {
    const idea = await createItem({ stage: "idea", note: "", tags: ["40C3", "Gifts"] });
    const found = await search({ q: "40c3" });
    expect(found.ideas.map((hit) => hit.item.id)).toEqual([idea.id]);
    expect(found.ideas[0]?.tags).toEqual(["40C3", "Gifts"]);
  });

  it("lists a tag's ideas newest first when the words are exactly that tag, then what else they found", async () => {
    const older = await createItem({
      stage: "idea",
      title: "Badge clip",
      createdAt: minutesAgo(3000),
      tags: ["Maker Faire"],
    });
    const newest = await createItem({
      stage: "idea",
      title: "Booth sign",
      note: "A long note that has much more to say about the booth sign than the others do, so ranking would move it.",
      createdAt: minutesAgo(10),
      tags: ["Maker Faire"],
    });
    const middle = await createItem({
      stage: "idea",
      title: "Lanyard",
      createdAt: minutesAgo(600),
      tags: ["Maker Faire"],
    });
    const mention = await createItem({ stage: "idea", title: "Seen at the maker faire", createdAt: minutesAgo(1) });
    const byTag = (await search({ q: "Maker Faire" })).ideas.map((hit) => hit.item.id);
    expect(byTag).toEqual([newest.id, middle.id, older.id, mention.id]);
    expect((await search({ q: "#maker faire" })).ideas.map((hit) => hit.item.id)).toEqual(byTag);
  });

  it("finds an attempt by a failure tag plus a material", async () => {
    const box = await createItem({ title: "Swatch box", stage: "building" });
    const vase = await createItem({ title: "Vase", stage: "building" });
    const petgWarp = await logAttempt(box.id, { outcome: "failed", failureTags: ["warping"], settings: petg });
    const petgFine = await logAttempt(box.id, { outcome: "success", settings: petg, printedAt: minutesAgo(-0) });
    await logAttempt(vase.id, { outcome: "failed", failureTags: ["warping"], settings: pla });

    const found = await search({ q: "PETG warping" });
    expect(ids(found.attempts)).toEqual([petgWarp.id]);
    expect(ids(found.attempts)).not.toContain(petgFine.id);
    expect(found.attempts[0]).toMatchObject({ number: 1, item: { id: box.id, title: "Swatch box" } });
  });

  it("matches the start of words as you type", async () => {
    const tug = await createItem({ title: "Bath tugboat" });
    const box = await createItem({ title: "Box", stage: "building" });
    const attempt = await logAttempt(box.id, { outcome: "failed", failureTags: ["warping"], settings: petg });

    expect(itemIds((await search({ q: "tug" })).ideas)).toEqual([tug.id]);
    expect(ids((await search({ q: "war" })).attempts)).toEqual([attempt.id]);
    expect(ids((await search({ q: "pet war" })).attempts)).toEqual([attempt.id]);
    // Tag labels count too: "Bed adhesion" is stored as bed-adhesion, "Drying helped" as dried-filament-helped.
    const dried = await logAttempt(box.id, { outcome: "success", successNotes: ["dried-filament-helped"] });
    expect(ids((await search({ q: "drying" })).attempts)).toEqual([dried.id]);
  });

  it("reads PLA as a material, not the start of plate or planter", async () => {
    const planter = await createItem({ title: "Planter", stage: "building" });
    const plaAttempt = await logAttempt(planter.id, { outcome: "success", settings: pla });
    const petgAttempt = await logAttempt(planter.id, { outcome: "success", settings: petg });

    const found = await search({ q: "pla" });
    expect(ids(found.attempts)).toEqual([plaAttempt.id]);
    expect(ids(found.attempts)).not.toContain(petgAttempt.id);
    expect(found.builds).toEqual([]);
    // Typing on finds the planter.
    expect(itemIds((await search({ q: "plan" })).builds)).toEqual([planter.id]);
  });

  it("finds settings, outcomes and notes, and groups ideas, builds and attempts", async () => {
    const idea = await createItem({ note: "A spool holder for the shelf above the printer" });
    const build = await createItem({ title: "Spool holder", stage: "building" });
    const attempt = await logAttempt(build.id, {
      outcome: "failed",
      note: "Arm snapped off",
      settings: { ...petg, supportEnabled: true, supportType: "tree", brim: true },
    });

    const found = await search({ q: "spool" });
    expect(itemIds(found.ideas)).toEqual([idea.id]);
    expect(itemIds(found.builds)).toEqual([build.id]);
    // An attempt carries its build's title.
    expect(ids(found.attempts)).toEqual([attempt.id]);
    expect(found.ideas[0]?.snippet).toContain("\u{E000}spool\u{E001}");

    expect(ids((await search({ q: "tree supports" })).attempts)).toEqual([attempt.id]);
    expect(ids((await search({ q: "spaghetti snapped" })).attempts)).toEqual([attempt.id]);
    expect(ids((await search({ q: "textured" })).attempts)).toEqual([attempt.id]);
    expect(ids((await search({ q: "blue bambu" })).attempts)).toEqual([attempt.id]);
    expect(await search({ q: "nothing like this" })).toMatchObject({
      builds: [],
      ideas: [],
      attempts: [],
      recipes: [],
      twists: [],
      spools: [],
    });
  });

  it("ranks a match in the title above one in a note", async () => {
    const inNote = await createItem({ title: "Desk tidy", note: "Clips, a bin, and a hook for the lamp" });
    const inTitle = await createItem({ title: "Lamp hook", note: "For the reading lamp by the bed" });
    const found = await search({ q: "hook" });
    expect(itemIds(found.ideas)).toEqual([inTitle.id, inNote.id]);
  });

  it("ignores FTS syntax people type", async () => {
    await createItem({ title: "Tugboat" });
    for (const q of ['"tug', "tug*", "NEAR(tug boat)", "tug OR", "-tug", "tug:boat", "^tug", "(", "*"]) {
      const response = await request(`/api/search?q=${encodeURIComponent(q)}`, { cookie });
      expect(response.status, q).toBe(200);
    }
  });

  it("keeps the index up to date after edits and deletes", async () => {
    const build = await createItem({ title: "Tugboat", stage: "building" });
    const attempt = await logAttempt(build.id, { outcome: "partial", note: "Corners curled", settings: petg });

    // A changed note is found by its new words, not its old ones.
    await request(`/api/attempts/${attempt.id}`, {
      method: "PATCH",
      cookie,
      json: { note: "Stern lifted", failureTags: ["layer-shift"], settings: pla },
    });
    expect(ids((await search({ q: "stern" })).attempts)).toEqual([attempt.id]);
    expect(ids((await search({ q: "curled" })).attempts)).toEqual([]);
    expect(ids((await search({ q: "shift pla" })).attempts)).toEqual([attempt.id]);
    expect(ids((await search({ q: "petg" })).attempts)).toEqual([]);

    // Renaming the build renames it in its attempts' rows.
    await request(`/api/items/${build.id}`, { method: "PATCH", cookie, json: { title: "Ferry" } });
    expect(ids((await search({ q: "ferry stern" })).attempts)).toEqual([attempt.id]);
    expect(itemIds((await search({ q: "ferry" })).builds)).toEqual([build.id]);
    expect((await search({ q: "tugboat" })).attempts).toEqual([]);

    // A deleted attempt disappears, and comes back with undo.
    await request(`/api/attempts/${attempt.id}`, { method: "DELETE", cookie });
    expect((await search({ q: "stern" })).attempts).toEqual([]);
    await request(`/api/attempts/${attempt.id}/restore`, { method: "POST", cookie });
    expect(ids((await search({ q: "stern" })).attempts)).toEqual([attempt.id]);

    // So does a deleted build, with its attempts.
    await request(`/api/items/${build.id}`, { method: "DELETE", cookie });
    expect(await search({ q: "ferry" })).toMatchObject({
      builds: [],
      ideas: [],
      attempts: [],
      recipes: [],
      twists: [],
      spools: [],
    });

    // Rows removed for good leave the index too.
    await env.DB.prepare("DELETE FROM items WHERE id = ?").bind(build.id).run();
    const { results } = await env.DB.prepare("SELECT count(*) AS n FROM search").all<{ n: number }>();
    expect(results[0]?.n).toBe(0);
  });

  it("narrows by outcome, material, tag and person", async () => {
    const build = await createItem({ title: "Hook", stage: "building" });
    const failed = await logAttempt(build.id, {
      outcome: "failed",
      failureTags: ["warping"],
      settings: petg,
      printedAt: minutesAgo(30),
    });
    const partial = await logAttempt(
      build.id,
      { outcome: "partial", failureTags: ["stringing"], settings: pla, printedAt: minutesAgo(20) },
      samCookie,
    );
    const worked = await logAttempt(build.id, {
      outcome: "success",
      successNotes: ["great-first-layer"],
      settings: petg,
      printedAt: minutesAgo(10),
    });

    expect(ids((await search({ q: "hook", outcome: "failures" })).attempts).sort()).toEqual(
      [failed.id, partial.id].sort(),
    );
    expect(ids((await search({ q: "hook", outcome: "success" })).attempts)).toEqual([worked.id]);
    expect(ids((await search({ q: "hook", material: "petg" })).attempts).sort()).toEqual([failed.id, worked.id].sort());
    expect(ids((await search({ q: "hook", tag: "stringing" })).attempts)).toEqual([partial.id]);
    expect(ids((await search({ q: "hook", tag: "great-first-layer" })).attempts)).toEqual([worked.id]);
    expect(ids((await search({ q: "hook", person: samId })).attempts)).toEqual([partial.id]);
    // Attempt filters leave ideas and builds out.
    expect((await search({ q: "hook", material: "petg" })).builds).toEqual([]);
    // Filters alone list the newest attempts that pass them.
    expect(ids((await search({ outcome: "failures" })).attempts)).toEqual([partial.id, failed.id]);
    expect(await search({})).toMatchObject({
      builds: [],
      ideas: [],
      attempts: [],
      recipes: [],
      twists: [],
      spools: [],
    });
  });

  it("shows an attempt's own photo, else its build's (the one a worked attempt leads, decision 0088)", async () => {
    const build = await createItem({ title: "Stand", stage: "building" });
    const cover = crypto.randomUUID();
    expect((await uploadPhoto(build.id, cover, cookie)).status).toBe(201);
    const withPhoto = await logAttempt(build.id, { outcome: "success", note: "stand one", printedAt: minutesAgo(5) });
    const own = crypto.randomUUID();
    expect((await uploadPhoto(build.id, own, cookie, { attemptId: withPhoto.id })).status).toBe(201);
    const without = await logAttempt(build.id, { outcome: "failed", note: "stand two" });

    const found = await search({ q: "stand" });
    const photoOf = (id: string) => found.attempts.find((hit) => hit.attempt.id === id)?.photo?.id;
    expect(photoOf(withPhoto.id)).toBe(own);
    expect(photoOf(without.id)).toBe(own);
    expect(found.builds[0]).toMatchObject({ attempts: 2, lastOutcome: "failed", photo: { id: own } });
  });
});

describe("facets", () => {
  it("counts materials and tags in use, most used first", async () => {
    const build = await createItem({ stage: "building" });
    await logAttempt(build.id, { outcome: "failed", failureTags: ["warping", "stringing"], settings: petg });
    // Same material, another spool: still one PETG.
    await logAttempt(build.id, {
      outcome: "failed",
      failureTags: ["warping"],
      settings: { filaments: [{ type: "petg", brand: "Polymaker", colorName: "Teal" }] },
    });
    await logAttempt(build.id, {
      outcome: "success",
      successNotes: ["nice-surface"],
      settings: { filaments: [{ type: " pla " }] },
    });
    const gone = await createItem({ stage: "building" });
    await logAttempt(gone.id, { outcome: "failed", failureTags: ["clog"], settings: { filaments: [{ type: "ABS" }] } });
    await request(`/api/items/${gone.id}`, { method: "DELETE", cookie });

    const response = await request("/api/facets", { cookie });
    const facets = await response.json<FacetsResponse>();
    expect(facets.materials).toEqual([
      { value: "PETG", count: 2 },
      { value: "PLA", count: 1 },
    ]);
    expect(facets.tags[0]).toEqual({ kind: "failure", slug: "warping", count: 2 });
    expect(facets.tags.map((tag) => tag.slug)).toEqual(["warping", "nice-surface", "stringing"]);
  });
});

describe("what worked last time", () => {
  async function whatWorked(itemId: string, materialName?: string) {
    const params = new URLSearchParams({ item: itemId, ...(materialName ? { material: materialName } : {}) });
    const response = await request(`/api/what-worked?${params}`, { cookie });
    expect(response.status).toBe(200);
    return (await response.json<WhatWorkedResponse>()).matches;
  }

  it("offers the latest attempts that worked with the material, the same build first", async () => {
    const hook = await createItem({ title: "Hook", stage: "building" });
    const box = await createItem({ title: "Box", stage: "building" });
    const vase = await createItem({ title: "Vase", stage: "building" });
    const hookWorked = await logAttempt(hook.id, {
      outcome: "success",
      settings: { ...petg, bedTemperature: 70 },
      printedAt: minutesAgo(300),
    });
    await logAttempt(hook.id, { outcome: "failed", settings: petg, printedAt: minutesAgo(200) });
    const boxWorked = await logAttempt(box.id, { outcome: "success", settings: petg, printedAt: minutesAgo(100) });
    await logAttempt(vase.id, { outcome: "success", settings: pla, printedAt: minutesAgo(50) });

    const matches = await whatWorked(hook.id, "petg");
    expect(matches.map((match) => match.attempt.id)).toEqual([hookWorked.id, boxWorked.id]);
    expect(matches[0]).toMatchObject({ sameBuild: true, number: 1, item: { title: "Hook" } });
    expect(matches[0]?.attempt.settings.bedTemperature).toBe(70);
    expect(matches[1]?.sameBuild).toBe(false);

    // Another build: the most recent first.
    expect((await whatWorked(vase.id, "PETG")).map((match) => match.attempt.id)).toEqual([boxWorked.id, hookWorked.id]);
    // No material known yet: only the build's own.
    expect((await whatWorked(hook.id)).map((match) => match.attempt.id)).toEqual([hookWorked.id]);
    // Nothing relevant: nothing offered.
    expect(await whatWorked(box.id, "TPU")).toEqual([]);
    const fresh = await createItem({ stage: "building" });
    expect(await whatWorked(fresh.id)).toEqual([]);
  });
});

describe("search finds what was said in a thread", () => {
  const say = async (itemId: string, body: string, as = cookie, id = crypto.randomUUID()) => {
    const response = await request(`/api/items/${itemId}/comments`, { method: "POST", cookie: as, json: { id, body } });
    expect(response.status).toBe(201);
    return id;
  };
  const find = async (q: string) =>
    await (await request(`/api/search?q=${encodeURIComponent(q)}`, { cookie })).json<SearchResponse>();

  it("shows the idea or build with the comment as its snippet", async () => {
    const idea = await createItem({ title: "Tugboat", stage: "idea" });
    const build = await createItem({ title: "Lamp base", stage: "building" });
    const first = await say(idea.id, "Maybe in blue PETG?", samCookie);
    await say(build.id, "Chunkier walls would look better");
    const blue = await find("blue PETG");
    expect(blue.ideas).toHaveLength(1);
    expect(blue.ideas[0]?.item.id).toBe(idea.id);
    expect(blue.ideas[0]?.comment).toMatchObject({ id: first, authorId: samId });
    expect(blue.ideas[0]?.snippet).toContain("blue");
    const chunkier = await find("chunkier");
    expect(chunkier.builds.map((hit) => hit.item.id)).toEqual([build.id]);
  });

  it("keeps the item's own snippet when its note matched too", async () => {
    const idea = await createItem({ title: "Tugboat", note: "Hull in blue", stage: "idea" });
    await say(idea.id, "blue is nice");
    const found = await find("blue");
    expect(found.ideas).toHaveLength(1);
    expect(found.ideas[0]?.comment).toBeNull();
  });

  it("follows edits and drops deleted comments, and brings back an undone delete", async () => {
    const idea = await createItem({ title: "Tugboat", stage: "idea" });
    const id = await say(idea.id, "Try blue");
    const edit = await request(`/api/comments/${id}`, {
      method: "PATCH",
      cookie,
      json: { body: "Try orange instead" },
    });
    expect(edit.status).toBe(200);
    expect((await find("blue")).ideas).toHaveLength(0);
    expect((await find("orange")).ideas).toHaveLength(1);

    expect((await request(`/api/comments/${id}`, { method: "DELETE", cookie })).status).toBeLessThan(300);
    expect((await find("orange")).ideas).toHaveLength(0);

    await env.DB.prepare("UPDATE comments SET deleted_at = NULL WHERE id = ?").bind(id).run();
    expect((await find("orange")).ideas).toHaveLength(1);
  });

  it("follows the build's title and leaves with a deleted build", async () => {
    const idea = await createItem({ title: "Tugboat", stage: "idea" });
    await say(idea.id, "Try blue");
    await request(`/api/items/${idea.id}`, { method: "PATCH", cookie, json: { title: "Barge" } });
    expect((await find("barge")).ideas.map((hit) => hit.item.id)).toEqual([idea.id]);
    await request(`/api/items/${idea.id}`, { method: "DELETE", cookie });
    expect((await find("blue")).ideas).toHaveLength(0);
  });

  it("finds a twist by its name, a change's value or its source, and not through an outcome filter", async () => {
    const id = crypto.randomUUID();
    await request("/api/twists", {
      method: "POST",
      cookie,
      json: {
        id,
        name: "Drawer bins, 42 mm grid",
        sourceUrl: "https://makerworld.com/en/models/487213-drawer-bins",
        changes: [{ id: crypto.randomUUID(), kind: "material", value: "PETG", label: "", note: "was PLA" }],
      },
    });
    for (const q of ["drawer", "petg", "makerworld"]) {
      expect(
        (await search({ q })).twists.map((twist) => twist.id),
        q,
      ).toEqual([id]);
    }
    expect((await search({ q: "drawer", outcome: "success" })).twists).toEqual([]);
    expect((await search({ q: "unrelated" })).twists).toEqual([]);
  });
});

describe("search reads words the way people type them", () => {
  describe("a print's name from the printer", () => {
    /** What the bridge files: a print job named as the printer's file. */
    async function printed(attemptId: string, itemId: string, name: string) {
      await env.DB.prepare(
        "INSERT INTO print_jobs (attempt_id, name, placed, reasons, item_id, created_at) VALUES (?, ?, 'new', '[]', ?, ?)",
      )
        .bind(attemptId, name, itemId, Date.now())
        .run();
    }

    it("finds the build and the attempt by a part of the file name, with a copy suffix and underscores", async () => {
      const build = await createItem({ title: "Gnome garden figure", stage: "building" });
      const attempt = await logAttempt(build.id, { outcome: "success", settings: pla });
      await printed(attempt.id, build.id, "gnome_hat_3color_40mm(2)-7-2");
      for (const q of ["gnome hat", "3color", "gnome_hat_3color_40mm(2)", "40mm"]) {
        const found = await search({ q });
        expect(ids(found.attempts), q).toEqual([attempt.id]);
        expect(itemIds(found.builds), q).toEqual([build.id]);
      }
    });

    it("tells which file name a result had, for the row to show when only it matched", async () => {
      const build = await createItem({ title: "Reindeer holder", stage: "building" });
      const attempt = await logAttempt(build.id, { outcome: "success" });
      const other = await logAttempt(build.id, { outcome: "failed" });
      await printed(attempt.id, build.id, "holder-40mm-v2(5)");
      const found = await search({ q: "40mm" });
      expect(found.attempts.map((hit) => [hit.attempt.id, hit.printName])).toEqual([[attempt.id, "holder-40mm-v2(5)"]]);
      expect(found.builds[0]?.printNames).toEqual(["holder-40mm-v2(5)"]);
      expect(other.id).not.toBe(attempt.id);
    });

    it("still answers when the builds found have over a hundred prints between them", async () => {
      const build = await createItem({ title: "Gnome garden figure", stage: "building" });
      for (let n = 0; n < 105; n++) {
        const attempt = await logAttempt(build.id, { outcome: "success", printedAt: minutesAgo(200 - n) });
        await printed(attempt.id, build.id, `gnome_figure(${n})`);
      }
      const found = await search({ q: "gnome" });
      expect(found.builds[0]?.printNames).toHaveLength(105);
    });

    it("finds a build the printer named, when its title says nothing", async () => {
      const build = await createItem({ stage: "building" });
      const attempt = await logAttempt(build.id, { outcome: "failed", failureTags: ["stringing"] });
      await printed(attempt.id, build.id, "tomato-keychain-v2");
      const found = await search({ q: "tomato keychain" });
      expect(itemIds(found.builds)).toEqual([build.id]);
      expect(ids(found.attempts)).toEqual([attempt.id]);
    });

    it("follows a rename, a move to another build and a removed print", async () => {
      const from = await createItem({ title: "Origin", stage: "building" });
      const to = await createItem({ title: "Destination", stage: "building" });
      const attempt = await logAttempt(from.id, { outcome: "success" });
      await printed(attempt.id, from.id, "widget-clip");
      expect(itemIds((await search({ q: "widget" })).builds)).toEqual([from.id]);

      await env.DB.prepare("UPDATE print_jobs SET name = ? WHERE attempt_id = ?").bind("gadget-clip", attempt.id).run();
      expect((await search({ q: "widget" })).attempts).toEqual([]);
      expect(itemIds((await search({ q: "gadget" })).builds)).toEqual([from.id]);

      await env.DB.prepare("UPDATE attempts SET item_id = ? WHERE id = ?").bind(to.id, attempt.id).run();
      expect(itemIds((await search({ q: "gadget" })).builds)).toEqual([to.id]);

      await env.DB.prepare("DELETE FROM print_jobs WHERE attempt_id = ?").bind(attempt.id).run();
      expect((await search({ q: "gadget" })).builds).toEqual([]);
    });
  });

  it("finds a word typed as two, or two typed as one, and a plural", async () => {
    const bucket = await createItem({ title: "Hotdog holder", stage: "building" });
    const ring = await createItem({ title: "Key Ring tag", stage: "idea" });
    const lid = await createItem({ title: "Jar lid", stage: "building" });
    expect(itemIds((await search({ q: "hot dog" })).builds)).toEqual([bucket.id]);
    expect(itemIds((await search({ q: "keyring" })).ideas)).toEqual([ring.id]);
    expect(itemIds((await search({ q: "lids" })).builds)).toEqual([lid.id]);
    const pot = await createItem({ title: "Plant pot", stage: "idea" });
    expect(itemIds((await search({ q: "plantpot" })).ideas)).toEqual([pot.id]);
    expect(itemIds((await search({ q: "jar lids" })).builds)).toEqual([lid.id]);
  });

  it("answers a Swedish word with its English twin", async () => {
    const lid = await createItem({ title: "Salt shaker lid", stage: "building" });
    const star = await createItem({ title: "Paper star", stage: "idea" });
    expect(itemIds((await search({ q: "lock" })).builds)).toEqual([lid.id]);
    expect(itemIds((await search({ q: "stjärna" })).ideas)).toEqual([star.id]);
  });

  it("reads a plural as its singular word, never as every word that starts like it", async () => {
    const filament = await createItem({
      title: "Spool holder",
      note: "PETG wants the textured sheet",
      stage: "building",
    });
    const plate = await createItem({ title: "Plate stand", note: "sturdy", stage: "building" });
    const pet = await createItem({ title: "Pet bowl", stage: "idea" });
    expect(itemIds((await search({ q: "pets" })).ideas)).toEqual([pet.id]);
    expect(itemIds((await search({ q: "pets" })).builds)).not.toContain(filament.id);
    expect(itemIds((await search({ q: "PLAs" })).builds)).not.toContain(plate.id);
  });

  it("keeps a noun that looks like filler, and a name that does", async () => {
    const soda = await createItem({ title: "Soda can holder", stage: "building" });
    await createItem({ title: "Plain holder", stage: "building" });
    const bin = await createItem({ title: "Trash can lid", stage: "building" });
    const gift = await createItem({ title: "Pen cup", stage: "idea" });
    await request(`/api/items/${gift.id}`, { method: "PATCH", cookie, json: { forWhom: "Will" } });
    expect(itemIds((await search({ q: "can holder" })).builds)).toEqual([soda.id]);
    expect(itemIds((await search({ q: "trash can" })).builds)).toEqual([bin.id]);
    expect(itemIds((await search({ q: "for Will" })).ideas)).toEqual([gift.id]);
  });

  it("does not read July as Christmas", async () => {
    const star = await createItem({ title: "Jul star", stage: "idea" });
    await createItem({ title: "July calendar", stage: "idea" });
    expect(itemIds((await search({ q: "christmas" })).ideas)).toEqual([star.id]);
  });
});

describe("many attempts", () => {
  it("finds every attempt with a tag, past thirty", async () => {
    const build = await createItem({ title: "Hex earrings", stage: "building" });
    for (let i = 0; i < 41; i++)
      await logAttempt(build.id, { outcome: "partial", failureTags: ["stringing"], printedAt: minutesAgo(60 + i) });
    const found = await search({ tag: "stringing" });
    expect(found.attempts).toHaveLength(41);
    const worded = await search({ q: "stringing" });
    expect(worded.attempts).toHaveLength(41);
  });
});

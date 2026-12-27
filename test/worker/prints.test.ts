import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { NewTokenResponse } from "../../src/shared/agents.ts";
import type {
  AttemptResponse,
  DeletedResponse,
  Item,
  ItemResponse,
  MoveAttemptResponse,
  PrintSuggestionsResponse,
} from "../../src/shared/api.ts";
import type { ChangesResponse } from "../../src/shared/changes.ts";
import { getDb } from "../../src/worker/db/index.ts";
import { attempts, items } from "../../src/worker/db/schema.ts";
import { fileThePrint } from "../../src/worker/prints.ts";
import { addUser, request, resetDb, signIn, uploadPhoto } from "./helpers.ts";

let cookie: string;
let token: string;

const uuid = () => crypto.randomUUID();
const asBridge = (path: string, init: RequestInit & { json?: unknown } = {}) =>
  request(path, { ...init, headers: { Authorization: `Bearer ${token}`, Origin: "http://printer.test" } });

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
  // The bridge says it is there: its agent is the printer's.
  const told = await asBridge("/api/printer/bridge", { method: "PUT", json: { printerState: "idle", progress: null } });
  expect(told.status).toBe(200);
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A file kept with a build, as the app keeps a model it sliced. */
/** A model kept with a build, put there a day ago unless `addedAgoMs` says otherwise (a model added just before a print counts). */
async function keepFile(itemId: string, name: string, estimatedMinutes = 9, addedAgoMs = 24 * 60 * 60_000) {
  const fileId = uuid();
  const body = new FormData();
  body.set("name", name);
  body.set("size", "4");
  body.set("plate", "1");
  body.set("plateCount", "1");
  body.set("prefill", JSON.stringify({ estimatedMinutes, weightGrams: 1 }));
  body.set("file", new File([new Uint8Array([0x50, 0x4b, 3, 4])], name));
  body.set("thumb", new File([PNG], "plate_1.png", { type: "image/png" }));
  const response = await request(`/api/items/${itemId}/files/${fileId}`, { method: "PUT", body, cookie });
  expect(response.status).toBe(201);
  await env.DB.prepare("UPDATE item_files SET created_at = ? WHERE id = ?")
    .bind(Date.now() - addedAgoMs, fileId)
    .run();
  return fileId;
}

async function build(title: string, stage: "building" | "idea" = "building") {
  const id = uuid();
  const response = await request("/api/items", { method: "POST", cookie, json: { id, title, stage } });
  expect(response.status).toBe(201);
  return id;
}

/** A build started the day before: not one someone is about to print. */
async function startedYesterday(id: string) {
  await env.DB.prepare("UPDATE items SET started_at = ? WHERE id = ?")
    .bind(Date.now() - 26 * 60 * 60_000, id)
    .run();
}

/** "UÖBF glass markers", just started, with the two files Spaghetti sliced for it. */
async function glassMarkers() {
  const id = await build("UÖBF glass markers");
  await keepFile(id, "UOBF-glass-marker.3mf", 50);
  const ring = await keepFile(id, "UOBF-fit-test-ring.3mf", 9);
  return { id, ring };
}

/** What bridge 0.1.3 does for a print: a build named after it, then the attempt in that build. */
async function bridgePrints(name: string, print?: Record<string, unknown>) {
  const ownId = uuid();
  const attemptId = uuid();
  const made = await asBridge("/api/items", { method: "POST", json: { id: ownId, title: name, stage: "building" } });
  expect(made.status).toBe(201);
  const response = await asBridge(`/api/items/${ownId}/attempts`, {
    method: "POST",
    json: { id: attemptId, printedAt: Date.now(), ...(print ? { print } : {}) },
  });
  expect(response.status).toBe(201);
  return { ownId, attemptId, attempt: (await response.json<AttemptResponse>()).attempt };
}

const itemOf = async (id: string) => (await (await request(`/api/items/${id}`, { cookie })).json<ItemResponse>()).item;
const move = (attemptId: string, json: Record<string, unknown>, as: "person" | "bridge" = "person") =>
  as === "person"
    ? request(`/api/attempts/${attemptId}/move`, { method: "POST", cookie, json })
    : asBridge(`/api/attempts/${attemptId}/move`, { method: "POST", json });

describe("a print the bridge files", () => {
  it("keeps the printer's own calibration run out of the builds, the journal and the questions", async () => {
    const printerBefore = await (await request("/api/items?stage=building", { cookie })).json<{ items: Item[] }>();
    const { ownId, attemptId, attempt } = await bridgePrints("auto_cali_for_user_param.gcode", {
      name: "auto_cali_for_user_param.gcode",
      gcodeFile: "Metadata/plate_1.gcode",
    });
    // The bridge gets its answer, and goes on: it ends the print and sends the frame as for any print.
    expect(attempt.id).toBe(attemptId);
    const ended = await asBridge(`/api/attempts/${attemptId}`, { method: "PATCH", json: { endedAt: Date.now() } });
    expect(ended.status).toBe(404);
    // What the bridge does when the answer to its attempt is lost: it makes the build again, and is told it is gone.
    const again = await asBridge("/api/items", {
      method: "POST",
      json: { id: ownId, title: "Auto cali for user param", stage: "building" },
    });
    expect(again.status).toBe(409);

    // No build, nothing waiting for an answer, nothing to undo in Deleted.
    const builds = await (await request("/api/items?stage=building", { cookie })).json<{ items: Item[] }>();
    expect(builds.items.map((one) => one.id)).toEqual(printerBefore.items.map((one) => one.id));
    const deleted = await (await request("/api/deleted", { cookie })).json<DeletedResponse>();
    expect(deleted.items.map((one) => one.id)).not.toContain(ownId);
    expect(deleted.attempts.map((one) => one.id)).not.toContain(attemptId);

    // The print's row stays as history, said plainly.
    const row = await env.DB.prepare("SELECT placed, asking, name FROM print_jobs WHERE attempt_id = ?")
      .bind(attemptId)
      .first<{ placed: string; asking: number; name: string }>();
    expect(row).toEqual({ placed: "calibration", asking: 0, name: "auto_cali_for_user_param.gcode" });
  });

  it("files a print by its name, though the gcode file the bridge still holds is the last calibration's", async () => {
    const { attempt } = await bridgePrints("Herb planter", {
      name: "Herb planter",
      gcodeFile: "/usr/etc/print/auto_cali_for_user_param.gcode",
    });
    expect(attempt.print).toMatchObject({ placed: "new", asking: true });
  });

  it("files a calibration print a person judges, such as a calibration cube, like any other", async () => {
    const { ownId, attempt } = await bridgePrints("Calibration cube", { name: "Calibration cube" });
    expect(attempt.print).toMatchObject({ placed: "new", asking: true });
    expect((await itemOf(ownId)).attempts).toHaveLength(1);
  });

  it("goes straight into the build that keeps its file, and the printer's own build goes", async () => {
    const glass = await glassMarkers();
    const { ownId, attemptId, attempt } = await bridgePrints("UOBF-fit-test-ring(2)");

    expect(attempt.itemId).toBe(glass.id);
    expect(attempt.print).toMatchObject({
      name: "UOBF-fit-test-ring(2)",
      placed: "matched",
      asking: false,
      ownItemId: ownId,
      reasons: [{ kind: "file", file: "UOBF-fit-test-ring.3mf" }, { kind: "fresh" }],
    });
    const item = await itemOf(glass.id);
    expect(item.attempts.map((one) => one.id)).toEqual([attemptId]);

    // The printer's build is gone, and isn't something anyone deleted.
    const deleted = await (await request("/api/deleted", { cookie })).json<DeletedResponse>();
    expect(deleted.items.map((one) => one.id)).not.toContain(ownId);
    const builds = await (await request("/api/items?stage=building", { cookie })).json<{ items: Item[] }>();
    expect(builds.items.map((one) => one.id)).toEqual([glass.id]);
  });

  it("still lets bridge 0.1.3 end its print and send its photo through the build it made", async () => {
    const glass = await glassMarkers();
    const { ownId, attemptId } = await bridgePrints("UOBF-fit-test-ring(2)");

    // GET /api/items/<its build> leads to where the print went.
    const followed = await asBridge(`/api/items/${ownId}`, { redirect: "manual" });
    expect(followed.status).toBe(308);
    expect(followed.headers.get("Location")).toBe(`/api/items/${glass.id}`);
    const there = await asBridge(followed.headers.get("Location") ?? "");
    expect((await there.json<ItemResponse>()).item.attempts.map((one) => one.id)).toContain(attemptId);

    const ended = await asBridge(`/api/attempts/${attemptId}`, {
      method: "PATCH",
      json: { endedAt: Date.now(), settings: { actualMinutes: 11 } },
    });
    expect(ended.status).toBe(200);

    const form = new FormData();
    form.set("width", "1920");
    form.set("height", "1080");
    form.set("color", "#a9a095");
    form.set("needsResize", "1");
    form.set("attemptId", attemptId);
    form.set("large", new File([new Uint8Array([0xff, 0xd8, 1])], "frame.jpg", { type: "image/jpeg" }));
    form.set("thumb", new File([new Uint8Array([0xff, 0xd8, 1])], "frame.jpg", { type: "image/jpeg" }));
    const photoId = uuid();
    const sent = await asBridge(`/api/items/${ownId}/photos/${photoId}`, { method: "PUT", body: form });
    expect(sent.status).toBe(201);
    const item = await itemOf(glass.id);
    expect(item.photos.find((photo) => photo.id === photoId)).toMatchObject({
      itemId: glass.id,
      attemptId,
      // The printer's camera frame, not a photo a person took (decision 0088, amended).
      fromPrinter: true,
    });

    // A retry of the whole start (the answer to the attempt lost on the way) finds the build it went into, then the
    // same attempt where it is now.
    const remade = await asBridge("/api/items", {
      method: "POST",
      json: { id: ownId, title: "UOBF-fit-test-ring(2)", stage: "building" },
    });
    expect(remade.status).toBe(200);
    expect((await remade.json<ItemResponse>()).item.id).toBe(glass.id);
    const again = await asBridge(`/api/items/${ownId}/attempts`, { method: "POST", json: { id: attemptId } });
    expect(again.status).toBe(201);
    expect((await again.json<AttemptResponse>()).attempt.itemId).toBe(glass.id);
  });

  it("asks which build it is when two builds keep the same file", async () => {
    const glass = await glassMarkers();
    const spare = await build("Spare markers");
    await startedYesterday(spare);
    await keepFile(spare, "UOBF fit test ring.3mf");
    const { ownId, attemptId, attempt } = await bridgePrints("UOBF-fit-test-ring(2)");

    expect(attempt.itemId).toBe(ownId);
    expect(attempt.print).toMatchObject({ placed: "new", asking: true, reasons: [], ownItemId: ownId });
    const { suggestions } = await (
      await request(`/api/attempts/${attemptId}/suggestions`, { cookie })
    ).json<PrintSuggestionsResponse>();
    expect(suggestions.map((one) => one.itemId)).toEqual([glass.id, spare]);
    expect(suggestions[0]?.reasons[0]).toMatchObject({ kind: "file", file: "UOBF-fit-test-ring.3mf" });
  });

  it("never files a print into an archived idea on its own, nor offers it (decision 0094)", async () => {
    const ring = await build("Flexy ring", "idea");
    expect((await request(`/api/items/${ring}`, { method: "PATCH", cookie, json: { archived: true } })).status).toBe(
      200,
    );
    const { ownId, attempt } = await bridgePrints("Flexy ring");
    expect(attempt.itemId).toBe(ownId);
    expect(attempt.print).toMatchObject({ placed: "new" });
    const { suggestions } = await (
      await request(`/api/attempts/${attempt.id}/suggestions`, { cookie })
    ).json<PrintSuggestionsResponse>();
    expect(suggestions.map((one) => one.itemId)).not.toContain(ring);
    // Brought back, the same name files the print into it.
    await request(`/api/items/${ring}`, { method: "PATCH", cookie, json: { archived: false } });
    const next = await bridgePrints("Flexy ring");
    expect(next.attempt.itemId).toBe(ring);
  });

  it("starts a build of its own for a print nothing knows, quietly asking", async () => {
    await glassMarkers();
    const { ownId, attempt } = await bridgePrints("cable-clip");
    expect(attempt.itemId).toBe(ownId);
    expect(attempt.print).toMatchObject({ placed: "new", asking: true });
    const { suggestions } = await (
      await request(`/api/attempts/${attempt.id}/suggestions`, { cookie })
    ).json<PrintSuggestionsResponse>();
    expect(suggestions).toEqual([]);
  });

  it("takes a download just before the print as a strong sign, and Open in Bambu Studio too", async () => {
    const bracket = await build("Shelf bracket");
    // Started yesterday: a name alone would only be a suggestion.
    await startedYesterday(bracket);
    const fileId = await keepFile(bracket, "bracket_v2.gcode.3mf", 42);
    expect((await request(`/api/files/${fileId}/downloads`, { method: "POST", cookie })).status).toBe(204);

    const { attempt } = await bridgePrints("bracket_v2");
    expect(attempt.itemId).toBe(bracket);
    expect(attempt.print?.reasons.map((reason) => reason.kind)).toEqual(["file", "sent"]);

    const opened = await request(`/api/files/${fileId}/open-link`, { method: "POST", cookie, json: { part: "file" } });
    expect(opened.status).toBe(200);
    const kept = await env.DB.prepare("SELECT how FROM file_downloads WHERE file_id = ? ORDER BY at")
      .bind(fileId)
      .all();
    expect(kept.results.map((row) => row.how)).toEqual(["download", "studio"]);
  });

  it("uses what a newer bridge says: the estimate and the file's own mark", async () => {
    const glass = await glassMarkers();
    const ring = glass.ring;
    const { attempt } = await bridgePrints("Plate 1", {
      name: "Plate 1",
      gcodeFile: "Metadata/plate_1.gcode",
      fileId: ring,
    });
    expect(attempt.itemId).toBe(glass.id);
    expect(attempt.print?.reasons[0]).toMatchObject({ kind: "marker", file: "UOBF-fit-test-ring.3mf" });
  });

  it("knows a build by the names of the printer's earlier prints in it", async () => {
    const lamps = await build("Closet shelves");
    await startedYesterday(lamps);
    // The first print asked, and someone said it was the desk light's.
    const first = await bridgePrints("BRKT-shelf-peg-v5(2)");
    expect(first.attempt.print).toMatchObject({ placed: "new", asking: true });
    expect((await move(first.attemptId, { targetId: lamps })).status).toBe(200);
    // An idea whose unrelated file was opened in Bambu Studio 37 minutes before the next print.
    const cranes = await build("Paper lanterns, five shapes", "idea");
    const cranesFile = await keepFile(cranes, "paper_lanterns.3mf");
    await env.DB.prepare(
      "INSERT INTO file_downloads (id, file_id, item_id, how, user_id, at) SELECT ?, ?, ?, 'studio', id, ? FROM users",
    )
      .bind(uuid(), cranesFile, cranes, Date.now() - 37 * 60_000)
      .run();

    const { attemptId } = await bridgePrints("BRKT-shelf-peg-v5(2)-print");
    const { suggestions } = await (
      await request(`/api/attempts/${attemptId}/suggestions`, { cookie })
    ).json<PrintSuggestionsResponse>();
    expect(suggestions.map((one) => one.itemId)).toEqual([lamps]);
    expect(suggestions[0]?.reasons[0]).toMatchObject({ kind: "printed", name: "BRKT-shelf-peg-v5(2)", attempt: 1 });
  });

  it("asks again for a reprint while the first print still asks, when another build has a file of that name", async () => {
    const planter = await build("Herb planter");
    await startedYesterday(planter);
    await keepFile(planter, "planter-v2.3mf");
    const first = await bridgePrints("planter-v2(2)");
    expect(first.attempt.print).toMatchObject({ placed: "new", asking: true });

    // The same file again (plate 2, or a reprint) before anyone answered the first.
    const second = await bridgePrints("planter-v2(2)");
    expect(second.attempt.itemId).toBe(second.ownId);
    expect(second.attempt.print).toMatchObject({ placed: "new", asking: true });
    const { suggestions } = await (
      await request(`/api/attempts/${second.attemptId}/suggestions`, { cookie })
    ).json<PrintSuggestionsResponse>();
    // The herb planter leads, and the print's file is a rival for the printer's build that holds the same name (0107):
    // so it asks. The first print's own build says what it has: the same name, which it is the printer's own.
    expect(suggestions[0]?.itemId).toBe(planter);
    expect(suggestions.find((one) => one.itemId === first.ownId)?.reasons ?? []).toContainEqual(
      expect.objectContaining({ kind: "printed", own: true }),
    );
  });

  /** An idea made 9 days ago, with a model added `minutes` ago. */
  async function oldIdeaWithModel(title: string, file: string, minutes: number) {
    const idea = await build(title, "idea");
    await env.DB.prepare("UPDATE items SET created_at = ? WHERE id = ?")
      .bind(Date.now() - 9 * 24 * 60 * 60_000, idea)
      .run();
    await keepFile(idea, file, 9, minutes * 60_000);
    return idea;
  }

  it("files a print in the old idea whose model was added just before it, which starts the idea", async () => {
    const head = await oldIdeaWithModel("Robot head case", "robot-head-base.3mf", 17);
    const { attempt } = await bridgePrints("robot-head-base");
    expect(attempt.itemId).toBe(head);
    expect(attempt.print?.reasons.map((reason) => reason.kind)).toEqual(["file", "fresh"]);
  });

  it.each(["base.stl", "lid.stl", "cube.stl", "test.stl", "box.stl", "3dbenchy.stl"])(
    "asks, and does not file, when a common one-word model (%s) was added just before",
    async (file) => {
      const idea = await oldIdeaWithModel("Some other project", file, 60);
      const { attempt } = await bridgePrints(file.replace(".stl", ""));
      expect(attempt.itemId).not.toBe(idea);
      expect(attempt.print).toMatchObject({ placed: "new", asking: true });
    },
  );

  it("titles the printer's build with the job's whole name, though the bridge cut it at a slash", async () => {
    const name = "Modern Scraper for Bambu Lab P1S / P2S / X2D";
    const ownId = uuid();
    const attemptId = uuid();
    expect(
      (await asBridge("/api/items", { method: "POST", json: { id: ownId, title: "X2D", stage: "building" } })).status,
    ).toBe(201);
    const response = await asBridge(`/api/items/${ownId}/attempts`, {
      method: "POST",
      json: { id: attemptId, printedAt: Date.now(), print: { name } },
    });
    expect(response.status).toBe(201);
    expect((await itemOf(ownId)).title).toBe(name);
  });

  it("retitles a build the bridge made before '+' was a space, and leaves a title a person changed", async () => {
    for (const [title, expected] of [
      ["Robot+ramp+3+mf", "Robot ramp"],
      ["Robot+ramp+3+mf (mine)", "Robot+ramp+3+mf (mine)"],
    ] as const) {
      // The first print is long ago: an identical reprint soon after would join its build instead (decision 0107).
      await env.DB.prepare("UPDATE attempts SET printed_at = printed_at - ?")
        .bind(30 * 24 * 60 * 60_000)
        .run();
      const ownId = uuid();
      expect(
        (await asBridge("/api/items", { method: "POST", json: { id: ownId, title, stage: "building" } })).status,
      ).toBe(201);
      const response = await asBridge(`/api/items/${ownId}/attempts`, {
        method: "POST",
        json: { id: uuid(), printedAt: Date.now(), print: { name: "robot+ramp+3+mf" } },
      });
      expect(response.status).toBe(201);
      expect((await itemOf(ownId)).title).toBe(expected);
    }
  });

  it("leaves a person's attempts and other agents' alone", async () => {
    const glass = await glassMarkers();
    const own = await build("UOBF-fit-test-ring(2)");
    const response = await request(`/api/items/${own}/attempts`, { method: "POST", cookie, json: { id: uuid() } });
    expect((await response.json<AttemptResponse>()).attempt).toMatchObject({ itemId: own, print: null });
    expect((await itemOf(glass.id)).attempts).toEqual([]);
  });
});

describe("moving an attempt to another build", () => {
  async function asked() {
    const glass = await glassMarkers();
    const spare = await build("Spare markers");
    await startedYesterday(spare);
    await keepFile(spare, "UOBF fit test ring.3mf");
    const printed = await bridgePrints("UOBF-fit-test-ring(2)");
    // A photo of the print, and a note and an outcome from a person.
    expect((await uploadPhoto(printed.ownId, uuid(), cookie, { attemptId: printed.attemptId })).status).toBe(201);
    await request(`/api/attempts/${printed.attemptId}`, {
      method: "PATCH",
      cookie,
      json: { outcome: "partial", note: "Snug fit, a bit tight", failureTags: ["stringing"] },
    });
    return { glass, spare, ...printed };
  }

  it("takes its photos, note, outcome and settings along; the printer's empty build goes with it", async () => {
    const { glass, ownId, attemptId } = await asked();
    // The glass markers have a photo of their own: the print's goes after it.
    await uploadPhoto(glass.id, uuid(), cookie);

    const response = await move(attemptId, { targetId: glass.id });
    expect(response.status).toBe(200);
    const moved = await response.json<MoveAttemptResponse>();
    expect(moved.from).toBeNull();
    expect(moved.to.id).toBe(glass.id);
    expect(moved.attempt).toMatchObject({
      itemId: glass.id,
      outcome: "partial",
      note: "Snug fit, a bit tight",
      failureTags: ["stringing"],
      print: { asking: false, placed: "new", reasons: [] },
      moved: { fromItemId: ownId, fromTitle: "UOBF-fit-test-ring(2)", via: null },
    });
    const photos = moved.to.photos.map((photo) => [photo.attemptId, photo.position]);
    expect(photos).toEqual([
      [null, 0],
      [attemptId, 1],
    ]);
    expect((await request(`/api/items/${ownId}`, { cookie, redirect: "manual" })).status).toBe(308);

    // The feed says what happened: the attempt now in the glass markers, the printer's build gone.
    const feed = await (await request("/api/changes?after=0", { cookie })).json<ChangesResponse>();
    expect(feed.changes.map((change) => [change.entity, change.action, change.itemId])).toEqual(
      expect.arrayContaining([
        ["attempt", "updated", glass.id],
        ["item", "deleted", ownId],
      ]),
    );
  });

  it("is undone in one: the build comes back, the print with it, as it was (answered: no question)", async () => {
    const { glass, ownId, attemptId } = await asked();
    await move(attemptId, { targetId: glass.id });
    const undone = await request(`/api/attempts/${attemptId}/unmove`, { method: "POST", cookie });
    expect(undone.status).toBe(200);
    const back = await undone.json<MoveAttemptResponse>();
    expect(back.to.id).toBe(ownId);
    // `asked()` answered how it went first, which settled the question (decision 0104): the undo puts it back so.
    expect(back.attempt).toMatchObject({ itemId: ownId, print: { asking: false }, moved: null, outcome: "partial" });
    expect(back.to.photos.map((photo) => [photo.attemptId, photo.position])).toEqual([[attemptId, 0]]);
    expect(back.from?.attempts).toEqual([]);
    // Twice is refused: it isn't where that move put it any more.
    expect((await request(`/api/attempts/${attemptId}/unmove`, { method: "POST", cookie })).status).toBe(409);
  });

  it("brings back the printer's own build for a matched print said to be new", async () => {
    const glass = await glassMarkers();
    const { ownId, attemptId } = await bridgePrints("UOBF-fit-test-ring(2)");
    const response = await move(attemptId, { newBuild: { id: uuid(), title: "UOBF-fit-test-ring(2)" } });
    expect(response.status).toBe(200);
    const moved = await response.json<MoveAttemptResponse>();
    expect(moved.to).toMatchObject({ id: ownId, title: "UOBF-fit-test-ring(2)", stage: "building" });
    expect(moved.from?.id).toBe(glass.id);
    expect(moved.attempt.moved).toMatchObject({ fromItemId: glass.id, fromTitle: "UÖBF glass markers" });

    // And its undo puts it back in the glass markers, the printer's build gone again.
    const undone = await (
      await request(`/api/attempts/${attemptId}/unmove`, { method: "POST", cookie })
    ).json<MoveAttemptResponse>();
    expect(undone.to.id).toBe(glass.id);
    expect((await request(`/api/items/${ownId}`, { cookie, redirect: "manual" })).status).toBe(308);
  });

  it("moves any attempt into a new build, and an idea becomes a build by it (and back with the undo)", async () => {
    const tugboat = await build("Tugboat");
    const attemptId = uuid();
    await request(`/api/items/${tugboat}/attempts`, { method: "POST", cookie, json: { id: attemptId } });
    const idea = await build("Pasta drying rack", "idea");

    const into = await (await move(attemptId, { targetId: idea })).json<MoveAttemptResponse>();
    expect(into.to).toMatchObject({ id: idea, stage: "building" });
    // A person's build stays, even empty.
    expect(into.from).toMatchObject({ id: tugboat, attempts: [] });

    await request(`/api/attempts/${attemptId}/unmove`, { method: "POST", cookie });
    expect((await itemOf(idea)).stage).toBe("idea");

    const fresh = uuid();
    const made = await (
      await move(attemptId, { newBuild: { id: fresh, title: "Tugboat, smaller" } })
    ).json<MoveAttemptResponse>();
    expect(made.to).toMatchObject({ id: fresh, title: "Tugboat, smaller", stage: "building" });
    // Moving it where it is already changes nothing.
    expect((await move(attemptId, { targetId: fresh })).status).toBe(200);
    await request(`/api/attempts/${attemptId}/unmove`, { method: "POST", cookie });
    // The build made for it goes again, into the one it went back to.
    const gone = await request(`/api/items/${fresh}`, { cookie, redirect: "manual" });
    expect(gone.headers.get("Location")).toBe(`/api/items/${tugboat}`);
  });

  it("makes an idea the print started an idea again when it isn't that, and starts it again with the undo", async () => {
    const idea = await build("Planter v2", "idea");
    await keepFile(idea, "planter-v2.gcode.3mf");
    const tugboat = await build("Tugboat");
    const { attemptId, attempt } = await bridgePrints("planter-v2(2)");
    expect(attempt.itemId).toBe(idea);
    expect((await itemOf(idea)).stage).toBe("building");

    // "Not this build?": the idea is an idea again, with its file, and nothing about it lost.
    const moved = await (await move(attemptId, { targetId: tugboat })).json<MoveAttemptResponse>();
    expect(moved.from).toMatchObject({ id: idea, stage: "idea", startedAt: null, attempts: [] });
    expect(moved.from?.files?.map((file) => file.name)).toEqual(["planter-v2.gcode.3mf"]);

    const undone = await (
      await request(`/api/attempts/${attemptId}/unmove`, { method: "POST", cookie })
    ).json<MoveAttemptResponse>();
    expect(undone.to).toMatchObject({ id: idea, stage: "building" });
    expect(undone.to.attempts.map((one) => one.id)).toEqual([attemptId]);
  });

  it("leaves a build the print started as it is when something else was printed in it since", async () => {
    const idea = await build("Planter v2", "idea");
    await keepFile(idea, "planter-v2.gcode.3mf");
    const tugboat = await build("Tugboat");
    const { attemptId } = await bridgePrints("planter-v2(2)");
    await request(`/api/items/${idea}/attempts`, { method: "POST", cookie, json: { id: uuid() } });

    const moved = await (await move(attemptId, { targetId: tugboat })).json<MoveAttemptResponse>();
    expect(moved.from).toMatchObject({ id: idea, stage: "building" });
  });

  it("keeps a build made for the attempt when someone wrote in it since, and undoes the move all the same", async () => {
    const tugboat = await build("Tugboat");
    const attemptId = uuid();
    await request(`/api/items/${tugboat}/attempts`, { method: "POST", cookie, json: { id: attemptId } });
    const fresh = uuid();
    await move(attemptId, { newBuild: { id: fresh, title: "Tugboat, smaller" } });
    await request(`/api/items/${fresh}`, { method: "PATCH", cookie, json: { note: "Scale it to 80 %" } });

    const undone = await (
      await request(`/api/attempts/${attemptId}/unmove`, { method: "POST", cookie })
    ).json<MoveAttemptResponse>();
    expect(undone.to.attempts.map((one) => one.id)).toEqual([attemptId]);
    expect(undone.from).toMatchObject({ id: fresh, note: "Scale it to 80 %", attempts: [] });
    expect((await request(`/api/items/${fresh}`, { cookie, redirect: "manual" })).status).toBe(200);
  });

  it("puts a photo that was still on its way to the old build with the attempt where it is now", async () => {
    const tugboat = await build("Tugboat");
    const smaller = await build("Tugboat, smaller");
    const attemptId = uuid();
    await request(`/api/items/${tugboat}/attempts`, { method: "POST", cookie, json: { id: attemptId } });
    await move(attemptId, { targetId: smaller });
    const photoId = uuid();
    expect((await uploadPhoto(tugboat, photoId, cookie, { attemptId })).status).toBe(201);
    expect((await itemOf(smaller)).photos.map((photo) => photo.id)).toEqual([photoId]);
    expect((await itemOf(tugboat)).photos).toEqual([]);
  });

  it("answers the question with a new build, and asks again with the undo", async () => {
    const { attemptId } = await asked();
    const kept = await request(`/api/attempts/${attemptId}/print`, { method: "PUT", cookie, json: { asking: false } });
    expect((await kept.json<AttemptResponse>()).attempt.print?.asking).toBe(false);
    const again = await request(`/api/attempts/${attemptId}/print`, { method: "PUT", cookie, json: { asking: true } });
    expect((await again.json<AttemptResponse>()).attempt.print?.asking).toBe(true);
  });
});

describe("a released bridge (0.1.3, 0.1.4) after its print moved", () => {
  /** What bridge 0.1.4 does at a print's end: GET its own build (following redirects) and look for its attempt. */
  const bridgeFinds = async (ownId: string, attemptId: string) => {
    const response = await asBridge(`/api/items/${ownId}`);
    if (!response.ok) return null;
    const { item } = await response.json<ItemResponse>();
    return item.attempts.some((one) => one.id === attemptId) ? item.id : null;
  };

  it("finds a matched print someone moved on, and its retried start is the same attempt", async () => {
    await glassMarkers();
    const tugboat = await build("Tugboat");
    const { ownId, attemptId } = await bridgePrints("UOBF-fit-test-ring(2)");
    expect((await move(attemptId, { targetId: tugboat })).status).toBe(200);

    expect(await bridgeFinds(ownId, attemptId)).toBe(tugboat);
    const again = await asBridge(`/api/items/${ownId}/attempts`, { method: "POST", json: { id: attemptId } });
    expect(again.status).toBe(201);
    expect((await again.json<AttemptResponse>()).attempt.itemId).toBe(tugboat);
  });

  it("finds a print moved out of its own build that stays (someone wrote in it), and sends its photo there", async () => {
    const tugboat = await build("Tugboat");
    const { ownId, attemptId } = await bridgePrints("cable-clip-v3");
    await request(`/api/items/${ownId}`, { method: "PATCH", cookie, json: { note: "Print two more" } });
    const moved = await (await move(attemptId, { targetId: tugboat })).json<MoveAttemptResponse>();
    expect(moved.from?.id).toBe(ownId);

    expect(await bridgeFinds(ownId, attemptId)).toBe(tugboat);
    // A person opening the build sees the build, not the print's new place.
    expect((await request(`/api/items/${ownId}`, { cookie, redirect: "manual" })).status).toBe(200);
    const again = await asBridge(`/api/items/${ownId}/attempts`, { method: "POST", json: { id: attemptId } });
    expect(again.status).toBe(201);

    const photoId = uuid();
    const form = new FormData();
    form.set("width", "1920");
    form.set("height", "1080");
    form.set("color", "#a9a095");
    form.set("attemptId", attemptId);
    form.set("large", new File([new Uint8Array([0xff, 0xd8, 1])], "frame.jpg", { type: "image/jpeg" }));
    form.set("thumb", new File([new Uint8Array([0xff, 0xd8, 1])], "frame.jpg", { type: "image/jpeg" }));
    expect((await asBridge(`/api/items/${ownId}/photos/${photoId}`, { method: "PUT", body: form })).status).toBe(201);
    expect((await itemOf(tugboat)).photos.map((photo) => photo.id)).toContain(photoId);
  });
});

describe("what a move may remove", () => {
  it("never removes a build another agent made, even one with only a title", async () => {
    const made = await request("/api/agents", {
      method: "POST",
      json: { name: "Claude", scopes: ["read", "capture", "attempts"] },
      cookie,
    });
    const claude = (await made.json<NewTokenResponse>()).token;
    const boat = uuid();
    await request("/api/items", {
      method: "POST",
      headers: { Authorization: `Bearer ${claude}`, Origin: "http://claude.test" },
      json: { id: boat, title: "Bath boat", stage: "building" },
    });
    const attemptId = uuid();
    await request(`/api/items/${boat}/attempts`, { method: "POST", cookie, json: { id: attemptId } });
    const tugboat = await build("Tugboat");

    const moved = await (await move(attemptId, { targetId: tugboat })).json<MoveAttemptResponse>();
    expect(moved.from).toMatchObject({ id: boat, title: "Bath boat" });
    expect((await request(`/api/items/${boat}`, { cookie, redirect: "manual" })).status).toBe(200);
  });

  it.each([
    [
      "renamed",
      (id: string) => request(`/api/items/${id}`, { method: "PATCH", cookie, json: { title: "Cable clips" } }),
    ],
    [
      "for someone",
      (id: string) => request(`/api/items/${id}`, { method: "PATCH", cookie, json: { forWhom: "Mila" } }),
    ],
    [
      "with parts",
      (id: string) =>
        request(`/api/items/${id}/parts`, {
          method: "PUT",
          cookie,
          json: { parts: [{ id: uuid(), name: "Clip", quantity: 4 }] },
        }),
    ],
    ["shared", (id: string) => request(`/api/shares/items/${id}`, { method: "PUT", cookie })],
  ])("keeps the printer's own build when it was %s", async (_what, fillIn) => {
    const tugboat = await build("Tugboat");
    const { ownId, attemptId } = await bridgePrints("cable-clip-v3");
    expect((await fillIn(ownId)).ok).toBe(true);
    const moved = await (await move(attemptId, { targetId: tugboat })).json<MoveAttemptResponse>();
    expect(moved.from?.id).toBe(ownId);
  });
});

describe("two moves at once", () => {
  it("keeps the attempt and its photos together: one move wins, the other is refused", async () => {
    const a = await build("Herb planter");
    const b = await build("Balcony planters");
    const { ownId, attemptId } = await bridgePrints("cable-clip-v3");
    await request(`/api/items/${ownId}`, { method: "PATCH", cookie, json: { note: "Keep this one" } });
    const photoId = uuid();
    await uploadPhoto(ownId, photoId, cookie, { attemptId });

    const [one, two] = await Promise.all([move(attemptId, { targetId: a }), move(attemptId, { targetId: b })]);
    expect([one.status, two.status].sort()).toEqual([200, 409]);
    const won = one.status === 200 ? a : b;
    const there = await itemOf(won);
    expect(there.attempts.map((attempt) => attempt.id)).toEqual([attemptId]);
    expect(there.photos.map((photo) => photo.id)).toEqual([photoId]);
    const moves = await env.DB.prepare("SELECT count(*) AS n FROM attempt_moves WHERE attempt_id = ?")
      .bind(attemptId)
      .first<{ n: number }>();
    expect(moves?.n).toBe(1);
  });

  it("never merges two builds into each other when their prints cross", async () => {
    const first = await bridgePrints("cable-clip-v3");
    const second = await bridgePrints("cable-chain-link");
    const [one, two] = await Promise.all([
      move(first.attemptId, { targetId: second.ownId }),
      move(second.attemptId, { targetId: first.ownId }),
    ]);
    expect([one.status, two.status].sort()).toEqual([200, 409]);
    const live = await (await request("/api/items?stage=building", { cookie })).json<{ items: Item[] }>();
    expect(live.items).toHaveLength(1);
  });

  it("answers a cycle of merged builds with 404, not a redirect loop", async () => {
    const p = await build("P");
    const q = await build("Q");
    await env.DB.batch([
      env.DB.prepare("UPDATE items SET deleted_at = 1, merged_into = ? WHERE id = ?").bind(q, p),
      env.DB.prepare("UPDATE items SET deleted_at = 1, merged_into = ? WHERE id = ?").bind(p, q),
    ]);
    expect((await request(`/api/items/${p}`, { cookie, redirect: "manual" })).status).toBe(404);
  });
});

describe("smaller things", () => {
  it("matches only for the printer bridge: another agent's print facts change nothing", async () => {
    await glassMarkers();
    const made = await request("/api/agents", {
      method: "POST",
      json: { name: "Claude", scopes: ["read", "capture", "attempts"] },
      cookie,
    });
    const claude = (await made.json<NewTokenResponse>()).token;
    const headers = { Authorization: `Bearer ${claude}`, Origin: "http://claude.test" };
    const own = uuid();
    await request("/api/items", { method: "POST", headers, json: { id: own, title: "Ring", stage: "building" } });
    const response = await request(`/api/items/${own}/attempts`, {
      method: "POST",
      headers,
      json: { id: uuid(), print: { name: "UOBF-fit-test-ring(2)" } },
    });
    expect((await response.json<AttemptResponse>()).attempt.itemId).toBe(own);
  });

  it("gives an idea its place in Up next back when the print it started leaves it, and when a move is undone", async () => {
    const idea = await build("Planter v2", "idea");
    await keepFile(idea, "planter-v2.gcode.3mf");
    await request(`/api/items/${idea}`, { method: "PATCH", cookie, json: { upNext: true } });
    const place = (await itemOf(idea)).upNext;
    expect(place).not.toBeNull();
    const tugboat = await build("Tugboat");
    const { attemptId } = await bridgePrints("planter-v2(2)");
    expect((await itemOf(idea)).upNext).toBeNull();

    const out = await (await move(attemptId, { targetId: tugboat })).json<MoveAttemptResponse>();
    expect(out.from).toMatchObject({ id: idea, stage: "idea", upNext: place });

    // Moved into it by hand and undone: its place again.
    await move(attemptId, { targetId: idea });
    expect((await itemOf(idea)).upNext).toBeNull();
    await request(`/api/attempts/${attemptId}/unmove`, { method: "POST", cookie });
    expect((await itemOf(idea)).upNext).toBe(place);
  });
});

describe("a person's attempt sent again after it moved", () => {
  /** A person logs an attempt in a build: the send lands, and its answer may be lost. */
  async function logged() {
    const from = await build("Towel hook");
    const attemptId = uuid();
    const sent = { id: attemptId, outcome: null, note: "First layer looked fine" };
    const first = await request(`/api/items/${from}/attempts`, { method: "POST", cookie, json: sent });
    expect(first.status).toBe(201);
    const again = () => request(`/api/items/${from}/attempts`, { method: "POST", cookie, json: sent });
    return { from, attemptId, again };
  }

  it("answers the same attempt where it is now, and its photo and finish follow it there", async () => {
    const { from, attemptId, again } = await logged();
    const to = await build("Drawer divider");
    expect((await move(attemptId, { targetId: to })).status).toBe(200);
    const later = await build("Tugboat");
    expect((await move(attemptId, { targetId: later })).status).toBe(200);

    const response = await again();
    expect(response.status).toBe(201);
    expect((await response.json<AttemptResponse>()).attempt).toMatchObject({ id: attemptId, itemId: later });
    expect((await itemOf(later)).attempts.map((attempt) => attempt.id)).toEqual([attemptId]);
    expect((await itemOf(from)).attempts).toEqual([]);

    // What was queued behind it, still sent to the build it was logged in.
    const photoId = uuid();
    expect((await uploadPhoto(from, photoId, cookie, { attemptId })).status).toBe(201);
    const finished = await request(`/api/attempts/${attemptId}/finish`, {
      method: "POST",
      cookie,
      json: { outcome: "partial", finishedAt: Date.now(), note: "", failureTags: [], successNotes: [] },
    });
    expect(finished.status).toBe(200);
    const now = await itemOf(later);
    expect(now.photos.map((photo) => [photo.id, photo.attemptId])).toEqual([[photoId, attemptId]]);
    expect(now.attempts[0]?.outcome).toBe("partial");
  });

  it("is still refused once deleted, and from a build it was never in", async () => {
    const { attemptId, again } = await logged();
    const to = await build("Drawer divider");
    await move(attemptId, { targetId: to });
    const stranger = await build("Planter");
    const elsewhere = await request(`/api/items/${stranger}/attempts`, {
      method: "POST",
      cookie,
      json: { id: attemptId },
    });
    expect(elsewhere.status).toBe(409);

    expect((await request(`/api/attempts/${attemptId}`, { method: "DELETE", cookie })).status).toBe(204);
    const response = await again();
    expect(response.status).toBe(409);
    expect((await response.json<{ error: { code: string } }>()).error.code).toBe("deleted");
  });
});

describe("who may", () => {
  it("lets the bridge's token file its own print and read suggestions, but not move or answer for people", async () => {
    const glass = await glassMarkers();
    const spare = await build("Spare markers");
    await startedYesterday(spare);
    await keepFile(spare, "UOBF fit test ring.3mf");
    const { attemptId } = await bridgePrints("UOBF-fit-test-ring(2)");

    expect((await asBridge(`/api/attempts/${attemptId}/suggestions`)).status).toBe(200);
    expect((await move(attemptId, { targetId: glass.id }, "bridge")).status).toBe(403);
    expect((await asBridge(`/api/attempts/${attemptId}/unmove`, { method: "POST" })).status).toBe(403);
    expect(
      (await asBridge(`/api/attempts/${attemptId}/print`, { method: "PUT", json: { asking: false } })).status,
    ).toBe(403);
    expect((await asBridge(`/api/files/${glass.ring}/downloads`, { method: "POST" })).status).toBe(403);
  });
});

describe("a run of prints with different names", () => {
  it("asks with the idea made just before first, and with the build a person put the last print in", async () => {
    // Made minutes before the run, never printed, and named for the thing the parts belong to.
    const organizer = await build("Cable organizer", "idea");
    const elsewhere = await build("Tugboat for Mila");
    await startedYesterday(elsewhere);

    const first = await bridgePrints("organizer-base-plate(2)");
    const firstOffers = await (
      await request(`/api/attempts/${first.attemptId}/suggestions`, { cookie })
    ).json<PrintSuggestionsResponse>();
    expect(firstOffers.suggestions.map((one) => one.itemId)).toEqual([organizer]);
    expect(firstOffers.suggestions[0]?.reasons.map((reason) => reason.kind)).toEqual(["kin", "fresh"]);
    // Not filed on that alone.
    expect(first.attempt.itemId).toBe(first.ownId);
    expect(first.attempt.print).toMatchObject({ placed: "new", asking: true });

    // A person answers: it goes there (the idea becomes a build). The next print has another name.
    expect((await move(first.attemptId, { targetId: organizer })).status).toBe(200);
    const second = await bridgePrints("organizer-lid(2)");
    const secondOffers = await (
      await request(`/api/attempts/${second.attemptId}/suggestions`, { cookie })
    ).json<PrintSuggestionsResponse>();
    expect(secondOffers.suggestions[0]?.itemId).toBe(organizer);
    expect(secondOffers.suggestions[0]?.reasons.map((reason) => reason.kind)).toContain("run");

    // A print with a name of its own is not pushed there on the run alone.
    const third = await bridgePrints("clip-small");
    const thirdOffers = await (
      await request(`/api/attempts/${third.attemptId}/suggestions`, { cookie })
    ).json<PrintSuggestionsResponse>();
    expect(thirdOffers.suggestions.map((one) => one.itemId)).not.toContain(elsewhere);
    expect(third.attempt.itemId).toBe(third.ownId);
  });

  it("when the same name prints twice, the second joins the first's build (0107) and the idea stays on offer for it", async () => {
    const bracket = await build("Bracket for the shelf", "idea");
    const first = await bridgePrints("shelf-bracket-arm(2)");
    const second = await bridgePrints("shelf-bracket-arm(2)");
    expect(second.attempt.itemId).toBe(first.ownId);
    const { suggestions } = await (
      await request(`/api/attempts/${first.attemptId}/suggestions`, { cookie })
    ).json<PrintSuggestionsResponse>();
    expect(suggestions[0]?.itemId).toBe(bracket);
  });
});

describe("a printer's build left empty", () => {
  it("goes when the print moved into it from another leaves last, though it was made for the first", async () => {
    const target = await build("Cable organizer");
    await startedYesterday(target);
    const first = await bridgePrints("organizer-base-plate(2)");
    const second = await bridgePrints("organizer-lid(2)");
    // The second print is put in the first's build, then the first leaves for the right build: the build stays,
    // the second is in it.
    expect((await move(second.attemptId, { targetId: first.ownId })).status).toBe(200);
    expect((await move(first.attemptId, { targetId: target })).status).toBe(200);
    expect((await request(`/api/items/${first.ownId}`, { cookie, redirect: "manual" })).status).toBe(200);
    // The second leaves too: nothing is in the printer's build any more, so it goes with it, as the other did.
    expect((await move(second.attemptId, { targetId: target })).status).toBe(200);
    expect((await request(`/api/items/${first.ownId}`, { cookie, redirect: "manual" })).status).toBe(308);
    expect((await request(`/api/items/${second.ownId}`, { cookie, redirect: "manual" })).status).toBe(308);
    const live = await (await request("/api/items?stage=building", { cookie })).json<{ items: Item[] }>();
    expect(live.items.map((one) => one.id)).toEqual([target]);
  });

  it("stays when someone wrote in it or renamed it", async () => {
    const target = await build("Cable organizer");
    await startedYesterday(target);
    const first = await bridgePrints("organizer-base-plate(2)");
    const second = await bridgePrints("organizer-lid(2)");
    expect((await move(second.attemptId, { targetId: first.ownId })).status).toBe(200);
    expect((await move(first.attemptId, { targetId: target })).status).toBe(200);
    await request(`/api/items/${first.ownId}`, { method: "PATCH", cookie, json: { title: "Kept for the lids" } });
    expect((await move(second.attemptId, { targetId: target })).status).toBe(200);
    expect((await request(`/api/items/${first.ownId}`, { cookie, redirect: "manual" })).status).toBe(200);
  });
});

describe("what counts as a person placing a print", () => {
  const offersFor = async (attemptId: string) =>
    (await (await request(`/api/attempts/${attemptId}/suggestions`, { cookie })).json<PrintSuggestionsResponse>())
      .suggestions;

  it("counts answering 'its own build' as the run's last placement", async () => {
    const first = await bridgePrints("organizer-base-plate(2)");
    // "Its own build": the print stays where the printer put it, and a person said so.
    const answered = await request(`/api/attempts/${first.attemptId}/print`, {
      method: "PUT",
      cookie,
      json: { asking: false },
    });
    expect(answered.status).toBe(200);
    const second = await bridgePrints("organizer-lid(2)");
    const offers = await offersFor(second.attemptId);
    expect(offers[0]?.itemId).toBe(first.ownId);
    expect(offers[0]?.reasons.map((reason) => reason.kind)).toEqual(expect.arrayContaining(["run", "kin"]));
  });

  it("counts a placement answered after the next print began, when asked later", async () => {
    const organizer = await build("Cable organizer");
    await startedYesterday(organizer);
    // Two prints back to back, both waiting; then a person answers the first (and only the first).
    const first = await bridgePrints("organizer-base-plate(2)");
    const second = await bridgePrints("organizer-lid(2)");
    // Nothing yet: the build is a plain old one with a word in common.
    expect((await offersFor(second.attemptId)).find((one) => one.itemId === organizer)).toBeUndefined();
    expect((await move(first.attemptId, { targetId: organizer })).status).toBe(200);
    // The first's answer came an hour and a half after the second began: the run counts when it is asked about again.
    await env.DB.prepare("UPDATE attempts SET printed_at = printed_at - ? WHERE id = ?")
      .bind(90 * 60_000, second.attemptId)
      .run();
    const offers = await offersFor(second.attemptId);
    expect(offers[0]?.itemId).toBe(organizer);
    expect(offers[0]?.reasons[0]).toMatchObject({ kind: "run", after: true });
    // But the filing of a print only knows what was placed before it began.
    const third = await bridgePrints("organizer-clip(2)");
    expect(third.attempt.itemId).toBe(third.ownId);
  });
});

describe("a printer's build left by the last print that was moved in", () => {
  /** P2 is moved into P1's build X, P1 goes to T, then P2 goes to U. */
  async function crossed() {
    const t = await build("Cable organizer");
    await startedYesterday(t);
    const u = await build("Spare organizer");
    await startedYesterday(u);
    const p1 = await bridgePrints("organizer-base-plate(2)");
    const p2 = await bridgePrints("organizer-lid(2)");
    expect((await move(p2.attemptId, { targetId: p1.ownId })).status).toBe(200);
    expect((await move(p1.attemptId, { targetId: t })).status).toBe(200);
    const last = await move(p2.attemptId, { targetId: u });
    expect(last.status).toBe(200);
    return { t, u, p1, p2, last: await last.json<MoveAttemptResponse>() };
  }

  it("is merged into where the print it was made for is now, so its address finds that print", async () => {
    const { t, p1, last } = await crossed();
    expect(last.from).toBeNull();
    const redirect = await request(`/api/items/${p1.ownId}`, { cookie, redirect: "manual" });
    expect(redirect.status).toBe(308);
    expect(redirect.headers.get("location")).toContain(t);
  });

  it("comes back with the print when the first move is undone, though a later move took the build", async () => {
    const { t, p1 } = await crossed();
    const undone = await request(`/api/attempts/${p1.attemptId}/unmove`, { method: "POST", cookie });
    expect(undone.status).toBe(200);
    const back = await undone.json<MoveAttemptResponse>();
    expect(back.attempt.itemId).toBe(p1.ownId);
    expect(back.to.id).toBe(p1.ownId);
    expect((await request(`/api/items/${p1.ownId}`, { cookie, redirect: "manual" })).status).toBe(200);
    expect((await itemOf(t)).attempts).toEqual([]);
  });

  it("still refuses to bring back a build a person deleted", async () => {
    const t = await build("Cable organizer");
    await startedYesterday(t);
    const p1 = await bridgePrints("organizer-base-plate(2)");
    const p2 = await bridgePrints("organizer-lid(2)");
    await move(p2.attemptId, { targetId: p1.ownId });
    await move(p1.attemptId, { targetId: t });
    await request(`/api/items/${p1.ownId}`, { method: "DELETE", cookie });
    const undone = await request(`/api/attempts/${p1.attemptId}/unmove`, { method: "POST", cookie });
    expect([404, 409]).toContain(undone.status);
  });
});

describe("answering how it went answers 'Which build is this?' (decision 0104)", () => {
  const answer = (attemptId: string, outcome = "success") =>
    request(`/api/attempts/${attemptId}`, { method: "PATCH", cookie, json: { outcome } });
  const offersFor = async (attemptId: string) =>
    (await (await request(`/api/attempts/${attemptId}/suggestions`, { cookie })).json<PrintSuggestionsResponse>())
      .suggestions;
  const printOf = async (itemId: string, attemptId: string) =>
    (await itemOf(itemId)).attempts?.find((one) => one.id === attemptId)?.print;

  it("settles the question where the print is, by the person who answered, and moves nothing", async () => {
    const first = await bridgePrints("zzq-widget(2)");
    expect(first.attempt.print).toMatchObject({ placed: "new", asking: true });
    expect((await answer(first.attemptId)).status).toBe(200);
    expect(await printOf(first.ownId, first.attemptId)).toMatchObject({ asking: false });
    const row = await env.DB.prepare("SELECT asking, settled_by, settled_at FROM print_jobs WHERE attempt_id = ?")
      .bind(first.attemptId)
      .first<{ asking: number; settled_by: string | null; settled_at: number | null }>();
    expect(row?.asking).toBe(0);
    expect(row?.settled_by).toBeTruthy();
    expect(row?.settled_at).toBeTruthy();
    expect((await itemOf(first.ownId)).id).toBe(first.ownId);
  });

  it("settles it for a finish from the nudge too, and not for an agent's answer", async () => {
    const viaFinish = await bridgePrints("zzq-clip(2)");
    const finished = await request(`/api/attempts/${viaFinish.attemptId}/finish`, {
      method: "POST",
      cookie,
      json: { outcome: "partial" },
    });
    expect(finished.status).toBe(200);
    expect(await printOf(viaFinish.ownId, viaFinish.attemptId)).toMatchObject({ asking: false });

    // The bridge's own token is not a person: its answer leaves the question asked.
    const byAgent = await bridgePrints("zzq-hook(2)");
    const said = await asBridge(`/api/attempts/${byAgent.attemptId}`, {
      method: "PATCH",
      json: { outcome: "success" },
    });
    expect(said.status).toBe(200);
    expect(await printOf(byAgent.ownId, byAgent.attemptId)).toMatchObject({ asking: true });
  });

  it("leaves a print that moved before it was answered alone, and an answer given twice changes nothing", async () => {
    const planter = await build("Herb planter");
    await startedYesterday(planter);
    const first = await bridgePrints("trellis-a(2)");
    expect((await move(first.attemptId, { targetId: planter })).status).toBe(200);
    expect((await answer(first.attemptId)).status).toBe(200);
    const before = await env.DB.prepare("SELECT settled_at FROM print_jobs WHERE attempt_id = ?")
      .bind(first.attemptId)
      .first<{ settled_at: number }>();
    expect((await answer(first.attemptId, "partial")).status).toBe(200);
    const after = await env.DB.prepare("SELECT settled_at FROM print_jobs WHERE attempt_id = ?")
      .bind(first.attemptId)
      .first<{ settled_at: number }>();
    expect(after?.settled_at).toBe(before?.settled_at);
  });

  it("next print of the same name, after a print in a build of its own was answered: filed there, as a reprint (0096)", async () => {
    const first = await bridgePrints("zzq-widget(2)");
    expect((await answer(first.attemptId)).status).toBe(200);
    const second = await bridgePrints("zzq-widget(2)");
    // Nothing else in the notebook has anything going for it, and the name is the earlier print's to the letter.
    expect(second.attempt.itemId).toBe(first.ownId);
    expect(second.attempt.print).toMatchObject({ asking: false });
  });

  it("next print of the same name, after a print the matcher only guessed a build for was answered: asks, offering both", async () => {
    const planter = await build("Herb planter");
    await startedYesterday(planter);
    await keepFile(planter, "planter-v2.3mf");
    const first = await bridgePrints("planter-v2(2)");
    expect(first.attempt.print).toMatchObject({ placed: "new", asking: true });
    expect((await offersFor(first.attemptId))[0]?.itemId).toBe(planter);
    // Answered how it went, the question not touched: it stays in the printer's build.
    expect((await answer(first.attemptId)).status).toBe(200);
    const second = await bridgePrints("planter-v2(2)");
    // Never filed silently into either: the print asks, with the herb planter and the first print's build.
    expect(second.attempt.itemId).toBe(second.ownId);
    expect(second.attempt.print).toMatchObject({ placed: "new", asking: true });
    const ids = (await offersFor(second.attemptId)).map((one) => one.itemId);
    expect(ids).toEqual(expect.arrayContaining([planter, first.ownId]));
  });

  it("counts Claude's pick as a guess even when the matcher scores it 0: the next print of the name asks (decision 0104)", async () => {
    const tea = await build("Tea bag holder");
    await startedYesterday(tea);
    const first = await bridgePrints("zzq-widget(2)");
    // Claude's second opinion offered the tea bag holder on the card, which the matcher's own score could not.
    await env.DB.prepare(
      "INSERT INTO print_match_runs (attempt_id, status, item_id, reason, created_at, ran_at) VALUES (?, 'picked', ?, 'it fits best', ?, ?)",
    )
      .bind(first.attemptId, tea, Date.now(), Date.now())
      .run();
    expect((await offersFor(first.attemptId))[0]?.itemId).toBe(tea);
    expect((await answer(first.attemptId)).status).toBe(200);
    const row = await env.DB.prepare("SELECT answered_unsure FROM print_jobs WHERE attempt_id = ?")
      .bind(first.attemptId)
      .first<{ answered_unsure: number }>();
    expect(row?.answered_unsure).toBe(1);
    // Decision 0107: the next print of the name joins the printer's build of the first, where the question still stands
    // (never the tea bag holder: nobody said the first print is that), and the first print's guess stays on offer.
    const second = await bridgePrints("zzq-widget(2)");
    expect(second.attempt.itemId).toBe(first.ownId);
    expect(second.attempt.print).toMatchObject({ placed: "matched", asking: false });
    expect((await offersFor(first.attemptId))[0]?.itemId).toBe(tea);
  });

  it("brings the question back when the answer is withdrawn, and only an answer's settle", async () => {
    const first = await bridgePrints("zzq-widget(2)");
    expect((await answer(first.attemptId)).status).toBe(200);
    expect(await printOf(first.ownId, first.attemptId)).toMatchObject({ asking: false });
    const cleared = await request(`/api/attempts/${first.attemptId}`, {
      method: "PATCH",
      cookie,
      json: { outcome: null },
    });
    expect(cleared.status).toBe(200);
    expect(await printOf(first.ownId, first.attemptId)).toMatchObject({ asking: true });
    const row = await env.DB.prepare(
      "SELECT settled_by, settled_at, answered_unsure FROM print_jobs WHERE attempt_id = ?",
    )
      .bind(first.attemptId)
      .first<{ settled_by: string | null; settled_at: number | null; answered_unsure: number }>();
    expect(row).toEqual({ settled_by: null, settled_at: null, answered_unsure: 0 });
    // The question is open again: the next print of the name joins that build (decision 0107).
    const second = await bridgePrints("zzq-widget(2)");
    expect(second.attempt.itemId).toBe(first.ownId);

    // A "Keep it as its own" stays when an outcome is cleared later: it was not the answer's settle.
    const kept = await bridgePrints("zzq-clip(2)");
    await request(`/api/attempts/${kept.attemptId}/print`, { method: "PUT", cookie, json: { asking: false } });
    await answer(kept.attemptId);
    await request(`/api/attempts/${kept.attemptId}`, { method: "PATCH", cookie, json: { outcome: null } });
    expect(await printOf(kept.ownId, kept.attemptId)).toMatchObject({ asking: false });
  });

  it("a person's placement in the printer's own build clears the doubt (Another build, then a new build)", async () => {
    const planter = await build("Herb planter");
    await startedYesterday(planter);
    await keepFile(planter, "planter-v2.3mf");
    const first = await bridgePrints("planter-v2(2)");
    expect((await answer(first.attemptId)).status).toBe(200);
    const flag = () =>
      env.DB.prepare("SELECT answered_unsure FROM print_jobs WHERE attempt_id = ?")
        .bind(first.attemptId)
        .first<{ answered_unsure: number }>();
    expect((await flag())?.answered_unsure).toBe(1);
    expect((await move(first.attemptId, { targetId: planter })).status).toBe(200);
    // Moved away: the doubt is not read while the print is elsewhere, and "a new build" brings its own build back.
    expect((await move(first.attemptId, { newBuild: { id: uuid() } })).status).toBe(200);
    expect((await flag())?.answered_unsure).toBe(0);
  });

  it("does not settle on an answer that an agent gave first", async () => {
    const first = await bridgePrints("zzq-hook(2)");
    // The agent's answer lands first; the person's finish then finds an outcome already there and changes nothing.
    await asBridge(`/api/attempts/${first.attemptId}`, { method: "PATCH", json: { outcome: "success" } });
    const late = await request(`/api/attempts/${first.attemptId}/finish`, {
      method: "POST",
      cookie,
      json: { outcome: "partial" },
    });
    expect(late.status).toBe(200);
    expect(await printOf(first.ownId, first.attemptId)).toMatchObject({ asking: true });
  });

  it("a move's Undo gives the answer's settle back: clearing the outcome then asks again", async () => {
    const planter = await build("Herb planter");
    await startedYesterday(planter);
    const first = await bridgePrints("zzq-widget(2)");
    expect((await answer(first.attemptId)).status).toBe(200);
    expect((await move(first.attemptId, { targetId: planter })).status).toBe(200);
    const undone = await request(`/api/attempts/${first.attemptId}/unmove`, { method: "POST", cookie });
    expect(undone.status).toBe(200);
    expect(await printOf(first.ownId, first.attemptId)).toMatchObject({ asking: false });
    await request(`/api/attempts/${first.attemptId}`, { method: "PATCH", cookie, json: { outcome: null } });
    expect(await printOf(first.ownId, first.attemptId)).toMatchObject({ asking: true });
  });
});

describe("an identical reprint joins the printer's build for the print it repeats (decision 0107)", () => {
  const answer = (attemptId: string, outcome = "success") =>
    request(`/api/attempts/${attemptId}`, { method: "PATCH", cookie, json: { outcome } });
  const printOf = async (itemId: string, attemptId: string) =>
    (await itemOf(itemId)).attempts?.find((one) => one.id === attemptId)?.print;
  const askingIn = async (itemId: string) =>
    ((await itemOf(itemId)).attempts ?? []).filter((one) => one.print?.asking).map((one) => one.id);
  const attemptsIn = async (itemId: string) => ((await itemOf(itemId)).attempts ?? []).map((one) => one.id).sort();
  const unmove = (attemptId: string) => request(`/api/attempts/${attemptId}/unmove`, { method: "POST", cookie });

  /** Three prints named alike, each filed by the bridge: the first asks, the others join it. */
  async function three(name = "Haarreif_2027") {
    const first = await bridgePrints(name);
    const second = await bridgePrints(name);
    const third = await bridgePrints(name);
    return { first, second, third };
  }

  it("files the reprint in the build that still asks, as a new attempt, and the question stays one", async () => {
    const { first, second, third } = await three();
    expect(first.attempt.print).toMatchObject({ placed: "new", asking: true });
    for (const next of [second, third]) {
      expect(next.attempt.itemId).toBe(first.ownId);
      expect(next.attempt.print).toMatchObject({ placed: "matched", asking: false });
      expect(next.attempt.print?.reasons[0]).toMatchObject({ kind: "printed", exact: true, own: true });
    }
    // Each reprint's own build went into the first (the bridge finds its print through it); nothing is settled.
    expect((await itemOf(second.ownId)).id).toBe(first.ownId);
    expect(await attemptsIn(first.ownId)).toEqual([first.attemptId, second.attemptId, third.attemptId].sort());
    expect(await askingIn(first.ownId)).toEqual([first.attemptId]);
    const settled = await env.DB.prepare("SELECT count(*) AS n FROM print_jobs WHERE settled_at IS NOT NULL").first<{
      n: number;
    }>();
    expect(settled?.n).toBe(0);
  });

  it("still joins when the first print was answered 'unsure' (a guess it was never put in)", async () => {
    const planter = await build("Herb planter");
    await startedYesterday(planter);
    await keepFile(planter, "other-thing.3mf");
    const first = await bridgePrints("Haarreif_2027", { name: "Haarreif_2027", estimateMinutes: 30 });
    // A guess exists for it: Claude's pick.
    await env.DB.prepare(
      "INSERT INTO print_match_runs (attempt_id, status, item_id, reason, created_at, ran_at) VALUES (?, 'picked', ?, 'fits', ?, ?)",
    )
      .bind(first.attemptId, planter, Date.now(), Date.now())
      .run();
    expect((await answer(first.attemptId)).status).toBe(200);
    const flag = await env.DB.prepare("SELECT answered_unsure FROM print_jobs WHERE attempt_id = ?")
      .bind(first.attemptId)
      .first<{ answered_unsure: number }>();
    expect(flag?.answered_unsure).toBe(1);
    const second = await bridgePrints("Haarreif_2027");
    expect(second.attempt.itemId).toBe(first.ownId);
    expect(second.attempt.print).toMatchObject({ placed: "matched", asking: false });
    // The build asks again, once, on the first print: the join settled nothing and nobody is left unasked.
    expect(await askingIn(first.ownId)).toEqual([first.attemptId]);
    const third = await bridgePrints("Haarreif_2027");
    expect(third.attempt.itemId).toBe(first.ownId);
    expect(await askingIn(first.ownId)).toEqual([first.attemptId]);
    // Answered again by a move: unsure, so the reprints go with it.
    expect((await move(first.attemptId, { targetId: planter })).status).toBe(200);
    expect(await attemptsIn(planter)).toEqual([first.attemptId, second.attemptId, third.attemptId].sort());
  });

  it("answering the question (a move) takes every print of the build, and Undo brings them all back", async () => {
    const planter = await build("Herb planter");
    await startedYesterday(planter);
    const { first, second, third } = await three();
    const moved = await move(first.attemptId, { targetId: planter });
    expect(moved.status).toBe(200);
    expect(await attemptsIn(planter)).toEqual([first.attemptId, second.attemptId, third.attemptId].sort());
    expect(await askingIn(planter)).toEqual([]);
    // The printer's build went with them, merged into where its print is now.
    expect((await itemOf(first.ownId)).id).toBe(planter);
    expect((await itemOf(second.ownId)).id).toBe(planter);

    const undone = await unmove(first.attemptId);
    expect(undone.status).toBe(200);
    expect(await attemptsIn(first.ownId)).toEqual([first.attemptId, second.attemptId, third.attemptId].sort());
    expect(await attemptsIn(planter)).toEqual([]);
    expect(await askingIn(first.ownId)).toEqual([first.attemptId]);
    expect(await printOf(first.ownId, second.attemptId)).toMatchObject({ placed: "matched", asking: false });
  });

  it("keeps each print's photos in order after the build's own when they go", async () => {
    const planter = await build("Herb planter");
    await startedYesterday(planter);
    const { first, second } = await three();
    expect((await uploadPhoto(first.ownId, uuid(), cookie, { attemptId: first.attemptId })).status).toBe(201);
    expect((await uploadPhoto(first.ownId, uuid(), cookie, { attemptId: second.attemptId })).status).toBe(201);
    expect((await move(first.attemptId, { targetId: planter })).status).toBe(200);
    const photos = (await itemOf(planter)).photos;
    expect(photos.map((photo) => photo.attemptId)).toEqual([first.attemptId, second.attemptId]);
    expect((await unmove(first.attemptId)).status).toBe(200);
    expect((await itemOf(first.ownId)).photos.map((photo) => photo.attemptId)).toEqual([
      first.attemptId,
      second.attemptId,
    ]);
  });

  it("a reprint moved out on its own leaves the build and the question where they are", async () => {
    const planter = await build("Herb planter");
    await startedYesterday(planter);
    const { first, second } = await three();
    expect((await move(second.attemptId, { targetId: planter })).status).toBe(200);
    expect(await attemptsIn(planter)).toEqual([second.attemptId]);
    expect(await askingIn(first.ownId)).toEqual([first.attemptId]);
  });

  it("undo is refused once the print moved on, and the reprints stay where they went", async () => {
    const planter = await build("Herb planter");
    await startedYesterday(planter);
    const other = await build("Garden box");
    await startedYesterday(other);
    const { first, second } = await three();
    expect((await move(first.attemptId, { targetId: planter })).status).toBe(200);
    expect((await move(first.attemptId, { targetId: other })).status).toBe(200);
    expect((await unmove(first.attemptId)).status).toBe(200);
    expect(await attemptsIn(planter)).toContain(second.attemptId);
  });

  it("joins the oldest when two builds of the printer's still ask for a print of that name (decision 0108)", async () => {
    const a = await bridgePrints("Haarreif_2027");
    // Long ago, so the second print asks for a build of its own instead of joining; then both are recent.
    await env.DB.prepare("UPDATE attempts SET printed_at = ? WHERE id = ?")
      .bind(Date.now() - 8 * 24 * 60 * 60_000, a.attemptId)
      .run();
    const b = await bridgePrints("Haarreif_2027");
    expect(b.attempt.print).toMatchObject({ placed: "new", asking: true });
    await env.DB.prepare("UPDATE attempts SET printed_at = ? WHERE id = ?")
      .bind(Date.now() - 3 * 24 * 60 * 60_000, a.attemptId)
      .run();
    const c = await bridgePrints("Haarreif_2027");
    expect(c.attempt.itemId).toBe(a.ownId);
    expect(c.attempt.print).toMatchObject({ placed: "matched", asking: false });
    expect(await askingIn(a.ownId)).toEqual([a.attemptId]);
    expect(await askingIn(b.ownId)).toEqual([b.attemptId]);
  });

  it("never files a reprint into a build a person has not placed when that is a different build from the printer's own", async () => {
    // A print a person moved into another build, which still asks about its own: the name is not the printer's own.
    const planter = await build("Herb planter");
    await startedYesterday(planter);
    const own = await bridgePrints("Haarreif_2027");
    const other = await bridgePrints("planter-part-xyz");
    expect((await move(other.attemptId, { targetId: own.ownId })).status).toBe(200);
    const reprint = await bridgePrints("planter-part-xyz");
    // The moved-in print's name counts for nothing in a build that still asks: it asks, and files nowhere.
    expect(reprint.attempt.itemId).toBe(reprint.ownId);
    expect(reprint.attempt.print).toMatchObject({ placed: "new", asking: true });
  });

  it("asks about a reprint a long time after: the file of that name may be another thing", async () => {
    const first = await bridgePrints("Haarreif_2027");
    await env.DB.prepare("UPDATE attempts SET printed_at = ? WHERE id = ?")
      .bind(Date.now() - 8 * 24 * 60 * 60_000, first.attemptId)
      .run();
    const later = await bridgePrints("Haarreif_2027");
    expect(later.attempt.itemId).toBe(later.ownId);
    expect(later.attempt.print).toMatchObject({ placed: "new", asking: true });
  });

  it("asks about a name that is only like the print's (a version), and about a one-word name", async () => {
    await bridgePrints("cable-comb-v2");
    const v3 = await bridgePrints("cable-comb-v3");
    expect(v3.attempt.print).toMatchObject({ placed: "new", asking: true });
    await bridgePrints("Ring");
    const again = await bridgePrints("Ring");
    expect(again.attempt.print).toMatchObject({ placed: "new", asking: true });
  });
});

describe("Undo of a move into a new build, with reprints along (decision 0107)", () => {
  it("takes the new build away again once every print is back", async () => {
    const first = await bridgePrints("Haarreif_2027");
    const second = await bridgePrints("Haarreif_2027");
    const newId = uuid();
    expect((await move(first.attemptId, { newBuild: { id: newId, title: "Headband" } })).status).toBe(200);
    expect((await itemOf(newId)).attempts?.length).toBe(2);
    expect((await request(`/api/attempts/${first.attemptId}/unmove`, { method: "POST", cookie })).status).toBe(200);
    const row = await env.DB.prepare("SELECT deleted_at FROM items WHERE id = ?")
      .bind(newId)
      .first<{ deleted_at: number | null }>();
    expect(row?.deleted_at).not.toBeNull();
    expect((await itemOf(first.ownId)).attempts?.map((one) => one.id).sort()).toEqual(
      [first.attemptId, second.attemptId].sort(),
    );
  });
});

describe("rides are tied to their own move, and the build's question never goes missing (decision 0107)", () => {
  const unmove = (attemptId: string) => request(`/api/attempts/${attemptId}/unmove`, { method: "POST", cookie });
  const attemptsIn = async (itemId: string) => ((await itemOf(itemId)).attempts ?? []).map((one) => one.id).sort();
  const askingIn = async (itemId: string) =>
    ((await itemOf(itemId)).attempts ?? []).filter((one) => one.print?.asking).map((one) => one.id);

  async function three() {
    const first = await bridgePrints("Haarreif_2027");
    const second = await bridgePrints("Haarreif_2027");
    const third = await bridgePrints("Haarreif_2027");
    return { first, second, third };
  }

  it("Undo of a later move of the print brings back only what that move took", async () => {
    const t = await build("Headband T");
    await startedYesterday(t);
    const u = await build("Headband U");
    await startedYesterday(u);
    const { first, second, third } = await three();
    expect((await move(first.attemptId, { targetId: t })).status).toBe(200);
    // The print goes T to U and back to T alone: the reprints rode only the first move.
    expect((await move(first.attemptId, { targetId: u })).status).toBe(200);
    expect((await move(first.attemptId, { targetId: t })).status).toBe(200);
    expect((await unmove(first.attemptId)).status).toBe(200);
    expect(await attemptsIn(u)).toEqual([first.attemptId]);
    expect(await attemptsIn(t)).toEqual([second.attemptId, third.attemptId].sort());
  });

  it("Undo leaves a reprint that was moved on its own meanwhile where it is", async () => {
    const t = await build("Headband T");
    await startedYesterday(t);
    const other = await build("Garden box");
    await startedYesterday(other);
    const { first, second, third } = await three();
    expect((await move(first.attemptId, { targetId: t })).status).toBe(200);
    expect((await move(second.attemptId, { targetId: other })).status).toBe(200);
    expect((await unmove(first.attemptId)).status).toBe(200);
    expect(await attemptsIn(other)).toEqual([second.attemptId]);
    expect(await attemptsIn(first.ownId)).toEqual([first.attemptId, third.attemptId].sort());
  });

  it("when the print that asks is deleted, the oldest reprint takes the question; restoring gives it back", async () => {
    const { first, second, third } = await three();
    expect((await request(`/api/attempts/${first.attemptId}`, { method: "DELETE", cookie })).status).toBe(204);
    expect(await askingIn(first.ownId)).toEqual([second.attemptId]);
    // The next identical print joins the build (not 0096's silent reprint filing: the question stands).
    const fourth = await bridgePrints("Haarreif_2027");
    expect(fourth.attempt.itemId).toBe(first.ownId);
    expect(await askingIn(first.ownId)).toEqual([second.attemptId]);
    expect((await request(`/api/attempts/${first.attemptId}/restore`, { method: "POST", cookie })).status).toBe(200);
    expect(await askingIn(first.ownId)).toEqual([first.attemptId]);
    expect(third.attempt.itemId).toBe(first.ownId);
  });

  it("answering by a move takes the promoted print and the others along after the first was deleted", async () => {
    const planter = await build("Herb planter");
    await startedYesterday(planter);
    const { first, second, third } = await three();
    await request(`/api/attempts/${first.attemptId}`, { method: "DELETE", cookie });
    expect((await move(second.attemptId, { targetId: planter })).status).toBe(200);
    expect(await attemptsIn(planter)).toEqual([second.attemptId, third.attemptId].sort());
  });

  it("a joining reprint does not re-ask an unsure print that was moved out of the build", async () => {
    const first = await bridgePrints("Haarreif_2027");
    const second = await bridgePrints("Haarreif_2027");
    // Out of the build (deleted here; a move leaves the same trace): its job still names the build, flagged unsure.
    expect((await request(`/api/attempts/${second.attemptId}`, { method: "DELETE", cookie })).status).toBe(204);
    await env.DB.prepare("UPDATE print_jobs SET answered_unsure = 1, own_item_id = NULL WHERE attempt_id = ?")
      .bind(second.attemptId)
      .run();
    const third = await bridgePrints("Haarreif_2027");
    expect(third.attempt.itemId).toBe(first.ownId);
    const row = await env.DB.prepare("SELECT asking FROM print_jobs WHERE attempt_id = ?")
      .bind(second.attemptId)
      .first<{ asking: number }>();
    expect(row?.asking).toBe(0);
  });
});

describe("review round on decision 0107", () => {
  const unmove = (attemptId: string) => request(`/api/attempts/${attemptId}/unmove`, { method: "POST", cookie });
  const attemptsIn = async (itemId: string) => ((await itemOf(itemId)).attempts ?? []).map((one) => one.id).sort();
  const askingIn = async (itemId: string) =>
    ((await itemOf(itemId)).attempts ?? []).filter((one) => one.print?.asking).map((one) => one.id);
  const del = (attemptId: string) => request(`/api/attempts/${attemptId}`, { method: "DELETE", cookie });
  const rows = (sqlText: string, ...binds: unknown[]) =>
    env.DB.prepare(sqlText)
      .bind(...binds)
      .first<Record<string, unknown>>();

  it("1: a print the app placed in the build never takes the question when the print that asks leaves", async () => {
    const first = await bridgePrints("lotus_white_yellow");
    const ago = Date.now() - 3 * 60 * 60_000;
    await env.DB.prepare("UPDATE attempts SET created_at = ?, printed_at = ? WHERE id = ?")
      .bind(ago, ago, first.attemptId)
      .run();
    const fileId = await keepFile(first.ownId, "lotus_holder_recessed.3mf", 9, 60_000);
    await request(`/api/files/${fileId}/downloads`, { method: "POST", cookie });
    const placed = await bridgePrints("lotus_holder_recessed");
    expect(placed.attempt.itemId).toBe(first.ownId);
    expect((await del(first.attemptId)).status).toBe(204);
    expect(await askingIn(first.ownId)).toEqual([]);
    const job = await rows("SELECT asking FROM print_jobs WHERE attempt_id = ?", placed.attemptId);
    expect(job?.asking).toBe(0);
  });

  it("2: a deleted reprint keeps its build alive when the first print is answered, and restores into it", async () => {
    const planter = await build("Herb planter");
    await startedYesterday(planter);
    const first = await bridgePrints("Haarreif_2027");
    const second = await bridgePrints("Haarreif_2027");
    expect((await del(second.attemptId)).status).toBe(204);
    expect((await move(first.attemptId, { targetId: planter })).status).toBe(200);
    // The build did not merge away with the deleted reprint in it.
    expect((await request(`/api/items/${first.ownId}`, { cookie, redirect: "manual" })).status).toBe(200);
    expect((await request(`/api/attempts/${second.attemptId}/restore`, { method: "POST", cookie })).status).toBe(200);
    expect(await attemptsIn(first.ownId)).toEqual([second.attemptId]);
  });

  it("3: Undo leaves a reprint deleted meanwhile, and its photo, together where they are", async () => {
    const planter = await build("Herb planter");
    await startedYesterday(planter);
    const first = await bridgePrints("Haarreif_2027");
    const second = await bridgePrints("Haarreif_2027");
    expect((await uploadPhoto(first.ownId, uuid(), cookie, { attemptId: second.attemptId })).status).toBe(201);
    expect((await move(first.attemptId, { targetId: planter })).status).toBe(200);
    expect((await del(second.attemptId)).status).toBe(204);
    expect((await unmove(first.attemptId)).status).toBe(200);
    const home = await rows("SELECT item_id FROM attempts WHERE id = ?", second.attemptId);
    const photo = await rows("SELECT item_id FROM photos WHERE attempt_id = ?", second.attemptId);
    expect(photo?.item_id).toBe(home?.item_id);
    expect(home?.item_id).toBe(planter);
  });

  it("4: a reprint filed while the print that asks is answered is filed as a print of its own that asks", async () => {
    const planter = await build("Herb planter");
    await startedYesterday(planter);
    const first = await bridgePrints("Haarreif_2027");
    // The bridge's next print: its build made, the matcher read the build that still asks...
    const ownId = uuid();
    expect(
      (await asBridge("/api/items", { method: "POST", json: { id: ownId, title: "Haarreif_2027", stage: "building" } }))
        .status,
    ).toBe(201);
    const db = getDb(env.DB);
    const item = await db.select().from(items).where(eq(items.id, ownId)).get();
    const agent = await env.DB.prepare("SELECT agent_id FROM bridge").first<{ agent_id: string }>();
    const filing = await fileThePrint(
      db,
      agent?.agent_id ?? "",
      item as never,
      { name: "Haarreif_2027" },
      Date.now(),
      new Date(),
    );
    expect(filing && !filing.calibration && filing.target.id).toBe(first.ownId);
    // ...and then the answer lands: the first print goes to the herb planter, its build merges away.
    expect((await move(first.attemptId, { targetId: planter })).status).toBe(200);
    // The insert and the filing's statements now run.
    const attemptId = uuid();
    const user = await env.DB.prepare("SELECT id FROM users LIMIT 1").first<{ id: string }>();
    if (!filing || filing.calibration) throw new Error("not filed");
    await db.batch([
      db.insert(attempts).values({
        id: attemptId,
        itemId: filing.target.id,
        printedAt: new Date(),
        createdVia: agent?.agent_id,
        createdBy: user?.id ?? "",
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      ...filing.statements(attemptId, { kind: "agent", id: agent?.agent_id ?? "" }),
    ] as never);
    const home = await rows("SELECT item_id FROM attempts WHERE id = ?", attemptId);
    expect(home?.item_id).toBe(ownId);
    const job = await rows("SELECT placed, asking, item_id FROM print_jobs WHERE attempt_id = ?", attemptId);
    expect(job).toMatchObject({ placed: "new", asking: 1, item_id: ownId });
    expect((await itemOf(ownId)).id).toBe(ownId);
  });

  it("5a: Undo of an answer gives the question back to one print, and answering it takes the rest", async () => {
    const planter = await build("Herb planter");
    await startedYesterday(planter);
    const { first, second, third } = await (async () => {
      const a = await bridgePrints("Haarreif_2027");
      const b = await bridgePrints("Haarreif_2027");
      const c = await bridgePrints("Haarreif_2027");
      return { first: a, second: b, third: c };
    })();
    // A reprint holding the question beside the first, as a race leaves it.
    await env.DB.prepare("UPDATE print_jobs SET asking = 1 WHERE attempt_id = ?").bind(second.attemptId).run();
    expect((await move(first.attemptId, { targetId: planter })).status).toBe(200);
    expect(await attemptsIn(planter)).toEqual([first.attemptId, second.attemptId, third.attemptId].sort());
    expect((await unmove(first.attemptId)).status).toBe(200);
    expect(await askingIn(first.ownId)).toEqual([first.attemptId]);
  });

  it("restoring a reprint that took the question over keeps it asking, and demotes only newer askers", async () => {
    const first = await bridgePrints("Haarreif_2027");
    const second = await bridgePrints("Haarreif_2027");
    const third = await bridgePrints("Haarreif_2027");
    // Distinct start times, oldest first (the matcher orders by them).
    for (const [i, one] of [first, second, third].entries()) {
      await env.DB.prepare("UPDATE attempts SET printed_at = ? WHERE id = ?")
        .bind(Date.now() - (3 - i) * 60 * 60_000, one.attemptId)
        .run();
    }
    expect((await del(first.attemptId)).status).toBe(204);
    expect((await del(second.attemptId)).status).toBe(204);
    expect(await askingIn(first.ownId)).toEqual([third.attemptId]);
    expect((await request(`/api/attempts/${second.attemptId}/restore`, { method: "POST", cookie })).status).toBe(200);
    expect(await askingIn(first.ownId)).toEqual([second.attemptId]);
  });

  it("5b: deleting a print whose question was answered unsure does not bring the question back", async () => {
    const first = await bridgePrints("Haarreif_2027");
    const second = await bridgePrints("Haarreif_2027");
    await env.DB.prepare("UPDATE print_jobs SET asking = 0, answered_unsure = 1 WHERE attempt_id = ?")
      .bind(first.attemptId)
      .run();
    expect((await del(first.attemptId)).status).toBe(204);
    expect(await askingIn(first.ownId)).toEqual([]);
    expect(second.attempt.itemId).toBe(first.ownId);
  });

  it("5c: another plate of one file joins, and says so", async () => {
    const first = await bridgePrints("Taca_-_amendoins_plate_1");
    const second = await bridgePrints("Taca_-_amendoins_plate_2");
    expect(second.attempt.itemId).toBe(first.ownId);
    expect(second.attempt.print?.reasons[0]).toMatchObject({ kind: "printed", own: true, plate: 2 });
  });
});

import { env } from "cloudflare:workers";
import { unzipSync } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import type { AgentScope, NewTokenResponse } from "../../src/shared/agents.ts";
import type { AttemptResponse, ItemFileResponse, ItemResponse, RecipeResponse } from "../../src/shared/api.ts";
import type { Change } from "../../src/shared/changes.ts";
import type { OpenLinkResponse } from "../../src/shared/open-link.ts";
import { DEFAULT_SLICING } from "../../src/shared/slicing/defaults.ts";
import type { SlicingSettings } from "../../src/shared/slicing/settings.ts";
import type { FileSlice } from "../../src/shared/slicing/types.ts";
import { signOpenLink, verifyOpenLink } from "../../src/worker/open-link.ts";
import { PURGE_AFTER_MS, purgeDeleted } from "../../src/worker/photos.ts";
import { slicedOut } from "../../src/worker/sliced-out.ts";
import { slicedTag } from "../fixtures/models/sliced-before-fix.ts";
import { bambuStudioProblems } from "../unit/slicing/bambu-rules.ts";
import { addUser, request, resetDb, signIn } from "./helpers.ts";

/** Models: an .stl or plain .3mf kept as it is, sliced in the browser, its .gcode.3mf kept beside it (decision 0046). */

let cookie: string;

beforeEach(async () => {
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  cookie = await signIn("alex", "correct horse");
});

const uuid = () => crypto.randomUUID();
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const STL = new TextEncoder().encode("solid cube\nendsolid cube\n");
const SLICED = new Uint8Array([0x50, 0x4b, 3, 4, 9, 9]);

async function idea() {
  const response = await request("/api/items", { method: "POST", cookie, json: { id: uuid(), note: "x" } });
  return (await response.json<ItemResponse>()).item;
}

function modelForm(options: { name?: string; bytes?: Uint8Array | null } = {}) {
  const name = options.name ?? "Benchy.stl";
  const bytes = options.bytes === undefined ? STL : options.bytes;
  const body = new FormData();
  body.set("name", name);
  body.set("size", String(bytes?.length ?? 0));
  body.set("plate", "1");
  body.set("plateCount", "1");
  body.set("prefill", "{}");
  body.set("kind", "model");
  if (bytes) body.set("file", new File([bytes], name));
  return body;
}

const settings = {
  machine: "Bambu Lab X2D 0.4 nozzle",
  process: "0.20mm Standard @BBL X2D",
  filaments: ["Bambu PLA Basic @BBL X2D 0.4 nozzle"],
  layerHeight: 0.2,
  materials: ["PLA"],
  bedType: "Textured PEI Plate",
  supports: false,
  scale: 100,
  engine: "1",
  orca: "2.5.0-dev",
} satisfies FileSlice["settings"];

function slicedForm(
  slice: Partial<FileSlice> = {},
  options: { sliced?: boolean; thumb?: boolean; bytes?: Uint8Array; minutes?: number; keep?: boolean } = {},
) {
  const body = new FormData();
  body.set("slice", JSON.stringify({ status: "sliced", settings, at: Date.now(), ...slice }));
  if (options.sliced !== false && (slice.status ?? "sliced") === "sliced") {
    body.set("sliced", new File([options.bytes ?? SLICED], "Benchy.gcode.3mf"));
    body.set(
      "prefill",
      JSON.stringify({ estimatedMinutes: options.minutes ?? 38, layerHeight: 0.2, weightGrams: 11.3 }),
    );
    body.set("objects", JSON.stringify(["Benchy.stl"]));
    body.set("slicer", "OrcaSlicer 2.5.0-dev");
  }
  if (options.thumb !== false) body.set("thumb", new File([PNG], "plate_1.png", { type: "image/png" }));
  if (options.keep) body.set("keep", "previous");
  return body;
}

const putModel = (itemId: string, fileId: string, body = modelForm()) =>
  request(`/api/items/${itemId}/files/${fileId}`, { method: "PUT", body, cookie });
/** `as` null sends no cookie. */
const putSliced = (fileId: string, body: FormData, as: string | null = cookie) =>
  request(`/api/files/${fileId}/sliced`, { method: "PUT", body, ...(as ? { cookie: as } : {}) });

describe("a model's picture in its own colours", () => {
  it("is kept with the slice that made it, served, and gone with the next slice without one", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    const form = slicedForm({ originalPicture: true });
    form.set("originalThumb", new File([PNG], "plate_1_original.png", { type: "image/png" }));
    expect((await putSliced(id, form)).status).toBe(200);
    expect((await itemOf(item.id)).files?.[0]?.slice?.originalPicture).toBe(true);
    const picture = await request(`/api/files/${id}/original-thumb`, { cookie });
    expect(picture.status).toBe(200);
    expect(picture.headers.get("content-type")).toBe("image/png");
    // Sliced again without colours: the picture is gone.
    expect((await putSliced(id, slicedForm())).status).toBe(200);
    expect((await itemOf(item.id)).files?.[0]?.slice?.originalPicture).toBeUndefined();
    expect((await request(`/api/files/${id}/original-thumb`, { cookie })).status).toBe(404);
  });

  it("keeps a project's filament rows (its number and type) with the slice", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    const row = {
      hex: "#c2412d",
      name: "Filament 2",
      slot: 2,
      material: "PLA",
      share: 0,
      filament: { material: "PLA", spoolId: "spool-1" },
      inPantry: true,
      chosen: true,
    };
    const response = await putSliced(id, slicedForm({ colours: [row] }));
    expect(response.status).toBe(200);
    expect((await itemOf(item.id)).files?.[0]?.slice?.colours).toEqual([row]);
  });

  it("is not claimed by a slice that comes back from an undo", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    const first = slicedForm({ originalPicture: true });
    first.set("originalThumb", new File([PNG], "o.png", { type: "image/png" }));
    await putSliced(id, first);
    await putSliced(id, slicedForm({}, { keep: true }));
    expect((await request(`/api/files/${id}/sliced/restore`, { method: "POST", cookie })).status).toBe(200);
    expect((await itemOf(item.id)).files?.[0]?.slice?.originalPicture).toBeUndefined();
  });
});

describe("models kept with an idea", () => {
  it("keeps the original as it is, not sliced yet, and serves it", async () => {
    const item = await idea();
    const id = uuid();
    const saved = await putModel(item.id, id);
    expect(saved.status).toBe(201);
    expect((await saved.json<ItemFileResponse>()).file).toMatchObject({
      id,
      name: "Benchy.stl",
      kind: "model",
      slice: null,
      stored: true,
      hasThumb: false,
      prefill: {},
    });
    const bytes = await request(`/api/files/${id}`, { cookie });
    expect(bytes.status).toBe(200);
    expect(bytes.headers.get("content-type")).toBe("model/stl");
    expect(bytes.headers.get("content-disposition")).toContain("Benchy.stl");
    expect(new Uint8Array(await bytes.arrayBuffer())).toEqual(STL);
    expect((await request(`/api/files/${id}/sliced`, { cookie })).status).toBe(404);
    // A slicer file is still a slicer file, and says so.
    const slicer = new FormData();
    for (const [key, value] of modelForm({ name: "Bin.gcode.3mf" }).entries())
      if (key !== "kind") slicer.set(key, value);
    const kept = await putModel(item.id, uuid(), slicer);
    expect((await kept.json<ItemFileResponse>()).file).toMatchObject({ kind: "slicer", slice: null });
  });

  it("refuses a model without its bytes", async () => {
    const item = await idea();
    const response = await putModel(item.id, uuid(), modelForm({ bytes: null }));
    expect(response.status).toBe(400);
    expect((await itemOf(item.id)).files).toEqual([]);
  });

  it("keeps the sliced file beside the original, with its picture, what it said and how it was sliced", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    const response = await putSliced(id, slicedForm({ cautions: ["floating"] }));
    expect(response.status).toBe(200);
    const { file } = await response.json<ItemFileResponse>();
    expect(file).toMatchObject({
      kind: "model",
      hasThumb: true,
      slicer: "OrcaSlicer 2.5.0-dev",
      objects: ["Benchy.stl"],
      prefill: { estimatedMinutes: 38, layerHeight: 0.2, weightGrams: 11.3 },
      slice: { status: "sliced", bytes: SLICED.length, cautions: ["floating"], settings },
    });
    expect((await itemOf(item.id)).files?.[0]).toEqual(file);

    const sliced = await request(`/api/files/${id}/sliced`, { cookie });
    expect(sliced.status).toBe(200);
    expect(sliced.headers.get("content-disposition")).toContain('filename="Benchy.gcode.3mf"');
    expect(sliced.headers.get("cache-control")).toBe("private, no-cache");
    expect(new Uint8Array(await sliced.arrayBuffer())).toEqual(SLICED);
    expect((await request(`/api/files/${id}/thumb`, { cookie })).status).toBe(200);
    // The original stays as it was.
    expect(new Uint8Array(await (await request(`/api/files/${id}`, { cookie })).arrayBuffer())).toEqual(STL);

    const feed = await (await request("/api/changes?after=0", { cookie })).json<{ changes: Change[] }>();
    expect(
      feed.changes
        .filter((change) => change.entity === "file")
        .map((change) => [change.action, change.id, change.itemId]),
    ).toEqual([
      ["created", id, item.id],
      ["updated", id, item.id],
    ]);
  });

  it("keeps what its slice stored when the model is sent again by its id (an outbox retry)", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    const { file: sliced } = await (await putSliced(id, slicedForm())).json<ItemFileResponse>();
    expect((await putModel(item.id, id)).status).toBe(200);
    const file = (await itemOf(item.id)).files?.[0];
    expect(file).toMatchObject({
      hasThumb: true,
      slicer: "OrcaSlicer 2.5.0-dev",
      objects: ["Benchy.stl"],
      prefill: { estimatedMinutes: 38, layerHeight: 0.2, weightGrams: 11.3 },
      slice: { status: "sliced" },
    });
    expect(file).toEqual(sliced);
  });

  it("says which plate of its project a slice is, on the file and again after an undo", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    const first = await putSliced(id, slicedForm({ plate: { index: 1, count: 3, height: 120 } }));
    expect((await first.json<ItemFileResponse>()).file).toMatchObject({ plate: 1, plateCount: 3 });
    const second = await putSliced(id, slicedForm({ plate: { index: 3, count: 3, height: 57.6 } }, { keep: true }));
    expect((await second.json<ItemFileResponse>()).file).toMatchObject({ plate: 3, plateCount: 3 });
    const back = await request(`/api/files/${id}/sliced/restore`, { method: "POST", cookie });
    expect((await back.json<ItemFileResponse>()).file).toMatchObject({ plate: 1, plateCount: 3 });
  });

  it("keeps why a slice failed, and drops the sliced file it had", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    await putSliced(id, slicedForm());
    const failed = await putSliced(
      id,
      slicedForm(
        { status: "failed", problem: "too-big", dimensions: [312, 80, 40], volume: [256, 256, 261], fitScale: 78 },
        { thumb: false },
      ),
    );
    expect(failed.status).toBe(200);
    const { file } = await failed.json<ItemFileResponse>();
    expect(file.slice).toMatchObject({ status: "failed", problem: "too-big", fitScale: 78, dimensions: [312, 80, 40] });
    // What the earlier slice said, and its picture, stay until a slice replaces them.
    expect(file).toMatchObject({ hasThumb: true, prefill: { estimatedMinutes: 38 } });
    expect((await request(`/api/files/${id}/sliced`, { cookie })).status).toBe(404);
    expect(await env.PHOTOS.get(`files/${id}/sliced`)).toBeNull();
  });

  it("refuses what it can't use", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    expect((await putSliced(uuid(), slicedForm())).status).toBe(404);
    expect((await putSliced("not-a-uuid", slicedForm())).status).toBe(400);
    expect((await putSliced(id, slicedForm({}, { sliced: false }))).status).toBe(400);
    const nonsense = new FormData();
    nonsense.set("slice", JSON.stringify({ status: "melted", settings, at: 1 }));
    expect((await putSliced(id, nonsense)).status).toBe(400);
    const bad = slicedForm();
    bad.set("thumb", new File([PNG], "x.txt", { type: "text/plain" }));
    expect((await putSliced(id, bad)).status).toBe(415);
    expect((await putSliced(id, slicedForm(), null)).status).toBe(401);
    // Only a model is sliced.
    const slicer = uuid();
    const form = modelForm({ name: "Bin.gcode.3mf" });
    form.delete("kind");
    await putModel(item.id, slicer, form);
    expect((await putSliced(slicer, slicedForm())).status).toBe(409);
    // A removed model isn't sliced any more.
    await request(`/api/items/${item.id}/files/${id}`, { method: "DELETE", cookie });
    expect((await putSliced(id, slicedForm())).status).toBe(404);
  });

  it("purges the original, the picture, the sliced file and the slice kept for an undo together", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    await putSliced(id, slicedForm());
    await putSliced(id, slicedForm({}, { keep: true }));
    expect(await env.PHOTOS.get(`files/${id}/previous`)).not.toBeNull();
    await request(`/api/items/${item.id}/files/${id}`, { method: "DELETE", cookie });
    await purgeDeleted(env, Date.now() + PURGE_AFTER_MS + 60_000);
    for (const part of ["file", "thumb", "sliced", "previous", "previous-thumb"]) {
      expect(await env.PHOTOS.get(`files/${id}/${part}`)).toBeNull();
    }
  });
});

/** Fine, in orange PLA, with supports where needed: settings people chose (decision 0047). */
const fine: SlicingSettings = {
  ...DEFAULT_SLICING,
  layerHeight: 0.12,
  supports: "where-needed",
  filaments: [{ material: "PLA", colorHex: "#f2754e", colorName: "Orange", finish: "basic", spoolId: "spool-1" }],
};

const patchFile = (fileId: string, json: unknown, as: string | null = cookie) =>
  request(`/api/files/${fileId}`, { method: "PATCH", json, ...(as ? { cookie: as } : {}) });
const restore = (fileId: string) => request(`/api/files/${fileId}/sliced/restore`, { method: "POST", cookie });

describe("a model's slicing settings", () => {
  it("keep the filaments picked for a model's own colours", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    const picked = {
      ...fine,
      colours: [{ from: "#d2281e", filament: { material: "PLA", colorHex: "#c0392b", spoolId: "spool-1" } }],
    };
    const response = await patchFile(id, { slicing: picked });
    expect(response.status).toBe(200);
    expect((await response.json<ItemFileResponse>()).file.slicing).toEqual(picked);
    expect(
      (await patchFile(id, { slicing: { ...fine, colours: [{ from: "red", filament: { material: "PLA" } }] } })).status,
    ).toBe(400);
  });

  it("are kept with the model, whole, and put back to the defaults with null", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    const response = await patchFile(id, {
      slicing: { ...fine, filaments: [{ ...fine.filaments[0], colorHex: "#F2754E" }] },
    });
    expect(response.status).toBe(200);
    // Normalized: the colour as the settings write it.
    expect((await response.json<ItemFileResponse>()).file.slicing).toEqual(fine);
    expect((await itemOf(item.id)).files?.[0]?.slicing).toEqual(fine);
    const cleared = await patchFile(id, { slicing: null });
    expect((await cleared.json<ItemFileResponse>()).file.slicing).toBeNull();

    const feed = await (await request("/api/changes?after=0", { cookie })).json<{ changes: Change[] }>();
    expect(feed.changes.filter((change) => change.entity === "file").map((change) => change.action)).toEqual([
      "created",
      "updated",
      "updated",
    ]);
  });

  it("refuse settings a slicer can't use, and anything but a model", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    // A layer the 0.4 mm nozzle can't print, a setting that isn't one, a half wall, nothing at all.
    for (const slicing of [
      { ...fine, layerHeight: 0.32 },
      { ...fine, speed: "fast" },
      { ...fine, walls: 2.5 },
      { ...fine, filaments: [] },
      {},
    ]) {
      expect((await patchFile(id, { slicing })).status).toBe(400);
    }
    expect((await patchFile(id, {})).status).toBe(400);
    expect((await patchFile(uuid(), { slicing: fine })).status).toBe(404);
    expect((await patchFile("not-a-uuid", { slicing: fine })).status).toBe(400);
    const slicer = uuid();
    const form = modelForm({ name: "Bin.gcode.3mf" });
    form.delete("kind");
    await putModel(item.id, slicer, form);
    expect((await patchFile(slicer, { slicing: fine })).status).toBe(409);
    expect((await patchFile(id, { slicing: fine }, null)).status).toBe(401);
  });

  it("are what a slice says it was made with, checked like any", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    const saved = await putSliced(id, slicedForm({ settings: { ...settings, slicing: fine } }));
    expect((await saved.json<ItemFileResponse>()).file.slice?.settings.slicing).toEqual(fine);
    const wrong = await putSliced(id, slicedForm({ settings: { ...settings, slicing: { ...fine, nozzle: 0.5 } } }));
    expect(wrong.status).toBe(400);
  });
});

describe("which slicer made a slice (decision 0055)", () => {
  it("is kept with it: Spaghetti's own with its release, its notes and how long it took", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    const ours = { ...fine, slicer: "spaghetti" as const };
    const response = await putSliced(
      id,
      slicedForm({
        settings: { ...settings, slicing: ours, slicer: "spaghetti", rust: "1" },
        notes: ["Auto Lift printed as spiral lifts"],
        ms: 2531,
      }),
    );
    expect(response.status).toBe(200);
    expect((await response.json<ItemFileResponse>()).file.slice).toMatchObject({
      settings: { slicer: "spaghetti", rust: "1", slicing: ours },
      notes: ["Auto Lift printed as spiral lifts"],
      ms: 2531,
    });
    const story = await (await request(`/api/builds/${item.id}/story.md`, { cookie })).text();
    expect(story).toContain("Benchy.stl (a model, sliced by Spaghetti's own slicer for the X2D: Fine (0.12 mm layers)");
  });

  it("is OrcaSlicer's engine where it stepped in for ours, with why", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    const fallback = { why: "unsupported", what: "tree supports" } as const;
    const response = await putSliced(
      id,
      slicedForm({ settings: { ...settings, slicing: { ...fine, slicer: "spaghetti" }, slicer: "orca" }, fallback }),
    );
    expect((await response.json<ItemFileResponse>()).file.slice?.fallback).toEqual(fallback);
    const story = await (await request(`/api/builds/${item.id}/story.md`, { cookie })).text();
    expect(story).toContain(
      "sliced by Spaghetti with OrcaSlicer 2.5.0-dev (our own slicer can't do tree supports yet) for the X2D",
    );
    // A slicer it doesn't know, or a reason it doesn't, is refused.
    for (const slice of [
      { settings: { ...settings, slicer: "cura" } },
      { fallback: { why: "tired" } },
      { ms: -1 },
    ] as Partial<FileSlice>[]) {
      expect((await putSliced(id, slicedForm(slice))).status).toBe(400);
    }
  });

  it("is a setting people choose for a model, and one a model's settings from before it existed lack", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    expect((await patchFile(id, { slicing: { ...fine, slicer: "spaghetti" } })).status).toBe(200);
    expect((await itemOf(item.id)).files?.[0]?.slicing?.slicer).toBe("spaghetti");
    const { slicer: _, ...older } = fine;
    expect((await patchFile(id, { slicing: older })).status).toBe(200);
    expect((await itemOf(item.id)).files?.[0]?.slicing?.slicer).toBe("orca");
    expect((await patchFile(id, { slicing: { ...fine, slicer: "cura" } })).status).toBe(400);
  });
});

describe("a model in the build's story (MCP's get_build)", () => {
  it("says what it was sliced with, in full, and a change it isn't sliced with yet", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    await putSliced(id, slicedForm({ settings: { ...settings, layerHeight: 0.12, slicing: fine } }));
    const sliced = await (await request(`/api/builds/${item.id}/story.md`, { cookie })).text();
    expect(sliced).toContain(
      "Benchy.stl (a model, sliced by Spaghetti with OrcaSlicer 2.5.0-dev for the X2D: Fine (0.12 mm layers), 2 walls and 15% crosshatch infill, tree supports where needed, a brim where needed, PLA Basic orange, Textured PEI Plate, 0.4 mm nozzle, est. 38 min)",
    );
    await patchFile(id, { slicing: { ...fine, layerHeight: 0.24, supports: "off" } });
    const changed = await (await request(`/api/builds/${item.id}/story.md`, { cookie })).text();
    expect(changed).toContain(
      "; to be sliced next with Draft (0.24 mm layers), 2 walls and 15% crosshatch infill, no supports",
    );
  });
});

describe("slicing a model again", () => {
  it("keeps the slice it replaces for one undo, which brings back its file, picture, figures and settings", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    await putSliced(id, slicedForm({ settings: { ...settings, slicing: DEFAULT_SLICING } }, { minutes: 72 }));
    await patchFile(id, { slicing: fine });
    const again = await putSliced(
      id,
      slicedForm(
        { settings: { ...settings, layerHeight: 0.12, slicing: fine } },
        { bytes: new Uint8Array([7, 7]), minutes: 48, keep: true },
      ),
    );
    expect(again.status).toBe(200);
    const { file } = await again.json<ItemFileResponse>();
    expect(file).toMatchObject({ prefill: { estimatedMinutes: 48 }, slicing: fine });
    expect(file.previous).toMatchObject({
      prefill: { estimatedMinutes: 72 },
      slice: { status: "sliced", settings: { slicing: DEFAULT_SLICING } },
      hasThumb: true,
    });
    expect(new Uint8Array(await (await request(`/api/files/${id}/sliced`, { cookie })).arrayBuffer())).toEqual(
      new Uint8Array([7, 7]),
    );
    const kept = await env.PHOTOS.get(`files/${id}/previous`);
    expect(new Uint8Array((await kept?.arrayBuffer()) ?? new ArrayBuffer(0))).toEqual(SLICED);

    const undone = await restore(id);
    expect(undone.status).toBe(200);
    const restored = (await undone.json<ItemFileResponse>()).file;
    expect(restored).toMatchObject({
      prefill: { estimatedMinutes: 72 },
      slicing: DEFAULT_SLICING,
      previous: null,
      slice: { status: "sliced", settings: { slicing: DEFAULT_SLICING } },
    });
    expect(new Uint8Array(await (await request(`/api/files/${id}/sliced`, { cookie })).arrayBuffer())).toEqual(SLICED);
    expect(await env.PHOTOS.get(`files/${id}/previous`)).toBeNull();
    expect((await itemOf(item.id)).files?.[0]).toEqual(restored);
    // Once: the slice it undid isn't kept.
    expect((await restore(id)).status).toBe(409);
  });

  it("brings back the slice before a change it couldn't slice", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    await putSliced(id, slicedForm());
    const failed = await putSliced(
      id,
      slicedForm({ status: "failed", problem: "too-big", fitScale: 80 }, { thumb: false, keep: true }),
    );
    expect((await failed.json<ItemFileResponse>()).file).toMatchObject({
      slice: { status: "failed" },
      previous: { slice: { status: "sliced" } },
    });
    expect((await request(`/api/files/${id}/sliced`, { cookie })).status).toBe(404);
    const back = await (await restore(id)).json<ItemFileResponse>();
    expect(back.file).toMatchObject({ slice: { status: "sliced" }, prefill: { estimatedMinutes: 38 }, previous: null });
    expect((await request(`/api/files/${id}/sliced`, { cookie })).status).toBe(200);
  });

  it("forgets the kept slice once another is made without keeping one", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    await putSliced(id, slicedForm());
    await putSliced(id, slicedForm({}, { keep: true }));
    const plain = await (await putSliced(id, slicedForm())).json<ItemFileResponse>();
    expect(plain.file.previous).toBeNull();
    expect(await env.PHOTOS.get(`files/${id}/previous`)).toBeNull();
    expect((await restore(id)).status).toBe(409);
  });

  it("keeps no slice for an undo when the new sliced file came in parts, over the one it replaces", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    await putSliced(id, slicedForm({}, { keep: true }));
    await putSliced(id, slicedForm({}, { keep: true, bytes: new Uint8Array([5, 5]) }));
    // A big one is in the bucket already (POST /api/uploads), over the slice that was there.
    const big = new Uint8Array([9, 9, 9]);
    await env.PHOTOS.put(`files/${id}/sliced`, big);
    const body = slicedForm({}, { keep: true, sliced: false });
    body.set("uploaded", "1");
    body.set("prefill", JSON.stringify({ estimatedMinutes: 90, layerHeight: 0.2, weightGrams: 30 }));
    const saved = await putSliced(id, body);
    expect(saved.status).toBe(200);
    const { file } = await saved.json<ItemFileResponse>();
    expect(file).toMatchObject({ prefill: { estimatedMinutes: 90 }, previous: null });
    expect(file.slice).toMatchObject({ status: "sliced", bytes: 3 });
    expect(await env.PHOTOS.get(`files/${id}/previous`)).toBeNull();
    expect((await restore(id)).status).toBe(409);
  });

  it("is for people: an agent can't change settings or undo", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    const made = await request("/api/agents", {
      method: "POST",
      cookie,
      json: { name: "Claude", scopes: ["read", "capture", "attempts", "printer"] satisfies AgentScope[] },
    });
    const { token } = await made.json<NewTokenResponse>();
    const headers = { Authorization: `Bearer ${token}`, Origin: "http://other.test" };
    expect((await request(`/api/files/${id}`, { method: "PATCH", headers, json: { slicing: fine } })).status).toBe(403);
    expect((await request(`/api/files/${id}/sliced/restore`, { method: "POST", headers })).status).toBe(403);
  });
});

describe("a model an attempt was printed from", () => {
  it("is kept on the attempt and sliced beside it, and replacing it takes its sliced file too", async () => {
    const item = await idea();
    await request(`/api/items/${item.id}`, { method: "PATCH", cookie, json: { stage: "building" } });
    const attemptId = uuid();
    const made = await request(`/api/items/${item.id}/attempts`, {
      method: "POST",
      cookie,
      json: { id: attemptId, outcome: null, printedAt: Date.now() },
    });
    expect(made.status).toBe(201);
    const id = uuid();
    const body = modelForm();
    body.set("id", id);
    const kept = await request(`/api/attempts/${attemptId}/file`, { method: "PUT", body, cookie });
    expect(kept.status).toBe(201);
    expect((await kept.json<AttemptResponse>()).attempt.file).toMatchObject({ id, kind: "model", slice: null });
    expect((await putSliced(id, slicedForm())).status).toBe(200);
    const attempt = (await itemOf(item.id)).attempts[0];
    expect(attempt?.file).toMatchObject({ id, slice: { status: "sliced" }, prefill: { estimatedMinutes: 38 } });

    const next = new FormData();
    for (const [key, value] of modelForm({ name: "Bin.gcode.3mf" }).entries()) if (key !== "kind") next.set(key, value);
    next.set("id", uuid());
    expect((await request(`/api/attempts/${attemptId}/file`, { method: "PUT", body: next, cookie })).status).toBe(201);
    expect(await env.PHOTOS.get(`files/${id}/sliced`)).toBeNull();
  });
});

describe("a recipe from an attempt printed from a model", () => {
  it("keeps the slicing settings that worked, the kind of filament and not the spool", async () => {
    const item = await idea();
    await request(`/api/items/${item.id}`, { method: "PATCH", cookie, json: { stage: "building" } });
    const attemptId = uuid();
    await request(`/api/items/${item.id}/attempts`, {
      method: "POST",
      cookie,
      json: { id: attemptId, outcome: "success", settings: { filaments: [{ type: "PLA", colorName: "Orange" }] } },
    });
    const id = uuid();
    const body = modelForm();
    body.set("id", id);
    await request(`/api/attempts/${attemptId}/file`, { method: "PUT", body, cookie });
    await putSliced(id, slicedForm({ settings: { ...settings, layerHeight: 0.12, slicing: fine } }));
    const saved = await request("/api/recipes", {
      method: "POST",
      cookie,
      json: { id: uuid(), name: "Fine knobs", sourceAttemptId: attemptId },
    });
    expect(saved.status).toBe(201);
    const { recipe } = await saved.json<RecipeResponse>();
    const { spoolId: _spool, ...orange } = fine.filaments[0] as NonNullable<(typeof fine.filaments)[0]>;
    expect(recipe.slicing).toEqual({ ...fine, filaments: [orange] });
  });

  it("keeps none from a model taken off the attempt, which waits for the purge", async () => {
    const item = await idea();
    await request(`/api/items/${item.id}`, { method: "PATCH", cookie, json: { stage: "building" } });
    const attemptId = uuid();
    await request(`/api/items/${item.id}/attempts`, {
      method: "POST",
      cookie,
      json: { id: attemptId, outcome: "success", settings: { filaments: [{ type: "PLA", colorName: "Orange" }] } },
    });
    const id = uuid();
    const body = modelForm();
    body.set("id", id);
    await request(`/api/attempts/${attemptId}/file`, { method: "PUT", body, cookie });
    await putSliced(id, slicedForm({ settings: { ...settings, layerHeight: 0.12, slicing: fine } }));
    expect((await request(`/api/attempts/${attemptId}/file`, { method: "DELETE", cookie })).status).toBe(204);
    const saved = await request("/api/recipes", {
      method: "POST",
      cookie,
      json: { id: uuid(), name: "Knobs", sourceAttemptId: attemptId },
    });
    expect(saved.status).toBe(201);
    expect((await saved.json<RecipeResponse>()).recipe.slicing).toBeNull();
  });
});

describe("models, for agents", () => {
  it("can keep a model like any file, but never send a slice", async () => {
    const item = await idea();
    const made = await request("/api/agents", {
      method: "POST",
      cookie,
      json: { name: "Claude", scopes: ["read", "capture", "attempts", "printer"] satisfies AgentScope[] },
    });
    const { token } = await made.json<NewTokenResponse>();
    const asAgent = (path: string, init: RequestInit) =>
      request(path, { ...init, headers: { Authorization: `Bearer ${token}`, Origin: "http://other.test" } });
    const id = uuid();
    expect((await asAgent(`/api/items/${item.id}/files/${id}`, { method: "PUT", body: modelForm() })).status).toBe(201);
    expect((await asAgent(`/api/files/${id}/sliced`, { method: "PUT", body: slicedForm() })).status).toBe(403);
  });
});

async function itemOf(id: string) {
  return (await (await request(`/api/items/${id}`, { cookie })).json<ItemResponse>()).item;
}

describe("open in Bambu Studio: signed links (decision 0058)", () => {
  const link = (id: string, json: unknown = {}, as: string | null = cookie) =>
    request(`/api/files/${id}/open-link`, { method: "POST", json, ...(as ? { cookie: as } : {}) });
  /** What Bambu Studio sends: no cookie. */
  const fetchLink = (url: string) => request(new URL(url).pathname);

  async function slicedModel(name = "Benchy.stl") {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id, modelForm({ name }));
    await putSliced(id, slicedForm());
    return { item, id };
  }

  it("needs a signed-in person to make a link", async () => {
    const { id } = await slicedModel();
    expect((await link(id, {}, null)).status).toBe(401);
  });

  it("makes a link to the sliced file that downloads its bytes with no cookie, named for the file", async () => {
    const { id } = await slicedModel();
    const response = await link(id);
    expect(response.status).toBe(200);
    const made = await response.json<OpenLinkResponse>();
    expect(made.name).toBe("Benchy.gcode.3mf");
    expect(made.url).toMatch(/^http:\/\/spaghetti\.test\/open\/[^/]+\/Benchy\.gcode\.3mf$/);
    expect(made.expiresAt).toBeGreaterThan(Date.now() + 9 * 60_000);
    expect(made.expiresAt).toBeLessThanOrEqual(Date.now() + 10 * 60_000);
    const download = await fetchLink(made.url);
    expect(download.status).toBe(200);
    expect(download.headers.get("cache-control")).toBe("no-store");
    expect(download.headers.get("content-disposition")).toContain('filename="Benchy.gcode.3mf"');
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(SLICED);
  });

  it("hands Bambu Studio a sliced file packed before Dec 2 with its settings fixed, and the download too", async () => {
    // Stored as the old packer wrote it: Studio stopped reading its settings at Orca's filament_id list.
    const stored = slicedTag();
    expect(bambuStudioProblems(stored, { model: false })).not.toEqual([]);
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id, modelForm({ name: "tag.3mf" }));
    await putSliced(id, slicedForm({}, { bytes: stored }));
    const made = await (await link(id)).json<OpenLinkResponse>();
    const opened = await fetchLink(made.url);
    expect(opened.status).toBe(200);
    const bytes = new Uint8Array(await opened.arrayBuffer());
    expect(Number(opened.headers.get("content-length"))).toBe(bytes.length);
    expect(bambuStudioProblems(bytes, { model: false })).toEqual([]);
    const settings = JSON.parse(new TextDecoder().decode(unzipSync(bytes)["Metadata/project_settings.config"]));
    expect(settings).toMatchObject({ name: "project_settings", printer_settings_id: "Bambu Lab X2D 0.4 nozzle" });
    expect(settings.wipe_tower_x).toEqual(["211"]);
    expect(unzipSync(bytes)["Metadata/plate_1.gcode"]).toEqual(unzipSync(stored)["Metadata/plate_1.gcode"]);

    // The download is the same fixed file, under its own ETag: a copy kept of the stored bytes is sent again fixed.
    const download = await request(`/api/files/${id}/sliced`, { cookie });
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(bytes);
    const tag = download.headers.get("etag") ?? "";
    expect(tag).toMatch(/\.studio1"$/);
    const again = await request(`/api/files/${id}/sliced`, { cookie, headers: { "if-none-match": tag } });
    expect(again.status).toBe(304);
    const object = await env.PHOTOS.head(`files/${id}/sliced`);
    const old = await request(`/api/files/${id}/sliced`, {
      cookie,
      headers: { "if-none-match": object?.httpEtag ?? "" },
    });
    expect(old.status).toBe(200);
    expect(new Uint8Array(await old.arrayBuffer())).toEqual(bytes);
  });

  it("cuts the fixed download off, rather than mixing two files, when the model is sliced again meanwhile", async () => {
    const key = `files/${uuid()}/sliced`;
    await env.PHOTOS.put(key, slicedTag());
    const out = await slicedOut(env.PHOTOS, key);
    expect(out?.body).toBeTruthy();
    // Sliced again after the fix was planned from the old file's directory and settings, before its bytes were sent.
    await env.PHOTOS.put(key, slicedTag("now"));
    await expect(new Response(out?.body).arrayBuffer()).rejects.toThrow();
  });

  it("answers a HEAD and a Range request for an old slice with the fixed file's length, the whole of it", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id, modelForm({ name: "tag.3mf" }));
    await putSliced(id, slicedForm({}, { bytes: slicedTag() }));
    const whole = new Uint8Array(await (await request(`/api/files/${id}/sliced`, { cookie })).arrayBuffer());
    const head = await request(`/api/files/${id}/sliced`, { cookie, method: "HEAD" });
    expect(head.status).toBe(200);
    expect(Number(head.headers.get("content-length"))).toBe(whole.length);
    expect(head.headers.get("etag")).toMatch(/\.studio1"$/);
    expect((await head.arrayBuffer()).byteLength).toBe(0);
    // A range of it isn't served on its own (it would be a range of other bytes than the stored file's): the whole.
    const ranged = await request(`/api/files/${id}/sliced`, { cookie, headers: { range: "bytes=0-99" } });
    expect(ranged.status).toBe(200);
    expect(new Uint8Array(await ranged.arrayBuffer())).toEqual(whole);
    const made = await (await link(id)).json<OpenLinkResponse>();
    const openHead = await request(new URL(made.url).pathname, { method: "HEAD" });
    expect(openHead.status).toBe(200);
    expect(Number(openHead.headers.get("content-length"))).toBe(whole.length);
  });

  it("sends the stored file whole when deciding fails or the zip only looks like a slice, never an error", async () => {
    // A settings entry said to start at the directory: no range of it can be read.
    const stored = slicedTag().slice();
    const view = new DataView(stored.buffer);
    let end = stored.length - 22;
    while (view.getUint32(end, true) !== 0x06054b50) end--;
    const directory = view.getUint32(end + 16, true);
    let at = directory;
    for (;;) {
      const nameLength = view.getUint16(at + 28, true);
      if (
        new TextDecoder().decode(stored.subarray(at + 46, at + 46 + nameLength)) === "Metadata/project_settings.config"
      )
        break;
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
    view.setUint32(at + 42, directory, true);
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id, modelForm({ name: "odd.3mf" }));
    await putSliced(id, slicedForm({}, { bytes: stored }));
    const response = await request(`/api/files/${id}/sliced`, { cookie });
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(stored);

    // The model sliced again between the look at it and the reads that decide: the file as it now is, whole.
    const key = `files/${uuid()}/sliced`;
    await env.PHOTOS.put(key, slicedTag());
    const now = slicedTag("now");
    const changing = {
      head: (k: string) => env.PHOTOS.head(k),
      get: async (k: string, options?: R2GetOptions) => {
        if (options?.range) await env.PHOTOS.put(k, now);
        return env.PHOTOS.get(k, options);
      },
    } as unknown as R2Bucket;
    const out = await slicedOut(changing, key);
    expect(new Uint8Array(await new Response(out?.body).arrayBuffer())).toEqual(now);
  });

  it("hands a sliced file packed now as it is stored", async () => {
    const stored = slicedTag("now");
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id, modelForm({ name: "tag.3mf" }));
    await putSliced(id, slicedForm({}, { bytes: stored }));
    const made = await (await link(id)).json<OpenLinkResponse>();
    expect(new Uint8Array(await (await fetchLink(made.url)).arrayBuffer())).toEqual(stored);
    const download = await request(`/api/files/${id}/sliced`, { cookie });
    const tag = download.headers.get("etag") ?? "";
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(stored);
    expect(tag).not.toContain("studio1");
    expect((await request(`/api/files/${id}/sliced`, { cookie, headers: { "if-none-match": tag } })).status).toBe(304);
  });

  it("opens a plain .3mf's own bytes", async () => {
    const item = await idea();
    const threemf = uuid();
    await putModel(item.id, threemf, modelForm({ name: "Bracket v2.3mf", bytes: SLICED }));
    const made = await (await link(threemf, { part: "file" })).json<OpenLinkResponse>();
    expect(made.url).toMatch(/\/Bracket-v2\.3mf$/);
    const download = await fetchLink(made.url);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(SLICED);
  });

  it("wraps an original .stl in a .3mf on the way, whole and with the same triangles, sliced or not", async () => {
    const triangles = Array.from({ length: 3000 }, (_, i) => [i, 0, 0, i + 0.5, 0.25, 0, i, 1, 2.125]);
    const stl = new Uint8Array(84 + 50 * triangles.length);
    const view = new DataView(stl.buffer);
    view.setUint32(80, triangles.length, true);
    for (const [i, t] of triangles.entries())
      for (const [k, v] of t.entries()) view.setFloat32(84 + 50 * i + 12 + 4 * k, v, true);
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id, modelForm({ name: "Mount v2.stl", bytes: stl }));
    // Not sliced yet: the original is the only thing to open.
    const made = await (await link(id, { part: "file" })).json<OpenLinkResponse>();
    expect(made.url).toMatch(/\/Mount-v2\.3mf$/);
    expect(made.name).toBe("Mount v2.stl");
    const download = await fetchLink(made.url);
    expect(download.status).toBe(200);
    expect(download.headers.get("content-disposition")).toContain('filename="Mount-v2.3mf"');
    const files = unzipSync(new Uint8Array(await download.arrayBuffer()));
    const xml = new TextDecoder().decode(files["3D/3dmodel.model"]);
    expect([...xml.matchAll(/<triangle /g)]).toHaveLength(3000);
    const vertices = [...xml.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)].map((m) =>
      [m[1], m[2], m[3]].map(Number),
    );
    expect(vertices.flat()).toEqual(triangles.flat().map(Math.fround));
    // Sliced: the sliced file is still what the plain request makes, the original is asked for by part.
    await putSliced(id, slicedForm());
    expect((await (await link(id)).json<OpenLinkResponse>()).name).toBe("Mount v2.gcode.3mf");
    expect((await link(id, { part: "file" })).status).toBe(200);
  });

  it("won't wrap an .stl over the size it can convert here", async () => {
    const item = await idea();
    const id = uuid();
    await putModel(item.id, id);
    await env.DB.prepare("UPDATE item_files SET size = ? WHERE id = ?")
      .bind(40 * 1024 * 1024, id)
      .run();
    expect((await link(id, { part: "file" })).status).toBe(404);
  });

  it("stops working once it has expired, and when the file is gone", async () => {
    const { item, id } = await slicedModel();
    const now = Date.now();
    const { token } = await signOpenLink(env, id, "sliced", now - 11 * 60_000);
    expect((await request(`/open/${token}/Benchy.gcode.3mf`)).status).toBe(404);
    const live = await (await link(id)).json<OpenLinkResponse>();
    expect((await fetchLink(live.url)).status).toBe(200);
    await request(`/api/items/${item.id}`, { method: "DELETE", cookie });
    expect((await fetchLink(live.url)).status).toBe(404);
  });

  it("refuses a tampered link and another file's link", async () => {
    const one = await slicedModel();
    const two = await slicedModel("Other.stl");
    const made = await (await link(one.id)).json<OpenLinkResponse>();
    const token = new URL(made.url).pathname.split("/")[2] as string;
    const [fileId, part, expires, signature] = token.split(".") as [string, string, string, string];
    const tries = [
      // Later expiry, the same signature.
      `${fileId}.${part}.${Number(expires) + 3_600_000}.${signature}`,
      // Another file, the first's signature.
      `${two.id}.${part}.${expires}.${signature}`,
      // The original instead of the sliced file.
      `${fileId}.file.${expires}.${signature}`,
      `${fileId}.${part}.${expires}.${signature.startsWith("A") ? "B" : "A"}${signature.slice(1)}`,
      // The last character carries only 4 bits: a non-canonical signature is refused too.
      `${fileId}.${part}.${expires}.${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`,
      `${fileId}.${part}.${expires}`,
      "garbage",
    ];
    for (const attempt of tries) expect((await request(`/open/${attempt}/x.3mf`)).status).toBe(404);
    expect(await verifyOpenLink(env, token)).toEqual({ id: one.id, part: "sliced" });
    expect(await verifyOpenLink(env, token, Number(expires))).toBeNull();
  });

  it("is signed under a key of its own: no key, no links", async () => {
    const { id } = await slicedModel();
    const key = env.WEBHOOK_SECRET_KEY;
    try {
      (env as { WEBHOOK_SECRET_KEY?: string }).WEBHOOK_SECRET_KEY = undefined;
      expect((await link(id)).status).toBe(503);
    } finally {
      (env as { WEBHOOK_SECRET_KEY?: string }).WEBHOOK_SECRET_KEY = key;
    }
  });

  it("is for people only: an agent token can't make one", async () => {
    const { id } = await slicedModel();
    const agent = await (
      await request("/api/agents", {
        method: "POST",
        json: { name: "Claude", scopes: ["read", "capture", "attempts", "printer"] },
        cookie,
      })
    ).json<NewTokenResponse>();
    const response = await request(`/api/files/${id}/open-link`, {
      method: "POST",
      json: {},
      headers: { Authorization: `Bearer ${agent.token}` },
    });
    expect(response.status).toBe(403);
  });
});

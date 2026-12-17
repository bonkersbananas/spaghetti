import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";

/** What `deleteOneOfEach` made and deleted: the names the Deleted page shows, and the ids to look for. */
export interface DeletedKinds {
  idea: { id: string; title: string };
  build: { id: string; title: string };
  twist: { id: string; name: string };
  spool: { id: string; name: string };
  recipe: { id: string; name: string };
  upkeep: { id: string; name: string };
  photoIds: string[];
  /** An attempt of the build, deleted by itself. */
  attemptId: string;
  comment: { id: string; body: string };
  files: { item: string; attempt: string; twist: string };
  names: { itemFile: string; attemptFile: string; twistFile: string };
}

const id = () => crypto.randomUUID();
const picture = (name: string) => readFileSync(`e2e/fixtures/${name}`);

/**
 * Makes one of everything people can delete and later miss (an idea with photos, a model file and a comment; a build
 * with an attempt and its slicer file; a twist with its model; a spool; a recipe; an upkeep task) and deletes each by
 * itself, as a person's tap on a delete button does. The idea, build and twist stay. Uses the app's own API, so it
 * works against any running app (e2e, the seeded app of the screenshots).
 */
export async function deleteOneOfEach(page: Page, tag: string): Promise<DeletedKinds> {
  const headers = { Origin: new URL(page.url()).origin };
  const ok = async (response: { ok(): boolean; status(): number; url(): string; text(): Promise<string> }) => {
    if (!response.ok()) throw new Error(`${response.url()} answered ${response.status()} ${await response.text()}`);
  };
  const post = async (path: string, data: unknown) => ok(await page.request.post(`/api${path}`, { headers, data }));
  const del = async (path: string) => ok(await page.request.delete(`/api${path}`, { headers }));
  const file = (name: string, kind: "slicer" | "model", extra: Record<string, string> = {}) => ({
    name,
    size: "4",
    plate: "1",
    plateCount: "1",
    prefill: "{}",
    kind,
    file: { name, mimeType: "application/octet-stream", buffer: Buffer.from([0x50, 0x4b, 3, 4]) },
    thumb: { name: "plate.png", mimeType: "image/png", buffer: picture("plate-tugboat.png") },
    ...extra,
  });

  const idea = { id: id(), title: `Yellow robot head case ${tag}` };
  await post("/items", { id: idea.id, title: idea.title, note: "Print the head in two parts." });
  const build = { id: id(), title: `Tugboat ${tag}` };
  await post("/items", { id: build.id, title: build.title, stage: "building" });
  const attemptId = id();
  await post(`/items/${build.id}/attempts`, {
    id: attemptId,
    outcome: "success",
    settings: {
      filaments: [{ type: "pla", brand: "Bambu", colorName: "Gold", amsSlot: "A1", grams: 12 }],
      layerHeight: 0.16,
      nozzleTemperature: 225,
      brim: true,
      actualMinutes: 90,
      weightGrams: 12,
    },
  });

  const photoIds: string[] = [];
  for (const [home, name, onAttempt] of [
    [idea.id, "model-1.jpg", undefined],
    [idea.id, "model-2.jpg", undefined],
    [build.id, "tugboat.jpg", attemptId],
  ] as const) {
    const photoId = id();
    const buffer = picture(name);
    await ok(
      await page.request.put(`/api/items/${home}/photos/${photoId}`, {
        headers,
        multipart: {
          width: "1200",
          height: "900",
          color: "#6b5a4a",
          ...(onAttempt ? { attemptId: onAttempt } : {}),
          large: { name: "large.jpg", mimeType: "image/jpeg", buffer },
          thumb: { name: "thumb.jpg", mimeType: "image/jpeg", buffer },
        },
      }),
    );
    photoIds.push(photoId);
  }

  // A second attempt, deleted by itself.
  const lostAttempt = id();
  await post(`/items/${build.id}/attempts`, { id: lostAttempt, outcome: "failed" });

  const names = {
    itemFile: "Modern Scraper for Bambu Lab P1S / P2S / X1C / X2D with a Silicone Blade.3mf",
    attemptFile: "hull.gcode.3mf",
    twistFile: "bin.3mf",
  };
  const files = { item: id(), attempt: id(), twist: id() };
  await ok(
    await page.request.put(`/api/items/${idea.id}/files/${files.item}`, {
      headers,
      multipart: file(names.itemFile, "model"),
    }),
  );
  await ok(
    await page.request.put(`/api/attempts/${attemptId}/file`, {
      headers,
      multipart: file(names.attemptFile, "slicer", { id: files.attempt }),
    }),
  );
  const twist = { id: id(), name: `42 mm bin ${tag}` };
  await post("/twists", { id: twist.id, name: twist.name });
  await ok(
    await page.request.put(`/api/twists/${twist.id}/file/${files.twist}`, {
      headers,
      multipart: file(names.twistFile, "model"),
    }),
  );

  const comment = { id: id(), body: `Try 0.12 layers for the ears ${tag}` };
  await post(`/items/${idea.id}/comments`, { id: comment.id, body: comment.body });
  const spool = { id: id(), name: `Jade ${tag}` };
  await post("/spools", {
    id: spool.id,
    material: "PLA",
    brand: "Bambu Lab",
    colorName: spool.name,
    colorHex: "#00ae96",
  });
  const recipe = { id: id(), name: `Silk gold, slow outer wall ${tag}` };
  await post("/recipes", { id: recipe.id, name: recipe.name, sourceAttemptId: attemptId });
  const upkeep = { id: id(), name: `Wipe the lid ${tag}` };
  await post("/printer/upkeep", { id: upkeep.id, name: upkeep.name, intervalDays: 30 });

  await del(`/attempts/${lostAttempt}`);
  for (const photoId of photoIds) await del(`/photos/${photoId}`);
  await del(`/items/${idea.id}/files/${files.item}`);
  await del(`/attempts/${attemptId}/file`);
  await del(`/twists/${twist.id}/file/${files.twist}`);
  await del(`/comments/${comment.id}`);
  await del(`/spools/${spool.id}`);
  await del(`/recipes/${recipe.id}`);
  await del(`/printer/upkeep/${upkeep.id}`);
  return { idea, build, twist, spool, recipe, upkeep, photoIds, attemptId: lostAttempt, comment, files, names };
}

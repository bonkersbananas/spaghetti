import { env } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";
import clear from "../../migrations/0073_frames-are-no-saved-covers.sql?raw";
import { addUser, request, resetDb, signIn } from "./helpers.ts";

beforeEach(resetDb);

it("migration 0073 clears a printer's frame saved as a done build's cover, and no cover anybody chose", async () => {
  const user = await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  const cookie = await signIn("alex", "correct horse");
  const build = async (stage: "done" | "building", fromPrinter: 0 | 1) => {
    const id = crypto.randomUUID();
    const cover = crypto.randomUUID();
    await request("/api/items", { method: "POST", cookie, json: { id, title: "Headband", stage: "building" } });
    await env.DB.prepare(
      "INSERT INTO photos (id, item_id, position, width, height, color, content_type, created_by, created_at, from_printer) VALUES (?, ?, 0, 1600, 900, '#4b453c', 'image/jpeg', ?, 1, ?)",
    )
      .bind(cover, id, user, fromPrinter)
      .run();
    await env.DB.prepare("UPDATE items SET stage = ?, cover_photo_id = ? WHERE id = ?").bind(stage, cover, id).run();
    return { id, cover };
  };
  const finishedOnFrame = await build("done", 1);
  const finishedOnPhoto = await build("done", 0);
  const frameChosen = await build("building", 1);

  await env.DB.prepare(clear).run();
  const { results } = await env.DB.prepare("SELECT id, cover_photo_id AS cover FROM items").all();
  expect(new Map(results.map((row) => [row.id, row.cover]))).toEqual(
    new Map([
      [finishedOnFrame.id, null],
      [finishedOnPhoto.id, finishedOnPhoto.cover],
      [frameChosen.id, frameChosen.cover],
    ]),
  );
});

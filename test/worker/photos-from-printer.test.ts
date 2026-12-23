import { env } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";
import backfill from "../../migrations/0071_photos-from-printer.sql?raw";
import type { AttemptResponse, ItemResponse } from "../../src/shared/api.ts";
import { addUser, request, resetDb, signIn } from "./helpers.ts";

beforeEach(resetDb);

it("migration 0071 marks the bridge's frames by their ids (version 5), however old, and nobody else's photos", async () => {
  const user = await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  const cookie = await signIn("alex", "correct horse");
  const post = (path: string, json: object) => request(path, { method: "POST", cookie, json });
  const made = await post("/api/items", { id: crypto.randomUUID(), title: "Headband", stage: "building" });
  const { item } = await made.json<ItemResponse>();
  const logged = await post(`/api/items/${item.id}/attempts`, { id: crypto.randomUUID(), outcome: "success" });
  const { attempt } = await logged.json<AttemptResponse>();
  const add = (id: string, attemptId: string | null) =>
    env.DB.prepare(
      "INSERT INTO photos (id, item_id, position, width, height, color, content_type, created_by, created_at, attempt_id) VALUES (?, ?, 0, 1600, 900, '#4b453c', 'image/jpeg', ?, 1, ?)",
    )
      .bind(id, item.id, user, attemptId)
      .run();
  // No row in the change feed says who sent any of them: it keeps a month.
  await add("0b7d9f3e-6c1a-5e0f-9d2b-3a4c5d6e7f80", attempt.id);
  await add("0b7d9f3e-6c1a-4e0f-9d2b-3a4c5d6e7f81", attempt.id);
  await add("0b7d9f3e-6c1a-4e0f-9d2b-3a4c5d6e7f82", null);

  const update = backfill.split("--> statement-breakpoint")[1] ?? "";
  await env.DB.prepare(update).run();
  const { results } = await env.DB.prepare("SELECT id FROM photos WHERE from_printer = 1").all<{ id: string }>();
  expect(results.map((row) => row.id)).toEqual(["0b7d9f3e-6c1a-5e0f-9d2b-3a4c5d6e7f80"]);
});

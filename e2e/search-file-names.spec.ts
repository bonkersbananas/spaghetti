import { expect, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

/**
 * An idea is found by the name of a model file it keeps ("House23_snowglobe_print.3mf") and by the objects inside
 * it. When only that matched, the row says so in one quiet line, with the match marked.
 */

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

test("a word of a model file's name finds its idea, and the row shows the file @phone", async ({ page }) => {
  const headers = { Origin: new URL(page.url()).origin };
  const id = crypto.randomUUID();
  expect((await page.request.post("/api/items", { headers, data: { id, title: "Snöglob", note: "x" } })).ok()).toBe(
    true,
  );
  const name = "House23_snowglobe_print.3mf";
  const saved = await page.request.put(`/api/items/${id}/files/${crypto.randomUUID()}`, {
    headers,
    multipart: {
      name,
      size: "4",
      plate: "1",
      plateCount: "1",
      prefill: "{}",
      objects: JSON.stringify(["House 23"]),
      file: { name, mimeType: "application/octet-stream", buffer: Buffer.from([0x50, 0x4b, 3, 4]) },
    },
  });
  expect(saved.ok(), await saved.text()).toBe(true);

  await page.goto("/search?q=snowglobe");
  const row = page.getByRole("link", { name: /Snöglob/ }).first();
  await expect(row).toBeVisible();
  await expect(row).toContainText(name);
  await expect(row.locator("mark", { hasText: "snowglobe" })).toBeVisible();
});

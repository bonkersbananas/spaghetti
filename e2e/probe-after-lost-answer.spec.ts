import { expect, test } from "@playwright/test";
import { loseAnswer } from "./fixtures/answer-lost";
import { clearIdeas, signIn } from "./helpers";

/**
 * A write whose answer is lost twice (the send, and its one resend) makes the app offline and read-only. With the
 * network fine, the next probe of /api/health finds the server and the app is back: that used to take 8 s.
 */
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await clearIdeas(page);
});

test("the app is writable again within a few seconds of a lost answer, with the network fine", async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
  const id = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: { Origin: new URL(page.url()).origin },
    data: { id, title: "Lost answer", note: "" },
  });
  await page.goto(`/ideas/${id}`);
  const note = page.getByRole("textbox", { name: "Note" });
  await expect(note).toBeVisible();

  const lost = await loseAnswer(page, "**/api/items/*", { method: "PATCH", times: 2 });
  // Only a probe is scheduled while the app is offline, so the answer of /api/health is what brings it back: it is
  // asked for after 1 s (8 s before). Waiting for that answer, rather than for the notice, doesn't depend on whether
  // another answer (a poll already under way) set the app online first.
  const probed = page.waitForResponse((r) => r.url().endsWith("/api/health") && r.ok(), { timeout: 5000 });
  await note.fill("Words sent while the answer is lost");
  await lost.landed(2);
  const lostAt = Date.now();
  await probed;
  expect(Date.now() - lostAt).toBeLessThan(4000);
  await expect(page.getByText(/^Offline\./)).toHaveCount(0);
  await lost.stop();
});

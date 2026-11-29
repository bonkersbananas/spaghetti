import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

const origin = (page: Page) => new URL(page.url()).origin;
const headers = (page: Page) => ({ Origin: origin(page) });

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

test("attempt photo added in the sheet and the page reloaded at once reaches the server", async ({ page }) => {
  const id = crypto.randomUUID();
  const attemptId = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: headers(page),
    data: { id, title: "Photo audit", stage: "building" },
  });
  await page.request.post(`/api/items/${id}/attempts`, {
    headers: headers(page),
    data: { id: attemptId, outcome: "failed", note: "x" },
  });
  await page.goto(`/builds/${id}`);
  await page
    .getByRole("button", { name: /Attempt 1/ })
    .first()
    .click();
  const sheet = page.getByRole("dialog");
  await sheet.getByTestId("photo-input").setInputFiles("e2e/fixtures/tugboat.jpg");
  await page.reload();
  await expect
    .poll(
      async () =>
        ((await (await page.request.get(`/api/items/${id}`)).json()) as { item: { photos: unknown[] } }).item.photos
          .length,
      { timeout: 20_000 },
    )
    .toBe(1);
});

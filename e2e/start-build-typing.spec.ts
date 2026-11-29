import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

/**
 * "What are you printing?" swaps its field when the ideas arrive (the link field with none, the search with some).
 * Typed before they arrive, a link must stay whole in one field, not start in one and end in the other.
 */
const headers = (page: Page) => ({ Origin: new URL(page.url()).origin });
const LINK = "https://www.printables.com/model/4-carrying-handle";

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await clearIdeas(page);
});

for (const ideas of [1, 0]) {
  test(`a link typed while the ideas load stays whole (${ideas ? "with" : "without"} ideas)`, async ({ page }) => {
    if (ideas) {
      await page.request.post("/api/items", {
        headers: headers(page),
        data: { id: crypto.randomUUID(), title: "Typing idea" },
      });
    }
    // The ideas' answer waits until the link is typed.
    let release: () => void = () => undefined;
    const typed = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(/\/api\/items\?stage=idea/, async (route) => {
      const response = await route.fetch();
      await typed;
      await route.fulfill({ response });
    });
    await page.goto("/builds");
    await expect(page.getByRole("heading", { level: 1, name: "Builds" })).toBeVisible();
    await page.keyboard.press("n");
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("textbox").first()).toBeFocused();
    await page.keyboard.type(LINK.slice(0, 20));
    release();
    // The ideas arrive mid-typing.
    await page.waitForTimeout(800);
    await page.keyboard.type(LINK.slice(20));
    await expect(sheet.getByRole("textbox").first()).toHaveValue(LINK);
    await expect(sheet.getByRole("button", { name: /Start (a build )?with this link/ })).toBeEnabled();
  });
}

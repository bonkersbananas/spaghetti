import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

/**
 * Long words are never lost (docs/save-layer.md): a kept capture's note over the browser's 64 KiB keepalive quota can
 * still be edited, and words too long to add to a saved note stay in the capture sheet instead of being refused.
 */
const origin = (page: Page) => new URL(page.url()).origin;
const getItem = async (page: Page, id: string) => (await (await page.request.get(`/api/items/${id}`)).json()).item;
const article = (length: number) =>
  "The bracket held three kilos before it cracked at the second layer line. ".repeat(length / 70 + 1).slice(0, length);

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

test("a kept note bigger than 64 KB can be edited, and the edit is saved", async ({ page }) => {
  const id = crypto.randomUUID();
  const note = article(70_000);
  await page.request.post("/api/items", { headers: { Origin: origin(page) }, data: { id, title: "Bracket", note } });
  await page.goto(`/ideas/${id}`);
  await expect(page.getByRole("heading", { level: 1, name: "Bracket" })).toBeVisible();
  await page.getByRole("button", { name: "Edit note" }).click({ force: true });
  const field = page.getByRole("textbox", { name: "Note" });
  await expect(field).toBeFocused();
  await expect(page.getByText("70,000 characters, kept whole")).toBeVisible();
  // It can get shorter: the caret is at its end.
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await expect.poll(async () => (await getItem(page, id)).note.length, { timeout: 15_000 }).toBe(69_998);
  expect((await getItem(page, id)).note).toBe(note.slice(0, -2));
  // Not shown as offline: the save got its answer.
  await expect(page.getByRole("status").filter({ hasText: "Offline" })).toHaveCount(0);
});

for (const target of ["idea", "print"] as const) {
  test(`words too long to add to this ${target}'s empty note stay in the capture sheet`, async ({ page, isMobile }) => {
    const id = crypto.randomUUID();
    const headers = { Origin: origin(page) };
    const stage = target === "idea" ? "idea" : "building";
    await page.request.post("/api/items", { headers, data: { id, title: "Cable chain", stage } });
    if (target === "print") {
      await page.request.post(`/api/items/${id}/attempts`, {
        headers,
        data: { id: crypto.randomUUID(), outcome: null },
      });
    }
    await page.goto(target === "idea" ? `/ideas/${id}` : "/ideas");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    if (isMobile) await page.getByRole("button", { name: "New idea" }).click();
    else await page.keyboard.press("c");
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("radio", { name: target === "idea" ? "This idea" : "This print" }).click();
    const words = article(25_000);
    await sheet.getByRole("textbox", { name: "Note" }).fill(words);
    if (target === "print") await sheet.getByRole("radio", { name: "Worked" }).click();
    await sheet.getByRole("button", { name: target === "idea" ? "Add to idea" : "Finish print" }).click();
    await expect(page.getByText("Too long to add to that note")).toBeVisible();
    // Nothing went, and every word is still in the sheet.
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("textbox", { name: "Note" })).toHaveValue(words);
    const item = await getItem(page, id);
    expect(target === "idea" ? item.note : item.attempts[0].note).toBe("");
  });
}

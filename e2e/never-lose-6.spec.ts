import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

/** Principle 7, sixth part: sheets filled in and then closed by accident (Escape, a swipe, a tap away, a killed tab). */
const origin = (page: Page) => new URL(page.url()).origin;

test.beforeEach(async ({ page }) => {
  await signIn(page);
});
test.afterEach(async ({ page }) => {
  // Ideas made here would stay in this worker's database for whichever spec runs next (keyboard-lists counts its inbox).
  await clearIdeas(page);
});

test("add a spool: filled in, closed with Escape, the next opening has it again", async ({ page }) => {
  await page.goto("/pantry");
  await page.getByRole("button", { name: "Add a spool" }).click();
  const sheet = page.getByRole("dialog", { name: "New spool" });
  await sheet.getByRole("button", { name: "PETG", exact: true }).click();
  await sheet.getByRole("textbox", { name: /Colour name|Color name/i }).fill("Audit teal");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Add a spool" }).click();
  await expect(
    page.getByRole("dialog", { name: "New spool" }).getByRole("textbox", { name: /Colour name|Color name/i }),
  ).toHaveValue("Audit teal");
});

test("add a spool: filled in and the page reloaded, the next opening has it again", async ({ page }) => {
  await page.goto("/pantry");
  await page.getByRole("button", { name: "Add a spool" }).click();
  const sheet = page.getByRole("dialog", { name: "New spool" });
  await sheet.getByRole("button", { name: "PETG", exact: true }).click();
  await sheet.getByRole("textbox", { name: /Colour name|Color name/i }).fill("Audit teal two");
  await page.reload();
  await page.getByRole("button", { name: "Add a spool" }).click();
  await expect(
    page.getByRole("dialog", { name: "New spool" }).getByRole("textbox", { name: /Colour name|Color name/i }),
  ).toHaveValue("Audit teal two");
});

test("shopping: a name typed and not entered is still there after a reload", async ({ page }) => {
  await page.goto("/shopping");
  const field = page.getByRole("textbox", { name: "Add something to buy" });
  await field.fill("Audit glue stick");
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Add something to buy" })).toHaveValue("Audit glue stick");
});

test("upkeep: a note typed in Done and the sheet closed comes back", async ({ page }) => {
  await page.goto("/printer");
  await expect(page.getByText("of printing so far")).toBeVisible();
  await page
    .getByRole("button", { name: /more, all fine|tasks, all fine/ })
    .click({ timeout: 2000 })
    .catch(() => {});
  const task = "Empty the purge chute";
  await page.getByRole("button", { name: `Done: ${task}` }).click();
  await page.getByRole("dialog", { name: task }).getByLabel("A note (optional)").fill("Audit note");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: `Done: ${task}` }).click();
  await expect(page.getByRole("dialog", { name: task }).getByLabel("A note (optional)")).toHaveValue("Audit note");
});

test("a comment edit left by a reload without leaving the field is saved", async ({ page }) => {
  const id = crypto.randomUUID();
  const headers = { Origin: origin(page) };
  await page.request.post("/api/items", { headers, data: { id, title: "Comment audit", stage: "idea" } });
  await page.request.post(`/api/items/${id}/comments`, {
    headers,
    data: { id: crypto.randomUUID(), body: "Old words" },
  });
  await page.goto(`/ideas/${id}`);
  await expect(page.getByText("Old words")).toBeVisible();
  await page.getByText("Old words").hover();
  await page.getByRole("button", { name: "Options for your comment" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const box = page.getByRole("textbox", { name: "Edit your comment" });
  await box.fill("New words typed");
  await page.reload();
  await expect
    .poll(async () => JSON.stringify(await (await page.request.get(`/api/items/${id}/comments`)).json()))
    .toContain("New words typed");
  await page.request.delete(`/api/items/${id}`, { headers });
});

test("upkeep: an interval typed in a task and the sheet closed with Escape is saved", async ({ page }) => {
  await page.goto("/printer");
  await expect(page.getByText("of printing so far")).toBeVisible();
  await page
    .getByRole("button", { name: /more, all fine|tasks, all fine/ })
    .click({ timeout: 2000 })
    .catch(() => {});
  await page
    .getByRole("button", { name: /Check the belts/ })
    .first()
    .click();
  const days = page.getByRole("dialog", { name: "Check the belts" }).getByRole("textbox", { name: "Or every (days)" });
  await days.fill("77");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect
    .poll(async () => {
      const { tasks } = await (await page.request.get("/api/printer/upkeep")).json();
      return tasks.find((t: { id: string }) => t.id === "belts")?.intervalDays;
    })
    .toBe(77);
  await page.request.patch("/api/printer/upkeep/belts", {
    headers: { Origin: origin(page) },
    data: { intervalDays: 90 },
  });
});

test("a comment edit left by going to another screen is saved", async ({ page }) => {
  const id = crypto.randomUUID();
  const headers = { Origin: origin(page) };
  await page.request.post("/api/items", { headers, data: { id, title: "Comment nav audit", stage: "idea" } });
  await page.request.post(`/api/items/${id}/comments`, {
    headers,
    data: { id: crypto.randomUUID(), body: "Old words" },
  });
  await page.goto(`/ideas/${id}`);
  await page.getByText("Old words").hover();
  await page.getByRole("button", { name: "Options for your comment" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("textbox", { name: "Edit your comment" }).fill("Typed then navigated");
  await page.getByRole("link", { name: "Journal" }).first().click();
  await expect
    .poll(async () => JSON.stringify(await (await page.request.get(`/api/items/${id}/comments`)).json()))
    .toContain("Typed then navigated");
  await page.request.delete(`/api/items/${id}`, { headers });
});

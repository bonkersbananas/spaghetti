import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./helpers.ts";

const origin = (page: Page) => new URL(page.url()).origin;

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

test("marks a task done, with a note, and it shows in the history", async ({ page }) => {
  await page.goto("/printer");
  const task = "Empty the purge chute";
  await expect(page.getByRole("list", { name: "Upkeep tasks" })).toBeVisible();
  // Every task, due or not, has the same Done button.
  await page.getByRole("button", { name: `Done: ${task}` }).click();
  const sheet = page.getByRole("dialog", { name: task });
  await sheet.getByLabel("A note (optional)").fill("Emptied, a lot of teal");
  await sheet.getByRole("button", { name: "Done", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect
    .poll(async () => {
      const { tasks } = await (await page.request.get("/api/printer/upkeep")).json();
      return tasks.find((t: { id: string }) => t.id === "purge-chute")?.lastDone?.note;
    })
    .toBe("Emptied, a lot of teal");
  await page
    .getByRole("button", { name: new RegExp(task) })
    .first()
    .click();
  await expect(page.getByRole("dialog", { name: task }).getByText("Emptied, a lot of teal").first()).toBeVisible();
});

test("edits an interval and keeps it", async ({ page }) => {
  await page.goto("/printer");
  await page
    .getByRole("button", { name: /Check the belts/ })
    .first()
    .click();
  const sheet = page.getByRole("dialog", { name: "Check the belts" });
  const days = sheet.getByRole("textbox", { name: "Or every (days)" });
  await days.fill("45");
  await days.blur();
  await expect
    .poll(async () => {
      const { tasks } = await (await page.request.get("/api/printer/upkeep")).json();
      return tasks.find((t: { id: string }) => t.id === "belts")?.intervalDays;
    })
    .toBe(45);
  await page.request.patch("/api/printer/upkeep/belts", {
    headers: { Origin: origin(page) },
    data: { intervalDays: 90 },
  });
});

test("a spool past its drying window asks to be dried", async ({ page }) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/spools", {
    headers: { Origin: origin(page) },
    data: { id, material: "PVA", colorName: "Clear", driedAt: Date.now() - 5 * 24 * 3_600_000 },
  });
  await page.goto(`/pantry/${id}`);
  await expect(page.getByText("Dry it before printing")).toBeVisible();
  await page.getByRole("button", { name: "Dried it today" }).click();
  await expect(page.getByText("Dry it before printing")).toBeHidden();
  await page.request.delete(`/api/spools/${id}`, { headers: { Origin: origin(page) } });
});

test("the Printer page leads with the bed: nothing on it when idle", async ({ page }) => {
  await page.goto("/printer");
  await expect(page.getByRole("heading", { name: "Printing now" })).toBeVisible();
  await expect(page.getByText("Nothing printing.")).toBeVisible();
});

test("the Journal's one-line upkeep notice cuts the task's words, never the count of more due", {
  tag: "@phone",
}, async ({ page, isMobile }) => {
  test.skip(!isMobile, "the one-line notice is the phone Journal's Now block");
  const real = await (await page.request.get("/api/printer/upkeep")).json();
  const [model] = real.tasks;
  const task = (id: string, name: string, fraction: number) => ({
    ...model,
    id,
    name,
    due: true,
    by: "hours",
    fraction,
    sinceHours: 45,
    intervalHours: 40,
  });
  await page.route("**/api/printer/upkeep", (route) =>
    route.fulfill({
      json: {
        ...real,
        tasks: [
          task("a", "Clean the build plate with a lint-free cloth and a little isopropyl alcohol", 1.4),
          task("b", "Check the belts", 1.2),
          task("c", "Grease the rails", 1.1),
        ],
      },
    }),
  );
  await page.goto("/journal");
  await expect(page.getByRole("heading", { level: 1, name: "Journal" })).toBeVisible();
  const line = page.getByRole("link", { name: /2 more due/ });
  await expect(line).toBeVisible();
  const more = line.getByText("· 2 more due");
  await expect(more).toBeVisible();
  // The count shows whole: nothing of it is clipped by the row's edge.
  // Shortened words end in the ellipsis, then the separator: never "…. 2 more due".
  await expect(line).not.toContainText("….");
  expect(await more.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  const box = await more.boundingBox();
  const parent = await line.boundingBox();
  expect(box && parent && box.x + box.width <= parent.x + parent.width + 1).toBe(true);
});

import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./helpers.ts";

const origin = (page: Page) => new URL(page.url()).origin;

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

/** The quiet tasks rest under "N more, all fine" when there are more than a few: opens it if it is shut. */
async function openFold(page: Page) {
  const fold = page.getByRole("button", { name: /more, all fine|tasks, all fine/ });
  if ((await fold.count()) > 0 && (await fold.getAttribute("aria-expanded")) === "false") await fold.click();
}

test("marks a task done, with a note, and it shows in the history", async ({ page }) => {
  await page.goto("/printer");
  const task = "Empty the purge chute";
  await expect(page.getByText("of printing so far")).toBeVisible();
  await openFold(page);
  // Every task, due or not, has its Done button.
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
  await expect(page.getByText("of printing so far")).toBeVisible();
  await openFold(page);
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

/** The tasks as the server sends them, with a few made up: one overdue by hours, one by days, three fine, one fine in days. */
async function stubTasks(page: Page, tasks: Array<Record<string, unknown>>) {
  const real = await (await page.request.get("/api/printer/upkeep")).json();
  const [model] = real.tasks;
  await page.route("**/api/printer/upkeep", (route) =>
    route.fulfill({
      json: {
        ...real,
        tasks: tasks.map((task, index) => ({ ...model, id: `t${index}`, history: [], lastDone: null, ...task })),
      },
    }),
  );
}

const hoursTask = (name: string, since: number, interval: number) => ({
  name,
  by: "hours",
  intervalHours: interval,
  intervalDays: null,
  sinceHours: since,
  sinceDays: 1,
  fraction: since / interval,
  due: since >= interval,
});
const daysTask = (name: string, since: number, interval: number) => ({
  name,
  by: "days",
  intervalHours: null,
  intervalDays: interval,
  sinceHours: 0,
  sinceDays: since,
  fraction: since / interval,
  due: since >= interval,
});

test("what is due comes first and says how late it is; the rest rest quietly under one fold", async ({ page }) => {
  await stubTasks(page, [
    hoursTask("Clean the build plate", 10, 20),
    daysTask("Replace the AMS desiccant", 70, 60),
    hoursTask("Clean the nozzle and wiper", 160, 50),
    daysTask("Check the belts", 20, 90),
    hoursTask("Lubricate the rods", 50, 200),
    daysTask("Replace the air filter", 5, 90),
  ]);
  await page.goto("/printer");
  const due = page.getByRole("list", { name: "Upkeep tasks" });
  const rows = due.getByRole("listitem");
  // Most overdue first, each in a few words.
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Clean the nozzle and wiper");
  await expect(rows.nth(0)).toContainText("110 print hours overdue");
  await expect(rows.nth(1)).toContainText("Replace the AMS desiccant");
  await expect(rows.nth(1)).toContainText("10 days overdue");
  // The four that are fine sit under one line, shut until it is opened in place.
  const fold = page.getByRole("button", { name: "4 more, all fine" });
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("button", { name: "Done: Check the belts" })).toHaveCount(0);
  await fold.click();
  const quiet = page.getByRole("list", { name: "Tasks not due yet" });
  await expect(quiet.getByRole("listitem")).toHaveCount(4);
  // The nearest first, in the same few words.
  await expect(quiet.getByRole("listitem").first()).toContainText("Clean the build plate");
  await expect(quiet.getByRole("listitem").first()).toContainText("in 10 print hours");
  await expect(page.getByRole("button", { name: "Done: Check the belts" })).toBeVisible();
});

test("with nothing due the section says so in one line, with the next one due", async ({ page }) => {
  await stubTasks(page, [
    hoursTask("Clean the build plate", 5, 20),
    daysTask("Check the belts", 20, 90),
    hoursTask("Lubricate the rods", 50, 200),
    daysTask("Replace the air filter", 5, 90),
  ]);
  await page.goto("/printer");
  await expect(page.getByTestId("upkeep-calm")).toHaveText(
    "Nothing due. Clean the build plate is next, in 15 print hours.",
  );
  await expect(page.getByRole("list", { name: "Upkeep tasks" })).toHaveCount(0);
  await page.getByRole("button", { name: "All 4 tasks, all fine" }).click();
  await expect(page.getByRole("button", { name: "Done: Check the belts" })).toBeVisible();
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
  await expect(page.getByRole("heading", { name: "The bed is clear" })).toBeVisible();
  await expect(page.getByText("The next print shows up here.")).toBeVisible();
  await expect(page.getByText("Printing now")).toHaveCount(0);
});

test("a bridge not heard from for minutes does not say it is listening", async ({ page }) => {
  // Past the 3 minutes the app counts as connected (BRIDGE_CONNECTED_MS).
  const stale = async (route: import("@playwright/test").Route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.bridge = { printerState: "idle", progress: null, unknownTrays: [], lastSeenAt: Date.now() - 8 * 60_000 };
    await route.fulfill({ response, json: body });
  };
  await page.route("**/api/printer", stale);
  await page.goto("/printer");
  await expect(page.getByText(/^Printer bridge last heard/)).toBeVisible();
  await expect(page.getByText("Prints won't start attempts until it is running again.")).toBeVisible();
  await expect(page.getByText("Listening to the printer.")).toHaveCount(0);
});

test("the Journal's one-line upkeep notice gives up the count first, then shortens, and cuts the name last", {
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
  const line = page.getByRole("link", { name: /Clean the build plate with/ });
  await expect(line).toBeVisible();
  // One line, nothing clipped by the row's edge: the count is gone and the name is cut at a word, the time shortened.
  await expect(line).not.toContainText("more due");
  await expect(line).toContainText(/Clean the build plate[^:]*…:/);
  await expect(line).toContainText(": 5 h overdue");
  const text = line.locator("span.truncate");
  expect(await text.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
});

test("the Journal's upkeep line says it in the Printer page's words", { tag: "@phone" }, async ({ page, isMobile }) => {
  test.skip(!isMobile, "the line is the phone Journal's Now block");
  await stubTasks(page, [hoursTask("Clean the nozzle and wiper", 160, 50), hoursTask("Check the belts", 70, 60)]);
  await page.goto("/journal");
  await expect(
    page.getByRole("link", { name: /Clean the nozzle and wiper\s*: 110 (print hours|h) overdue/ }),
  ).toBeVisible();
});

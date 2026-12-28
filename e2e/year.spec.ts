import { expect, type Page, test } from "@playwright/test";
import { SEED_PASSWORD, SEED_USERS } from "../scripts/lib/local-app.ts";
import { recently } from "./clock.ts";
import { clearIdeas, signIn as signInAnywhere, smallTargets } from "./helpers";

const user = SEED_USERS[0];

async function signIn(page: Page) {
  await page.goto("/sign-in");
  await page.getByLabel("Name").fill(user.username);
  await page.getByLabel("Password", { exact: true }).fill(SEED_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
}

// The workspace's own zone, so a print seeded a minute ago is in this day and this year for the browser too.
test.use({ timezoneId: "Europe/Stockholm" });

// Leave nothing behind: other specs (the week, the journal) count every build on this server.
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

test("opens the year from the journal and says what fixed a failure", async ({ page }) => {
  await signIn(page);
  const headers = { Origin: new URL(page.url()).origin };
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers, data: { id, title: "Year test cube", stage: "building" } });
  const settings = (bed: number) => ({ bedTemperature: bed, filaments: [{ type: "PLA" }], bedType: "Cool Plate" });
  for (const [outcome, bed, ago, failureTags] of [
    ["failed", 50, 2, ["stringing"]],
    ["success", 70, 1, []],
  ] as const) {
    const response = await page.request.post(`/api/items/${id}/attempts`, {
      headers,
      data: {
        id: crypto.randomUUID(),
        outcome,
        failureTags,
        settings: settings(bed),
        printedAt: recently(ago * 60_000),
      },
    });
    expect(response.ok()).toBe(true);
  }

  await page.goto("/journal");
  await page.getByRole("link", { name: "See the year" }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: /so far$/ })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Prints by month" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "By material" })).toBeVisible();
  await expect(page.getByText(/Fixed .*by a warmer bed/).first()).toBeVisible();
  // Nothing on a bar is interactive: the months are described in words for screen readers.
  await expect(page.getByRole("list", { name: "Prints by month" }).locator("li").first()).toBeAttached();
});

for (const width of [390, 360]) {
  test(`the year with three-digit counts fits a ${width} px phone`, async ({ page }) => {
    await signIn(page);
    await page.setViewportSize({ width, height: 800 });
    const months = Array.from({ length: 12 }, (_, month) => ({
      month,
      success: 111,
      partial: 100,
      failed: 121,
    }));
    await page.route(/\/api\/insights\?/, async (route) => {
      const { insights } = await (await route.fetch()).json();
      await route.fulfill({
        json: {
          insights: {
            ...insights,
            prints: 82,
            outcomes: { success: 45, partial: 16, failed: 21 },
            made: Array.from({ length: 12 }, (_, i) => ({
              itemId: `m${i}`,
              title: `Cube ${i}`,
              photo: { id: `p${i}`, color: "#aaa" },
            })),
            madeTotal: 40,
            longestBuilds: [
              {
                itemId: "l1",
                title: "Averyveryveryveryverylongunbrokentitleforabuildwithoutspaces",
                attempts: 12,
                photo: null,
                outcomes: Array(12).fill("failed"),
                offBed: Array(12).fill(false),
              },
            ],
            byMaterial: [
              { label: "PETG-CF Bambu Support for PLA", total: 123, worked: 45, percent: 37 },
              { label: "PLA", total: 100, worked: 90, percent: 90 },
            ],
            byPlate: [{ label: "Textured PEI plate with a very long name", total: 123, worked: 45, percent: 37 }],
            failures: [
              {
                slug: "bed-adhesion-and-more",
                label: "Bed adhesion problems on the first layer",
                count: 123,
                fixes: [{ phrase: "a warmer bed and a slower first layer", count: 3 }],
              },
            ],
            months: insights.months.map((bar: object, index: number) => ({ ...bar, ...months[index] })),
          },
        },
      });
    });
    await page.goto("/year");
    await expect(page.getByText("came out partly")).toBeVisible();
    await expect(page.getByText("turned to spaghetti")).toBeVisible();
    const wider = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(wider).toBeLessThanOrEqual(0);
  });
}

test("phones: a material row on the year is one 44 px tap, not just the name", { tag: "@phone" }, async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Touch targets are a phone's.");
  await signInAnywhere(page);
  await page.route(/\/api\/insights\?/, async (route) => {
    const { insights } = await (await route.fetch()).json();
    await route.fulfill({
      json: {
        insights: {
          ...insights,
          prints: 30,
          outcomes: { success: 20, partial: 6, failed: 4 },
          byMaterial: [
            { label: "PLA", total: 20, worked: 18, percent: 90 },
            { label: "PETG", total: 10, worked: 5, percent: 50 },
          ],
        },
      },
    });
  });
  await page.goto("/year");
  const section = page.locator("section:has(#by-material)");
  await expect(section.getByRole("link", { name: "PETG" })).toBeVisible();
  await page.waitForTimeout(400);
  expect(await smallTargets(page, "section:has(#by-material)")).toEqual([]);
  // The hit area is really there (a name's truncation clipped it to the name's own height): a point 20 px above and
  // below the row's middle, and out at the row's far end, all land on the link.
  const hits = await section.getByRole("link", { name: "PETG" }).evaluate((link) => {
    const box = link.getBoundingClientRect();
    const row = (link.closest("li") as HTMLElement).getBoundingClientRect();
    const middle = row.top + row.height / 2;
    const points: [number, number][] = [
      [box.left + 5, middle - 20],
      [box.left + 5, middle + 20],
      [box.left + 200, middle],
    ];
    return points.map(([x, y]) => document.elementFromPoint(x, y)?.closest("a") === link);
  });
  expect(hits).toEqual([true, true, true]);
});

// The turn into 2026, not the coming one: the server takes no print from its own future, and this stays in the past.
test("on January 1 the year opens on the one just ended, and steps to the new one and back", { tag: "@phone" }, async ({
  page,
}) => {
  await signInAnywhere(page);
  await clearIdeas(page);
  const headers = { Origin: new URL(page.url()).origin };
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers, data: { id, title: "New Year cube", stage: "building" } });
  const print = async (at: string) => {
    const response = await page.request.post(`/api/items/${id}/attempts`, {
      headers,
      data: { id: crypto.randomUUID(), outcome: "success", printedAt: Date.parse(at) },
    });
    expect(response.ok()).toBe(true);
  };
  await print("2025-11-28T12:00:00+01:00");
  await print("2025-12-31T23:55:00+01:00");
  await page.clock.setFixedTime(new Date("2026-01-01T00:10:00+01:00"));

  const title = (name: string) => page.getByRole("heading", { level: 1, name, exact: true });
  const months = page.getByRole("list", { name: "Prints by month" }).locator("li");
  const steps = page.getByRole("navigation", { name: "Years" });
  // Nothing printed in 2026 yet: the page is 2025, finished, and there is nowhere to step to.
  await page.goto("/year");
  await expect(title("2025")).toBeVisible();
  // The chart starts at the first month with prints, four months at least.
  await expect(months).toHaveCount(4);
  await expect(steps).toHaveCount(0);
  // Asked for by name, as the Journal's January heading does, the empty new year still opens on 2025.
  await page.goto("/year?year=2026");
  await expect(title("2025")).toBeVisible();

  await print("2026-01-01T00:05:00+01:00");
  // A few minutes later, so the saved copy of the builds is old enough to be asked for again.
  await page.clock.setFixedTime(new Date("2026-01-01T00:20:00+01:00"));
  await page.goto("/year");
  await expect(title("2026 so far")).toBeVisible();
  const back = steps.getByRole("button", { name: "Previous year, 2025" });
  const forth = steps.getByRole("button", { name: "Next year, 2026" });
  await expect(forth).toHaveCount(0);
  // A button that its own press takes away hands the focus to the one that is left.
  await back.click();
  await expect(title("2025")).toBeVisible();
  await expect(back).toHaveCount(0);
  await expect(forth).toBeFocused();
  await forth.click();
  await expect(title("2026 so far")).toBeVisible();
  await expect(back).toBeFocused();
  // The arrow keys move no focus.
  await back.blur();
  await page.keyboard.press("ArrowLeft");
  await expect(title("2025")).toBeVisible();
  await expect(forth).not.toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(title("2026 so far")).toBeVisible();
});

test("the year's spaghetti opens the Journal with just those prints, and Back returns to the same place", {
  tag: "@phone",
}, async ({ page }) => {
  await signInAnywhere(page);
  await clearIdeas(page);
  const headers = { Origin: new URL(page.url()).origin };
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers, data: { id, title: "Hook for the hose", stage: "building" } });
  // One either side of New Year by half an hour, in Stockholm.
  for (const [at, outcome, note] of [
    ["2024-12-31T23:30:00+01:00", "failed", "The old year's last"],
    ["2025-01-01T00:30:00+01:00", "failed", "The new year's first"],
    ["2025-06-10T12:00:00+02:00", "failed", "A summer one"],
    ["2025-06-11T12:00:00+02:00", "success", "Held at last"],
  ] as const) {
    const response = await page.request.post(`/api/items/${id}/attempts`, {
      headers,
      data: { id: crypto.randomUUID(), outcome, note, settings: {}, printedAt: Date.parse(at) },
    });
    expect(response.ok()).toBe(true);
  }
  // A low window, so there is a page to scroll at both widths.
  const width = page.viewportSize()?.width ?? 1440;
  await page.setViewportSize({ width, height: 420 });
  await page.goto("/year?year=2025");
  const spaghetti = page.getByRole("link", { name: "2 turned to spaghetti" });
  await expect(spaghetti).toBeVisible();
  // As far down as the link is still well in view, so the tap itself scrolls nothing.
  await spaghetti.evaluate((link) => window.scrollBy(0, link.getBoundingClientRect().top - 120));
  const left = await page.evaluate(() => window.scrollY);
  expect(left).toBeGreaterThan(50);
  await spaghetti.click();

  await expect(page).toHaveURL(/\/journal\?outcome=failed&year=2025$/);
  await expect(page.getByText("The new year's first")).toBeVisible();
  await expect(page.getByText("A summer one")).toBeAttached();
  await expect(page.getByText("The old year's last")).toHaveCount(0);
  await expect(page.getByText("Held at last")).toHaveCount(0);

  // The year is a filter like the others, but one that goes when it is taken away.
  const year = page.getByRole("button", { name: "2025", exact: true }).filter({ visible: true });
  await expect(year).toHaveAttribute("aria-pressed", "true");
  await year.click();
  await expect(page.getByText("The old year's last")).toBeAttached();
  await expect(year).toHaveCount(0);
  await expect(page).toHaveURL(/\/journal\?outcome=failed$/);

  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "2025", exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(left);

  // "worked" leads there as well.
  await page.getByRole("link", { name: "33% worked" }).click();
  await expect(page).toHaveURL(/\/journal\?outcome=success&year=2025$/);
  await expect(page.getByText("Held at last")).toBeVisible();
  await expect(page.getByText("A summer one")).toHaveCount(0);
});

/** A build's prints with a verdict, one a day at noon from `from` on (Stockholm, winter). */
async function seedPrints(page: Page, title: string, from: string, outcomes: string[]) {
  const headers = { Origin: new URL(page.url()).origin };
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers, data: { id, title, stage: "building" } });
  const attempts = [];
  for (const [day, outcome] of outcomes.entries()) {
    const attempt = crypto.randomUUID();
    const response = await page.request.post(`/api/items/${id}/attempts`, {
      headers,
      data: { id: attempt, outcome, settings: {}, printedAt: Date.parse(`${from}T12:00:00+01:00`) + day * 86_400_000 },
    });
    expect(response.ok()).toBe(true);
    attempts.push(attempt);
  }
  return { id, attempts };
}

test("the year's first and last print stand side by side from ten prints on, and open their attempt", {
  tag: "@phone",
}, async ({ page }) => {
  await signInAnywhere(page);
  await clearIdeas(page);
  const nine = await seedPrints(page, "Test cube", "2025-01-10", ["failed", ...Array(8).fill("success")]);
  const first = page.getByRole("region", { name: "First" });
  const last = page.getByRole("region", { name: "Last" });
  await page.goto("/year?year=2025");
  await expect(page.getByRole("heading", { name: "Prints by month" })).toBeVisible();
  await expect(first).toHaveCount(0);

  await seedPrints(page, "Reindeer", "2025-12-20", ["success"]);
  // Late enough that the saved copy of the builds is asked for again.
  await page.clock.setFixedTime(Date.now() + 20 * 60_000);
  await page.reload();
  await expect(first).toContainText("Test cube");
  await expect(first).toContainText("Spaghetti");
  await expect(first).toContainText("Jan 10");
  await expect(last).toContainText("Reindeer");
  await expect(last).toContainText("Worked");
  await expect(page.getByText("8 prints in between.")).toBeVisible();
  const [left, right] = [await first.boundingBox(), await last.boundingBox()];
  expect(left?.y).toBe(right?.y);
  expect((left?.x ?? 0) + (left?.width ?? 0)).toBeLessThan(right?.x ?? 0);
  await first.getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/builds/${nine.id}\\?attempt=${nine.attempts[0]}`));
});

test("Today says the year just ended is in the book from January 1 to 7, and opens it", async ({ page }) => {
  await signInAnywhere(page);
  await clearIdeas(page);
  await seedPrints(page, "Test cube", "2025-11-10", ["failed", "success", "success"]);
  const line = page.getByRole("link", { name: "2025, in the book · 3 prints, 2 worked" });
  const today = async (time: string) => {
    await page.clock.setFixedTime(new Date(`${time}+01:00`));
    await page.goto("/today");
    // Drawn from the same builds as the line, so the page has them.
    await expect(page.getByRole("heading", { name: "Pick up again" })).toBeVisible();
  };
  await today("2025-12-31T23:59:00");
  await expect(page.getByRole("link", { name: /in the book/ })).toHaveCount(0);
  await today("2026-01-01T00:01:00");
  await expect(line).toBeVisible();
  await today("2026-01-08T00:01:00");
  await expect(page.getByRole("link", { name: /in the book/ })).toHaveCount(0);
  await today("2026-01-07T23:59:00");
  await line.click();
  await expect(page).toHaveURL(/\/year\?year=2025$/);
  await expect(page.getByRole("heading", { level: 1, name: "2025", exact: true })).toBeVisible();
  // Nor a word of a year without a print that got a verdict.
  await today("2025-01-05T12:00:00");
  await expect(page.getByRole("link", { name: /in the book/ })).toHaveCount(0);
});

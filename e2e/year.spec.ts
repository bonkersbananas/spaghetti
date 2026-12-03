import { expect, type Page, test } from "@playwright/test";
import { SEED_PASSWORD, SEED_USERS } from "../scripts/lib/local-app.ts";
import { clearIdeas } from "./helpers";

const user = SEED_USERS[0];

async function signIn(page: Page) {
  await page.goto("/sign-in");
  await page.getByLabel("Name").fill(user.username);
  await page.getByLabel("Password", { exact: true }).fill(SEED_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
}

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
        printedAt: Date.now() - ago * 60_000,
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
            prints: 999,
            outcomes: { success: 678, partial: 116, failed: 205 },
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

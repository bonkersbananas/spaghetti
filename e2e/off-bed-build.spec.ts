import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./helpers.ts";

const origin = (page: Page) => new URL(page.url()).origin;

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

test.afterEach(async ({ page }) => {
  const { items } = await (await page.request.get("/api/items?stage=idea,building,done,shelved")).json();
  for (const item of items) await page.request.delete(`/api/items/${item.id}`, { headers: { Origin: origin(page) } });
});

// A build with an answered attempt and a newer one that came off the bed with no outcome: it must open.
for (const [withLink, staleFinish] of [
  [false, false],
  [true, false],
  [false, true],
] as const) {
  test(`@phone a build with an attempt off the bed and no outcome opens${withLink ? " from its link" : ""}${staleFinish ? " with a finish of an unknown kind waiting on this device" : ""}`, async ({
    page,
  }) => {
    const headers = { Origin: origin(page) };
    const itemId = crypto.randomUUID();
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();
    await page.request.post("/api/items", { headers, data: { id: itemId, title: "Glass markers", stage: "building" } });
    await page.request.post(`/api/items/${itemId}/attempts`, {
      headers,
      data: { id: first, printedAt: Date.now() - 3 * 86_400_000, outcome: "partial" },
    });
    await page.request.post(`/api/items/${itemId}/attempts`, {
      headers,
      data: { id: second, printedAt: Date.now() - 90 * 60_000 },
    });
    await page.request.patch(`/api/attempts/${second}`, { headers, data: { endedAt: Date.now() - 10 * 60_000 } });

    if (staleFinish) {
      // A finish stored by some other version of the app, with an outcome this one has no word for.
      await page.evaluate(
        ([item, attempt]) =>
          new Promise<void>((resolve, reject) => {
            const open = indexedDB.open("spaghetti", 1);
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const tx = open.result.transaction("outbox", "readwrite");
              tx.objectStore("outbox").put({
                itemId: item,
                photos: [],
                queuedAt: Date.now(),
                finishes: [
                  {
                    attemptId: attempt,
                    outcome: "constructor",
                    finishedAt: Date.now(),
                    note: "",
                    failureTags: [],
                    successNotes: [],
                  },
                ],
              });
              tx.oncomplete = () => resolve();
              tx.onerror = () => reject(tx.error);
            };
          }),
        [itemId, second],
      );
    }
    await page.goto(`/builds/${itemId}${withLink ? `?attempt=${second}` : ""}`);
    await expect(page.getByText("That got tangled")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Attempt 2: off the bed" }).first()).toBeVisible();
  });
}

// A print off the bed and waiting: on a phone the action bar asks too (decision 0103), opening the same answer sheet as
// while it prints, and steps aside while the card's own outcomes are on screen: one question at a time.
test("@phone a phone's action bar asks how a print off the bed went, and steps aside for the card's outcomes", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "the action bar is the phone's");
  const headers = { Origin: origin(page) };
  const itemId = crypto.randomUUID();
  const attempt = crypto.randomUUID();
  // A long plan, so the card is well below the first screen.
  const note = Array.from({ length: 40 }, (_, line) => `Line ${line + 1} of the plan for this build.`).join("\n");
  await page.request.post("/api/items", {
    headers,
    data: { id: itemId, title: "Cable comb", note, stage: "building" },
  });
  await page.request.post(`/api/items/${itemId}/attempts`, {
    headers,
    data: { id: attempt, printedAt: Date.now() - 90 * 60_000 },
  });
  await page.request.patch(`/api/attempts/${attempt}`, { headers, data: { endedAt: Date.now() - 10 * 60_000 } });
  await page.goto(`/builds/${itemId}`);

  const ask = page.locator("[data-action-bar]").getByRole("button", { name: "How did it go?" });
  await expect(ask).toBeVisible();
  // At the card its outcomes ask, and the bar makes way.
  const outcomes = page.getByRole("radiogroup", { name: "How did it go?" });
  await outcomes.scrollIntoViewIfNeeded();
  await expect(outcomes.getByRole("radio", { name: "Worked" })).toBeVisible();
  await expect(ask).toHaveCount(0);
  // Back at the top the bar asks again, and answers the same print.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(ask).toBeVisible();
  await ask.click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await sheet.getByRole("button", { name: /^(Done|Finish attempt)$/ }).click();
  await expect(sheet).toBeHidden();
  await expect(page.locator("[data-action-bar]").getByRole("button", { name: "How did it go?" })).toHaveCount(0);
});

// A reprint starts while the first print still waits for its answer: the phone's bar asks about the print that came off
// the bed (the card of the other one is still printing), and steps aside for that card's outcomes, never both at once.
test("@phone with a print waiting and a newer one printing, the bar asks about the waiting one and steps aside for its card", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "the action bar is the phone's");
  const headers = { Origin: origin(page) };
  const itemId = crypto.randomUUID();
  const waiting = crypto.randomUUID();
  const reprint = crypto.randomUUID();
  const note = Array.from({ length: 40 }, (_, line) => `Line ${line + 1} of the plan for this build.`).join("\n");
  await page.request.post("/api/items", {
    headers,
    data: { id: itemId, title: "Cable comb", note, stage: "building" },
  });
  await page.request.post(`/api/items/${itemId}/attempts`, {
    headers,
    data: { id: waiting, printedAt: Date.now() - 90 * 60_000 },
  });
  await page.request.patch(`/api/attempts/${waiting}`, { headers, data: { endedAt: Date.now() - 40 * 60_000 } });
  await page.request.post(`/api/items/${itemId}/attempts`, {
    headers,
    data: { id: reprint, printedAt: Date.now() - 5 * 60_000, settings: { estimatedMinutes: 60 } },
  });
  await page.goto(`/builds/${itemId}`);

  const ask = page.locator("[data-action-bar]").getByRole("button", { name: "How did it go?" });
  await expect(ask).toBeVisible();
  // The waiting print's card asks with its outcomes: the bar makes way, though the newest attempt is still printing.
  const outcomes = page.getByRole("radiogroup", { name: "How did it go?" });
  await outcomes.scrollIntoViewIfNeeded();
  await expect(outcomes.getByRole("radio", { name: "Worked" })).toBeVisible();
  await expect(ask).toHaveCount(0);
  // From the top the bar says which print it asks about, and opens the sheet on that one, not the one printing.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(ask).toBeVisible();
  await expect(page.locator("[data-action-bar]").getByText("Attempt 1 · off the bed")).toBeVisible();
  await ask.click();
  await expect(page.getByRole("dialog", { name: /attempt 1$/i })).toBeVisible();
});

// The bar steps aside only once the outcomes are whole between the phone's bars: with the picker half under the tab
// bar or under the top bar the bar stays (there is something to tap), and its room stays when it goes (no jump).
test("@phone the bar stays while the outcomes are partly under a bar, and leaves its room when it steps aside", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "the action bar is the phone's");
  const headers = { Origin: origin(page) };
  const itemId = crypto.randomUUID();
  const attempt = crypto.randomUUID();
  const note = Array.from(
    { length: 40 },
    (_, line) =>
      `Line ${line + 1} of the plan for this build, with enough words to wrap onto a second line on a phone.`,
  ).join("\n");
  await page.request.post("/api/items", {
    headers,
    data: { id: itemId, title: "Cable comb", note, stage: "building" },
  });
  // Earlier answered attempts under it (compact rows), so the page runs on past the card and it can reach the top.
  for (let n = 0; n < 14; n++)
    await page.request.post(`/api/items/${itemId}/attempts`, {
      headers,
      data: { id: crypto.randomUUID(), outcome: "success", printedAt: Date.now() - (30 + n) * 3_600_000 },
    });
  await page.request.post(`/api/items/${itemId}/attempts`, {
    headers,
    data: { id: attempt, printedAt: Date.now() - 90 * 60_000 },
  });
  await page.request.patch(`/api/attempts/${attempt}`, { headers, data: { endedAt: Date.now() - 10 * 60_000 } });
  // A short phone (landscape-ish), so the page can scroll the card right up to the top bar.
  await page.setViewportSize({ width: 390, height: 480 });
  await page.goto(`/builds/${itemId}`);

  const ask = page.locator("[data-action-bar]").getByRole("button", { name: "How did it go?" });
  const outcomes = page.getByRole("radiogroup", { name: "How did it go?" });
  await expect(ask).toBeVisible();
  const pickerTop = await outcomes.evaluate((node) => node.getBoundingClientRect().top + window.scrollY);
  const height = () => page.evaluate(() => document.documentElement.scrollHeight);
  const scrollTo = async (y: number) => {
    await page.evaluate((to) => window.scrollTo(0, to), y);
    await page.waitForTimeout(300);
  };
  const viewport = 480;
  const settled = await height();
  // Scrolling down: the picker has just come into view under the tab bar and the tray: the bar stays.
  await scrollTo(pickerTop - (viewport - 110));
  await expect(ask).toBeVisible();
  // Whole between the bars: the bar steps aside, and the page doesn't change height.
  await scrollTo(pickerTop - 150);
  await expect(ask).toHaveCount(0);
  await expect(outcomes.getByRole("radio", { name: "Worked" })).toBeVisible();
  expect(await height()).toBe(settled);
  // Scrolling up: under the top bar, the picker is out of reach and the bar is back.
  await scrollTo(pickerTop - 30);
  await expect(ask).toBeVisible();
});

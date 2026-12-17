import { expect, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers.ts";

/** An idea card says how long it prints, from the estimate in its kept file, instead of when it was added. */

test.beforeEach(async ({ page }) => signIn(page));
test.afterEach(async ({ page }) => clearIdeas(page));

async function ideaWithFile(page: import("@playwright/test").Page, title: string, estimates: number[]) {
  const origin = new URL(page.url()).origin;
  const headers = { Origin: origin };
  const id = crypto.randomUUID();
  expect((await page.request.post("/api/items", { headers, data: { id, title, stage: "idea" } })).ok()).toBe(true);
  let number = 0;
  for (const estimatedMinutes of estimates) {
    number += 1;
    const name = `${title.toLowerCase().replace(/\W+/g, "-")}-${number}.3mf`;
    const made = await page.request.put(`/api/items/${id}/files/${crypto.randomUUID()}`, {
      headers,
      multipart: {
        name,
        size: "4",
        plate: "1",
        plateCount: "1",
        prefill: JSON.stringify({ estimatedMinutes, weightGrams: 10 }),
        file: { name, mimeType: "application/octet-stream", buffer: Buffer.from([0x50, 0x4b, 3, 4]) },
      },
    });
    expect(made.status()).toBe(201);
  }
  return id;
}

test("the card says how long it prints, '~…+' (the shortest) when its files differ, else when it was added", async ({
  page,
}) => {
  await page.goto("/ideas");
  const stamp = Date.now().toString(36);
  await ideaWithFile(page, `Lamp base ${stamp}`, [240]);
  await ideaWithFile(page, `Comb set ${stamp}`, [190, 70]);
  const plain = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: { Origin: new URL(page.url()).origin },
    data: { id: plain, title: `Saucer ${stamp}`, stage: "idea" },
  });
  await page.reload();
  const card = (title: string) => page.locator("li", { hasText: `${title} ${stamp}` }).first();
  await expect(card("Lamp base").getByText("Prints in about 4 h")).toBeAttached();
  await expect(card("Lamp base").getByText("~4h", { exact: true })).toBeVisible();
  await expect(card("Comb set").getByText("Prints in 1 h 10 min or more")).toBeAttached();
  await expect(card("Comb set").getByText("~1h+")).toBeVisible();
  // No estimate: the time it was added, as before.
  await expect(card("Saucer")).toBeVisible();
  await expect(card("Saucer").getByText(/Prints in/)).toHaveCount(0);
});

for (const width of [360, 390]) {
  test(`the longest estimate fits beside the avatar and the menu at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/ideas");
    const stamp = Date.now().toString(36);
    // 12 h 40 min from differing files: "~12h+" (the longest form a print is likely to take).
    await ideaWithFile(page, `Long print ${stamp}`, [760, 1500]);
    await page.reload();
    const card = page.locator("li", { hasText: `Long print ${stamp}` }).first();
    const words = card.getByText("~13h+", { exact: true });
    await expect(words).toBeVisible();
    const line = await words.evaluate((node) => {
      const box = node.parentElement?.getBoundingClientRect();
      const menu = node.closest("li")?.querySelector('button[aria-label^="Options for"]')?.getBoundingClientRect();
      return {
        right: box?.right ?? 0,
        menuLeft: menu?.left ?? Number.POSITIVE_INFINITY,
        cardRight: node.closest("li")?.getBoundingClientRect().right ?? 0,
        wraps: (node.parentElement?.getBoundingClientRect().height ?? 0) > 24,
      };
    });
    expect(line.right).toBeLessThanOrEqual(line.menuLeft);
    expect(line.right).toBeLessThanOrEqual(line.cardRight);
    expect(line.wraps).toBe(false);
  });
}

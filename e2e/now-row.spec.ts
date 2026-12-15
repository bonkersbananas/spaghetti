import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { slicerFile } from "./fixtures/slicer-file.ts";
import { clearIdeas, signIn } from "./helpers.ts";

/**
 * The phone Journal's Now row (the printer loop's evening walk, Dec 9): cards of different heights sit side by side, and
 * a card that is shorter than its neighbour leaves no band of nothing in it; and a print the printer ended shows its
 * camera frame within a couple of seconds of the frame arriving.
 */

const origin = (page: Page) => new URL(page.url()).origin;
let token = "";

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
  const { agents } = await (await page.request.get("/api/agents")).json();
  for (const agent of agents)
    for (const t of agent.tokens)
      await page.request.delete(`/api/agents/${agent.id}/tokens/${t.id}`, { headers: { Origin: origin(page) } });
  token = "";
});

async function bridge(page: Page) {
  if (token) return token;
  const made = await page.request.post("/api/agents", {
    headers: { Origin: origin(page) },
    data: { name: "Printer bridge", scopes: ["read", "attempts", "printer"] },
  });
  token = (await made.json()).token;
  const told = await page.request.put("/api/printer/bridge", {
    headers: { Origin: origin(page), Authorization: `Bearer ${token}` },
    data: {},
  });
  expect(told.ok()).toBe(true);
  return token;
}

async function keeping(page: Page, title: string, fileName: string, startedAgo: number) {
  const id = crypto.randomUUID();
  const headers = { Origin: origin(page) };
  const made = await page.request.post("/api/items", {
    headers,
    data: { id, title, stage: "building", createdAt: Date.now() - startedAgo },
  });
  expect(made.ok()).toBe(true);
  const bytes = slicerFile();
  const kept = await page.request.put(`/api/items/${id}/files/${crypto.randomUUID()}`, {
    headers,
    multipart: {
      name: fileName,
      size: String(bytes.length),
      plate: "1",
      plateCount: "1",
      prefill: "{}",
      file: { name: fileName, mimeType: "application/octet-stream", buffer: Buffer.from(bytes) },
    },
  });
  expect(kept.ok()).toBe(true);
}

/** What the bridge does when a print starts, and, with `ended`, when it ends (no camera frame yet). */
async function print(page: Page, name: string, ended = true) {
  const headers = { Origin: origin(page), Authorization: `Bearer ${await bridge(page)}` };
  const ownId = crypto.randomUUID();
  const attemptId = crypto.randomUUID();
  expect(
    (await page.request.post("/api/items", { headers, data: { id: ownId, title: name, stage: "building" } })).ok(),
  ).toBe(true);
  const filed = await page.request.post(`/api/items/${ownId}/attempts`, {
    headers,
    data: {
      id: attemptId,
      printedAt: Date.now() - 5 * 60_000,
      print: { name, gcodeFile: "Metadata/plate_1.gcode", plate: 1, estimateMinutes: 40 },
    },
  });
  expect(filed.ok()).toBe(true);
  const itemId = (await filed.json()).attempt.itemId as string;
  if (ended) {
    const end = await page.request.patch(`/api/attempts/${attemptId}`, { headers, data: { endedAt: Date.now() } });
    expect(end.ok()).toBe(true);
  }
  return { attemptId, itemId, headers };
}

test("in the sideways row a card shorter than its neighbours keeps no band of nothing: the picture takes the room @phone", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Now is the phone's Journal");
  // Prints of different heights: one asks with a guess when the matcher has one, one has a name on two lines.
  await keeping(page, "Herb planter", "planter-v2.gcode.3mf", 30 * 60_000);
  await keeping(page, "Planter v2", "balcony.gcode.3mf", 3 * 24 * 60 * 60_000);
  await print(page, "planter-v2(2)");
  await print(page, "zq unrelated thing");
  // From three prints they sit in the sideways row.
  await print(page, "A scraper for Bambu Lab printers with an extra long handle and a strap loop");
  await page.goto("/journal");
  const row = page.getByRole("region", { name: "On the bed" });
  await expect(row.getByRole("article")).toHaveCount(3);
  await expect(row.getByText(/how did it go\?/)).toHaveCount(3);

  const measure = () =>
    row.getByRole("article").evaluateAll((cards) =>
      cards.map((card) => {
        const box = card.getBoundingClientRect();
        const times = Array.from(card.querySelectorAll("*")).find(
          (el) => el.children.length === 0 && /how did it go\?/.test(el.textContent ?? ""),
        );
        const buttons = Array.from(card.querySelectorAll("button")).filter((b) =>
          /Keep it as its own|Another build/.test(b.textContent ?? ""),
        );
        const last = buttons[buttons.length - 1];
        const picture = card.querySelector("img, svg")?.closest("div.relative") as HTMLElement | null;
        return {
          height: Math.round(box.height),
          gap: times && last ? Math.round(times.getBoundingClientRect().top - last.getBoundingClientRect().bottom) : -1,
          picture: picture ? Math.round(picture.getBoundingClientRect().height) : 0,
          width: picture ? Math.round(picture.getBoundingClientRect().width) : 0,
          // How far the picture runs past its card's edge: a stretched picture's frame must not widen the column.
          overflow: picture ? Math.round(picture.getBoundingClientRect().right - box.right) : 0,
        };
      }),
    );
  // The cards' own lazy questions settle first. Same height; nothing but the usual small gap between the question and
  // the time; the pictures differ instead.
  await expect.poll(async () => new Set((await measure()).map((one) => one.height)).size).toBe(1);
  const metrics = await measure();
  for (const one of metrics) expect(one.gap, JSON.stringify(metrics)).toBeLessThan(24);
  for (const one of metrics) expect(one.overflow, JSON.stringify(metrics)).toBeLessThanOrEqual(0);
  const pictures = metrics.map((one) => one.picture).sort((a, b) => a - b);
  for (const one of metrics) expect(one.picture).toBeGreaterThanOrEqual(Math.round(one.width / 2) - 1);
  expect(pictures.at(-1) ?? 0).toBeGreaterThan(pictures[0] ?? 0);
});

test("a print the printer ended without a frame shows the frame within about two seconds of its arriving", async ({
  page,
}) => {
  const { attemptId, itemId, headers } = await print(page, "Coaster hex four", false);
  await page.goto("/today");
  const card = page.getByRole("article").filter({ hasText: "Coaster hex four" });
  await expect(card).toBeVisible();
  const end = await page.request.patch(`/api/attempts/${attemptId}`, { headers, data: { endedAt: Date.now() } });
  expect(end.ok()).toBe(true);
  // The page learns of the end at its next ask (up to ten seconds); from then on it asks every two seconds.
  await expect(card.getByText(/Off the bed/).first()).toBeVisible({ timeout: 20_000 });
  await expect(card.locator("img")).toHaveCount(0);
  const buffer = readFileSync("e2e/fixtures/model-2.jpg");
  const sent = await page.request.put(`/api/items/${itemId}/photos/${crypto.randomUUID()}`, {
    headers: { Origin: origin(page) },
    multipart: {
      needsResize: "1",
      width: "1920",
      height: "1080",
      color: "#6b5a4a",
      attemptId,
      large: { name: "large.jpg", mimeType: "image/jpeg", buffer },
      thumb: { name: "thumb.jpg", mimeType: "image/jpeg", buffer },
    },
  });
  expect(sent.ok()).toBe(true);
  await expect(card.locator("img").first()).toBeVisible({ timeout: 3500 });
});

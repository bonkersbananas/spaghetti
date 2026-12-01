import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers.ts";

/**
 * Small polish on the daily printer loop: the Printer page's top, the answer sheet's plate parts and its
 * ⌘/Ctrl+Enter, and the printer's mark where a build the printer made says it was started.
 */

const origin = (page: Page) => new URL(page.url()).origin;
let hadBridge = false;

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
  hadBridge = !!(await (await page.request.get("/api/printer")).json()).bridge;
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
  const { agents } = await (await page.request.get("/api/agents")).json();
  for (const agent of agents) {
    for (const token of agent.tokens)
      await page.request.delete(`/api/agents/${agent.id}/tokens/${token.id}`, { headers: { Origin: origin(page) } });
    if (agent.name === "Printer bridge" && !hadBridge)
      await page.request.delete("/api/printer/bridge", { headers: { Origin: origin(page) } });
  }
});

async function build(page: Page, title: string, headers: Record<string, string> = { Origin: origin(page) }) {
  const id = crypto.randomUUID();
  const made = await page.request.post("/api/items", { headers, data: { id, title, stage: "building" } });
  expect(made.ok()).toBe(true);
  return id;
}

/** A print the printer says it took off the bed, with nobody having said how it went. */
async function offTheBed(page: Page, itemId: string) {
  const headers = { Origin: origin(page) };
  const id = crypto.randomUUID();
  const made = await page.request.post(`/api/items/${itemId}/attempts`, {
    headers,
    data: { id, printedAt: Date.now() - 90 * 60_000, settings: { estimatedMinutes: 60 } },
  });
  expect(made.ok()).toBe(true);
  const ended = await page.request.patch(`/api/attempts/${id}`, {
    headers,
    data: { endedAt: Date.now() - 10 * 60_000 },
  });
  expect(ended.ok()).toBe(true);
  return id;
}

for (const waiting of [0, 1, 3]) {
  test(`the Printer page's top is one column with ${waiting} prints waiting for an answer @phone`, async ({ page }) => {
    for (let i = 0; i < waiting; i++) await offTheBed(page, await build(page, `Waiting print ${i + 1}`));
    await page.goto("/printer");
    const printing = page.getByRole("region", { name: "Printing now" });
    await expect(printing).toBeVisible();
    const link = printing.getByRole("button", { name: /to answer/ });
    if (waiting === 0) {
      await expect(page.getByText("Nothing printing.")).toBeVisible();
      await expect(link).toHaveCount(0);
    } else {
      // Said on the heading's line, not as a row of its own: nothing sits between the section and the X2D's card.
      await expect(link).toHaveText(`${waiting} to answer`);
      const heading = await printing.getByRole("heading", { name: "Printing now" }).boundingBox();
      const note = await link.boundingBox();
      expect(Math.abs((note?.y ?? 0) - (heading?.y ?? 0))).toBeLessThan(30);
    }
    // The card of the machine follows at the page's usual distance (64 px on a laptop, 48 on a phone), not a band.
    const section = await printing.boundingBox();
    const machine = await page
      .getByText("Bambu Lab X2D", { exact: true })
      .locator("xpath=ancestor::div[contains(@class,'shadow-soft')][1]")
      .boundingBox();
    const gap = (machine?.y ?? 0) - ((section?.y ?? 0) + (section?.height ?? 0));
    expect(gap).toBeLessThanOrEqual(64);
  });
}

test("plate parts in the answer sheet are compact and say which part each is @phone", async ({ page }) => {
  const id = await build(page, "Parts compact steamer");
  const headers = { Origin: origin(page) };
  await page.request.put(`/api/items/${id}/parts`, {
    headers,
    data: {
      parts: ["Hull half", "Deck", "Paddle wheel"].map((name) => ({ id: crypto.randomUUID(), name, quantity: 1 })),
    },
  });
  await offTheBed(page, id);
  await page.goto(`/builds/${id}`);
  await page.getByRole("radio", { name: "Worked" }).first().click();
  const sheet = page.getByRole("dialog", { name: /^Attempt 1/ });
  const parts = sheet.getByTestId("plate-parts");
  await expect(parts).toBeVisible();
  // Each part is a labelled button, and the three sit on one or two lines, not three tall rows.
  for (const name of ["Hull half", "Deck", "Paddle wheel"])
    await expect(parts.getByRole("button", { name })).toBeVisible();
  const first = await parts.getByRole("button", { name: "Hull half", exact: true }).boundingBox();
  const last = await parts.getByRole("button", { name: "Paddle wheel", exact: true }).boundingBox();
  expect((last?.y ?? 0) + (last?.height ?? 0) - (first?.y ?? 0)).toBeLessThan(135);
  // Picking a part moves nothing below it: its stepper fits the row it has.
  const noteY = async () => (await sheet.getByPlaceholder("A line about this attempt").boundingBox())?.y ?? 0;
  await parts.getByRole("button", { name: "Hull half", exact: true }).click();
  const before = await noteY();
  await parts.getByRole("button", { name: "Paddle wheel", exact: true }).click();
  expect(await noteY()).toBe(before);
  await parts.getByRole("button", { name: "Deck", exact: true }).click();
  await expect(parts.getByRole("button", { name: "Deck", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("⌘/Ctrl+Enter finishes the answer from the note; plain Enter only puts the note away", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The keyboard is the desktop's");
  const id = await build(page, "Keyboard answer");
  const attemptId = await offTheBed(page, id);
  await page.goto(`/builds/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Keyboard answer");
  await page.getByRole("radio", { name: "Worked" }).first().click();
  const sheet = page.getByRole("dialog", { name: /^Attempt 1/ });
  // The key is shown quietly beside Done.
  await expect(sheet.getByRole("button", { name: "Done" }).locator("kbd").last()).toHaveText("Enter");
  await sheet.getByRole("radio", { name: "Worked" }).click();
  const note = sheet.getByPlaceholder("A line about this attempt");
  await note.fill("Came out clean");
  await note.press("Enter");
  await expect(note).not.toBeFocused();
  await expect(sheet).toBeVisible();

  await note.focus();
  await note.press("ControlOrMeta+Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect
    .poll(async () => {
      const { item } = await (await page.request.get(`/api/items/${id}`)).json();
      const saved = item.attempts.find((a: { id: string }) => a.id === attemptId);
      return [saved?.outcome, saved?.note];
    })
    .toEqual(["success", "Came out clean"]);

  // From another field of the sheet too: here the outcome button.
  await page
    .getByRole("button", { name: /^Attempt 1: .*Open/ })
    .first()
    .click();
  await sheet.getByRole("radio", { name: "Partly" }).focus();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a build the printer started says so with the printer's mark, not 'via Printer bridge' @phone", async ({
  page,
  isMobile,
}) => {
  const made = await page.request.post("/api/agents", {
    headers: { Origin: origin(page) },
    data: { name: "Printer bridge", scopes: ["read", "attempts", "printer"] },
  });
  const token = (await made.json()).token as string;
  const told = await page.request.put("/api/printer/bridge", {
    headers: { Origin: origin(page), Authorization: `Bearer ${token}` },
    data: {},
  });
  expect(told.ok()).toBe(true);
  const headers = { Origin: origin(page), Authorization: `Bearer ${token}` };
  const id = await build(page, "Printer started thing", headers);
  const filed = await page.request.post(`/api/items/${id}/attempts`, {
    headers,
    data: {
      id: crypto.randomUUID(),
      printedAt: Date.now() - 5 * 60_000,
      print: { name: "Printer started thing", gcodeFile: "Metadata/plate_1.gcode", plate: 1, estimateMinutes: 40 },
    },
  });
  expect(filed.ok()).toBe(true);

  await page.goto("/journal");
  const row = page.getByRole("link", { name: /Started a build/ }).first();
  await expect(row).toBeVisible();
  await expect(row.getByRole("img", { name: "The printer" })).toBeVisible();
  await expect(page.getByText("via Printer bridge")).toHaveCount(0);
  if (!isMobile) await expect(row.getByText("From the printer")).toBeVisible();
});

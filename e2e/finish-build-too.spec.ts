import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

/** "Finish the build too" in the answer sheet (decision 0090): a bed card's Worked answer finishes the build as well. */
const MINUTE = 60_000;
const headers = (page: Page) => ({ Origin: new URL(page.url()).origin });
const mod = process.platform === "darwin" ? "Meta" : "Control";

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await clearIdeas(page);
});

async function offTheBed(page: Page, title: string, others: Array<"success" | null> = []) {
  const id = crypto.randomUUID();
  const attempt = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id, title, stage: "building" } });
  for (const outcome of others)
    await page.request.post(`/api/items/${id}/attempts`, {
      headers: headers(page),
      data: { id: crypto.randomUUID(), outcome, printedAt: Date.now() - 300 * MINUTE },
    });
  await page.request.post(`/api/items/${id}/attempts`, {
    headers: headers(page),
    data: { id: attempt, outcome: null, printedAt: Date.now() - 120 * MINUTE },
  });
  await page.request.patch(`/api/attempts/${attempt}`, {
    headers: headers(page),
    data: { endedAt: Date.now() - MINUTE },
  });
  return { id, attempt };
}

const stageOf = async (page: Page, id: string) =>
  (await (await page.request.get(`/api/items/${id}`)).json()).item.stage;

async function answerWorked(page: Page, title: string) {
  await page.goto("/builds");
  const card = page
    .getByRole("region", { name: /^(On the bed|Prints to answer)/ })
    .getByRole("article")
    .filter({ hasText: title });
  await card.getByRole("radio", { name: "Worked" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("radio", { name: "Worked" })).toBeChecked();
  return sheet;
}

test("Finish the build too is off by default, finishes the build with Done, and Undo brings it back", async ({
  page,
}) => {
  const { id } = await offTheBed(page, "Quiet finish");
  const sheet = await answerWorked(page, "Quiet finish");
  const toggle = sheet.getByRole("switch", { name: "Finish the build too" });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect.poll(() => stageOf(page, id)).toBe("done");
  const toast = page.getByText("Build done").first();
  await expect(toast).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(() => stageOf(page, id)).toBe("building");
});

test("without the choice the build stays open; Partly clears it", async ({ page }) => {
  const { id } = await offTheBed(page, "Stays open");
  const sheet = await answerWorked(page, "Stays open");
  await sheet.getByRole("switch", { name: "Finish the build too" }).click();
  await sheet.getByRole("radio", { name: "Partly" }).click();
  await expect(sheet.getByRole("switch", { name: "Finish the build too" })).toHaveCount(0);
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await expect(sheet.getByRole("switch", { name: "Finish the build too" })).not.toBeChecked();
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect
    .poll(async () => (await (await page.request.get(`/api/items/${id}`)).json()).item.attempts[0].outcome)
    .toBe("success");
  expect(await stageOf(page, id)).toBe("building");
});

test("it is not offered while another print waits for its answer", async ({ page }) => {
  await offTheBed(page, "More to print", [null]);
  const sheet = await answerWorked(page, "More to print");
  await expect(sheet.getByRole("button", { name: /Done|Next|Skip/ })).toBeVisible();
  await expect(sheet.getByRole("switch", { name: "Finish the build too" })).toHaveCount(0);
});

test("the keyboard reaches it with Tab, Space toggles it and Ctrl+Enter finishes", async ({ page, isMobile }) => {
  test.skip(isMobile, "The keyboard is the laptop's.");
  const { id } = await offTheBed(page, "Keys finish");
  const sheet = await answerWorked(page, "Keys finish");
  const toggle = sheet.getByRole("switch", { name: "Finish the build too" });
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(toggle).toBeChecked();
  await page.keyboard.press(`${mod}+Enter`);
  await expect.poll(() => stageOf(page, id)).toBe("done");
});

test("it is not offered for a print the printer still asks about (its stand-in build must not be finished)", async ({
  page,
}) => {
  const headers = { Origin: new URL(page.url()).origin };
  const made = await page.request.post("/api/agents", {
    headers,
    data: { name: "Printer bridge", scopes: ["read", "attempts", "printer"] },
  });
  const { token } = await made.json();
  const bridge = { ...headers, Authorization: `Bearer ${token}` };
  try {
    await page.request.put("/api/printer/bridge", { headers: bridge, data: {} });
    // A build the print could belong to, so the printer's own build asks "Which build is this?".
    await page.request.post("/api/items", {
      headers,
      data: { id: crypto.randomUUID(), title: "Herb planter", stage: "building", createdAt: Date.now() - 30 * MINUTE },
    });
    const own = crypto.randomUUID();
    const attempt = crypto.randomUUID();
    await page.request.post("/api/items", {
      headers: bridge,
      data: { id: own, title: "herb-planter-v2(2)", stage: "building" },
    });
    await page.request.post(`/api/items/${own}/attempts`, {
      headers: bridge,
      data: {
        id: attempt,
        printedAt: Date.now() - 120 * MINUTE,
        print: { name: "herb-planter-v2(2)", gcodeFile: "Metadata/plate_1.gcode", plate: 1, estimateMinutes: 40 },
      },
    });
    await page.request.patch(`/api/attempts/${attempt}`, { headers, data: { endedAt: Date.now() - MINUTE } });
    const got = (await (await page.request.get(`/api/items/${own}`)).json()).item.attempts[0];
    test.skip(!got.print?.asking, "The matcher filed this print itself; nothing asks.");
    const sheet = await answerWorked(page, "herb-planter-v2(2)");
    await expect(sheet.getByRole("button", { name: /Done|Next|Skip/ })).toBeVisible();
    await expect(sheet.getByRole("switch", { name: "Finish the build too" })).toHaveCount(0);
  } finally {
    const { agents } = await (await page.request.get("/api/agents")).json();
    for (const agent of agents)
      for (const t of agent.tokens) await page.request.delete(`/api/agents/${agent.id}/tokens/${t.id}`, { headers });
    await page.request.delete("/api/printer/bridge", { headers }).catch(() => undefined);
  }
});

test("if another print arrived before the answer landed, the answer stands and the build stays open", async ({
  page,
}) => {
  const { id } = await offTheBed(page, "Late arrival");
  const sheet = await answerWorked(page, "Late arrival");
  await sheet.getByRole("switch", { name: "Finish the build too" }).click();
  // Another print is filed in the build, which this sheet has not heard of yet.
  await page.request.post(`/api/items/${id}/attempts`, {
    headers: headers(page),
    data: { id: crypto.randomUUID(), outcome: null, printedAt: Date.now() },
  });
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Answer saved, build left open")).toBeVisible();
  expect(await stageOf(page, id)).toBe("building");
});

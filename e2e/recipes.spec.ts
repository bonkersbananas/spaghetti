import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./helpers";

const origin = (page: Page) => new URL(page.url()).origin;

/** A silk PLA spool, and a build with an attempt that worked on it. */
async function seed(page: Page) {
  const headers = { Origin: origin(page) };
  const spoolId = crypto.randomUUID();
  const buildId = crypto.randomUUID();
  await page.request.post("/api/spools", {
    headers,
    data: {
      id: spoolId,
      material: "PLA",
      brand: "Eryone",
      colorName: "Silk gold",
      colorHex: "#c9a46b",
      finish: "silk",
    },
  });
  await page.request.post("/api/items", { headers, data: { id: buildId, title: "Recipe tugboat", stage: "building" } });
  await page.request.post(`/api/items/${buildId}/attempts`, {
    headers,
    data: {
      id: crypto.randomUUID(),
      outcome: "success",
      note: "Slow outer wall did it",
      settings: {
        filaments: [{ type: "PLA", brand: "Eryone", colorName: "Silk gold", colorHex: "#c9a46b", spoolId }],
        layerHeight: 0.16,
        nozzleTemperature: 225,
        brim: true,
      },
    },
  });
  return { spoolId, buildId };
}

test.afterEach(async ({ page }) => {
  const headers = { Origin: origin(page) };
  const { recipes } = await (await page.request.get("/api/recipes")).json();
  for (const recipe of recipes) await page.request.delete(`/api/recipes/${recipe.id}`, { headers });
  const { spools } = await (await page.request.get("/api/spools")).json();
  for (const spool of spools) await page.request.delete(`/api/spools/${spool.id}`, { headers });
  const { items } = await (await page.request.get("/api/items?stage=idea,building,done,shelved")).json();
  for (const item of items) await page.request.delete(`/api/items/${item.id}`, { headers });
});

test("saves an attempt as a recipe, finds it on the spool page and in search, starts from it, and deletes it with undo", async ({
  page,
  isMobile,
}) => {
  await signIn(page);
  const { spoolId, buildId } = await seed(page);

  // Save it from the What worked card (a slim one: the attempt's own card right below has the note).
  await page.goto(`/builds/${buildId}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Recipe tugboat");
  const card = page.getByRole("region", { name: "What worked" });
  await expect(card.getByText("Slow outer wall did it")).toHaveCount(0);
  await card.getByRole("button", { name: "Save as recipe" }).click();
  const save = page.getByRole("dialog", { name: "Save as a recipe" });
  // The name is offered from the spool's finish and the material.
  await expect(save.getByRole("textbox", { name: "Name it" })).toHaveValue("Silk PLA");
  await save.getByRole("textbox", { name: "Name it" }).fill("Silk PLA, slow outer wall");
  await save.getByRole("textbox", { name: "A note (optional)" }).fill("Dry it first");
  await save.getByRole("button", { name: "Save recipe" }).click();
  await expect(save).toBeHidden();
  await expect(card.getByText("Saved as a recipe")).toBeVisible();

  // The spool page: "Recipes for silk PLA".
  await page.goto(`/pantry/${spoolId}`);
  const shelf = page.getByRole("region", { name: /Recipes for silk PLA/ });
  await expect(shelf.getByRole("button", { name: /Silk PLA, slow outer wall/ })).toBeVisible();

  // The Pantry's material group.
  await page.goto("/pantry");
  await expect(page.getByRole("region", { name: /Recipes for PLA/ })).toBeVisible();

  // Search finds it as its own kind.
  await page.goto("/search?q=silk");
  const found = page.getByRole("region", { name: "Recipes" });
  await expect(found.getByRole("button", { name: /Silk PLA, slow outer wall/ })).toBeVisible();

  // Start an attempt from it; changing a setting only changes the line, it asks nothing.
  await page.goto(`/builds/${buildId}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Recipe tugboat");
  if (isMobile) await page.getByRole("button", { name: "Log attempt" }).click();
  else await page.keyboard.press("a");
  const sheet = page.getByRole("dialog", { name: "Attempt 2" });
  // The recipes are one tap inside the settings row.
  await sheet.getByRole("button", { name: /^Settings/ }).click();
  await sheet.getByRole("button", { name: "Start from a recipe" }).click();
  await sheet.getByRole("button", { name: /Silk PLA, slow outer wall/ }).click();
  await expect(sheet.getByText("Starting from “Silk PLA, slow outer wall”")).toBeVisible();
  await sheet.getByLabel("Bed", { exact: true }).fill("70");
  await sheet.getByRole("button", { name: /^Settings/ }).click();
  await expect(sheet.getByText(/Changed from recipe “Silk PLA, slow outer wall”/)).toBeVisible();
  await page.keyboard.press("Escape");

  // Delete it from the spool page: an undo toast, no dialog; Undo brings it back.
  await page.goto(`/pantry/${spoolId}`);
  await page
    .getByRole("region", { name: /Recipes for silk PLA/ })
    .getByRole("button", { name: /Silk PLA, slow outer wall/ })
    .click();
  const recipe = page.getByRole("dialog", { name: "Silk PLA, slow outer wall" });
  await expect(recipe.getByRole("textbox", { name: "Note" })).toHaveValue("Dry it first");
  await recipe.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("region", { name: /Recipes for silk PLA/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("region", { name: /Recipes for silk PLA/ })).toBeVisible();
});

test("R saves the attempt that worked as a recipe", async ({ page, isMobile }) => {
  test.skip(isMobile, "A keyboard thing");
  await signIn(page);
  const { buildId } = await seed(page);
  await page.goto(`/builds/${buildId}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Recipe tugboat");
  await page.keyboard.press("r");
  const save = page.getByRole("dialog", { name: "Save as a recipe" });
  await expect(save).toBeVisible();
  await save.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("region", { name: "What worked" }).getByText("Saved as a recipe")).toBeVisible();
  // Saved already: R has nothing more to do.
  await page.keyboard.press("r");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

/** A promise and the function that settles it. */
function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

// The build page asks for the recipes as it opens. On a busy machine that answer can reach the page only after a save
// made meanwhile: it was read before the save landed, and must not take the saved recipe back off the card.
for (const order of ["after the save's answer", "while the save is on its way"] as const) {
  test(`a list of recipes asked before a save and answered ${order} keeps the saved one`, async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "The race is the same on a phone");
    await signIn(page);
    const { buildId } = await seed(page);
    const list = gate();
    const listAnswered = gate();
    const save = gate();
    let held = false;
    await page.route("**/api/recipes", async (route) => {
      const request = route.request();
      if (request.method() === "GET" && !held) {
        held = true;
        const response = await route.fetch();
        await list.opened;
        await route.fulfill({ response });
        listAnswered.open();
      } else if (request.method() === "POST") {
        const response = await route.fetch();
        await save.opened;
        await route.fulfill({ response });
      } else if (request.method() === "GET") {
        // Any later read (the change feed asks again once it hears of the save) would put the recipe back: only the
        // held read speaks here.
        await route.abort();
      } else await route.continue();
    });
    const asked = page.waitForRequest(
      (request) => request.url().endsWith("/api/recipes") && request.method() === "GET",
    );
    await page.goto(`/builds/${buildId}`);
    await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Recipe tugboat");
    await asked;

    const card = page.getByRole("region", { name: "What worked" });
    // The card's button waits for the list (the attempt may be a recipe already); the key doesn't.
    await expect(card).toBeVisible();
    await page.keyboard.press("r");
    const sheet = page.getByRole("dialog", { name: "Save as a recipe" });
    await sheet.getByRole("textbox", { name: "Name it" }).fill("Held list");
    const saved = page.waitForResponse(
      (response) => response.url().endsWith("/api/recipes") && response.request().method() === "POST",
    );
    await sheet.getByRole("button", { name: "Save recipe" }).click();
    if (order === "after the save's answer") {
      save.open();
      await saved;
      list.open();
    } else {
      list.open();
      await listAnswered.opened;
      save.open();
      await saved;
    }
    await listAnswered.opened;
    await expect(sheet).toBeHidden();
    await expect(card.getByText("Saved as a recipe")).toBeVisible();
    await expect(card.getByRole("button", { name: /Held list/ })).toBeVisible();
    // Still there a moment after the held list has reached the page.
    await page.waitForTimeout(500);
    await expect(card.getByText("Saved as a recipe")).toBeVisible();
  });
}

test("a build with no attempt that worked says so in the What worked place, with the closest try one tap away", async ({
  page,
}) => {
  await signIn(page);
  const headers = { Origin: origin(page) };
  const buildId = crypto.randomUUID();
  await page.request.post("/api/items", { headers, data: { id: buildId, title: "Nothing yet", stage: "building" } });
  for (const outcome of ["failed", "partial"]) {
    await page.request.post(`/api/items/${buildId}/attempts`, {
      headers,
      data: { id: crypto.randomUUID(), outcome, settings: { layerHeight: 0.2 } },
    });
  }

  await page.goto(`/builds/${buildId}`);
  const card = page.getByRole("region", { name: "What worked" });
  await expect(card.getByText("Nothing has worked for this yet.")).toBeVisible();
  await expect(card.getByText("2 tries so far.")).toBeVisible();
  await card.getByRole("button", { name: "Attempt 2 came closest" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

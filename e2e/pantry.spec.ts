import { expect, type Page, test } from "@playwright/test";
import { hangPosts, killAndReopen } from "./fixtures/answer-lost.ts";
import { SLICER_FILE_NAME, slicerFile } from "./fixtures/slicer-file.ts";
import { cacheHolds, signIn } from "./helpers.ts";

const origin = (page: Page) => new URL(page.url()).origin;

async function getItem(page: Page, id: string) {
  return (await (await page.request.get(`/api/items/${id}`)).json()).item;
}

async function addSpoolByApi(page: Page, data: Record<string, unknown>) {
  const id = crypto.randomUUID();
  await page.request.post("/api/spools", { headers: { Origin: origin(page) }, data: { id, ...data } });
  return id;
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

// Leave nothing behind: other tests expect empty sections and an empty pantry.
test.afterEach(async ({ page }) => {
  const headers = { Origin: origin(page) };
  const { items } = await (await page.request.get("/api/items")).json();
  for (const item of items) await page.request.delete(`/api/items/${item.id}`, { headers });
  const { spools } = await (await page.request.get("/api/spools")).json();
  for (const spool of spools) await page.request.delete(`/api/spools/${spool.id}`, { headers });
  // The shopping list too: a test that fails halfway must not leave its things for its retry or the next spec.
  const { shoppingItems } = await (await page.request.get("/api/shopping-items")).json();
  for (const item of shoppingItems) await page.request.delete(`/api/shopping-items/${item.id}`, { headers });
});

test("empty slots stay in their places, quiet, one tap from loading them", { tag: "@phone" }, async ({ page }) => {
  const headers = { Origin: origin(page) };
  const teal = await addSpoolByApi(page, { material: "PLA", colorName: "Teal", colorHex: "#2c8a87" });
  await addSpoolByApi(page, { material: "PETG", colorName: "Rose", colorHex: "#d98a9a" });
  await page.request.put("/api/printer/slots/A1", { headers, data: { spoolId: teal } });

  await page.goto("/pantry");
  const unit = page.getByRole("region", { name: "AMS A" });
  // Four columns in slot order, as on the machine: the loaded bay, then three quiet ones with no "Empty" word.
  await expect(page.getByRole("button", { name: /^A1 Teal/ })).toBeVisible();
  await expect(unit.locator("[data-slot]")).toHaveCount(4);
  expect(await unit.locator("[data-slot]").evaluateAll((els) => els.map((el) => el.getAttribute("data-slot")))).toEqual(
    ["A1", "A2", "A3", "A4"],
  );
  await expect(unit.locator("[data-empty]")).toHaveCount(3);
  await expect(unit.getByText("Empty", { exact: true })).toHaveCount(0);
  // The external holder is one quiet line: an offer to load it.
  const external = page.getByRole("region", { name: "External spool" });
  await expect(external.getByRole("button", { name: "External empty, load a spool" })).toHaveAttribute(
    "data-empty",
    "",
  );

  // One tap on a quiet bay opens that slot's picker.
  await page.getByRole("button", { name: "A3 empty, load a spool" }).click();
  const sheet = page.getByRole("dialog", { name: "Slot A3" });
  await sheet.getByRole("button", { name: /Rose/ }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("button", { name: /^A3 Rose/ })).toBeVisible();
  await expect(unit.locator("[data-empty]")).toHaveCount(2);

  // Nothing in the printer: the unit card stays, with its four quiet slots.
  await page.request.put("/api/printer/slots/A1", { headers, data: { spoolId: null } });
  await page.request.put("/api/printer/slots/A3", { headers, data: { spoolId: null } });
  await page.reload();
  await expect(unit).toContainText("0 of 4 loaded");
  await expect(unit.locator("[data-empty]")).toHaveCount(4);
  await expect(unit.getByText("An empty pot.", { exact: false })).toBeVisible();
});

test("adds a spool to the pantry and loads it into the AMS", { tag: "@phone" }, async ({ page, isMobile }) => {
  await page.goto("/pantry");
  await expect(page.getByRole("heading", { name: "The pantry's bare" })).toBeVisible();
  await page.getByRole("button", { name: "Add a spool" }).click();

  // Seconds: a material, a color, done.
  const sheet = page.getByRole("dialog", { name: "New spool" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "PETG", exact: true }).click();
  await sheet.getByRole("radio", { name: "Blue" }).click();
  await expect(sheet.getByRole("textbox", { name: "Color name" })).toHaveValue("Blue");
  await sheet.getByLabel("Brand").fill("Polymaker");
  await sheet.getByRole("button", { name: "Matte", exact: true }).click();
  await sheet.getByRole("button", { name: "Add to pantry" }).click();
  await expect(sheet).toBeHidden();

  await expect(page.getByRole("link", { name: /Blue Polymaker PETG Matte/ })).toBeVisible();
  await expect
    .poll(async () =>
      (await (await page.request.get("/api/spools")).json()).spools.map((s: { colorName: string }) => s.colorName),
    )
    .toEqual(["Blue"]);

  // An empty slot: tap it and pick the spool.
  await page.getByRole("button", { name: /^A3 empty/ }).click();
  const slot = page.getByRole("dialog", { name: "Slot A3" });
  await slot.getByRole("button", { name: /Blue/ }).click();
  await expect(slot).toBeHidden();
  await expect(page.getByRole("button", { name: /^A3 Blue/ })).toBeVisible();
  await expect
    .poll(async () => Object.keys((await (await page.request.get("/api/printer")).json()).slots))
    .toEqual(["A3"]);

  // On desktop, drag it from the pantry to another slot.
  if (!isMobile) {
    await page
      .getByRole("link", { name: /Blue Polymaker PETG Matte/ })
      .dragTo(page.getByRole("button", { name: /^A1 empty/ }));
    await expect(page.getByRole("button", { name: /^A1 Blue/ })).toBeVisible();
    await expect
      .poll(async () => Object.keys((await (await page.request.get("/api/printer")).json()).slots))
      .toEqual(["A1"]);
  }

  // The spool's page says where it is.
  await page.getByRole("link", { name: /Blue Polymaker PETG Matte/ }).click();
  await expect(page.getByText(isMobile ? "Loaded in A3" : "Loaded in A1")).toBeVisible();
});

test("a spool added from the pantry says so, with the way to its page", { tag: "@phone" }, async ({ page }) => {
  await page.goto("/pantry");
  await expect(page.getByRole("heading", { name: "The pantry's bare" })).toBeVisible();
  await page.getByRole("button", { name: "Add a spool" }).click();
  const sheet = page.getByRole("dialog", { name: "New spool" });
  await sheet.getByRole("radio", { name: "Red" }).click();
  await sheet.getByRole("button", { name: "Add to pantry" }).click();
  await expect(sheet).toBeHidden();
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Added to the pantry" });
  await expect(toast).toContainText("Red");
  await toast.getByRole("button", { name: "View" }).click();
  await expect(page).toHaveURL(/\/pantry\/[\w-]+$/);
  await expect(page.getByRole("heading", { level: 1, name: /Red/ })).toBeVisible();
});

test("opening the spool you just added takes its 'Added to the pantry' toast away", { tag: "@phone" }, async ({
  page,
}) => {
  await page.goto("/pantry");
  await page
    .getByRole("button", { name: /^Add (a )?spool$/ })
    .filter({ visible: true })
    .first()
    .click();
  const sheet = page.getByRole("dialog", { name: "New spool" });
  await sheet.getByRole("radio", { name: "Red" }).click();
  await sheet.getByRole("button", { name: "Add to pantry" }).click();
  await expect(sheet).toBeHidden();
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Added to the pantry" });
  await expect(toast).toBeVisible();
  // Open it by its card instead of the toast: View would only point where you are.
  await page.getByRole("link", { name: /Red/ }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/pantry\/[\w-]+$/);
  await expect(page.getByRole("heading", { level: 1, name: /Red/ })).toBeVisible();
  await expect(toast).toHaveCount(0);
});

test("a spool just added is brought into view in All spools and marked for a moment", { tag: "@phone" }, async ({
  page,
}) => {
  // Enough spools that the new one (Red sorts after Alpine) lands below the fold.
  for (let n = 10; n < 28; n++)
    await addSpoolByApi(page, { material: "PLA", colorName: `Alpine ${n}`, colorHex: "#88aacc" });
  await page.goto("/pantry");
  await expect(page.getByRole("link", { name: /Alpine 10/ })).toBeVisible();
  await page.getByRole("button", { name: "Add spool" }).filter({ visible: true }).first().click();
  const sheet = page.getByRole("dialog", { name: "New spool" });
  await sheet.getByRole("radio", { name: "Red" }).click();
  await sheet.getByRole("button", { name: "Add to pantry" }).click();
  await expect(sheet).toBeHidden();
  const row = page.locator("main [data-spool][data-just-added]");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Red");
  await expect(row).toBeInViewport({ ratio: 1 });
  // The mark is brief.
  await expect(page.locator("[data-just-added]")).toHaveCount(0, { timeout: 6000 });
});

test("reads a dropped slicer file onto an attempt and keeps it", async ({ page, isMobile }) => {
  const headers = { Origin: origin(page) };
  const green = await addSpoolByApi(page, {
    material: "PLA",
    brand: "Bambu",
    colorName: "Bambu green",
    colorHex: "#00ae42",
  });
  const id = crypto.randomUUID();
  const attemptId = crypto.randomUUID();
  await page.request.post("/api/items", { headers, data: { id, title: "Desk clips", stage: "building" } });
  await page.request.post(`/api/items/${id}/attempts`, { headers, data: { id: attemptId, outcome: null } });
  await page.goto(`/builds/${id}`);
  const entry = page.locator(`[data-attempt-id="${attemptId}"]`);
  await expect(entry).toBeVisible();

  const file = { name: SLICER_FILE_NAME, bytes: Array.from(slicerFile()) };
  if (isMobile) {
    // Phones pick it from the attempt (its question is in the action bar there).
    await page.getByRole("button", { name: "How did it go?" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Add the slicer file" }).waitFor();
    await page.getByTestId("slicer-file-input").setInputFiles({
      name: file.name,
      mimeType: "application/octet-stream",
      buffer: Buffer.from(file.bytes),
    });
  } else {
    // Desktop drops it on the attempt.
    const dataTransfer = await page.evaluateHandle(({ name, bytes }) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(bytes)], name));
      return transfer;
    }, file);
    await entry.dispatchEvent("dragenter", { dataTransfer });
    await entry.dispatchEvent("drop", { dataTransfer });
  }

  const sheet = page.getByRole("dialog", { name: "Attempt 1" });
  await expect(sheet).toBeVisible();
  // Two plates: one tap says which.
  await sheet
    .getByRole("region", { name: "Which plate?" })
    .getByRole("button", { name: /Cable clips/ })
    .click();
  await expect(sheet.getByText(SLICER_FILE_NAME)).toBeVisible();
  await expect(sheet.getByText("plate 1 of 2")).toBeVisible();

  // A file only fills the settings in: the row stays folded on its summary until it is opened.
  await expect(sheet.getByLabel("Process profile")).toHaveCount(0);
  await sheet.getByRole("button", { name: /^Settings(?! worth)/ }).click();
  // Prefilled and marked as from the file, with the green PLA matched to the pantry's spool.
  await expect(sheet.getByLabel("Process profile")).toHaveValue("0.20mm Standard @BBL X2D");
  await expect(sheet.getByLabel("Nozzle", { exact: true })).toHaveValue("220");
  await expect(sheet.getByLabel("Walls")).toHaveValue("3");
  await expect(sheet.getByLabel("Estimated")).toHaveValue("1 h 12 min");
  await expect(sheet.getByText("Bambu green").first()).toBeVisible();
  await expect(sheet.getByTitle("From the slicer file").first()).toBeVisible();

  await expect
    .poll(async () => {
      const attempt = (await getItem(page, id)).attempts[0];
      return [
        attempt.file?.name,
        attempt.file?.plate,
        attempt.file?.stored,
        attempt.settings.estimatedMinutes,
        attempt.settings.filaments?.[0]?.spoolId,
      ];
    })
    .toEqual([SLICER_FILE_NAME, 1, true, 72, green]);

  // The file stays with the attempt, one tap to download.
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toBeHidden();
  const download = entry.getByRole("link", { name: `Download ${SLICER_FILE_NAME}` });
  await expect(download).toBeVisible();
  const response = await page.request.get((await download.getAttribute("href")) ?? "");
  expect(response.ok()).toBe(true);
  expect((await response.body()).length).toBe(file.bytes.length);

  // A second file that hasn't reached the server yet, removed again: the saved one goes too, not just the waiting one.
  await page.route(`**/api/attempts/${attemptId}/file`, (route) =>
    route.request().method() === "PUT" ? route.fulfill({ status: 503, body: "{}" }) : route.fallback(),
  );
  await expect(entry.getByRole("button", { name: "Attempt 1: success. Open" })).toBeVisible();
  // Its top corner: the middle of the card is the file, with its own download link.
  await entry.getByRole("button", { name: "Attempt 1: success. Open" }).click({ position: { x: 24, y: 24 } });
  const again = page.getByRole("dialog", { name: "Attempt 1" });
  await expect(again).toBeVisible();
  await page.getByTestId("slicer-file-input").setInputFiles({
    name: "desk-clips-v2.gcode.3mf",
    mimeType: "application/octet-stream",
    buffer: Buffer.from(file.bytes),
  });
  await again.getByRole("region", { name: "Which plate?" }).getByRole("button", { name: /Hook/ }).click();
  await expect(again.getByText("desk-clips-v2.gcode.3mf")).toBeVisible();
  await again.getByRole("button", { name: "More for desk-clips-v2.gcode.3mf" }).click();
  await page.getByRole("button", { name: "Remove file" }).click();
  await expect(again.getByRole("button", { name: "Add the slicer file" })).toBeVisible();
  await page.unroute(`**/api/attempts/${attemptId}/file`);
  await expect.poll(async () => (await getItem(page, id)).attempts[0]?.file).toBeNull();
});

test("picks a spool from the pantry for an attempt's filament", { tag: "@phone" }, async ({ page, isMobile }) => {
  const headers = { Origin: origin(page) };
  const silk = await addSpoolByApi(page, {
    material: "PLA",
    brand: "Eryone",
    colorName: "Silk gold",
    colorHex: "#c9a46b",
    finish: "silk",
  });
  await page.request.put("/api/printer/slots/Ext", { headers, data: { spoolId: silk } });
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers, data: { id, title: "Lampshade", stage: "building" } });
  await page.goto(`/builds/${id}`);
  // Wait for the build before pressing its hotkey.
  await expect(page.getByRole("heading", { name: "The water's still heating" })).toBeVisible();

  if (isMobile) await page.getByRole("button", { name: "Log attempt" }).click();
  else await page.keyboard.press("a");
  const sheet = page.getByRole("dialog", { name: "Attempt 1" });
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await sheet.getByRole("button", { name: /^Settings(?! worth)/ }).click();
  await sheet
    .getByRole("group", { name: "Spools for filament 1" })
    .getByRole("button", { name: /Silk gold/ })
    .click();
  await expect(sheet.getByText("Eryone PLA Silk · external spool")).toBeVisible();
  // One ✕ per filament row: with a single filament there is none, and "Not from the Pantry" waits in Change.
  await expect(sheet.getByRole("button", { name: /Type filament 1 in instead/ })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Change spool for filament 1" }).click();
  await expect(sheet.getByRole("button", { name: "Not from the Pantry" })).toBeVisible();
  await sheet.getByRole("button", { name: /^Keep / }).click();
  await sheet.getByRole("button", { name: "Log attempt" }).click();
  await expect(sheet).toBeHidden();

  await expect
    .poll(async () => (await getItem(page, id)).attempts[0]?.settings.filaments?.[0])
    .toMatchObject({ spoolId: silk, type: "PLA", brand: "Eryone", colorName: "Silk gold", amsSlot: "Ext" });

  // The spool's page lists the print.
  await page.goto(`/pantry/${silk}`);
  const printed = page.getByRole("region", { name: /Printed with it/ });
  await expect(printed.getByRole("link", { name: /attempt 1.*Lampshade|Lampshade · attempt 1/ })).toBeVisible();
  await expect(printed).toContainText("1 worked");
});

test("Add filament opens a second row even with one filament set, and an empty one is not kept", {
  tag: "@phone",
}, async ({ page, isMobile }) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: { Origin: origin(page) },
    data: { id, title: "Two colours", stage: "building" },
  });
  await page.goto(`/builds/${id}`);
  await expect(page.getByRole("heading", { name: "The water's still heating" })).toBeVisible();
  if (isMobile) await page.getByRole("button", { name: "Log attempt" }).click();
  else await page.keyboard.press("a");
  const sheet = page.getByRole("dialog", { name: "Attempt 1" });
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await sheet.getByRole("button", { name: /^Settings(?! worth)/ }).click();
  await sheet.getByLabel("Filament 1 brand").fill("Eryone");
  const add = sheet.getByRole("button", { name: "Add filament" });
  await add.click();
  await expect(sheet.getByLabel("Filament 2 brand")).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Remove filament 2" })).toBeVisible();
  // Left empty, it goes away with Remove, and comes back with Add.
  await sheet.getByRole("button", { name: "Remove filament 2" }).click();
  await expect(sheet.getByLabel("Filament 2 brand")).toHaveCount(0);
  await add.click();
  await sheet.getByLabel("Filament 2 brand").fill("Bambu");
  await expect(sheet.getByLabel("Filament 2 brand")).toHaveValue("Bambu");
  await sheet.getByRole("button", { name: "Log attempt" }).click();
  await expect(sheet).toBeHidden();
  await expect
    .poll(async () =>
      (await getItem(page, id)).attempts[0]?.settings.filaments?.map((f: { brand?: string }) => f.brand),
    )
    .toEqual(["Eryone", "Bambu"]);
});

test("AMS bays say what is left, and the desktop list view is remembered", async ({ page, isMobile }) => {
  const headers = { Origin: origin(page) };
  const empty = await addSpoolByApi(page, {
    material: "PLA",
    colorName: "Gray",
    colorHex: "#8e9089",
    remaining: "empty",
  });
  const dried = await addSpoolByApi(page, {
    material: "PETG",
    colorName: "Blue",
    colorHex: "#0a2989",
    remaining: "half",
    driedAt: Date.now() - 5 * 24 * 3_600_000,
  });
  await addSpoolByApi(page, { material: "PLA", colorName: "Sunflower yellow", colorHex: "#f0b323", remaining: "low" });
  await page.request.put("/api/printer/slots/A1", { headers, data: { spoolId: empty } });
  await page.request.put("/api/printer/slots/A2", { headers, data: { spoolId: dried } });

  await page.goto("/pantry");
  // An empty spool that is still loaded says so in words, at every width.
  const bayA1 = page.getByRole("button", { name: /^A1 Gray/ });
  await expect(bayA1.getByText("Empty", { exact: true })).toBeVisible();
  // From lg the bay is a row with its level in words and when the spool was dried; below, a column with the bars.
  const bayA2 = page.getByRole("button", { name: /^A2 Blue/ });
  if (isMobile) {
    // Screen-reader-only below lg: one pixel wide on screen, and the dried line isn't drawn at all.
    const half = await bayA2.getByText("Half", { exact: true }).boundingBox();
    expect(half?.width ?? 0).toBeLessThanOrEqual(1);
    await expect(bayA2.getByText("5 d ago")).toBeHidden();
  } else {
    await expect(bayA2.getByText("Half", { exact: true })).toBeVisible();
    await expect(bayA2.getByText("5 d ago")).toBeVisible();
  }

  if (isMobile) {
    // Phones always show cards: no switch.
    await expect(page.getByRole("radio", { name: "List" })).toHaveCount(0);
    return;
  }
  // Cards first; the list is one choice away and survives a reload.
  await expect(page.getByRole("radio", { name: "Cards" })).toBeChecked();
  await page.getByRole("radio", { name: "List" }).click();
  const pla = page.getByRole("list", { name: "PLA spools" });
  await expect(pla.getByRole("link")).toHaveCount(2);
  // Low first, and the empty ones last.
  await expect(pla.getByRole("link").first()).toContainText("Sunflower yellow");
  await expect(pla.getByRole("link").last()).toContainText("Gray");
  await page.reload();
  await expect(page.getByRole("radio", { name: "List" })).toBeChecked();
  await expect(page.getByRole("list", { name: "PLA spools" }).getByRole("link")).toHaveCount(2);
  expect(await page.evaluate(() => localStorage.getItem("sg-pantry-view"))).toBe("list");
  await page.getByRole("radio", { name: "Cards" }).click();
  expect(await page.evaluate(() => localStorage.getItem("sg-pantry-view"))).toBe("cards");
});

test("taking a spool out of the printer keeps the keyboard on the spool's page", async ({ page }) => {
  const teal = await addSpoolByApi(page, { material: "PLA", colorName: "Teal", colorHex: "#2c8a87" });
  await page.request.put("/api/printer/slots/A1", { headers: { Origin: origin(page) }, data: { spoolId: teal } });
  // The AMS is asked for a moment after the spool: Take out waits until it is cached (loadSlot's optimistic change
  // needs it; a press before that is a race of its own, not what this test is about).
  const ams = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/printer");
  await page.goto(`/pantry/${teal}`);
  await expect(page.getByText("Loaded in A1")).toBeVisible();
  await ams;
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "Take out", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Not loaded")).toBeVisible();
  // Take out went with the slot: the keyboard is on "Load it", the button beside it, not on <body>.
  await expect(page.getByRole("button", { name: "Load it" })).toBeFocused();
});

/**
 * Holds every GET of these addresses that reaches the server from now on, each with the answer the server gave at that
 * moment, until `release`: the world as it was, arriving late (a phone on slow signal). GETs after it go through.
 */
async function holdReads(page: Page, ...paths: string[]) {
  const read = new Map(paths.map((path) => [path, 0]));
  const delivered: Promise<void>[] = [];
  let open = false;
  let release: () => void = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  for (const path of paths)
    await page.route(`**${path}`, async (route) => {
      if (open || route.request().method() !== "GET") return route.fallback();
      const response = await route.fetch();
      read.set(path, (read.get(path) ?? 0) + 1);
      const handed = held.then(() => route.fulfill({ response }));
      // A read the app called off has nobody to hand it to.
      delivered.push(handed.catch(() => undefined));
      await handed.catch(() => undefined);
    });
  return {
    /** Every address was read at least once, so each has an old answer waiting. */
    allRead: () => expect.poll(() => [...read.values()].every((count) => count > 0)).toBe(true),
    release: async () => {
      open = true;
      release();
      await Promise.all(delivered);
    },
  };
}

test("Take out holds when the AMS reaches the page after it, on the page and on the Printer screen", async ({
  page,
}) => {
  const teal = await addSpoolByApi(page, { material: "PLA", colorName: "Teal", colorHex: "#2c8a87" });
  await page.request.put("/api/printer/slots/A1", { headers: { Origin: origin(page) }, data: { spoolId: teal } });
  // Ideas asks for the AMS once it is idle: leave it first, or its request is held in place of the spool page's.
  await page.goto("about:blank");
  // The AMS is read from the server before Take out is pressed, and handed to the page after it (Teal still in A1).
  const ams = await holdReads(page, "/api/printer");
  let releaseWrite: () => void = () => {};
  const writeHeld = new Promise<void>((done) => {
    releaseWrite = done;
  });
  // The write is held too, so the late AMS lands while it is in flight (before its answer).
  await page.route("**/api/printer/slots/A1", async (route) => {
    const response = await route.fetch();
    await writeHeld;
    await route.fulfill({ response });
  });
  await page.goto(`/pantry/${teal}`);
  await expect(page.getByText("Loaded in A1")).toBeVisible();
  await ams.allRead();
  await page.getByRole("button", { name: "Take out", exact: true }).click();
  await expect(page.getByText("Not loaded")).toBeVisible();
  await ams.release();
  await page.waitForTimeout(300);
  await expect(page.getByText("Not loaded")).toBeVisible();
  releaseWrite();
  await page.waitForTimeout(500);
  await expect(page.getByText("Not loaded")).toBeVisible();
  await expect(page.getByText("Loaded in A1")).toHaveCount(0);
  await expect.poll(async () => (await (await page.request.get("/api/printer")).json()).slots).toEqual({});
  await page.goto("/printer");
  await expect(page.getByText("Teal")).toHaveCount(0);
});

test("Take out holds when the page was asking for the pantry again as it was pressed", async ({ page }) => {
  const teal = await addSpoolByApi(page, { material: "PLA", colorName: "Teal", colorHex: "#2c8a87" });
  await page.request.put("/api/printer/slots/A1", { headers: { Origin: origin(page) }, data: { spoolId: teal } });
  const feedStarted = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/changes");
  const amsArrived = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/printer");
  await page.goto("/printer");
  const bay = page.getByRole("button", { name: /^A1\b.*Teal/ });
  await expect(bay).toBeVisible();
  // To the spool's page without a reload, so the AMS and the spools are both here already.
  await page.evaluate((path) => {
    history.pushState(null, "", path);
    dispatchEvent(new PopStateEvent("popstate"));
  }, `/pantry/${teal}`);
  await expect(page.getByText("Loaded in A1")).toBeVisible();
  await Promise.all([feedStarted, amsArrived]);

  // The other person adds a spool: the change feed has the page ask again, and those answers are slow.
  const reads = await holdReads(page, "/api/printer", "/api/spools");
  await addSpoolByApi(page, { material: "PETG", colorName: "Sunflower", colorHex: "#f0b323" });
  await expect(async () => {
    await page.evaluate(() => dispatchEvent(new Event("focus")));
    await reads.allRead();
  }).toPass();
  // From here the feed says nothing more: its next word would put a wrong screen right, seconds later.
  await page.route("**/api/changes?*", (route) => route.abort());

  const written = page.waitForResponse((response) => response.request().method() === "PUT");
  await page.getByRole("button", { name: "Take out", exact: true }).click();
  await expect(page.getByText("Not loaded")).toBeVisible();
  await written;
  // Teal in A1, as it was when they were read.
  await reads.release();
  await page.waitForTimeout(500);
  await expect(page.getByText("Not loaded")).toBeVisible();
  await expect(page.getByText("Loaded in A1")).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole("button", { name: /^A1\b/ })).toBeVisible();
  await expect(bay).toHaveCount(0);
});

test("running-low spools go on the shopping list in one tap, and only once", { tag: "@phone" }, async ({ page }) => {
  const headers = { Origin: origin(page) };
  await addSpoolByApi(page, { material: "PLA", colorName: "Sunflower yellow", colorHex: "#f0b323", remaining: "low" });
  await addSpoolByApi(page, { material: "PETG", colorName: "Teal", colorHex: "#1a8a8a", remaining: "empty" });

  await page.goto("/pantry");
  const low = page.getByRole("region", { name: "Running low" });
  await low.getByRole("button", { name: "Add to shopping list" }).click();
  await expect(low.getByRole("button", { name: "On the shopping list" })).toBeVisible();

  // The button rests as soon as every spool shows on the list; the second one may still be on its way to the server.
  const mine = ["Sunflower yellow, PLA", "Teal, PETG"];
  const onServer = async () => {
    const { shoppingItems } = await (await page.request.get("/api/shopping-items")).json();
    return shoppingItems
      .map((item: { name: string }) => item.name)
      .filter((name: string) => mine.includes(name))
      .sort();
  };
  await expect.poll(onServer).toEqual(mine);

  // Everything is on the list now: the button says so and stays quiet, so a second tap can't double it.
  // It is not `disabled`, which would drop the keyboard's focus to <body>: the tap's focus stays on it.
  const rested = low.getByRole("button", { name: "On the shopping list" });
  await expect(rested).toHaveAttribute("aria-disabled", "true");
  await expect(rested).toBeFocused();
  const after = await (await page.request.get("/api/shopping-items")).json();
  const added = after.shoppingItems.filter((item: { name: string }) => mine.includes(item.name));
  expect(added).toHaveLength(2);
  for (const item of added) await page.request.delete(`/api/shopping-items/${item.id}`, { headers });
});

test("a phone with many spools starts compact, and Cards brings the big ones back", { tag: "@phone" }, async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The compact view is the phone's.");
  for (let index = 0; index < 13; index++) {
    await addSpoolByApi(page, { material: "PLA", colorName: `Shade ${index}`, colorHex: "#c0392b" });
  }
  await page.goto("/pantry");
  const spools = page.getByRole("list", { name: "PLA spools" });
  await expect(spools).toBeVisible();
  // Compact: the spool's page holds the product line, so the tile has no second line, and the toggle shows.
  await expect(page.getByRole("radio", { name: "List" })).toBeChecked();
  await page.getByRole("radio", { name: "Cards" }).click({ force: true });
  await expect(page.getByRole("radio", { name: "Cards" })).toBeChecked();
  await page.evaluate(() => localStorage.removeItem("sg-pantry-density"));
});

test("a filament bought on the shopping list goes to the pantry in one tap, with its colour", {
  tag: "@phone",
}, async ({ page }) => {
  const headers = { Origin: origin(page) };
  await page.goto("/shopping");
  const field = page.getByRole("textbox", { name: "Add something to buy" });
  for (const text of ["PLA Basic, Jade White", "0.2 mm hardened nozzle"]) {
    await field.fill(text);
    await field.press("Enter");
    await expect(field).toHaveValue("");
  }
  for (const name of ["PLA Basic, Jade White", "0.2 mm hardened nozzle"]) {
    await page.getByRole("checkbox", { name: `Bought: ${name}` }).click();
  }
  const bought = page.getByRole("list", { name: "Bought" });
  const nozzle = bought.getByRole("listitem").filter({ hasText: "hardened nozzle" });
  const filament = bought.getByRole("listitem").filter({ hasText: "Jade White" });
  await expect(nozzle).toContainText("got it");
  // Only filament offers the pantry.
  await expect(nozzle.getByRole("button", { name: "Add to pantry" })).toHaveCount(0);
  await filament.getByRole("button", { name: "Add to pantry" }).click();

  const sheet = page.getByRole("dialog", { name: "New spool" });
  await expect(sheet.getByRole("textbox", { name: "Color name" })).toHaveValue("Jade white");
  await sheet.getByRole("button", { name: "Add to pantry" }).click();
  await expect(sheet).toBeHidden();

  // Once added, the row says so and doesn't offer it again.
  await expect(filament.getByRole("button", { name: "Add to pantry" })).toHaveCount(0);
  await expect(filament.getByRole("link", { name: "In the pantry" })).toBeVisible();
  // The mark is the list's own (the other person sees it too): it survives a reload and a cleared device.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(
    page
      .getByRole("list", { name: "Bought" })
      .getByRole("listitem")
      .filter({ hasText: "Jade White" })
      .getByRole("link", { name: "In the pantry" }),
  ).toBeVisible();
  await expect
    .poll(async () =>
      (await (await page.request.get("/api/spools")).json()).spools.map(
        (s: { material: string; finish: string | null; colorName: string }) => [s.material, s.finish, s.colorName],
      ),
    )
    .toEqual([["PLA", "basic", "Jade white"]]);

  const { shoppingItems } = await (await page.request.get("/api/shopping-items")).json();
  for (const item of shoppingItems) await page.request.delete(`/api/shopping-items/${item.id}`, { headers });
});

test("a filament added to the pantry from the list keeps its mark when the page is left before the save answers", {
  tag: "@phone",
}, async ({ page }) => {
  const headers = { Origin: origin(page) };
  await page.goto("/shopping");
  const field = page.getByRole("textbox", { name: "Add something to buy" });
  await field.fill("PETG HF, Sunrise Orange");
  await field.press("Enter");
  await expect(field).toHaveValue("");
  await page.getByRole("checkbox", { name: "Bought: PETG HF, Sunrise Orange" }).click();
  const row = page.getByRole("list", { name: "Bought" }).getByRole("listitem").filter({ hasText: "Sunrise Orange" });
  await expect(row).toContainText("got it");

  // The spool's save reaches the server but its answer is held: the page is left before it comes.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let sent: () => void = () => {};
  const reached = new Promise<void>((resolve) => {
    sent = resolve;
  });
  await page.route("**/api/spools", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const response = await route.fetch();
    sent();
    await held;
    await route.fulfill({ response }).catch(() => {});
  });
  await row.getByRole("button", { name: "Add to pantry" }).click();
  const sheet = page.getByRole("dialog", { name: "New spool" });
  await sheet.getByRole("button", { name: "Add to pantry" }).click();
  await reached;
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  release();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await expect(
    page
      .getByRole("list", { name: "Bought" })
      .getByRole("listitem")
      .filter({ hasText: "Sunrise Orange" })
      .getByRole("link", { name: "In the pantry" }),
  ).toBeVisible();

  const { shoppingItems } = await (await page.request.get("/api/shopping-items")).json();
  for (const item of shoppingItems) await page.request.delete(`/api/shopping-items/${item.id}`, { headers });
});

test("filling the AMS: the colour picked is the colour saved, and the next slot is one tap", { tag: "@phone" }, async ({
  page,
}) => {
  await page.goto("/pantry");
  await page.getByRole("button", { name: "Add a spool" }).click();
  let sheet = page.getByRole("dialog", { name: "New spool" });
  await sheet.getByRole("radio", { name: "Jade white" }).click();
  await expect(sheet.getByRole("textbox", { name: "Color name" })).toHaveValue("Jade white");
  // A product sold in a colour brings it.
  await sheet.getByRole("button", { name: "Bambu Lab PLA Basic · Black" }).click();
  await expect(sheet.getByRole("textbox", { name: "Color name" })).toHaveValue("Black");
  await sheet.getByRole("button", { name: "Add to pantry" }).click();
  await expect(sheet).toBeHidden();

  // From an empty slot: the button names the slot.
  await page.getByRole("button", { name: /^A1 empty/ }).click();
  await page.getByRole("dialog", { name: "Slot A1" }).getByRole("button", { name: "New spool" }).click();
  sheet = page.getByRole("dialog", { name: "New spool" });
  await sheet.getByRole("button", { name: "Bambu Lab PLA Basic · Jade white" }).click();
  await sheet.getByRole("button", { name: "Add to A1" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("button", { name: /^A1 Jade white/ })).toBeVisible();

  // One tap on to the next slot.
  await page.getByRole("button", { name: "Next slot, A2" }).click();
  await expect(
    page.getByRole("dialog", { name: "New spool" }).getByRole("button", { name: "Add to A2" }),
  ).toBeVisible();
});

test("a bought PETG item offers no PLA products and shows its colour on a phone", {
  tag: "@phone",
}, async ({ page, isMobile }) => {
  await page.goto("/shopping");
  const field = page.getByRole("textbox", { name: "Add something to buy" });
  await field.fill("Spool of white PETG");
  await field.press("Enter");
  await page.getByRole("checkbox", { name: "Bought: Spool of white PETG" }).click();
  await page
    .getByRole("list", { name: "Bought" })
    .getByRole("listitem")
    .filter({ hasText: "white PETG" })
    .getByRole("button", { name: "Add to pantry" })
    .click();

  const sheet = page.getByRole("dialog", { name: "New spool" });
  await expect(sheet.getByRole("button", { name: "PETG", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(sheet.getByRole("textbox", { name: "Color name" })).toHaveValue("White");
  // "white" is the Jade white swatch: it is the one lit, and the custom swatch stays a palette.
  await expect(sheet.getByRole("radio", { name: "Jade white" })).toBeChecked();
  // None of the products is PETG: no row of PLA ones, and the colour is in view without scrolling.
  await expect(sheet.getByText("Start from a product")).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: /Bambu Lab PLA/ })).toHaveCount(0);
  const colour = sheet.getByRole("textbox", { name: "Color name" });
  await expect(colour).toBeInViewport();
  if (isMobile) expect((await colour.boundingBox())?.y ?? 9999).toBeLessThan(844);
});

test("a thing ticked while it is still being added stays bought, and its Add to pantry sheet stays open", {
  tag: "@phone",
}, async ({ page }) => {
  // Hold the server's answer to the add: the tick and the tap on "Add to pantry" come before it (a slow connection).
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/shopping-items", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await held;
    await route.fallback();
  });
  await page.goto("/shopping");
  const field = page.getByRole("textbox", { name: "Add something to buy" });
  await field.fill("Spool of white PETG");
  await field.press("Enter");
  await page.getByRole("checkbox", { name: "Bought: Spool of white PETG" }).click();
  const bought = page.getByRole("list", { name: "Bought" }).getByRole("listitem").filter({ hasText: "white PETG" });
  await bought.getByRole("button", { name: "Add to pantry" }).click();
  const sheet = page.getByRole("dialog", { name: "New spool" });
  await expect(sheet).toBeVisible();

  release();
  // The server's copy of the new thing arrives: it is still bought and the sheet is still there.
  await expect(sheet.getByRole("button", { name: "PETG", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(async () => (await (await page.request.get("/api/shopping-items")).json()).shoppingItems[0]?.boughtAt)
    .not.toBeNull();
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("list", { name: "Bought" }).getByRole("checkbox")).toBeChecked();
});

test("a running-low spool whose add hung when the app was killed is on the shopping list once, after the next visit", async ({
  page,
}) => {
  await addSpoolByApi(page, { material: "PLA", colorName: "Sunflower yellow", colorHex: "#f0b323", remaining: "low" });
  await page.goto("/pantry");
  const hung = await hangPosts(page, "**/api/shopping-items");
  await page.getByRole("region", { name: "Running low" }).getByRole("button", { name: "Add to shopping list" }).click();
  await expect.poll(hung.reached).toBe(true);
  hung.drop();
  let sent: Promise<unknown> = Promise.resolve();
  const { page: next, context } = await killAndReopen(page, "/pantry", async (fresh) => {
    sent = fresh.waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/shopping-items" && r.ok(),
    );
  });
  await sent;
  const { shoppingItems } = await (await next.request.get("/api/shopping-items")).json();
  expect(shoppingItems.map((item: { name: string }) => item.name)).toEqual(["Sunflower yellow, PLA"]);
  await expect(
    next.getByRole("region", { name: "Running low" }).getByRole("button", { name: "On the shopping list" }),
  ).toBeVisible();
  await context.close();
});

/** Holds the answer of requests to `url` (their write reaches the server) until `release()`; `reached` settles when one got there. */
async function holdAnswers(page: Page, url: string, method: string) {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let sent: () => void = () => {};
  const reached = new Promise<void>((resolve) => {
    sent = resolve;
  });
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    const response = await route.fetch();
    sent();
    await held;
    await route.fulfill({ response }).catch(() => {});
  });
  return { release, reached };
}

test("a spool added into an AMS slot is still loaded when the page is left before the save answers", {
  tag: "@phone",
}, async ({ page }) => {
  await page.goto("/printer");
  await page.getByRole("button", { name: /^A1 empty/ }).click();
  await page.getByRole("dialog", { name: "Slot A1" }).getByRole("button", { name: "New spool" }).click();
  const sheet = page.getByRole("dialog", { name: "New spool" });
  await sheet.getByRole("radio", { name: "Jade white" }).click();
  const hold = await holdAnswers(page, "**/api/spools", "POST");
  await sheet.getByRole("button", { name: "Add to A1" }).click();
  await hold.reached;
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  hold.release();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await expect(page.getByRole("button", { name: /^A1 Jade white/ })).toBeVisible();
  await expect
    .poll(async () => Object.keys((await (await page.request.get("/api/printer")).json()).slots))
    .toEqual(["A1"]);
});

test("two spools swapped by a drag stay swapped when the page is left before the first answer", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "dragging is for desktop");
  const headers = { Origin: origin(page) };
  const teal = await addSpoolByApi(page, { material: "PLA", colorName: "Teal", colorHex: "#2c8a87" });
  const rose = await addSpoolByApi(page, { material: "PETG", colorName: "Rose", colorHex: "#d98a9a" });
  await page.request.put("/api/printer/slots/A1", { headers, data: { spoolId: teal } });
  await page.request.put("/api/printer/slots/A2", { headers, data: { spoolId: rose } });
  await page.goto("/printer");
  await expect(page.getByRole("button", { name: /^A2 Rose/ })).toBeVisible();
  const hold = await holdAnswers(page, "**/api/printer/slots/*", "PUT");
  await page.getByRole("button", { name: /^A1 Teal/ }).dragTo(page.getByRole("button", { name: /^A2 Rose/ }));
  await hold.reached;
  await page.reload();
  hold.release();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await expect
    .poll(async () => (await (await page.request.get("/api/printer")).json()).slots)
    .toEqual({ A1: rose, A2: teal });
});

test("a spool added into a slot shows when the spool list that was on its way before it answers late", {
  tag: "@phone",
}, async ({ page }) => {
  // The next visit draws the bays from the saved copy (they say nothing until the spools are known) and asks again.
  await page.goto("/printer");
  await expect(page.getByRole("button", { name: /^A1 empty/ })).toBeVisible();
  await expect.poll(() => cacheHolds(page, "spools")).toBe(true);
  await page.goto("about:blank");
  await page.clock.setFixedTime(Date.now() + 5 * 60_000);
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let asked = 0;
  await page.route("**/api/spools", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    asked += 1;
    if (asked > 1) return route.fallback();
    // The list as it was before the add, answered after it.
    const response = await route.fetch();
    await held;
    await route.fulfill({ response }).catch(() => {});
  });
  await page.goto("/printer");
  await expect.poll(() => asked).toBe(1);
  await page.getByRole("button", { name: /^A1 empty/ }).click();
  await page.getByRole("dialog", { name: "Slot A1" }).getByRole("button", { name: "New spool" }).click();
  const sheet = page.getByRole("dialog", { name: "New spool" });
  await sheet.getByRole("radio", { name: "Jade white" }).click();
  await sheet.getByRole("button", { name: "Add to A1" }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(async () => (await (await page.request.get("/api/spools")).json()).spools.length).toBe(1);
  release();
  await expect(page.getByRole("button", { name: /^A1 Jade white/ })).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByRole("button", { name: /^A1 Jade white/ })).toBeVisible();
});

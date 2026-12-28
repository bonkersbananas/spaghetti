import { expect, type Page, test } from "@playwright/test";
import { readThreeMf, settingsFromFile } from "../src/shared/threemf/index.ts";
import { TUGBOAT_FILE_NAME, tugboatFile } from "./fixtures/gcode-tugboat";
import { clearIdeas, clearShares, signIn } from "./helpers";

/**
 * Public links (decision 0075): one of the two people makes a public link to an idea, someone who isn't signed in
 * opens it and can only look, and stopping it ends the link at once, with Undo bringing the same one back. A guest
 * sees its models and opens their 3D view, from the page's own build, without any file to keep (decision 0077).
 */

const TITLE = "Paddle steamer for the bath";

test.afterEach(async ({ page }) => {
  await clearShares(page);
  await clearIdeas(page);
});

/** Captures an idea with a camera photo (the fixture carries EXIF) and a title, and opens its page. */
async function ideaWithPhoto(page: Page, isMobile: boolean) {
  if (isMobile) await page.getByRole("button", { name: "New idea" }).click();
  else await page.keyboard.press("c");
  const sheet = page.getByRole("dialog", { name: "New idea" });
  await expect(sheet).toBeVisible();
  await page.getByTestId("photo-input").setInputFiles("e2e/fixtures/tugboat.jpg");
  await expect(sheet.getByRole("img", { name: "Photo 1" })).toBeVisible();
  await sheet.getByRole("textbox", { name: "Note" }).fill(TITLE);
  if (isMobile) await sheet.getByRole("button", { name: "Save idea" }).click();
  else await sheet.getByRole("textbox", { name: "Note" }).press("Enter");
  await expect(sheet).toBeHidden();
  // The photo is on the server (the outbox sends it in the background).
  await expect
    .poll(async () => (await (await page.request.get("/api/items")).json()).items[0]?.photos.length ?? 0)
    .toBe(1);
  const { items } = await (await page.request.get("/api/items")).json();
  const id = items[0].id as string;
  await page.request.patch(`/api/items/${id}`, {
    headers: { Origin: new URL(page.url()).origin },
    data: { title: TITLE },
  });
  await page.goto(`/ideas/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(TITLE);
  return id;
}

test("a public link shows the idea read-only to a guest, and stopping it ends the link until Undo", {
  tag: "@phone",
}, async ({ page, browser, context, isMobile, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(page);
  const id = await ideaWithPhoto(page, isMobile);

  // The share button offers both links; a public one is made on purpose.
  await page.getByRole("button", { name: "Share idea", exact: true }).click();
  await expect(page.getByText("Only the two of you")).toBeVisible();
  await page.getByRole("button", { name: "Make a link" }).click();
  await expect(page.getByText("Anyone with the link can look")).toBeVisible();
  const link = await page.getByTitle(/\/s\/[A-Za-z0-9_-]{24}$/).getAttribute("title");
  expect(link).toBeTruthy();
  const url = link as string;
  // Closed again, the page says it is shared (a phone's sheet hides the page behind it until then).
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Share idea (anyone with the link can look)" })).toBeVisible();

  // A guest: a fresh browser with no session.
  const guestContext = await browser.newContext({ baseURL });
  const guest = await guestContext.newPage();
  const opened = await guest.goto(url);
  expect(opened?.status()).toBe(200);
  expect(opened?.headers()["x-robots-tag"]).toMatch(/noindex/);
  expect(opened?.headers()["referrer-policy"]).toBe("no-referrer");
  await expect(guest.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
  const photo = guest.locator(".gp-strip img").first();
  await expect(photo).toBeVisible();
  // Only to look at: nothing to press that changes anything (no model, so not even a 3D view), and no app around it.
  await expect(guest.locator("body :is(button, input, textarea, select, form, script)")).toHaveCount(0);
  await expect(guest.getByRole("navigation")).toHaveCount(0);
  // The photo came through the link, resized in the browser: no EXIF (the camera's file had some).
  const src = (await photo.getAttribute("src")) as string;
  const bytes = await (await guest.request.get(src)).body();
  expect(bytes.length).toBeGreaterThan(1000);
  expect(bytes.includes(Buffer.from("Exif"))).toBe(false);
  // The token reaches nothing of the API.
  expect((await guest.request.get(`/api/items/${id}`)).status()).toBe(401);

  // Someone signed in who opens it lands on the idea's own page.
  await page.goto(url);
  await expect(page).toHaveURL(new RegExp(`/ideas/${id}$`));
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(TITLE);

  // Stop sharing: at once, with Undo.
  await page.getByRole("button", { name: "Share idea (anyone with the link can look)" }).click();
  await page.getByRole("button", { name: "Stop sharing" }).click();
  await expect(page.getByText("Stopped sharing")).toBeVisible();
  // The panel offers a new link again at once.
  await expect(page.getByRole("button", { name: "Make a link" })).toBeVisible();
  await expect.poll(async () => (await guest.goto(url))?.status()).toBe(404);
  await expect(guest.getByRole("heading", { name: "This isn't shared anymore" })).toBeVisible();
  await expect(guest.getByText(TITLE)).toHaveCount(0);
  expect((await guest.request.get(src)).status()).toBe(404);

  // Undo brings the same link back.
  await page.getByRole("button", { name: "Undo" }).click();
  // A toast is outside a desktop popover, which closes; a phone's sheet stays (and Escape on the page means back).
  if (isMobile) await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Share idea (anyone with the link can look)" })).toBeVisible();
  const { shares } = await (await page.request.get("/api/shares")).json();
  expect(shares.map((share: { token: string }) => url.endsWith(`/s/${share.token}`))).toEqual([true]);
  await expect.poll(async () => (await guest.goto(url))?.status()).toBe(200);
  await expect(guest.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
  await guestContext.close();
});

test("a guest opens a model's 3D view from the shared page, and gets no file to keep", {
  tag: "@phone",
}, async ({ page, browser, baseURL }) => {
  test.setTimeout(90_000); // the viewer reads 317 layers in a worker, slow on a shared runner
  await signIn(page);
  const origin = new URL(page.url()).origin;
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: { Origin: origin }, data: { id, title: TITLE } });
  // The tugboat's sliced file, kept with the idea as the app keeps one dropped on it.
  const bytes = tugboatFile();
  const read = readThreeMf(bytes);
  const thumb = read.plates[0]?.thumbnail?.bytes as Uint8Array;
  const fileId = crypto.randomUUID();
  const kept = await page.request.put(`/api/items/${id}/files/${fileId}`, {
    headers: { Origin: origin },
    multipart: {
      name: TUGBOAT_FILE_NAME,
      size: String(bytes.length),
      plate: "1",
      // Plate 1 of a project of two, so the card has a meta line ("Plate 1 of 2") after its button.
      plateCount: "2",
      slicer: "BambuStudio 02.01.00.00",
      prefill: JSON.stringify(settingsFromFile(read, 1)),
      file: { name: TUGBOAT_FILE_NAME, mimeType: "application/octet-stream", buffer: Buffer.from(bytes) },
      thumb: { name: "plate_1.png", mimeType: "image/png", buffer: Buffer.from(thumb) },
    },
  });
  expect(kept.ok()).toBe(true);
  const made = await page.request.put(`/api/shares/items/${id}`, { headers: { Origin: origin } });
  const { share } = await made.json();

  // The guest's browser is the project's own device: a phone gets the phone's sheet.
  const device = test.info().project.use;
  const isMobile = Boolean(device.isMobile);
  const guestContext = await browser.newContext({
    baseURL,
    viewport: device.viewport,
    isMobile,
    hasTouch: device.hasTouch,
  });
  const guest = await guestContext.newPage();
  // Anything the page's policy refuses would show here (a script, a worker or a fetch from the wrong place).
  const refused: string[] = [];
  guest.on("console", (message) => {
    if (/Content Security Policy|Refused to/i.test(message.text())) refused.push(message.text());
  });
  const asked: string[] = [];
  guest.on("request", (request) => asked.push(new URL(request.url()).pathname));
  await guest.goto(`/s/${share.token}`);
  const card = guest.locator(".gp-file");
  await expect(card).toContainText(TUGBOAT_FILE_NAME);
  await expect(card.locator("img")).toBeVisible();
  // Nothing of the viewer comes with the page.
  expect(asked.some((path) => /viewer-|toolpath|three/.test(path))).toBe(false);

  // The whole card opens it: a tap on its plate, not only on its words. The button is named by what the card says.
  const opens = card.getByRole("button", {
    name: new RegExp(`^About .*, ${TUGBOAT_FILE_NAME.replace(/\./g, "\\.")}\\s*, in 3D$`),
  });
  await expect(opens).toHaveAttribute("aria-haspopup", "dialog");
  // Every line on the card is part of it: a tap on any of its words or pieces lands on the button, not on the words.
  await card.scrollIntoViewIfNeeded();
  const missed = await card.evaluate((li) =>
    Array.from(li.querySelectorAll<HTMLElement>(".gp-piece, .gp-file-name, .gp-caution, .gp-filaments li, .gp-plate"))
      .filter((part) => {
        const box = part.getBoundingClientRect();
        if (!box.width || !box.height) return false;
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return !hit?.closest("button.gp-open");
      })
      .map((part) => part.className || part.textContent),
  );
  expect(missed).toEqual([]);
  await card.click({ position: { x: 24, y: 24 } });
  const dialog = guest.getByRole("dialog", { name: "3D view" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("[data-viewer=ready]")).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByRole("slider")).toBeVisible();
  // The sheet is styled (guest.css): its stage fills it, so the print has room to be drawn.
  const viewport = guest.viewportSize() as { width: number; height: number };
  const canvas = (await dialog.locator("canvas").boundingBox()) as { width: number; height: number };
  expect(canvas.height).toBeGreaterThan(viewport.height * 0.4);
  expect(canvas.width).toBeGreaterThan(viewport.width * 0.5);
  // The view read the plate's toolpaths through the link; nothing under /api, and no file offered to keep.
  expect(asked).toContain(`/s/${share.token}/files/${fileId}/toolpaths`);
  expect(asked.filter((path) => path.startsWith("/api/"))).toEqual([]);
  await expect(guest.locator("a[download], a[href*='/files/']")).toHaveCount(0);
  expect(refused).toEqual([]);

  // Escape closes it, back to the plate.
  await guest.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opens).toBeFocused();

  if (isMobile) {
    // On a phone it is a bottom sheet, with a strip of the dimmed page above it, and a pull on its handle closes it.
    await card.click({ position: { x: 24, y: 24 } });
    await expect(dialog.locator("[data-viewer=ready]")).toBeVisible({ timeout: 60_000 });
    const sheet = (await dialog.locator(".gp-viewer-sheet").boundingBox()) as { y: number };
    expect(sheet.y).toBeGreaterThan(viewport.height * 0.12);
    const handle = (await dialog.locator(".gp-viewer-handle").boundingBox()) as { x: number; y: number };
    // A short pull springs back.
    await guest.mouse.move(handle.x + 20, handle.y + 3);
    await guest.mouse.down();
    await guest.mouse.move(handle.x + 20, handle.y + 60, { steps: 10 });
    await guest.waitForTimeout(100);
    await guest.mouse.up();
    await guest.waitForTimeout(400);
    await expect(dialog).toBeVisible();
    // A long one closes it.
    await guest.mouse.move(handle.x + 20, handle.y + 3);
    await guest.mouse.down();
    await guest.mouse.move(handle.x + 20, handle.y + 400, { steps: 12 });
    await guest.mouse.up();
    await expect(dialog).toHaveCount(0);
  }

  // The toolpaths' address opened as a page is no file: the same 404 as anything else.
  const opened = await guest.goto(`/s/${share.token}/files/${fileId}/toolpaths`);
  expect(opened?.status()).toBe(404);
  await guestContext.close();
});

test("a guest reads the end of a long file name: which plate an attempt was", { tag: "@phone" }, async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page);
  const headers = { Origin: new URL(page.url()).origin };
  const [id, attempt] = [crypto.randomUUID(), crypto.randomUUID()];
  // Its long word goes whole, and leaves a row far narrower than the name.
  const name = "Tray 40x70x15 mm Badezimmertuerhandtuchhalterung-verlaengert_Plate 3.gcode.3mf";
  const bytes = tugboatFile();
  await page.request.post("/api/items", { headers, data: { id, title: TITLE, note: "", stage: "building" } });
  await page.request.post(`/api/items/${id}/attempts`, { headers, data: { id: attempt, outcome: "success" } });
  const kept = await page.request.put(`/api/attempts/${attempt}/file`, {
    headers,
    multipart: {
      id: crypto.randomUUID(),
      name,
      size: String(bytes.length),
      plate: "1",
      plateCount: "1",
      slicer: "BambuStudio 02.01.00.00",
      prefill: JSON.stringify({ estimatedMinutes: 200 }),
      objects: JSON.stringify(["Slide Box"]),
      file: { name, mimeType: "application/octet-stream", buffer: Buffer.from(bytes) },
    },
  });
  expect(kept.ok(), await kept.text()).toBe(true);
  const { share } = await (await page.request.put(`/api/shares/items/${id}`, { headers })).json();

  const guestContext = await browser.newContext({ baseURL, viewport: { width: 375, height: 800 } });
  const guest = await guestContext.newPage();
  await guest.goto(`/s/${share.token}`);
  const words = guest.locator(".gp-attempt-file-name");
  // Cut between words; the whole name is what is read out.
  await expect(words.locator("[data-whole]")).toHaveText(/^Tray .*… Plate 3\.gcode\.3mf$/);
  await expect(words).toHaveAttribute("title", name);
  await expect(guest.getByRole("button", { name })).toBeVisible();
  // It all fits on a wide page, and is itself again.
  await guest.setViewportSize({ width: 1440, height: 900 });
  await expect(words.locator("[data-whole]")).toHaveCount(0);
  await expect(words).toHaveText(name.replace("15 mm", "15\u00a0mm").replace("_", "_\u200b"));
  await guestContext.close();
});

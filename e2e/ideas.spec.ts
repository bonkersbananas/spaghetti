import { expect, type Page, test } from "@playwright/test";
import { holdAnswer } from "./fixtures/answer-lost";
import { restOnToast, signIn as signInThroughApi } from "./helpers";

const signIn = (page: Page) => signInThroughApi(page);

async function openCapture(page: Page, isMobile: boolean) {
  if (isMobile) await page.getByRole("button", { name: "New idea" }).click();
  else await page.keyboard.press("c");
  const sheet = page.getByRole("dialog", { name: "New idea" });
  await expect(sheet).toBeVisible();
  return sheet;
}

const ideas = (page: Page) => page.getByRole("list", { name: "Ideas" });

/** Deletes every idea the worker's DB has, as the tests below and the smoke test expect an empty inbox. */
async function emptyInbox(page: Page) {
  const origin = new URL(page.url()).origin;
  const { items } = await (await page.request.get("/api/items")).json();
  for (const item of items) await page.request.delete(`/api/items/${item.id}`, { headers: { Origin: origin } });
}

// Start from an empty inbox too: an earlier spec in the worker may have left ideas, and "First one in the pot" is the
// toast of the first idea only (ideas:27 failed in CI after deleted-things timed out with its ideas still live).
test.beforeEach(async ({ page }) => {
  await signIn(page);
  await emptyInbox(page);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
});

// Every test leaves the inbox empty again, as the smoke test expects it.
test.afterEach(async ({ page }) => {
  await emptyInbox(page);
});

test("captures a note, which lands at the top of the inbox and stays", async ({ page, isMobile }) => {
  const sheet = await openCapture(page, isMobile);
  await expect(sheet.getByRole("button", { name: "Save idea" })).toBeDisabled();
  await sheet.getByRole("textbox", { name: "Note" }).fill("A hook for the AMS https://example.com/hook");
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect(sheet).toBeHidden();

  const card = ideas(page).getByRole("link").first();
  await expect(card).toContainText("A hook for the AMS example.com/hook");
  await expect(page.getByText("First one in the pot")).toBeVisible();

  await expect.poll(async () => (await (await page.request.get("/api/items")).json()).items.length).toBe(1);
  await page.reload();
  await expect(ideas(page).getByRole("link").first()).toContainText("A hook for the AMS");

  // The note's link is clickable in the detail, and shows as a card under the note too.
  await ideas(page).getByRole("link").first().click();
  await expect(page.getByRole("link", { name: "example.com/hook", exact: true })).toHaveAttribute(
    "href",
    "https://example.com/hook",
  );
  await expect(page.getByRole("list", { name: "Links in the note" }).getByRole("link")).toHaveAttribute(
    "href",
    "https://example.com/hook",
  );
});

// The first idea gets its moment even when the app is still waiting for the list of ideas.
test("the first idea's toast shows when the ideas answer after the capture @phone", async ({ page, isMobile }) => {
  // The list's answer is held until the idea is saved, so it always comes after the capture, on a fast runner too
  // (a timed hold could run out before the test's last step and fail the test when the page had gone: "Fetch response
  // has been disposed"), and the test waits for the answer to be delivered before it ends.
  let answerNow = () => {};
  const held = new Promise<void>((resolve) => {
    answerNow = resolve;
  });
  let delivered = () => {};
  const answered = new Promise<void>((resolve) => {
    delivered = resolve;
  });
  await page.route(/\/api\/items\?stage=idea/, async (route) => {
    const answer = await route.fetch();
    await held;
    await route.fulfill({ response: answer });
    delivered();
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // Hotkeys wait for the page to settle.
  await page.waitForTimeout(500);
  const sheet = await openCapture(page, isMobile);
  await sheet.getByRole("textbox", { name: "Note" }).fill("A hook for the AMS");
  await sheet.getByRole("button", { name: "Save idea" }).click();
  answerNow();
  await expect(page.getByText("First one in the pot")).toBeVisible();
  await answered;
});

test("captures a photo from a file, uploads it in the background and keeps its capture time", async ({
  page,
  isMobile,
}) => {
  const sheet = await openCapture(page, isMobile);
  await page.getByTestId("photo-input").setInputFiles("e2e/fixtures/tugboat.jpg");
  await expect(sheet.getByRole("img", { name: "Photo 1" })).toBeVisible();
  await sheet.getByRole("textbox", { name: "Note" }).fill("Bath tugboat");
  if (isMobile) await sheet.getByRole("button", { name: "Save idea" }).click();
  else await sheet.getByRole("textbox", { name: "Note" }).press("Enter");
  await expect(sheet).toBeHidden();

  const card = ideas(page).getByRole("link", { name: /Bath tugboat/ });
  await expect(card.getByRole("img", { name: "Photo: Bath tugboat" })).toBeVisible();

  await expect
    .poll(async () => (await (await page.request.get("/api/items")).json()).items[0]?.photos.length ?? 0)
    .toBe(1);
  const { items } = await (await page.request.get("/api/items")).json();
  const [photo] = items[0].photos;
  // Resized in the browser: 1600×1200 stays under the 2048 px cap.
  expect([photo.width, photo.height]).toEqual([1600, 1200]);
  // From the fixture's EXIF DateTimeOriginal, 2026:10:31 18:04:59 in the browser's zone.
  expect(new Date(photo.takenAt).getFullYear()).toBe(2026);
  const served = await page.request.get(`/api/photos/${photo.id}/thumb`);
  expect(served.status()).toBe(200);
  expect(served.headers()["cache-control"]).toContain("immutable");

  // After a reload the photo comes from the server.
  await page.reload();
  await expect(
    ideas(page)
      .getByRole("link", { name: /Bath tugboat/ })
      .getByRole("img", { name: "Photo: Bath tugboat" }),
  ).toBeVisible();
});

test("a photo whose resizer chunk can't load stays in the draft, with no 'Couldn't open' toast, and still uploads", async ({
  page,
  isMobile,
}) => {
  let blocked = true;
  await page.route(/\/assets\/images-[^/]*\.js$/, (route) => (blocked ? route.abort() : route.continue()));
  const sheet = await openCapture(page, isMobile);
  await page.getByTestId("photo-input").setInputFiles("e2e/fixtures/tugboat.jpg");
  await expect(sheet.getByRole("img", { name: "Photo 1" })).toBeVisible();
  // Long enough for the failed import and the handler that used to drop the photo.
  await page.waitForTimeout(1000);
  await expect(page.getByText("Couldn't open that photo")).toHaveCount(0);
  await expect(sheet.getByRole("img", { name: "Photo 1" })).toBeVisible();
  blocked = false;
  await sheet.getByRole("textbox", { name: "Note" }).fill("Tugboat, resizer late");
  if (isMobile) await sheet.getByRole("button", { name: "Save idea" }).click();
  else await sheet.getByRole("textbox", { name: "Note" }).press("Enter");
  await expect(sheet).toBeHidden();
  await expect
    .poll(async () => (await (await page.request.get("/api/items")).json()).items[0]?.photos.length ?? 0, {
      timeout: 30_000,
    })
    .toBe(1);
});

test("edits the title and note with autosave", async ({ page, isMobile }) => {
  const sheet = await openCapture(page, isMobile);
  await sheet.getByRole("textbox", { name: "Note" }).fill("Spool holder");
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await ideas(page)
    .getByRole("link", { name: /Spool holder/ })
    .click();

  await page.getByRole("textbox", { name: "Title" }).fill("Roller spool holder");
  await page.getByRole("button", { name: "Edit note" }).click();
  const note = page.getByRole("textbox", { name: "Note" });
  await expect(note).toBeFocused();
  await note.press("End");
  await note.pressSequentially(" for the shelf");
  await expect(page.getByText("Saved")).toBeVisible();

  await page.reload();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Roller spool holder");
  await expect(page.getByText("Spool holder for the shelf")).toBeVisible();
});

test("asks before deleting an idea, then deletes it and brings it back with undo", async ({ page, isMobile }) => {
  const sheet = await openCapture(page, isMobile);
  await sheet.getByRole("textbox", { name: "Note" }).fill("Cable chain");
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await ideas(page)
    .getByRole("link", { name: /Cable chain/ })
    .click();
  await expect(page.getByRole("textbox", { name: "Title" })).toBeVisible();

  // Plain Backspace and Delete do nothing; one press of the trash can (or Ctrl/⌘+Backspace) only asks.
  if (!isMobile) {
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Delete");
  }
  await expect(page.getByText("Delete this idea?")).toHaveCount(0);
  if (isMobile) await page.getByRole("button", { name: "Delete idea" }).click();
  else await page.keyboard.press("Control+Backspace");
  await expect(page.getByText("Delete this idea?")).toBeVisible();
  await expect(page).toHaveURL(/\/ideas\/[\w-]+$/);
  // Escape backs out, and the idea stays.
  await page.keyboard.press("Escape");
  await expect(page.getByText("Delete this idea?")).toHaveCount(0);
  await expect(page).toHaveURL(/\/ideas\/[\w-]+$/);
  // Asked again, "Delete" does it.
  await page.getByRole("button", { name: "Delete idea" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page).toHaveURL(/\/ideas$/);
  await expect(page.getByRole("heading", { name: "Nothing simmering yet" })).toBeVisible();
  await expect.poll(async () => (await (await page.request.get("/api/items")).json()).items.length).toBe(0);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(ideas(page).getByRole("link", { name: /Cable chain/ })).toBeVisible();
  await expect.poll(async () => (await (await page.request.get("/api/items")).json()).items.length).toBe(1);
});

test("undoing a delete while the first save was still on its way brings the idea back on the server too", async ({
  page,
  isMobile,
}) => {
  // The create is held, then the delete it triggers is held: the person taps Undo while that delete is in flight.
  let releaseCreate = () => {};
  let releaseDelete = () => {};
  const createHeld = new Promise<void>((resolve) => {
    releaseCreate = resolve;
  });
  const deleteHeld = new Promise<void>((resolve) => {
    releaseDelete = resolve;
  });
  let deleteSeen = () => {};
  const deleteArrived = new Promise<void>((resolve) => {
    deleteSeen = resolve;
  });
  await page.route(/\/api\/items(\/[\w-]+)?$/, async (route) => {
    const method = route.request().method();
    if (method === "POST") {
      await createHeld;
      await route.continue();
    } else if (method === "DELETE") {
      deleteSeen();
      await deleteHeld;
      await route.continue();
    } else await route.continue();
  });

  const sheet = await openCapture(page, isMobile);
  await sheet.getByRole("textbox", { name: "Note" }).fill("Cable chain");
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await ideas(page)
    .getByRole("link", { name: /Cable chain/ })
    .click();
  await expect(page.getByRole("textbox", { name: "Title" })).toBeVisible();
  await page.getByRole("button", { name: "Delete idea" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page).toHaveURL(/\/ideas$/);

  releaseCreate();
  await deleteArrived;
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(ideas(page).getByRole("link", { name: /Cable chain/ })).toBeVisible();
  releaseDelete();
  await expect.poll(async () => (await (await page.request.get("/api/items")).json()).items.length).toBe(1);
});

test("undoing a delete after that first save was deleted again brings the idea back with its photo", async ({
  page,
  isMobile,
}) => {
  const sheet = await openCapture(page, isMobile);
  await sheet.getByRole("textbox", { name: "Note" }).fill("Cable chain");
  await sheet.getByTestId("photo-input").setInputFiles("e2e/fixtures/tugboat.jpg");
  await expect(sheet.getByRole("img")).toHaveCount(1);
  // The server has the idea, but the page doesn't know it yet: what it deletes is still a capture on its way.
  const create = await holdAnswer(page, "**/api/items", { method: "POST" });
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await ideas(page)
    .getByRole("link", { name: /Cable chain/ })
    .click();
  await create.landed;
  await page.getByRole("button", { name: "Delete idea" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page).toHaveURL(/\/ideas$/);

  // The answer comes, the idea is deleted on the server too, and only then is it undone.
  const deleted = page.waitForResponse((response) => response.request().method() === "DELETE");
  await create.release();
  expect((await deleted).status()).toBe(204);
  await restOnToast(page, "Idea deleted");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect
    .poll(async () =>
      (await (await page.request.get("/api/items")).json()).items.map(
        (item: { photos: unknown[] }) => item.photos.length,
      ),
    )
    .toEqual([1]);
  await expect(ideas(page).getByRole("link", { name: /Cable chain/ })).toBeVisible();
});

test("holding the capture button opens the camera, and the photo lands in the sheet", { tag: "@phone" }, async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The capture button is the phone's tab bar");
  const camera = page.getByTestId("tabbar-camera-input");
  await expect(camera).toHaveAttribute("capture", "environment");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "New idea" }).click({ delay: 700 });
  await (await chooser).setFiles("e2e/fixtures/tugboat.jpg");
  const sheet = page.getByRole("dialog", { name: "New idea" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("img")).toHaveCount(1);
});

test("a plain tap on the capture button still opens the sheet without the camera", { tag: "@phone" }, async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The capture button is the phone's tab bar");
  let chosen = false;
  page.on("filechooser", () => {
    chosen = true;
  });
  await openCapture(page, true);
  expect(chosen).toBe(false);
});

test("a real touch hold on the capture button opens the camera too", { tag: "@phone" }, async ({ page, isMobile }) => {
  test.skip(!isMobile, "The capture button is the phone's tab bar");
  const box = await page.getByRole("button", { name: "New idea" }).boundingBox();
  if (!box) throw new Error("No capture button");
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
  const session = await page.context().newCDPSession(page);
  const chooser = page.waitForEvent("filechooser");
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await page.waitForTimeout(700);
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await (await chooser).setFiles("e2e/fixtures/tugboat.jpg");
  await expect(page.getByRole("dialog", { name: "New idea" })).toBeVisible();
});

test("sliding off the capture button after the hold cancels it", { tag: "@phone" }, async ({ page, isMobile }) => {
  test.skip(!isMobile, "The capture button is the phone's tab bar");
  const button = page.getByRole("button", { name: "New idea" });
  const box = await button.boundingBox();
  if (!box) throw new Error("No capture button");
  const at = (x: number, y: number) => [{ x, y, id: 1 }];
  const session = await page.context().newCDPSession(page);
  let chosen = false;
  page.on("filechooser", () => {
    chosen = true;
  });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: at(box.x + box.width / 2, box.y + box.height / 2),
  });
  await page.waitForTimeout(700);
  await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(20, box.y + box.height / 2) });
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(600);
  expect(chosen).toBe(false);
  // Nothing is left armed: the keyboard opens the sheet, not the camera.
  await expect(page.getByRole("button", { name: "New idea" }).locator("svg:visible")).toHaveCount(1);
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "New idea" })).toBeVisible();
  expect(chosen).toBe(false);
});

test("on a phone the idea's chips sit on one line and every chip keeps its 44 px tap", { tag: "@phone" }, async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "On desktop the row wraps and nothing clips it");
  const origin = new URL(page.url()).origin;
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: { Origin: origin }, data: { id, note: "A comb for the cables" } });
  await page.goto(`/ideas/${id}`);
  const row = page.getByRole("group", { name: "About this idea" });
  await expect(row.getByRole("button", { name: "Up next" })).toBeVisible();
  const taps = () =>
    row.evaluate((group) => {
      // Inside the sideways scroller (which clips both ways) each chip must still answer 7 px above and below itself.
      const missed = Array.from(group.querySelectorAll<HTMLElement>("button"))
        .filter((button) => {
          // The row scrolls sideways when it doesn't fit ("# Tag" at its end): each chip is judged in view.
          button.scrollIntoView({ block: "nearest", inline: "nearest" });
          const box = button.getBoundingClientRect();
          const x = box.x + box.width / 2;
          return [box.top - 7, box.bottom + 7].some((y) => document.elementFromPoint(x, y) !== button);
        })
        .map((button) => button.getAttribute("aria-label") ?? button.textContent);
      const tops = new Set(Array.from(group.children, (chip) => Math.round(chip.getBoundingClientRect().top)));
      return { missed, lines: tops.size, scrollsDown: group.scrollHeight > group.clientHeight };
    });
  // With the "For …" offer, and with someone named (two chips only).
  expect(await taps()).toEqual({ missed: [], lines: 1, scrollsDown: false });
  await page.request.patch(`/api/items/${id}`, { headers: { Origin: origin }, data: { forWhom: "the kitchen" } });
  await page.reload();
  await expect(page.getByRole("textbox", { name: "For" })).toHaveValue("the kitchen");
  expect(await taps()).toEqual({ missed: [], lines: 1, scrollsDown: false });
});

test("deletes an idea from its card's menu, Undo puts it back in place, and a reload keeps it deleted", async ({
  page,
  isMobile,
}) => {
  for (const note of ["Cable chain", "Hook rack", "Pen tray"]) {
    const sheet = await openCapture(page, isMobile);
    await sheet.getByRole("textbox", { name: "Note" }).fill(note);
    await sheet.getByRole("button", { name: "Save idea" }).click();
    await expect(sheet).toHaveCount(0);
    await expect(ideas(page).getByRole("link", { name: new RegExp(note) })).toBeVisible();
  }
  const cards = ideas(page).getByRole("link");
  await expect(cards).toHaveCount(3);
  const order = async () =>
    (await cards.allInnerTexts()).map((text) => text.match(/Cable chain|Hook rack|Pen tray/)?.[0]);
  const before = await order();
  const middle = before[1] as string;

  const options = page.getByRole("button", { name: new RegExp(`Options for ${middle}`) });
  await options.click();
  await page.getByRole("button", { name: "Delete idea" }).click();
  await expect(page.getByText("Idea deleted")).toBeVisible();
  await expect(ideas(page).getByRole("link", { name: new RegExp(middle) })).toHaveCount(0);
  await expect(cards).toHaveCount(2);
  if (!isMobile) await expect(page.locator(":focus")).toHaveAccessibleName(/Options for/);
  await expect.poll(async () => (await (await page.request.get("/api/items")).json()).items.length).toBe(2);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(cards).toHaveCount(3);
  expect(await order()).toEqual(before);
  // Let the card settle into its place before a tap lands on it.
  await expect(async () => {
    const box = await options.boundingBox();
    await page.waitForTimeout(250);
    expect(await options.boundingBox()).toEqual(box);
  }).toPass();
  await expect.poll(async () => (await (await page.request.get("/api/items")).json()).items.length).toBe(3);

  // Deleted again, and the toast gone: a reload keeps it deleted.
  await options.click();
  await page.getByRole("button", { name: "Delete idea" }).click();
  await expect(page.getByText("Idea deleted")).toBeVisible();
  await expect(page.getByText("Idea deleted")).toHaveCount(0, { timeout: 15_000 });
  await page.reload();
  await expect(cards).toHaveCount(2);
  await expect(ideas(page).getByRole("link", { name: new RegExp(middle) })).toHaveCount(0);
});

test("on a phone an idea with no title offers a 44 px tap for it, and typing the first letter moves nothing", {
  tag: "@phone",
}, async ({ page, isMobile }) => {
  test.skip(!isMobile, "The padding is for thumbs");
  const origin = new URL(page.url()).origin;
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: { Origin: origin }, data: { id, note: "A comb for the cables" } });
  await page.goto(`/ideas/${id}`);
  const title = page.getByRole("textbox", { name: "Title" });
  await expect(title).toBeVisible();
  const empty = (await title.boundingBox())!;
  expect(empty.height).toBeGreaterThanOrEqual(44);
  const typed = async () =>
    title.evaluate((field) => {
      const rect = field.getBoundingClientRect();
      return rect.top + Number.parseFloat(getComputedStyle(field).paddingTop);
    });
  const textBefore = await typed();
  await title.fill("C");
  await expect(title).toHaveValue("C");
  // The text stays where it was: the padding is taken back by the margin.
  expect(Math.abs((await typed()) - textBefore)).toBeLessThanOrEqual(1);
});

import { expect, type Page, test } from "@playwright/test";
import { SEED_PASSWORD, SEED_USERS } from "../scripts/lib/local-app.ts";
import { loseAnswer } from "./fixtures/answer-lost";
import { PARTS_FILE_NAME, partsSlicerFile } from "./fixtures/slicer-file.ts";
import { restOnToast } from "./helpers";

const user = SEED_USERS[0];
const origin = (page: Page) => new URL(page.url()).origin;

test.beforeEach(async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Name").fill(user.username);
  await page.getByLabel("Password", { exact: true }).fill(SEED_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
});

// Leave nothing behind: the smoke test expects empty sections.
test.afterEach(async ({ page }) => {
  const { items } = await (await page.request.get("/api/items")).json();
  for (const item of items) {
    if (item.title?.startsWith("Parts test")) {
      await page.request.delete(`/api/items/${item.id}`, { headers: { Origin: origin(page) } });
    }
  }
});

async function makeBuild(page: Page, title: string) {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: { Origin: origin(page) },
    data: { id, title, stage: "building" },
  });
  return id;
}

async function addPart(page: Page, itemId: string, name: string, quantity: number) {
  const id = crypto.randomUUID();
  await page.request.put(`/api/items/${itemId}/parts`, {
    headers: { Origin: origin(page) },
    data: { parts: [{ id, name, quantity }] },
  });
  return id;
}

const getItem = async (page: Page, id: string) => (await (await page.request.get(`/api/items/${id}`)).json()).item;

test("a build without parts stays as it was, and adds parts inline", async ({ page }) => {
  const id = await makeBuild(page, "Parts test hull");
  await page.goto(`/builds/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Parts test hull");
  await expect(page.getByRole("region", { name: "Parts" }).getByRole("listitem")).toHaveCount(0);

  await page.getByRole("button", { name: "Add parts" }).click();
  const newPart = page.getByRole("textbox", { name: "New part" });
  await newPart.fill("Hull half");
  await newPart.press("Enter");
  // The next part takes its place from the list as it stands: let the first one land in it (typed faster than
  // that, both would claim the same place and their order would be left to chance).
  await expect(page.getByRole("button", { name: /^Hull half, needed: one more$/ })).toBeVisible();
  await newPart.fill("Deck");
  await newPart.press("Enter");
  await expect(page.getByRole("button", { name: /^Deck, needed: one more$/ })).toBeVisible();
  await expect
    .poll(async () => (await getItem(page, id)).parts.map((p: { name: string }) => p.name))
    .toEqual(["Hull half", "Deck"]);
  // Two are needed: step up, and rename the deck.
  await page.getByRole("button", { name: "Hull half, needed: one more" }).click();
  await page.getByRole("textbox", { name: "Name of Deck" }).fill("Top deck");
  await expect
    .poll(async () =>
      (await getItem(page, id)).parts.map((p: { name: string; quantity: number }) => [p.name, p.quantity]),
    )
    .toEqual([
      ["Hull half", 2],
      ["Top deck", 1],
    ]);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Hull half", { exact: true })).toBeVisible();
  await expect(page.getByText("0 of 2")).toBeVisible();

  // Removing is undone from the toast, in its old place.
  await page.getByRole("button", { name: "Edit parts" }).click();
  await page.getByRole("button", { name: "Remove Hull half" }).click();
  await expect.poll(async () => (await getItem(page, id)).parts.length).toBe(1);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect
    .poll(async () => (await getItem(page, id)).parts.map((p: { name: string }) => p.name))
    .toEqual(["Hull half", "Top deck"]);
});

test("logs what's on the plate, counts good pieces, and offers to finish when all are printed", async ({
  page,
  isMobile,
}) => {
  const id = await makeBuild(page, "Parts test steamer");
  const hull = await addPart(page, id, "Hull half", 2);
  await addPart(page, id, "Deck", 1);
  await page.goto(`/builds/${id}`);
  await expect(page.getByText("0 of 2")).toBeVisible();

  const openLog = async () => {
    if (isMobile) await page.getByRole("button", { name: "Log attempt" }).click();
    else await page.keyboard.press("a");
    return page.getByRole("dialog", { name: /^Attempt \d/ });
  };
  // Attempt 1: both hull halves came out, partly.
  let sheet = await openLog();
  await expect(sheet.getByText("What's on the plate")).toBeVisible();
  await sheet.getByRole("button", { name: "Hull half" }).click();
  await sheet.getByRole("button", { name: "Hull half, pieces: one more" }).click();
  await sheet.getByRole("radio", { name: "Partly" }).click();
  await sheet.getByRole("button", { name: "Log attempt" }).click();
  await expect(page.getByTestId("attempt-parts").filter({ hasText: "Hull half ×2" })).toBeVisible();
  await expect(page.getByText("done", { exact: true })).toBeVisible();
  await expect(page.getByTestId("all-printed")).toHaveCount(0);

  // Attempt 2: the deck, a spaghetti: it counts none.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  sheet = await openLog();
  await sheet.getByRole("button", { name: "Deck" }).click();
  await sheet.getByRole("radio", { name: "Spaghetti" }).click();
  await sheet.getByRole("button", { name: "Log attempt" }).click();
  await expect(page.getByTestId("attempt-parts").filter({ hasText: /^Deck$/ })).toBeVisible();
  await expect(page.getByText("0 of 1")).toBeVisible();
  // The page shows the attempt before the outbox has sent it: wait for the server to have it.
  await expect
    .poll(async () => (await getItem(page, id)).attempts[1]?.parts)
    .toEqual([{ partId: expect.any(String), count: 0 }]);

  // Attempt 3: the deck again, and it worked: everything is printed.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  sheet = await openLog();
  await sheet.getByRole("button", { name: "Deck" }).click();
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await sheet.getByRole("button", { name: "Log attempt" }).click();
  await expect(page.getByTestId("all-printed")).toBeVisible();
  await expect(page.getByText("All parts printed")).toBeVisible();
  expect((await getItem(page, id)).stage).toBe("building");
  await page.getByRole("button", { name: "Finish the build" }).click();
  await expect.poll(async () => (await getItem(page, id)).stage).toBe("done");
  expect((await getItem(page, id)).attempts[0].parts).toEqual([{ partId: hull, count: 2 }]);
});

test("takes parts from the slicer file, and preselects a plate's parts", async ({ page }) => {
  const id = await makeBuild(page, "Parts test paddle");
  const headers = { Origin: origin(page) };
  const bytes = partsSlicerFile();
  const attemptId = crypto.randomUUID();
  await page.request.post(`/api/items/${id}/attempts`, {
    headers,
    data: { id: attemptId, outcome: "success", settings: {} },
  });
  await page.request.put(`/api/attempts/${attemptId}/file`, {
    headers,
    multipart: {
      id: crypto.randomUUID(),
      name: PARTS_FILE_NAME,
      size: String(bytes.length),
      plate: "1",
      plateCount: "2",
      prefill: "{}",
      objects: JSON.stringify(["hull_half", "hull_half_2", "deck"]),
      file: { name: PARTS_FILE_NAME, mimeType: "application/octet-stream", buffer: Buffer.from(bytes) },
    },
  });
  await page.goto(`/builds/${id}`);
  const offer = page.getByRole("button", { name: /^Parts from the file Hull half ×2, Deck$/ });
  await expect(offer).toBeVisible();
  await offer.click();
  await expect(page.getByRole("button", { name: /^Parts from the file/ })).toHaveCount(0);
  await expect(page.getByText("Hull half", { exact: true })).toBeVisible();
  await expect(page.getByText("0 of 2")).toBeVisible();
  await expect
    .poll(async () =>
      (await getItem(page, id)).parts.map((p: { name: string; quantity: number }) => [p.name, p.quantity]),
    )
    .toEqual([
      ["Hull half", 2],
      ["Deck", 1],
    ]);

  // A new attempt from the same file's plate: its parts are on the plate already.
  await page
    .getByRole("button", { name: /^(Log attempt|Log another try)$/ })
    .first()
    .click();
  const sheet = page.getByRole("dialog", { name: "Attempt 2" });
  await sheet.getByTestId("slicer-file-input").setInputFiles({
    name: PARTS_FILE_NAME,
    mimeType: "application/octet-stream",
    buffer: Buffer.from(bytes),
  });
  await sheet
    .getByRole("region", { name: "Which plate?" })
    .getByRole("button", { name: /Hull and deck/ })
    .click();
  await expect(sheet.getByRole("group", { name: "Hull half, pieces" })).toBeVisible();
  await expect(sheet.getByRole("spinbutton", { name: "Hull half, pieces" })).toHaveAttribute("aria-valuenow", "2");
  await expect(sheet.getByRole("group", { name: "Deck, pieces" })).toBeVisible();
});

// --- a part that can't be saved: its name isn't lost (docs/decisions/0083) ---------------------------------------

const saves = (page: Page, id: string) => ({
  /** Every save of parts (or of the part `name` alone) waits, then is refused, until `stop()`. */
  async refuse(name?: string) {
    let refuse = () => {};
    const gate = new Promise<void>((resolve) => {
      refuse = resolve;
    });
    const url = `**/api/items/${id}/parts`;
    await page.route(url, async (route) => {
      if (name && !route.request().postData()?.includes(name)) return route.fallback();
      await gate;
      await route.fulfill({ status: 400, json: { error: { code: "invalid", message: "No." } } });
    });
    return { refuse, stop: () => page.unroute(url) };
  },
});
const newPartField = (page: Page) => page.getByRole("textbox", { name: "New part" });

test("a part that can't be saved puts its name back in the field once it is left", async ({ page }) => {
  const id = await makeBuild(page, "Parts test refused");
  await page.goto(`/builds/${id}`);
  await page.getByRole("button", { name: "Add parts" }).click();
  const save = await saves(page, id).refuse();
  await newPartField(page).fill("Hull half");
  await newPartField(page).press("Enter");
  await expect(page.getByRole("textbox", { name: "Name of Hull half" })).toBeVisible();
  save.refuse();
  await expect(page.getByText("Couldn't save that part")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Name of Hull half" })).toHaveCount(0);
  // Someone may be typing in it: it says where the name is, and takes it when it is left.
  await expect(page.getByRole("status").filter({ hasText: "Hull half goes back in the field" })).toBeVisible();
  await newPartField(page).blur();
  await expect(newPartField(page)).toHaveValue("Hull half");
  await save.stop();
  await newPartField(page).press("Enter");
  await expect
    .poll(async () => (await getItem(page, id)).parts.map((p: { name: string }) => p.name))
    .toEqual(["Hull half"]);
  await expect(newPartField(page)).toHaveValue("");
});

test("the name of a part that can't be saved never writes over what was typed since", async ({ page }) => {
  const id = await makeBuild(page, "Parts test typed since");
  await page.goto(`/builds/${id}`);
  await page.getByRole("button", { name: "Add parts" }).click();
  const save = await saves(page, id).refuse();
  await newPartField(page).fill("Hull half");
  await newPartField(page).press("Enter");
  await expect(page.getByRole("textbox", { name: "Name of Hull half" })).toBeVisible();
  await newPartField(page).fill("Deck");
  save.refuse();
  await expect(page.getByText("Couldn't save that part")).toBeVisible();
  await expect(newPartField(page)).toHaveValue("Deck");
  await newPartField(page).blur();
  await expect(newPartField(page)).toHaveValue("Deck");
  await save.stop();
  // Sent, the field is free: the name that waited takes it when it is left.
  await newPartField(page).press("Enter");
  await expect(page.getByRole("textbox", { name: "Name of Deck" })).toBeVisible();
  await newPartField(page).blur();
  await expect(newPartField(page)).toHaveValue("Hull half");
  expect((await getItem(page, id)).parts.map((p: { name: string }) => p.name)).toEqual(["Deck"]);
});

test("a part whose save landed but lost its answer is one part when it is added again", async ({ page }) => {
  const id = await makeBuild(page, "Parts test lost answer");
  await page.goto(`/builds/${id}`);
  // The feed is silent: the build isn't asked for again before the name is sent again.
  await silentFeed(page);
  await page.getByRole("button", { name: "Add parts" }).click();
  const lost = await loseAnswer(page, `**/api/items/${id}/parts`, { method: "PUT" });
  await newPartField(page).fill("Hull half");
  const back = page.waitForResponse((response) => response.url().endsWith("/api/health"));
  await newPartField(page).press("Enter");
  // Its own resend too.
  await lost.landed(2);
  await expect(page.getByText("That may not have gone through")).toBeVisible();
  await lost.stop();
  await back;
  await newPartField(page).blur();
  await expect(newPartField(page)).toHaveValue("Hull half");
  await newPartField(page).press("Enter");
  await expect(newPartField(page)).toHaveValue("");
  await expect(page.getByRole("textbox", { name: "Name of Hull half" })).toBeVisible();
  await expect.poll(async () => (await getItem(page, id)).parts.length).toBe(1);
});

test("a part taken off while its save is on its way doesn't come back in the field when that fails", async ({
  page,
}) => {
  const id = await makeBuild(page, "Parts test taken off");
  await page.goto(`/builds/${id}`);
  await page.getByRole("button", { name: "Add parts" }).click();
  const save = await saves(page, id).refuse();
  await newPartField(page).fill("Hull half");
  await newPartField(page).press("Enter");
  const taken = page.waitForResponse((response) => response.request().method() === "DELETE");
  await page.getByRole("button", { name: "Remove Hull half" }).click();
  await expect(page.getByText("Hull half removed")).toBeVisible();
  save.refuse();
  // It goes after the add, and finds nothing to remove: that is what was asked.
  expect((await taken).status()).toBe(404);
  await newPartField(page).focus();
  await newPartField(page).blur();
  await expect(newPartField(page)).toHaveValue("");
  await expect(page.getByRole("textbox", { name: "Name of Hull half" })).toHaveCount(0);
  await expect(page.getByText(/^Couldn't/)).toHaveCount(0);
  // Its Undo brings it back, as ever.
  await save.stop();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("textbox", { name: "Name of Hull half" })).toBeVisible();
  await expect.poll(async () => (await getItem(page, id)).parts.length).toBe(1);
});

/** The feed says nothing, so the build isn't asked for again, until the returned `speak()`. */
async function silentFeed(page: Page) {
  const url = "**/api/changes*";
  await page.route(url, (route) => route.fulfill({ json: { changes: [], cursor: 1, more: false, reset: false } }));
  return async () => {
    await page.unroute(url);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  };
}

test("a part that can't be saved takes no other part with it", async ({ page }) => {
  const id = await makeBuild(page, "Parts test two at once");
  await silentFeed(page);
  await page.goto(`/builds/${id}`);
  await page.getByRole("button", { name: "Add parts" }).click();
  const save = await saves(page, id).refuse("Hull half");
  await newPartField(page).fill("Hull half");
  await newPartField(page).press("Enter");
  await expect(page.getByRole("textbox", { name: "Name of Hull half" })).toBeVisible();
  await newPartField(page).fill("Deck");
  const saved = page.waitForResponse((response) => response.request().method() === "PUT" && response.ok());
  await newPartField(page).press("Enter");
  await saved;
  save.refuse();
  await expect(page.getByText("Couldn't save that part")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Name of Hull half" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Name of Deck" })).toBeVisible();
});

test("a name back in the field leaves it once the build shows its part was saved", async ({ page }) => {
  const id = await makeBuild(page, "Parts test landed");
  const speak = await silentFeed(page);
  await page.goto(`/builds/${id}`);
  await page.getByRole("button", { name: "Add parts" }).click();
  const lost = await loseAnswer(page, `**/api/items/${id}/parts`, { method: "PUT" });
  await newPartField(page).fill("Hull half");
  const back = page.waitForResponse((response) => response.url().endsWith("/api/health"));
  await newPartField(page).press("Enter");
  await lost.landed(2);
  await newPartField(page).blur();
  await expect(newPartField(page)).toHaveValue("Hull half");
  await back;
  await speak();
  await expect(page.getByRole("textbox", { name: "Name of Hull half" })).toBeVisible();
  await expect(newPartField(page)).toHaveValue("");
});

test("a part taken off as the connection goes stays off, and its Undo still adds it", async ({ page }) => {
  const id = await makeBuild(page, "Parts test no connection");
  await silentFeed(page);
  await page.goto(`/builds/${id}`);
  await page.getByRole("button", { name: "Add parts" }).click();
  // Neither the add nor the delete after it reaches the server, nor the one resend each makes.
  let lose = () => {};
  const gate = new Promise<void>((resolve) => {
    lose = resolve;
  });
  let deletes = 0;
  const url = `**/api/items/${id}/parts{,/*}`;
  await page.route(url, async (route) => {
    await gate;
    await route.abort("connectionreset");
    if (route.request().method() === "DELETE") deletes += 1;
  });
  await newPartField(page).fill("Hull half");
  await newPartField(page).press("Enter");
  await page.getByRole("button", { name: "Remove Hull half" }).click();
  lose();
  await expect.poll(() => deletes).toBe(2);
  await expect(page.getByText("That may not have gone through")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Name of Hull half" })).toHaveCount(0);
  await page.unroute(url);
  // Under the notice until the pointer rests on the two of them.
  await restOnToast(page, "That may not have gone through");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("textbox", { name: "Name of Hull half" })).toBeVisible();
  await expect.poll(async () => (await getItem(page, id)).parts.length).toBe(1);
});

test("a part that shows again after its delete was lost says so when a change to it can't be saved", async ({
  page,
}) => {
  const id = await makeBuild(page, "Parts test shows again");
  const speak = await silentFeed(page);
  await page.goto(`/builds/${id}`);
  await page.getByRole("button", { name: "Add parts" }).click();
  // The add lands and its answers are lost; the delete after it never gets there.
  let deletes = 0;
  const oneOff = `**/api/items/${id}/parts/*`;
  await page.route(oneOff, async (route) => {
    await route.abort("connectionreset");
    deletes += 1;
  });
  const lost = await loseAnswer(page, `**/api/items/${id}/parts`, { method: "PUT" });
  const back = page.waitForResponse((response) => response.url().endsWith("/api/health"));
  await newPartField(page).fill("Hull half");
  await newPartField(page).press("Enter");
  await page.getByRole("button", { name: "Remove Hull half" }).click();
  await lost.landed(2);
  await expect.poll(() => deletes).toBe(2);
  await lost.stop();
  await page.unroute(oneOff);
  await back;
  await speak();
  await expect(page.getByRole("textbox", { name: "Name of Hull half" })).toBeVisible();
  const save = await saves(page, id).refuse();
  save.refuse();
  await page.getByRole("button", { name: "Hull half, needed: one more" }).click();
  await expect(page.getByText("Couldn't save that part")).toBeVisible();
});

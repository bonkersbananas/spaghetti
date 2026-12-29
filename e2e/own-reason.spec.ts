import { expect, type Locator, type Page, test } from "@playwright/test";
import { SEED_USERS } from "../scripts/lib/local-app.ts";
import { clearIdeas, signIn } from "./helpers";

const origin = (page: Page) => new URL(page.url()).origin;

test.beforeEach(async ({ page }) => {
  await signIn(page, SEED_USERS[0]);
  await clearIdeas(page);
});

test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

/** A build whose one print is still on the bed, its attempt sheet open with Spaghetti picked. */
async function spaghetti(page: Page) {
  const id = crypto.randomUUID();
  const headers = { Origin: origin(page) };
  await page.request.post("/api/items", { headers, data: { id, title: "Tugboat", stage: "building" } });
  await page.goto(`/builds/${id}`);
  await page
    .getByRole("button", { name: /^(Log an attempt|Log attempt|Log the first attempt)/ })
    .first()
    .click();
  const sheet = page.getByRole("dialog", { name: "Attempt 1" });
  await sheet.getByRole("radio", { name: "Spaghetti" }).click();
  return { id, sheet };
}

const tagsOf = async (page: Page, id: string) =>
  (await (await page.request.get(`/api/items/${id}`)).json()).item.attempts.map(
    (attempt: { failureTags: string[] }) => attempt.failureTags,
  );

// Seventy characters, with å ä ö and a capital; a new word each run, as reasons are kept.
const sentence = () => {
  const word = `Zz${Math.random().toString(36).slice(2, 7)}`;
  return `Små hål i ovansidan när plattan var kall, även på höger sida om ${word}`.slice(0, 70);
};

test("a reason said in a sentence is kept whole and found by a word in its middle", { tag: "@phone" }, async ({
  page,
}) => {
  const words = sentence();
  expect(words).toHaveLength(70);
  const { id, sheet } = await spaghetti(page);
  await sheet.getByRole("button", { name: "Something else" }).click();
  const field = sheet.getByRole("textbox", { name: "New failure tag" });
  await expect(field).toBeFocused();
  await field.fill(words);
  // The field holds all of it at once, on more than one line, with nothing scrolled away.
  expect(await field.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1)).toBe(
    true,
  );
  await expect(sheet.getByText("10 characters left")).toBeVisible();
  await field.press("Enter");
  const chip = sheet.getByRole("button", { name: words });
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await expect(sheet.getByRole("button", { name: "Something else" })).toHaveAttribute("aria-pressed", "false");
  await sheet.getByRole("button", { name: /^Log attempt/ }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(() => tagsOf(page, id)).toHaveLength(1);

  await page.reload();
  const shown = page.getByRole("list", { name: "Tags" }).getByText(words);
  await expect(shown).toBeVisible();
  expect(
    await shown.evaluate((el) => {
      const chip = el.parentElement as HTMLElement;
      const list = chip.closest("ul") as HTMLElement;
      return (
        el.scrollWidth <= el.clientWidth && chip.getBoundingClientRect().right <= list.getBoundingClientRect().right + 1
      );
    }),
  ).toBe(true);

  await expect(shown).toHaveCSS("font-weight", "500");

  await page.goto("/search?q=plattan");
  await expect(page.getByText(words).filter({ visible: true }).first()).toBeVisible();
});

test("words still in the field are saved when a chip is tapped or the sheet is finished", { tag: "@phone" }, async ({
  page,
}) => {
  const { id, sheet } = await spaghetti(page);
  await sheet.getByRole("button", { name: "Something else" }).click();
  await sheet.getByRole("textbox", { name: "New failure tag" }).fill("The lid caught on the door");
  await sheet.getByRole("button", { name: "Warping" }).click();
  await sheet.getByRole("button", { name: "Something else" }).click();
  await sheet.getByRole("textbox", { name: "New failure tag" }).fill("A sock in the chute");
  await sheet.getByRole("button", { name: /^Log attempt/ }).click();
  await expect(sheet).toBeHidden();
  await expect
    .poll(async () => (await tagsOf(page, id))[0]?.toSorted())
    .toEqual(["a-sock-in-the-chute", "the-lid-caught-on-the-door", "warping"]);
});

test("Something else left empty stays, and an offered reason takes the place of the words", { tag: "@phone" }, async ({
  page,
}) => {
  const { id, sheet } = await spaghetti(page);
  await sheet.getByRole("button", { name: "Something else" }).click();
  await sheet.getByRole("textbox", { name: "New failure tag" }).fill("top");
  await sheet.getByRole("group", { name: "Noted before" }).getByRole("button", { name: "Scruffy top layer" }).click();
  await expect(sheet.getByRole("textbox", { name: "New failure tag" })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Something else" }).click();
  await sheet.getByRole("button", { name: /^Log attempt/ }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(async () => (await tagsOf(page, id))[0]?.toSorted()).toEqual(["other", "top-layer-scruffy"]);
});

/** A print saved as Spaghetti with these tags, its attempt sheet open. */
async function saved(page: Page, failureTags: string[] = []) {
  const id = crypto.randomUUID();
  await page.goto("/ideas");
  const headers = { Origin: origin(page) };
  await page.request.post("/api/items", { headers, data: { id, title: "Tugboat", stage: "building" } });
  await page.request.post(`/api/items/${id}/attempts`, {
    headers,
    data: { id: crypto.randomUUID(), outcome: "failed", failureTags },
  });
  await page.goto(`/builds/${id}`);
  await page.getByRole("button", { name: /^Attempt 1: failed. Open/ }).click();
  const sheet = page.getByRole("dialog", { name: "Attempt 1" });
  const door = sheet.getByRole("button", { name: "Something else" });
  const field = sheet.getByRole("textbox", { name: "New failure tag" });
  return { id, sheet, door, field };
}

/** The reasons kept to be offered again, in their own words. */
const kept = async (page: Page) =>
  (await (await page.request.get("/api/tags")).json()).tags.map((tag: { label: string }) => tag.label);

/** The phone locks: the page is hidden, and may or may not be heard from again. */
const lock = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  });

// Words of a run's own: reasons are kept, and the worker's database is shared.
const own = (words: string) => `${words} ${Math.random().toString(36).slice(2, 6)}`;
const slugOf = (words: string) => words.toLowerCase().replaceAll(" ", "-");

test("words are saved when the sheet is dragged away", { tag: "@phone" }, async ({ page, isMobile }) => {
  test.skip(!isMobile, "Only a phone's sheet drags");
  const words = own("The raft came loose");
  const { id, sheet, door, field } = await saved(page);
  await door.click();
  await field.fill(words);
  const box = await sheet.boundingBox();
  if (!box) throw new Error("no sheet");
  // By the grab handle, which takes no focus from the field.
  await page.mouse.move(box.x + box.width / 2, box.y + 14);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height, { steps: 4 });
  await page.mouse.up();
  await expect(sheet).toBeHidden();
  await expect.poll(async () => (await tagsOf(page, id))[0]).toEqual([slugOf(words)]);
  await expect.poll(() => kept(page)).toContain(words);
});

test("the window losing focus leaves the field to be finished", { tag: "@phone" }, async ({ page }) => {
  const { id, door, field } = await saved(page);
  await door.click();
  await field.fill("The fan was");
  // What Chromium does for another app or tab: a blur, with the field still the active element.
  await field.evaluate((el) => {
    el.dispatchEvent(new FocusEvent("blur"));
    el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
  await expect(field).toHaveValue("The fan was");
  await expect(field).toBeFocused();
  expect((await tagsOf(page, id))[0]).toEqual([]);
});

test("a locked phone saves to the print only, until the words are finished", { tag: "@phone" }, async ({ page }) => {
  const half = own("The spool");
  const whole = `${half} jumped off`;
  const { id, sheet, door, field } = await saved(page);
  await door.click();
  await field.fill(half);
  await lock(page);
  await expect.poll(async () => (await tagsOf(page, id))[0]).toEqual([slugOf(half)]);
  // Not kept to be offered, and not a second time beside the field.
  expect(await kept(page)).not.toContain(half);
  await expect(sheet.getByRole("button", { name: new RegExp(half, "i") })).toHaveCount(0);
  await field.fill(whole);
  await field.press("Enter");
  await expect.poll(async () => (await tagsOf(page, id))[0]).toEqual([slugOf(whole)]);
  await expect.poll(() => kept(page)).toContain(whole);
  expect(await kept(page)).not.toContain(half);
});

for (const [name, drop] of [
  ["Esc", (field: Locator) => field.press("Escape")],
  ["emptying the field", (field: Locator) => field.fill("").then(() => field.press("Enter"))],
] as const) {
  test(`after a lock, ${name} takes the half reason off the print`, { tag: "@phone" }, async ({ page }) => {
    const { id, sheet, door, field } = await saved(page, ["other"]);
    await door.click();
    await field.fill(own("Half a"));
    await lock(page);
    await expect.poll(async () => (await tagsOf(page, id))[0]?.[0]).toMatch(/^half-a-/);
    await drop(field);
    await expect(field).toHaveCount(0);
    await expect(sheet).toBeVisible();
    await expect.poll(async () => (await tagsOf(page, id))[0]).toEqual(["other"]);
  });
}

test("after a lock, a tap on Something else saves the words and closes, as without one", { tag: "@phone" }, async ({
  page,
}) => {
  const words = own("The nozzle caught");
  const { id, door, field } = await saved(page, ["other"]);
  await door.click();
  await field.fill(words);
  await lock(page);
  await expect.poll(async () => (await tagsOf(page, id))[0]).toEqual([slugOf(words)]);
  await expect(door).toHaveAttribute("aria-pressed", "true");
  await door.click();
  await expect(field).toHaveCount(0);
  await expect.poll(async () => (await tagsOf(page, id))[0]).toEqual([slugOf(words)]);
});

test("Something else already picked opens its field, and the next tap takes it off", { tag: "@phone" }, async ({
  page,
}) => {
  const { id, door, field } = await saved(page, ["other"]);
  await expect(door).toHaveAttribute("aria-pressed", "true");
  await door.click();
  await expect(field).toBeFocused();
  await expect(door).toHaveAttribute("aria-pressed", "true");
  await door.click();
  await expect(field).toHaveCount(0);
  await expect.poll(async () => (await tagsOf(page, id))[0]).toEqual([]);
});

test("words still in the field are saved when the person goes Back", { tag: "@phone" }, async ({ page }) => {
  const id = crypto.randomUUID();
  await page.goto("/ideas");
  const headers = { Origin: origin(page) };
  await page.request.post("/api/items", { headers, data: { id, title: "Tugboat", stage: "building" } });
  await page.request.post(`/api/items/${id}/attempts`, {
    headers,
    data: { id: crypto.randomUUID(), outcome: "failed" },
  });
  await page.goto("/builds");
  await page
    .getByRole("link", { name: /Tugboat/ })
    .first()
    .click();
  await page.getByRole("button", { name: /^Attempt 1: failed. Open/ }).click();
  const sheet = page.getByRole("dialog", { name: "Attempt 1" });
  await sheet.getByRole("button", { name: "Something else" }).click();
  await sheet.getByRole("textbox", { name: "New failure tag" }).fill("The door was left open");
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Builds" })).toBeVisible();
  await expect.poll(async () => (await tagsOf(page, id))[0]).toEqual(["the-door-was-left-open"]);
});

test("a long reason's own link keeps its filter, and shows whole behind another tag", { tag: "@phone" }, async ({
  page,
}) => {
  const words = sentence();
  await page.goto("/ideas");
  const headers = { Origin: origin(page) };
  const made = await page.request.post("/api/tags", { headers, data: { kind: "failure", label: words } });
  const { slug } = (await made.json()).tag;
  expect(slug.length).toBeGreaterThan(48);
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers, data: { id, title: "Tugboat", stage: "building" } });
  await page.request.post(`/api/items/${id}/attempts`, {
    headers,
    data: { id: crypto.randomUUID(), outcome: "failed", failureTags: ["warping", slug] },
  });
  await page.goto(`/search?tag=${slug}`);
  await expect(page).toHaveURL(new RegExp(`tag=${slug}`));
  const shown = page.getByRole("main").getByText(words, { exact: true }).filter({ visible: true });
  await expect(shown.first()).toBeInViewport({ ratio: 1 });
});

test("words whose save got no answer stay as typed, and are sent again", { tag: "@phone" }, async ({ page }) => {
  const words = own("Föremålet lossnade från plattan");
  const { id, sheet, door, field } = await saved(page);
  // Neither the send nor its resend gets through.
  await page.route("**/api/tags", (route) =>
    route.request().method() === "POST" ? route.abort("connectionfailed") : route.fallback(),
  );
  await door.click();
  await field.fill(words);
  await field.press("Enter");
  await expect(sheet.getByRole("button", { name: words })).toHaveAttribute("aria-pressed", "true");
  // The app is closed before anything gets through, and opened again.
  await page.reload();
  const shown = page.getByRole("list", { name: "Tags" }).getByText(words);
  await expect(shown).toBeVisible();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: /that tag|gone through/ })).toHaveCount(0);
  const inJournal = page.getByRole("main").getByText(words).filter({ visible: true }).first();
  await page.goto("/journal");
  await expect(inJournal).toBeVisible();
  await page.goto(`/builds/${id}`);
  expect(await kept(page)).not.toContain(words);

  await page.unroute("**/api/tags");
  await expect.poll(() => kept(page), { timeout: 30_000 }).toContain(words);
  await page.reload();
  await expect(shown).toBeVisible();
});

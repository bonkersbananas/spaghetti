import { expect, type Page, test } from "@playwright/test";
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
  await sheet.getByRole("textbox", { name: "New failure tag" }).fill("holes");
  await sheet.getByRole("group", { name: "Already there" }).getByRole("button", { name: "Surface holes" }).click();
  await expect(sheet.getByRole("textbox", { name: "New failure tag" })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Something else" }).click();
  await sheet.getByRole("button", { name: /^Log attempt/ }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(async () => (await tagsOf(page, id))[0]?.toSorted()).toEqual(["other", "surface-holes"]);
});

test("an open field's words are saved when the page is hidden", { tag: "@phone" }, async ({ page }) => {
  const id = crypto.randomUUID();
  const attempt = crypto.randomUUID();
  await page.goto("/ideas");
  const headers = { Origin: origin(page) };
  await page.request.post("/api/items", { headers, data: { id, title: "Tugboat", stage: "building" } });
  await page.request.post(`/api/items/${id}/attempts`, { headers, data: { id: attempt, outcome: "failed" } });
  await page.goto(`/builds/${id}`);
  const sheet = page.getByRole("dialog", { name: "Attempt 1" });
  await page.getByRole("button", { name: /^Attempt 1: failed. Open/ }).click();
  await sheet.getByRole("button", { name: "Something else" }).click();
  const field = sheet.getByRole("textbox", { name: "New failure tag" });
  await field.fill("The spool");
  const hide = () =>
    page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("pagehide"));
      Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    });
  await hide();
  await expect.poll(async () => (await tagsOf(page, id))[0]).toEqual(["the-spool"]);
  // Back again, the sentence goes on, and the finished one takes the place of what was saved early.
  await field.fill("The spool jumped off its holder");
  await field.press("Enter");
  await expect.poll(async () => (await tagsOf(page, id))[0]).toEqual(["the-spool-jumped-off-its-holder"]);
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

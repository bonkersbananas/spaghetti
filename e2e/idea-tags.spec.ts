import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

const DAY = 24 * 60 * 60 * 1000;
const origin = (page: Page) => new URL(page.url()).origin;

async function makeIdea(page: Page, title: string, tags: string[] = [], upNext = false) {
  const id = crypto.randomUUID();
  const response = await page.request.post("/api/items", {
    headers: { Origin: origin(page) },
    // Days old, so they are tiles and the newest cards don't crowd the screen.
    data: { id, title, note: `${title} note`, createdAt: Date.now() - 40 * DAY, tags },
  });
  expect(response.ok()).toBe(true);
  if (upNext) {
    await page.request.patch(`/api/items/${id}`, { headers: { Origin: origin(page) }, data: { upNext: true } });
  }
  return id;
}

const tagsOnServer = async (page: Page, id: string) =>
  (await (await page.request.get(`/api/items/${id}`)).json()).item.tags as string[];

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
  await page.evaluate(() => localStorage.removeItem("spaghetti:ideas-tag-filter"));
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

test("adds a tag on the idea page from the ones in use, and takes it off", async ({ page }) => {
  await makeIdea(page, "Badge holder", ["40C3"]);
  const id = await makeIdea(page, "Lanyard clip");
  await page.goto(`/ideas/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Lanyard clip");
  await page.getByRole("button", { name: "Tag", exact: true }).click();
  // The tag in use is offered: one tap adds it as it is spelled.
  await page.getByRole("group", { name: "Tags in use" }).getByRole("button", { name: /^40C3/ }).click();
  await expect(page.getByRole("button", { name: "Take off 40C3" })).toBeVisible();
  // On the tags' own line, also as the idea opened without tags: never in the actions' row after "+ Tag".
  await expect(page.getByRole("group", { name: "About this idea" }).getByRole("list", { name: "Tags" })).toHaveCount(0);
  await expect.poll(() => tagsOnServer(page, id)).toEqual(["40C3"]);
  // A new one, typed: another spelling of a tag in use reads as that tag.
  await page.getByRole("button", { name: "Tag", exact: true }).click();
  await page.keyboard.type("gifts");
  await page.keyboard.press("Enter");
  await page.keyboard.type("40c3");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect.poll(() => tagsOnServer(page, id)).toEqual(["40C3", "gifts"]);
  await page.getByRole("button", { name: "Take off 40C3" }).click();
  await expect(page.getByRole("button", { name: "Take off 40C3" })).toHaveCount(0);
  await expect.poll(() => tagsOnServer(page, id)).toEqual(["gifts"]);
  await page.reload();
  await expect(page.getByRole("button", { name: "Take off gifts" })).toBeVisible();
});

test("shows only a tag's ideas or all but them, says what is hidden, and remembers it @phone", async ({ page }) => {
  await makeIdea(page, "Badge holder", ["40C3"]);
  await makeIdea(page, "Badge diffuser", ["40C3"]);
  await makeIdea(page, "Oven knob", ["Kitchen"]);
  await makeIdea(page, "Cable chain");
  await makeIdea(page, "Soldering stand", ["40C3"], true);
  await page.goto("/ideas");
  const inbox = page.getByRole("region", { name: "The rest" });
  await expect(inbox.getByText("Cable chain", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: /^40C3,/ }).click();
  await expect(page.getByText("Only 40C3 · 2 hidden")).toBeVisible();
  await expect(inbox.getByText("Badge holder", { exact: true })).toBeVisible();
  await expect(inbox.getByText("Cable chain", { exact: true })).toHaveCount(0);
  // Up next isn't narrowed: what is there was picked.
  await expect(page.getByRole("list", { name: "Up next" }).getByText("Soldering stand", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Hide 40C3" }).click();
  await expect(page.getByText("Hiding 2 from 40C3")).toBeVisible();
  await expect(page.getByRole("button", { name: "All but 40C3, 2" })).toHaveAttribute("aria-pressed", "true");
  await expect(inbox.getByText("Cable chain", { exact: true })).toBeVisible();
  await expect(inbox.getByText("Badge holder", { exact: true })).toHaveCount(0);

  // An event lasts days: the filter is there on the next visit.
  await page.reload();
  await expect(page.getByText("Hiding 2 from 40C3")).toBeVisible();
  await expect(inbox.getByText("Badge holder", { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Show all" }).click();
  await expect(page.getByText(/Hiding|hidden/)).toHaveCount(0);
  await expect(inbox.getByText("Badge holder", { exact: true })).toBeVisible();
  await expect(inbox.getByText("Cable chain", { exact: true })).toBeVisible();
});

test("capture takes a tag only if wanted", async ({ page }) => {
  await makeIdea(page, "Badge holder", ["40C3"]);
  await page.goto("/ideas");
  await expect(page.getByText("Badge holder", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "New idea" }).first().click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("textbox", { name: "Note" }).fill("Lanyard clip that doesn't spin");
  await sheet.getByRole("button", { name: "Tag", exact: true }).click();
  await sheet.getByRole("group", { name: "Tags in use" }).getByRole("button", { name: /^40C3/ }).click();
  await expect(sheet.getByRole("button", { name: "Take off 40C3" })).toBeVisible();
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect(sheet).toHaveCount(0);
  await expect
    .poll(async () => {
      const items = (await (await page.request.get("/api/items?stage=idea")).json()).items as Array<{
        note: string;
        tags: string[];
      }>;
      return items.find((item) => item.note.startsWith("Lanyard clip"))?.tags;
    })
    .toEqual(["40C3"]);
  // The next capture starts without it.
  await page.getByRole("button", { name: "New idea" }).first().click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Take off 40C3" })).toHaveCount(0);
});

test("a capture made while a tag filter is on stays in view", async ({ page }) => {
  await makeIdea(page, "Badge holder", ["40C3"]);
  await makeIdea(page, "Cable chain");
  await page.goto("/ideas");
  const inbox = page.getByRole("region", { name: "The rest" });
  await page.getByRole("button", { name: /^40C3,/ }).click();
  await expect(page.getByText("Only 40C3 · 1 hidden")).toBeVisible();
  await page.getByRole("button", { name: "New idea" }).first().click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("textbox", { name: "Note" }).fill("Spool clip");
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect(sheet).toHaveCount(0);
  // Untagged, and shown all the same: it was captured here.
  await expect(page.getByText("Spool clip", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Only 40C3 · 1 hidden")).toBeVisible();
  await expect(inbox.getByText("Cable chain", { exact: true })).toHaveCount(0);
});

test("search says an idea matched its tag, and the tag field stops at the limit the save keeps @phone", async ({
  page,
}) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: { Origin: origin(page) },
    data: { id, note: "", createdAt: Date.now() - 40 * DAY, tags: ["Zorbulon"] },
  });
  await page.goto("/search?q=zorbulon");
  const hit = page.getByRole("link", { name: /Untitled idea/ }).first();
  await expect(hit).toBeVisible();
  await expect(hit.getByText("Tagged")).toHaveCount(1);
  await expect(hit).toContainText("Zorbulon");
  // The field takes what the save keeps: no more, and it says so before the end.
  await page.goto(`/ideas/${id}`);
  await page.getByRole("button", { name: "Tag", exact: true }).click();
  const field = page.getByRole("textbox", { name: "tag", exact: true });
  await field.pressSequentially("Chaos Communication Congress 2026");
  await expect(field).toHaveValue("Chaos Communication Congress 202");
  await expect(page.getByText("32 of 32")).toBeVisible();
  // A space in the 32nd place does not open the limit again: the field stays at what the save keeps.
  await field.fill("");
  await field.pressSequentially(`${"a".repeat(31)} and more words after it`);
  await expect(field).toHaveValue("a".repeat(32));
  // A hashtag's # is not kept, so it takes no room.
  await field.fill("");
  await field.pressSequentially("#Chaos Communication Congress 2026");
  await expect(field).toHaveValue("#Chaos Communication Congress 202");
  await page.keyboard.press("Enter");
  await expect.poll(() => tagsOnServer(page, id)).toEqual(["Zorbulon", "Chaos Communication Congress 202"]);
});

test("the model chips count what they leave under a tag, and a chip at 0 says what is filtered", async ({ page }) => {
  const MODEL = "https://makerworld.com/en/models/487213-drawer-bins";
  const make = (title: string, note: string, tags: string[]) =>
    page.request.post("/api/items", {
      headers: { Origin: origin(page) },
      data: { id: crypto.randomUUID(), title, note, createdAt: Date.now() - 40 * DAY, tags },
    });
  await make("Gift box", MODEL, ["Gifts"]);
  await make("Gift tag", "no model", ["Gifts"]);
  await make("Gift card", "no model", ["Gifts"]);
  await make("Drawer bin", MODEL, ["Kitchen"]);
  await make("Drawer bin 2", MODEL, ["Kitchen"]);
  await page.goto("/ideas");
  await expect(page.getByRole("button", { name: /^Has a model/ })).toContainText("3");
  await page.getByRole("button", { name: /^Gifts,/ }).click();
  await expect(page.getByRole("button", { name: /^Has a model/ })).toContainText("1");
  await expect(page.getByRole("button", { name: /^Needs designing/ })).toContainText("2");
  // Kitchen under "Needs designing" is a chip at 0: its tap lands on words, not a blank grid.
  await page.getByRole("button", { name: /^Gifts,/ }).click();
  await page.getByRole("button", { name: /^Needs designing/ }).click();
  await expect(page.getByRole("button", { name: /^Kitchen, 0/ })).toBeVisible();
  await page.getByRole("button", { name: /^Kitchen, 0/ }).click();
  await expect(page.getByText(/Every idea tagged Kitchen has a model/)).toBeVisible();
});

// iOS Safari's order: pointerdown, pointerup, then a task or more later the synthetic mousedown moves the focus (the chip
// has a tabindex), so the input blurs, and only then comes the click. Modelled here: the native click is held back, and
// 40 ms after the pointerup the input blurs and 150 ms later the click is sent (past the line's collapse).
async function iosOrder(page: Page, chips = '[aria-label="Tags in use"] button') {
  await page.evaluate((selector) => {
    document.addEventListener(
      "click",
      (event) => {
        if (event.isTrusted && (event.target as HTMLElement).closest(selector)) event.stopImmediatePropagation();
      },
      true,
    );
    document.addEventListener("pointerup", (event) => {
      const chip = (event.target as HTMLElement).closest<HTMLElement>(selector);
      if (!chip) return;
      setTimeout(() => {
        (document.activeElement as HTMLElement | null)?.blur();
        // A line that closes lets go of its chips after a short collapse: the click must come after that.
        setTimeout(() => chip.click(), 150);
      }, 40);
    });
  }, chips);
}

test("a suggested tag chip adds its tag even when the focus leaves the line before its click @phone", async ({
  page,
  hasTouch,
}) => {
  await makeIdea(page, "Badge holder", ["40C3"]);
  const id = await makeIdea(page, "Lanyard clip");
  await page.goto(`/ideas/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Lanyard clip");
  await page.getByRole("button", { name: "Tag", exact: true }).click();
  const chip = page.getByRole("group", { name: "Tags in use" }).getByRole("button", { name: /^40C3/ });
  await expect(chip).toBeVisible();
  await iosOrder(page);
  await (hasTouch ? chip.tap() : chip.click());
  await expect(page.getByRole("button", { name: "Take off 40C3" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "tag", exact: true })).toHaveCount(0);
  await expect.poll(() => tagsOnServer(page, id)).toEqual(["40C3"]);
});

test("in the capture sheet too @phone", async ({ page, hasTouch }) => {
  await makeIdea(page, "Badge holder", ["40C3"]);
  await page.goto("/ideas");
  await expect(page.getByText("Badge holder", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "New idea" }).first().click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("textbox", { name: "Note" }).fill("Lanyard clip that spins");
  await sheet.getByRole("button", { name: "Tag", exact: true }).click();
  const chip = sheet.getByRole("group", { name: "Tags in use" }).getByRole("button", { name: /^40C3/ });
  await expect(chip).toBeVisible();
  await iosOrder(page);
  await (hasTouch ? chip.tap() : chip.click());
  await expect(sheet.getByRole("button", { name: "Take off 40C3" })).toBeVisible();
});

test("'N more' unfolds in the capture sheet in the iOS order, and a chip released off itself keeps the line @phone", async ({
  page,
  hasTouch,
}) => {
  for (const tag of ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel", "India", "Juliet"]) {
    await makeIdea(page, `Idea ${tag}`, [tag]);
  }
  await page.goto("/ideas");
  await expect(page.getByText("Idea Alpha", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "New idea" }).first().click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: "Tag", exact: true }).click();
  const field = sheet.getByRole("textbox", { name: "tag", exact: true });
  const more = sheet.getByRole("button", { name: /\d+ more/ });
  await expect(more).toBeVisible();
  const before = await sheet.getByRole("group", { name: "Tags in use" }).getByRole("button").count();
  await iosOrder(page);
  await (hasTouch ? more.tap() : more.click());
  await expect(field).toBeVisible();
  await expect(sheet.getByRole("group", { name: "Tags in use" }).getByRole("button")).not.toHaveCount(before);
  // A mouse pressed on a chip and released elsewhere: the line stays, and takes the focus back.
  if (!hasTouch) {
    const chip = sheet.getByRole("group", { name: "Tags in use" }).getByRole("button").first();
    const box = (await chip.boundingBox()) as { x: number; y: number; width: number; height: number };
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y - 60);
    await page.mouse.up();
    await expect(field).toBeFocused();
  }
});

test("a chip that starts a line starts where the title does", { tag: "@phone" }, async ({ page, isMobile }) => {
  test.skip(!isMobile, "From md the row wraps, each quiet chip pulled by itself.");
  const id = await makeIdea(page, "Badge holder", ["Workshop drawers", "Presents for friends", "Kitchen"]);
  const quiet = page.getByRole("button", { name: "Tag", exact: true });
  const upNext = page.getByRole("button", { name: "Up next" });
  const left = (what: ReturnType<Page["locator"]>) => what.evaluate((el) => el.getBoundingClientRect().left);
  // Tags long enough that "+ Tag" wraps at one of these widths.
  let began = 0;
  for (const width of [390, 375, 360, 340]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/ideas/${id}`);
    await expect(quiet).toBeVisible();
    const title = await left(page.getByRole("textbox", { name: "Title" }));
    // A quiet chip's words, past its own 10 px of padding.
    expect((await left(upNext)) + 10).toBeCloseTo(title, 0);
    const at = await left(quiet);
    if (at < title + 40) {
      began++;
      expect(at + 10).toBeCloseTo(title, 0);
    }
  }
  expect(began).toBeGreaterThan(0);
  // Picked, it is a filled pill: its edge lines up.
  const title = await left(page.getByRole("textbox", { name: "Title" }));
  await upNext.click();
  await expect.poll(() => left(upNext)).toBeCloseTo(title, 0);
});

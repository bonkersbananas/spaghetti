import { expect, type Page, test } from "@playwright/test";
import { SEED_PASSWORD, SEED_USERS } from "../scripts/lib/local-app.ts";
import { clearIdeas, signIn } from "./helpers";

const [, sam] = SEED_USERS;
const origin = (page: Page) => new URL(page.url()).origin;

async function newIdea(page: Page, title = "Bath tugboat", stage: "idea" | "building" = "idea") {
  const id = crypto.randomUUID();
  const response = await page.request.post("/api/items", {
    headers: { Origin: origin(page) },
    data: { id, title, note: "Chunky enough for small hands.", stage },
  });
  expect(response.ok()).toBe(true);
  return id;
}

/** Sam, signed in through the API in a context of his own: what his phone does. */
async function samSession(page: Page) {
  const context = await page
    .context()
    .browser()
    ?.newContext({ baseURL: origin(page) });
  if (!context) throw new Error("no browser");
  const samPage = await context.newPage();
  await samPage.goto("/sign-in");
  const response = await samPage.request.post("/api/session", {
    headers: { Origin: origin(page) },
    data: { username: sam.username, password: SEED_PASSWORD },
  });
  expect(response.ok()).toBe(true);
  return {
    context,
    say: async (itemId: string, body: string) => {
      const id = crypto.randomUUID();
      const result = await samPage.request.post(`/api/items/${itemId}/comments`, {
        headers: { Origin: origin(page) },
        data: { id, body },
      });
      expect(result.ok()).toBe(true);
      return id;
    },
  };
}

/** The thread's field: inline on a keyboard, in a sheet opened from a field-shaped button on a phone. */
async function openComposer(page: Page, isMobile: boolean) {
  if (isMobile) await page.getByRole("button", { name: /Say something to/ }).click();
  const field = page.getByRole("textbox", { name: /Say something to/ });
  await expect(field).toBeVisible();
  return field;
}

async function send(page: Page, isMobile: boolean) {
  if (isMobile) await page.getByRole("button", { name: "Send" }).click();
  else await page.getByRole("textbox", { name: /Say something to/ }).press("Enter");
}

/** Sending scrolls the new message into view, smoothly: let the page stop moving before pressing something that sits in it. */
const settle = (page: Page) =>
  page.waitForFunction(
    () =>
      new Promise<boolean>((resolve) => {
        const y = window.scrollY;
        setTimeout(() => resolve(window.scrollY === y), 300);
      }),
  );

/** Opens the menu of your message: a tap on it on a phone; on a keyboard the options button beside it (shown on hover). */
async function openMessageMenu(page: Page, isMobile: boolean, text: string) {
  const message = thread(page).getByText(text);
  if (isMobile) await message.click();
  else {
    await message.hover();
    await page.getByRole("button", { name: "Options for your comment" }).click();
  }
}

const thread = (page: Page) => page.getByRole("list", { name: "Comments" });

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});

test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

test("writes a comment, edits it (shown as edited) and deletes it with an undo", { tag: "@phone" }, async ({
  page,
  isMobile,
}) => {
  const id = await newIdea(page);
  await page.goto(`/ideas/${id}`);
  // Nothing written yet: one quiet line, no heading and no empty box.
  await expect(
    page
      .getByRole("button", { name: /Say something to Sam/ })
      .or(page.getByRole("textbox", { name: /Say something to Sam/ }))
      .first(),
  ).toBeVisible();
  await expect(thread(page)).toHaveCount(0);

  const field = await openComposer(page, isMobile);
  await field.fill("Could you print this one in the blue PETG?");
  await send(page, isMobile);
  await expect(thread(page).getByText("Could you print this one in the blue PETG?")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // It is saved on the server, not just on screen.
  await page.reload();
  await expect(thread(page).getByText("Could you print this one in the blue PETG?")).toBeVisible();

  // Edit in place.
  await settle(page);
  await openMessageMenu(page, isMobile, "Could you print this one in the blue PETG?");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "Edit your comment" });
  await editor.fill("Could you print this one in the blue PETG, please?");
  await editor.evaluate((element) => (element as HTMLTextAreaElement).blur());
  await expect(thread(page).getByText("Could you print this one in the blue PETG, please?")).toBeVisible();
  await expect(thread(page).getByText("(edited)")).toBeVisible();

  // Delete, and take it back.
  await openMessageMenu(page, isMobile, "Could you print this one in the blue PETG, please?");
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Comment deleted")).toBeVisible();
  await expect(thread(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(thread(page).getByText("Could you print this one in the blue PETG, please?")).toBeVisible();
  await page.reload();
  await expect(thread(page).getByText("Could you print this one in the blue PETG, please?")).toBeVisible();
});

test("a half-written comment survives leaving the page and a reload", { tag: "@phone" }, async ({ page, isMobile }) => {
  const id = await newIdea(page);
  await page.goto(`/ideas/${id}`);
  const field = await openComposer(page, isMobile);
  await field.fill("Half a thought, and then");
  if (isMobile) await page.keyboard.press("Escape");
  await page.goto("/ideas");
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
  await page.goto(`/ideas/${id}`);
  if (isMobile) await expect(page.getByRole("button", { name: /Draft: Half a thought/ })).toBeVisible();
  else await expect(page.getByRole("textbox", { name: /Say something to/ })).toHaveValue("Half a thought, and then");
  await page.reload();
  if (isMobile) {
    await page.getByRole("button", { name: /Draft: Half a thought/ }).click();
    await expect(page.getByRole("textbox", { name: /Say something to/ })).toHaveValue("Half a thought, and then");
  } else {
    await expect(page.getByRole("textbox", { name: /Say something to/ })).toHaveValue("Half a thought, and then");
  }
});

test("the other person's comment shows up live, with a new marker on the card and in the thread, cleared once read", async ({
  page,
  browser,
  isMobile,
}) => {
  test.setTimeout(90_000);
  const id = await newIdea(page);
  const sams = await samSession(page);
  await page.goto("/ideas");
  const card = page.getByRole("link", { name: /Bath tugboat/ });
  await expect(card).toBeVisible();
  await expect(card.getByText("new comment")).toHaveCount(0);

  await sams.say(id, "Started the hull tonight, first layer looks great.");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(card.getByText("1 new comment")).toBeVisible({ timeout: 20_000 });
  // The nav says so too, with one quiet dot: the Journal tab on a phone, Today in the sidebar.
  const nav = page.getByRole("navigation", { name: "Sections" }).locator("visible=true");
  await expect(nav.locator("[data-unread-dot]")).toHaveCount(1);
  // The link is named by its section first, with what the dot means after it: "Journal, something new".
  await expect(nav.getByRole("link", { name: /^(Journal|Today)\b.*something new$/ })).toHaveCount(1);

  await card.click();
  await expect(thread(page).getByText("Started the hull tonight, first layer looks great.")).toBeVisible();
  // The card leads to the thread itself: the new comment is in view without scrolling for it.
  await expect(thread(page).getByText("Started the hull tonight, first layer looks great.")).toBeInViewport();
  await expect(thread(page).getByText("New", { exact: true })).toBeVisible();

  // Open on the thread: a second comment lands live, under the same divider.
  await sams.say(id, "And the second one too.");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(thread(page).getByText("And the second one too.")).toBeVisible({ timeout: 20_000 });
  await expect(thread(page).getByText("New", { exact: true })).toHaveCount(1);

  // Reading is per person: back in the list the marker is gone, and Sam still has nothing new.
  await page.goto("/ideas");
  await expect(page.getByRole("link", { name: /Bath tugboat/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Bath tugboat/ }).getByText("new comment")).toHaveCount(0);
  await expect(nav.locator("[data-unread-dot]")).toHaveCount(0);
  await sams.context.close();
  void browser;
  void isMobile;
});

test("a keyboard writes without the mouse: M focuses, Enter sends, Shift+Enter breaks the line, Esc leaves", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Keyboard shortcuts are for desktop.");
  const id = await newIdea(page);
  await page.goto(`/ideas/${id}`);
  const field = page.getByRole("textbox", { name: /Say something to/ });
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Bath tugboat");
  await page.keyboard.press("m");
  await expect(field).toBeFocused();
  await page.keyboard.type("First line");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("Second line");
  await expect(field).toHaveValue("First line\nSecond line");
  await page.keyboard.press("Escape");
  await expect(field).not.toBeFocused();
  await page.keyboard.press("m");
  await page.keyboard.press("Enter");
  await expect(thread(page).getByText("First line")).toBeVisible();
  await expect(thread(page).getByText("Second line")).toBeVisible();
  await expect(field).toHaveValue("");
  // The first message remakes the thread's layout: the keyboard stays in the field, not on the page's body.
  await expect(field).toBeFocused();
});

test("a build has its thread too, and the story includes it", async ({ page, isMobile }) => {
  const id = await newIdea(page, "Hook", "building");
  await page.goto(`/builds/${id}`);
  const field = await openComposer(page, isMobile);
  await field.fill("Printing the first one tonight.");
  await send(page, isMobile);
  await expect(thread(page).getByText("Printing the first one tonight.")).toBeVisible();
  // The thread shows a sent message at once; the story has it once the save lands.
  await expect
    .poll(async () => (await page.request.get(`/api/builds/${id}/story.md`)).text())
    .toContain("Printing the first one tonight.");
});

test("a message that ends with a link shows a card in place of the address, and a link mid-sentence stays text", async ({
  page,
  isMobile,
}) => {
  const id = await newIdea(page);
  await page.goto(`/ideas/${id}`);
  const field = await openComposer(page, isMobile);
  await field.fill("These would fit https://example.com/models/7");
  await send(page, isMobile);
  await expect(thread(page).getByText("These would fit")).toBeVisible();
  await expect(thread(page).getByRole("link", { name: /example\.com\/models\/7/ })).toHaveCount(1);
  await expect(thread(page).getByText("https://example.com/models/7")).toHaveCount(0);
  await expect(page.getByRole("list", { name: /Links/ })).toHaveCount(0);
  const second = await openComposer(page, isMobile);
  await second.fill("See https://example.com/models/8 for the grid");
  await send(page, isMobile);
  const link = thread(page).getByRole("link", { name: "example.com/models/8" });
  await expect(link).toBeVisible();

  // A message that is only a link has no bubble to tap: its options button stays in view on a phone, and edits show "(edited)".
  const third = await openComposer(page, isMobile);
  await third.fill("https://example.com/models/9");
  await send(page, isMobile);
  const options = page.getByRole("button", { name: "Options for your comment" }).last();
  await expect(thread(page).getByRole("link", { name: /example\.com\/models\/9/ })).toBeVisible();
  await options.scrollIntoViewIfNeeded();
  await settle(page);
  if (!isMobile)
    await thread(page)
      .getByRole("link", { name: /example\.com\/models\/9/ })
      .hover();
  await options.click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "Edit your comment" });
  await editor.fill("https://example.com/models/9 is the one");
  await editor.evaluate((element) => (element as HTMLTextAreaElement).blur());
  await expect(thread(page).getByText("(edited)")).toBeVisible();
});

test("Today's All quiet state shows the line for a new message too", async ({ page }) => {
  // Only a young idea, nothing printing or loaded, and no journal: the quiet kitchen.
  await page.route(/\/api\/journal\/summary/, (route) =>
    route.fulfill({ json: { summary: { prints: 0, worked: 0, partly: 0, spaghetti: 0, finished: [] } } }),
  );
  await page.route(/\/api\/journal\?/, (route) => route.fulfill({ json: { entries: [], items: [], next: null } }));
  const id = await newIdea(page, "Bath tugboat");
  await page.goto("/today");
  await expect(page.getByRole("heading", { name: "All quiet in the kitchen" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Sam Okafor on/ })).toHaveCount(0);
  const sams = await samSession(page);
  await sams.say(id, "Could it be in blue PETG?");
  await page.reload();
  await expect(page.getByRole("heading", { name: "All quiet in the kitchen" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Sam Okafor on Bath tugboat: Could it be in blue PETG/ })).toBeVisible();
  await page.getByRole("link", { name: /Sam Okafor on Bath tugboat/ }).click();
  await expect(thread(page).getByText("Could it be in blue PETG?")).toBeVisible();
  await page.goto("/today");
  await expect(page.getByRole("link", { name: /Sam Okafor on/ })).toHaveCount(0);
});

test("Today has one quiet line for what Sam wrote, until it is read", async ({ page }) => {
  const id = await newIdea(page, "Bath tugboat", "building");
  const other = await newIdea(page, "Lamp base", "building");
  await page.goto("/today");
  const line = page.getByRole("link", { name: /on Bath tugboat/ });
  // No line at all.
  await expect(page.getByRole("link", { name: /^Sam Okafor on/ })).toHaveCount(0);
  const sams = await samSession(page);
  await sams.say(id, "Started it tonight, the first layer looked great.");
  await page.reload();
  await expect(line).toHaveText(/Sam Okafor on Bath tugboat: Started it tonight/);

  // Several: the line counts them, and the one line is for the newest thread.
  await sams.say(other, "Could it be taller?");
  await sams.say(other, "Maybe 12 cm.");
  await page.reload();
  await expect(page.getByRole("link", { name: /^Sam Okafor on Lamp base.*3 new$/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Sam Okafor on Lamp base/ })).toHaveCount(1);

  // Reading a thread clears it from the line; reading all clears the line.
  await page.getByRole("link", { name: /^Sam Okafor on Lamp base/ }).click();
  await expect(thread(page).getByText("Maybe 12 cm.")).toBeVisible();
  await page.goto("/today");
  await expect(page.getByRole("link", { name: /on Bath tugboat: Started it tonight/ })).toBeVisible();
  await page.getByRole("link", { name: /on Bath tugboat/ }).click();
  await expect(thread(page).getByText("Started it tonight, the first layer looked great.")).toBeVisible();
  await page.goto("/today");
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  await expect(page.getByRole("link", { name: /on (Bath tugboat|Lamp base)/ })).toHaveCount(0);
});

test("search finds a build by what Sam said and opens the thread at that comment", async ({ page }) => {
  const id = await newIdea(page, "Lamp base", "building");
  const sams = await samSession(page);
  const commentId = await sams.say(id, "Try the chunkier version in cobalt PETG next time.");
  await page.goto("/search");
  await page.getByRole("searchbox", { name: "Search" }).fill("chunkier");
  const result = page.getByRole("link", { name: /Lamp base/ });
  await expect(result).toBeVisible();
  await expect(result).toContainText("Sam");
  await expect(result.locator("mark")).toHaveText("chunkier");

  await result.click();
  await expect(page).toHaveURL(new RegExp(`comment=${commentId}`));
  const bubble = page.locator(`#comment-${commentId} > div`).first();
  await expect(bubble).toBeVisible();
  await expect(bubble).toHaveClass(/ring-semolina/);
  // The thread is in view, and the light goes out again.
  await expect(bubble).toBeInViewport();
  await expect(bubble).not.toHaveClass(/ring-semolina/, { timeout: 8000 });
});

test("a print on the bed shows the other person's new comment on Builds, as the grid's cards do", async ({ page }) => {
  test.setTimeout(60_000);
  const id = await newIdea(page, "Bath tugboat", "building");
  const attempt = await page.request.post(`/api/items/${id}/attempts`, {
    headers: { Origin: origin(page) },
    data: { id: crypto.randomUUID(), outcome: null },
  });
  expect(attempt.ok()).toBe(true);
  const sams = await samSession(page);
  await sams.say(id, "Is it floating yet?");
  await page.goto("/builds");
  const bed = page.getByRole("region", { name: /^On the bed/ });
  await expect(bed.getByRole("heading", { name: "Bath tugboat" })).toBeVisible();
  await expect(bed.getByText("1 new comment")).toBeVisible({ timeout: 20_000 });
  await sams.context.close();
});

test("a comment sent before the thread has loaded stays in it when the answer comes", { tag: "@phone" }, async ({
  page,
  isMobile,
}) => {
  const id = await newIdea(page);
  // Hold the thread's first answer: the field is there before it, and the answer (without the new comment) comes after.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**/api/items/${id}/comments`, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  await page.goto(`/ideas/${id}`);
  const field = await openComposer(page, isMobile);
  await field.fill("Too early?");
  await send(page, isMobile);
  await expect(thread(page).getByText("Too early?")).toBeVisible();
  release();
  await expect(thread(page).getByText("Too early?")).toBeVisible();
  await expect
    .poll(async () => (await (await page.request.get(`/api/items/${id}/comments`)).json()).comments.length)
    .toBe(1);
  await expect(thread(page).getByText("Too early?")).toHaveCount(1);
});

test("a comment edited while it is still being sent keeps the edit", { tag: "@phone" }, async ({ page, isMobile }) => {
  const id = await newIdea(page);
  // Hold the server's answer to the send (a slow connection): the edit comes before it.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**/api/items/${id}/comments`, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await held;
    await route.fallback();
  });
  await page.goto(`/ideas/${id}`);
  const field = await openComposer(page, isMobile);
  await field.fill("Blue PETG?");
  await send(page, isMobile);
  await expect(thread(page).getByText("Blue PETG?")).toBeVisible();
  await settle(page);
  await openMessageMenu(page, isMobile, "Blue PETG?");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "Edit your comment" });
  await editor.fill("Blue PETG, please?");
  await editor.evaluate((element) => (element as HTMLTextAreaElement).blur());
  await expect(thread(page).getByText("Blue PETG, please?")).toBeVisible();
  release();
  await expect
    .poll(async () => (await (await page.request.get(`/api/items/${id}/comments`)).json()).comments[0]?.body)
    .toBe("Blue PETG, please?");
  await expect(thread(page).getByText("Blue PETG, please?")).toBeVisible();
  await expect(thread(page).getByText("(edited)")).toBeVisible();
});

test("a comment deleted while its send is failing stays gone, and no delete is sent", { tag: "@phone" }, async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const id = await newIdea(page);
  // Hold the send, then fail it (and its retries): the delete comes while it is held.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let failed = 0;
  await page.route(`**/api/items/${id}/comments`, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await held;
    failed += 1;
    await route.abort("failed");
  });
  const deletes: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "DELETE") deletes.push(request.url());
  });
  await page.goto(`/ideas/${id}`);
  const field = await openComposer(page, isMobile);
  await field.fill("Red PETG?");
  await send(page, isMobile);
  await expect(thread(page).getByText("Red PETG?")).toBeVisible();
  await settle(page);
  await openMessageMenu(page, isMobile, "Red PETG?");
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(thread(page)).toHaveCount(0);
  release();
  // Three tries, each sent twice: then it gives up. It was deleted, so its words don't come back into the box.
  await expect.poll(() => failed, { timeout: 20_000 }).toBe(6);
  // The give-up has run once the connection probe the last failure started has answered.
  await page
    .waitForResponse((response) => response.url().endsWith("/api/health") && response.ok(), { timeout: 12_000 })
    .catch(() => undefined);
  await expect(page.getByText("Couldn't send that")).toHaveCount(0);
  await expect(page.getByText("Couldn't delete that comment")).toHaveCount(0);
  await expect(thread(page)).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), `spaghetti.comment-draft.${id}`)).toBeNull();
  expect(deletes).toEqual([]);
});

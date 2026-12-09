import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./helpers";

/**
 * One name for an idea, everywhere (shared/item-name.ts): an untitled link idea goes by what its link says (here its
 * address's words: the test's app can't fetch the page) on its card, on its page and in the tab's title, and in
 * search, never by its raw address. Its title stays empty, with the name as the field's placeholder.
 */

const origin = (page: Page) => new URL(page.url()).origin;

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

// Leave nothing behind: other specs expect an empty workshop.
test.afterEach(async ({ page }) => {
  const { items } = await (await page.request.get("/api/items")).json();
  for (const item of items) await page.request.delete(`/api/items/${item.id}`, { headers: { Origin: origin(page) } });
});

test("an untitled link idea reads the same on its card, its page and in search", async ({ page }) => {
  const id = crypto.randomUUID();
  const link = "https://www.printables.com/model/424242-gridfinity-baseplate-4x4";
  const name = "Gridfinity baseplate 4x4";
  const created = await page.request.post("/api/items", {
    headers: { Origin: origin(page) },
    data: { id, title: null, note: link },
  });
  expect(created.ok()).toBe(true);

  await page.goto("/ideas");
  const card = page.locator(`a[href="/ideas/${id}"]`).first();
  await expect(card).toContainText(name);
  await expect(card).not.toContainText("printables.com/model");

  await card.click();
  const title = page.getByRole("textbox", { name: "Title" });
  await expect(title).toHaveValue("");
  await expect(title).toHaveAttribute("placeholder", name);
  await expect(page.locator("h1").first()).toHaveText(name);
  await expect(page).toHaveTitle(`${name} · Spaghetti`);

  await page.goto("/search?q=gridfinity");
  const result = page.getByRole("region", { name: "Ideas" }).locator(`a[href^="/ideas/${id}"]`);
  await expect(result).toContainText(name);
  await expect(result).not.toContainText("424242");

  // Naming it is one tap in the empty field: the name typed wins everywhere.
  await page.goto(`/ideas/${id}`);
  await title.fill("Baseplate for the drawer");
  await title.blur();
  await expect(page).toHaveTitle("Baseplate for the drawer · Spaghetti");
  await page.goto("/ideas");
  await expect(page.locator(`a[href="/ideas/${id}"]`).first()).toContainText("Baseplate for the drawer");
});

test("a name borrowed from the note is not said again above it", async ({ page }) => {
  const id = crypto.randomUUID();
  const created = await page.request.post("/api/items", {
    headers: { Origin: origin(page) },
    data: { id, title: null, note: "Hook for the bike helmet" },
  });
  expect(created.ok()).toBe(true);

  // Claude's naming sign ("Naming…") would hold the field's place for a minute: this is about the name without it.
  await page.route(/\/api\/items\/[\w-]+$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, item: { ...body.item, titleJob: null } } });
  });
  await page.goto(`/ideas/${id}`);
  const title = page.getByRole("textbox", { name: "Title" });
  await expect(title).toHaveValue("");
  // The field invites a title; the words are on the page once, as the note.
  await expect(title).toHaveAttribute("placeholder", "Add a title");
  await expect(page.locator("article :not(h1)").getByText("Hook for the bike helmet", { exact: true })).toHaveCount(1);
  await expect(page.getByText("Named from its first line")).toHaveCount(0);
  // The tab and the cards still go by the first line.
  await expect(page).toHaveTitle("Hook for the bike helmet · Spaghetti");
});

test("a photo card says its name in one voice: a typed title, a note's first sentence and a link with no words", async ({
  page,
}) => {
  const jpeg = readFileSync("e2e/fixtures/tugboat.jpg");
  const make = async (data: { title: string | null; note: string }, photo: boolean) => {
    const id = crypto.randomUUID();
    const created = await page.request.post("/api/items", {
      headers: { Origin: origin(page) },
      data: { id, ...data },
    });
    expect(created.ok()).toBe(true);
    if (photo) {
      const put = await page.request.put(`/api/items/${id}/photos/${crypto.randomUUID()}`, {
        headers: { Origin: origin(page) },
        multipart: {
          width: "400",
          height: "300",
          color: "#8a7766",
          position: "0",
          large: { name: "l.jpg", mimeType: "image/jpeg", buffer: jpeg },
          thumb: { name: "t.jpg", mimeType: "image/jpeg", buffer: jpeg },
        },
      });
      expect(put.ok()).toBe(true);
    }
    return id;
  };
  const typed = await make({ title: "Tugboat for the tub", note: "" }, true);
  const noted = await make(
    { title: null, note: "Retry the cable comb with a brim.\nSecond line stays on the idea's page." },
    true,
  );
  const wordless = await make({ title: null, note: "https://makerworld.com/en/models/1177790" }, false);

  await page.goto("/ideas");
  const name = (id: string) => page.locator(`a[href="/ideas/${id}"]`).first().locator("h2, h3").first();
  await expect(name(typed)).toHaveText("Tugboat for the tub");
  // The note's first sentence only, set in the same face as the typed title (Fraunces, semibold), two lines at most.
  await expect(name(noted)).toHaveText("Retry the cable comb with a brim");
  const face = (id: string) =>
    name(id).evaluate((el) => {
      const style = getComputedStyle(el);
      return { family: style.fontFamily.split(",")[0], weight: style.fontWeight, clamp: style.webkitLineClamp };
    });
  const [noteFace, typedFace] = [await face(noted), await face(typed)];
  expect({ ...noteFace, clamp: 0 }).toEqual({ ...typedFace, clamp: 0 });
  // A typed title is two lines; a name made from a note may take a third, so it ends on a whole word.
  expect(typedFace.clamp).toBe("2");
  expect(noteFace.clamp).toBe("3");

  // A link with no words to read: the quiet "Untitled idea" over its site, the address not set large.
  const card = page.locator(`a[href="/ideas/${wordless}"]`).first();
  await expect(card).toContainText("Untitled idea");
  await expect(card).toContainText("makerworld.com");
  await expect(card).not.toContainText("1177790");
  await expect(card.locator("h2, h3")).toHaveCount(0);
});

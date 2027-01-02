import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

/* The names used before, as chips under the "for" line (ui/ForNames.tsx). */

const DAY = 86_400_000;
const origin = (page: Page) => new URL(page.url()).origin;

async function makeIdea(page: Page, title: string, forWhom?: string, age = 40 * DAY) {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: { Origin: origin(page) },
    data: { id, title, note: "", createdAt: Date.now() - age },
  });
  if (forWhom) await page.request.patch(`/api/items/${id}`, { headers: { Origin: origin(page) }, data: { forWhom } });
  return id;
}

const saved = async (page: Page, id: string) =>
  (await (await page.request.get(`/api/items/${id}`)).json()).item.forWhom as string | null;

/** Every "for" line sent for `id`. */
function writes(page: Page, id: string) {
  const sent: unknown[] = [];
  page.on("request", (request) => {
    if (request.method() === "PATCH" && request.url().endsWith(`/api/items/${id}`)) {
      sent.push(request.postDataJSON().forWhom);
    }
  });
  return sent;
}

const line = (page: Page) => page.getByRole("textbox", { name: "For", exact: true });
const chips = (page: Page) => page.getByRole("group", { name: "Names used before" });
const chip = (page: Page, name: string) => chips(page).getByRole("button", { name, exact: true });

/** A press the way a finger or a mouse makes it. */
const press = (page: Page, name: string, isMobile: boolean) =>
  isMobile ? chip(page, name).tap() : chip(page, name).click();

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

test("a name used before is one tap, a second person a second visit, each saved once @phone", async ({
  page,
  isMobile,
}) => {
  await makeIdea(page, "Badge", "Mila");
  await makeIdea(page, "Clip", "Mila and Jo");
  const id = await makeIdea(page, "Stand");
  await page.goto(`/ideas/${id}`);
  const sent = writes(page, id);
  await page.getByRole("button", { name: "For someone else" }).click();
  await expect(line(page)).toBeFocused();
  await expect(chips(page).getByRole("button")).toHaveText(["Mila", "Jo"]);
  await press(page, "Mila", isMobile);
  await expect(chips(page)).toHaveCount(0);
  await expect(line(page)).toHaveValue("Mila");
  await expect(line(page)).not.toBeFocused();
  await expect.poll(() => saved(page, id)).toBe("Mila");
  await line(page).click();
  await expect(chip(page, "Mila")).toHaveAttribute("aria-pressed", "true");
  await press(page, "Jo", isMobile);
  await expect.poll(() => saved(page, id)).toBe("Mila & Jo");
  await expect(chips(page)).toHaveCount(0);
  // A tap on one who is named takes them off, and the line stays for another.
  await line(page).click();
  await press(page, "Mila", isMobile);
  await expect(line(page)).toHaveValue("Jo");
  await expect(line(page)).toBeFocused();
  await expect.poll(() => saved(page, id)).toBe("Jo");
  expect(sent).toEqual(["Mila", "Mila & Jo", "Jo"]);
});

test("typing narrows the names and a tap completes the one being typed @phone", async ({ page, isMobile }) => {
  await makeIdea(page, "Badge", "Mila");
  await makeIdea(page, "Clip", "Jo");
  const id = await makeIdea(page, "Stand", "Noor");
  await page.goto(`/ideas/${id}`);
  await line(page).click();
  await line(page).press("End");
  await line(page).pressSequentially(" & mi");
  await expect(chips(page).getByRole("button")).toHaveText(["Mila"]);
  await press(page, "Mila", isMobile);
  await expect(line(page)).toHaveValue("Noor & Mila");
  await expect.poll(() => saved(page, id)).toBe("Noor & Mila");
});

test("changing the first of two names leaves the second alone", async ({ page }) => {
  await makeIdea(page, "Badge", "Noor");
  const id = await makeIdea(page, "Stand", "Jo & Mila");
  await page.goto(`/ideas/${id}`);
  await line(page).click();
  await line(page).press("Home");
  await line(page).press("Delete");
  await line(page).press("Delete");
  await line(page).pressSequentially("Bo");
  await chip(page, "Noor").click();
  await expect(line(page)).toHaveValue("Bo, Mila & Noor");
});

test("a line that names you and another says so, here and on the card", async ({ page }) => {
  // Today's, so that the inbox shows it as a card.
  const id = await makeIdea(page, "Stand", "Alex & Mila", 0);
  await page.goto(`/ideas/${id}`);
  await expect(page.getByText("you & Mila", { exact: true })).toBeVisible();
  await line(page).click();
  await expect(line(page)).toHaveValue("Alex & Mila");
  await expect(chip(page, "You")).toHaveAttribute("aria-pressed", "true");
  await page.goto("/ideas");
  await expect(page.getByText("for you & Mila")).toBeVisible();
});

test("the keyboard reaches the names, and Escape leaves the line on its page", async ({ page, isMobile }) => {
  test.skip(isMobile, "a laptop's keys");
  await makeIdea(page, "Badge", "Mila");
  const id = await makeIdea(page, "Stand");
  await page.goto(`/ideas/${id}`);
  await page.getByRole("button", { name: "For someone else" }).click();
  await expect(chips(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(chips(page)).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(id));
  await page.getByRole("button", { name: "For someone else" }).click();
  await page.keyboard.press("Tab");
  await expect(chip(page, "Mila")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(line(page)).toHaveValue("Mila");
  await expect(chips(page)).toHaveCount(0);
});

test("with no name ever used nothing new shows", async ({ page }) => {
  const id = await makeIdea(page, "Stand");
  await page.goto(`/ideas/${id}`);
  await page.getByRole("button", { name: "For someone else" }).click();
  await line(page).pressSequentially("Mi");
  await expect(chips(page)).toHaveCount(0);
});

test("a press elsewhere still counts while the names are open @phone", async ({ page, isMobile }) => {
  await makeIdea(page, "Badge", "Mila");
  const id = await makeIdea(page, "Stand", "Jo");
  await page.goto(`/ideas/${id}`);
  await line(page).click();
  await expect(chips(page)).toBeVisible();
  const upNext = page.getByRole("button", { name: "Up next" });
  if (isMobile) await upNext.tap();
  else await upNext.click();
  await expect(upNext).toHaveAttribute("aria-pressed", "true");
  await expect(chips(page)).toHaveCount(0);
});

// iOS Safari's order: pointerdown, pointerup, then a task or more later the synthetic mousedown moves the focus (the
// chip has a tabindex), so the input blurs, and only then comes the click. As in idea-tags.spec.ts.
test("the first tap on a name counts when iOS drops the focus before its click @phone", async ({ page, isMobile }) => {
  test.skip(!isMobile, "a touch screen's order of events");
  await makeIdea(page, "Badge", "Mila");
  const id = await makeIdea(page, "Stand");
  await page.goto(`/ideas/${id}`);
  await page.getByRole("button", { name: "For someone else" }).click();
  await expect(line(page)).toBeFocused();
  await expect(chip(page, "Mila")).toBeVisible();
  await page.evaluate(() => {
    document.addEventListener(
      "click",
      (event) => {
        const target = (event.target as Element).closest('[aria-label="Names used before"] button');
        if (!target || !event.isTrusted) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        setTimeout(() => (document.activeElement as HTMLElement | null)?.blur(), 40);
        setTimeout(() => (target as HTMLElement).click(), 190);
      },
      true,
    );
  });
  await chip(page, "Mila").tap();
  await expect(line(page)).toHaveValue("Mila");
  await expect.poll(() => saved(page, id)).toBe("Mila");
  await expect(chips(page)).toHaveCount(0);
});

test("offline, the line being edited takes a name and saves it once back online @phone", async ({
  page,
  context,
  isMobile,
}) => {
  await makeIdea(page, "Badge", "Mila");
  const id = await makeIdea(page, "Stand");
  await page.goto(`/ideas/${id}`);
  await page.getByRole("button", { name: "For someone else" }).click();
  await expect(chips(page)).toBeVisible();
  await context.setOffline(true);
  await press(page, "Mila", isMobile);
  await expect(line(page)).toHaveValue("Mila");
  const sent = writes(page, id);
  await context.setOffline(false);
  await expect.poll(() => saved(page, id)).toBe("Mila");
  expect(sent).toEqual(["Mila"]);
});

test('your own chip is never folded away, and "you" typed is stored as your name @phone', async ({
  page,
  isMobile,
}) => {
  for (const name of ["A", "B", "C", "D", "E", "F", "G", "H", "I"]) await makeIdea(page, name, name);
  // Used once and longest ago: last by use.
  await makeIdea(page, "Old", "Alex", 400 * DAY);
  const id = await makeIdea(page, "Stand");
  await page.goto(`/ideas/${id}`);
  await page.getByRole("button", { name: "For someone else" }).click();
  await expect(chips(page).getByRole("button")).toHaveCount(6);
  await expect(chip(page, "You")).toBeVisible();
  await line(page).pressSequentially("you");
  await expect(chips(page).getByRole("button")).toHaveText(["You"]);
  await line(page).press("Enter");
  await expect(line(page)).toHaveValue(/^Alex/);
  await expect.poll(() => saved(page, id)).toBe("Alex Rivera");
  await line(page).click();
  await line(page).fill("you & Mila");
  if (isMobile) await page.getByRole("button", { name: "Up next" }).tap();
  else await line(page).press("Escape");
  await expect.poll(() => saved(page, id)).toBe("Alex Rivera & Mila");
});

// Only the lists the app holds are read, with no request of the line's own: so arrived through the app.
test("a build's page offers the same names @phone", async ({ page, isMobile }) => {
  await makeIdea(page, "Badge", "Mila");
  const id = await makeIdea(page, "Crate");
  await page.request.patch(`/api/items/${id}`, { headers: { Origin: origin(page) }, data: { stage: "building" } });
  await page.goto("/ideas");
  await page.getByRole("link", { name: "Builds", exact: true }).first().click();
  await page.getByRole("link", { name: /Crate/ }).first().click();
  await page.getByRole("button", { name: "For someone else" }).click();
  await press(page, "Mila", isMobile);
  await expect.poll(() => saved(page, id)).toBe("Mila");
});

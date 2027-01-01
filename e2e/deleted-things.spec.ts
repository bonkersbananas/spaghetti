import { expect, type Page, test } from "@playwright/test";
import { deleteOneOfEach } from "../scripts/lib/delete-one-of-each.ts";
import { SEED_PASSWORD, SEED_USERS } from "../scripts/lib/local-app.ts";
import { thingsHeading } from "../src/shared/deleted.ts";

const user = SEED_USERS[0];

test.beforeEach(async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Name").fill(user.username);
  await page.getByLabel("Password", { exact: true }).fill(SEED_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
});

/** The toast's View, which leads to where the thing lives once back. */
async function view(page: Page, message: string) {
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: message });
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "View" }).click();
}

/**
 * Puts away what a test brought back, or the worker's later specs find it: the spool, recipe and task came back to
 * the pantry and the printer (Add a spool is the empty pantry's button, Add spool the one with spools). The idea, build and
 * twist stay live on purpose (deleting them would fill Deleted): the next spec's first signIn takes the idea and the
 * build away. Runs in a finally, so a timeout cleans up too.
 */
async function putAway(page: Page, made: Awaited<ReturnType<typeof deleteOneOfEach>>) {
  const headers = { Origin: new URL(page.url()).origin };
  for (const path of [`/spools/${made.spool.id}`, `/recipes/${made.recipe.id}`, `/printer/upkeep/${made.upkeep.id}`]) {
    await page.request.delete(`/api${path}`, { headers });
  }
}

// One thing at a time: the Deleted page lists them all and each restore walks to where the thing lives, so a single
// test doing all of them takes ~3.5 s a step and ran into the 30 s limit on a slower runner.
test("photos deleted on their own are listed on Deleted with where they lived, and come back", async ({ page }) => {
  const made = await deleteOneOfEach(page, crypto.randomUUID().slice(0, 8));
  try {
    await page.goto("/deleted");
    await expect(page.getByRole("heading", { level: 1, name: "Deleted" })).toBeVisible();

    // The last section is named for what it holds, not "Files and the rest". What it holds is everything deleted in
    // the shared database (other specs leave comments, spools... behind), so its name follows the most frequent kind:
    // ask the API what is there instead of assuming this test's three files lead.
    const left = await (await page.request.get("/api/deleted")).json();
    const heading = thingsHeading(left.things.filter((thing: { kind: string }) => thing.kind !== "photo"));
    await expect(page.getByRole("heading", { level: 2, name: new RegExp(`^${heading}`) })).toBeVisible();
    await expect(page.getByRole("heading", { name: /Files and the rest/ })).toHaveCount(0);

    // Photos are pictures: three tiles, each saying where it lived.
    const photos = page.getByRole("region", { name: /^Photos/ });
    await expect(photos.getByRole("button", { name: /^Bring back the photo on/ })).toHaveCount(3);
    for (const text of [made.names.itemFile, made.names.attemptFile, made.names.twistFile]) {
      const row = page.getByRole("listitem").filter({ hasText: text });
      await expect(row).toContainText("goes for good in 30 days");
      await expect(row.locator("img")).toHaveCount(1);
      // One quiet button, named by its own words.
      await expect(row.getByRole("button", { name: "Bring back", exact: true })).toHaveCount(1);
    }
    await expect(page.getByRole("listitem").filter({ hasText: made.names.itemFile })).toContainText(made.idea.title);
    await expect(page.getByRole("listitem").filter({ hasText: made.names.attemptFile })).toContainText(
      made.build.title,
    );
    await expect(page.getByRole("listitem").filter({ hasText: made.names.twistFile })).toContainText(made.twist.name);

    // A photo of the idea.
    await page
      .getByRole("button", { name: `Bring back the photo on ${made.idea.title}` })
      .first()
      .click();
    await expect(page.getByRole("button", { name: `Bring back the photo on ${made.idea.title}` })).toHaveCount(1);
    await view(page, "Photo back");
    await expect(page).toHaveURL(new RegExp(`/ideas/${made.idea.id}$`));
    await expect
      .poll(
        async () =>
          ((await (await page.request.get(`/api/items/${made.idea.id}`)).json()).item.photos as unknown[]).length,
      )
      .toBe(1);
    await page.goto("/deleted");
    await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);

    // The rest of the photos, then nothing of this test's is left.
    await page.getByRole("button", { name: `Bring back the photo on ${made.idea.title}` }).click();
    await page.getByRole("button", { name: `Bring back the photo on ${made.build.title}` }).click();
    await expect(photos.getByRole("button", { name: /^Bring back the photo on/ })).toHaveCount(0);
    await expect
      .poll(async () => {
        const left = await (await page.request.get("/api/deleted")).json();
        return left.things.filter((thing: { id: string }) => made.photoIds.includes(thing.id)).length;
      })
      .toBe(0);
  } finally {
    await putAway(page, made);
  }
});

test("a deleted model, slicer file and twist model come back where they lived", async ({ page }) => {
  const made = await deleteOneOfEach(page, crypto.randomUUID().slice(0, 8));
  try {
    await page.goto("/deleted");
    // Other tests' files have the same names: pick this test's by where it lived.
    const back = (text: string, home: string) =>
      page.getByRole("listitem").filter({ hasText: text }).filter({ hasText: home }).getByRole("button", {
        name: "Bring back",
      });

    await back(made.names.itemFile, made.idea.title).click();
    await view(page, "File back");
    await expect(page).toHaveURL(new RegExp(`/ideas/${made.idea.id}$`));
    await expect(page.getByText(made.names.itemFile).first()).toBeVisible();
    await page.goto("/deleted");
    await back(made.names.attemptFile, made.build.title).click();
    await view(page, "File back");
    await expect(page).toHaveURL(new RegExp(`/builds/${made.build.id}$`));
    await page.goto("/deleted");
    await back(made.names.twistFile, made.twist.name).click();
    await view(page, "Model back, in place of the one before");
    await expect(page).toHaveURL(new RegExp(`/twists/${made.twist.id}$`));
    await expect(page.getByText(made.names.twistFile).first()).toBeVisible();
  } finally {
    await putAway(page, made);
  }
});

test("bringing a thing back with the keyboard leaves it on the next Bring back, not on the page's top", async ({
  page,
}) => {
  const made = await deleteOneOfEach(page, crypto.randomUUID().slice(0, 8));
  try {
    await page.goto("/deleted");
    await expect(page.getByRole("heading", { level: 1, name: "Deleted" })).toBeVisible();
    const row = (text: string) => page.getByRole("listitem").filter({ hasText: text });
    const first = row(made.comment.body).getByRole("button", { name: "Bring back" });
    await first.focus();
    await page.keyboard.press("Enter");
    await expect(row(made.comment.body)).toHaveCount(0);
    // Focus is on another Bring back of the page, not on <body> (where the next Tab would start at the logo).
    await expect(page.locator("main button:focus")).toHaveAccessibleName(/Bring back/);
  } finally {
    await putAway(page, made);
  }
});

test("a deleted comment, spool, recipe and upkeep task come back where they lived", async ({ page }) => {
  const made = await deleteOneOfEach(page, crypto.randomUUID().slice(0, 8));
  try {
    await page.goto("/deleted");
    const back = (text: string) =>
      page.getByRole("listitem").filter({ hasText: text }).getByRole("button", { name: "Bring back" });

    await back(made.comment.body).click();
    await view(page, "Comment back");
    await expect(page).toHaveURL(new RegExp(`/ideas/${made.idea.id}$`));
    await expect(page.getByText(made.comment.body).first()).toBeVisible();
    await page.goto("/deleted");
    await back(made.spool.name).click();
    await view(page, "Spool back");
    await expect(page).toHaveURL(new RegExp(`/pantry/${made.spool.id}$`));
    await page.goto("/deleted");
    await back(made.recipe.name).click();
    await view(page, "Recipe back");
    await expect(page).toHaveURL(/\/pantry$/);
    await page.goto("/deleted");
    await back(made.upkeep.name).click();
    await view(page, "Upkeep task back");
    await expect(page).toHaveURL(/\/printer$/);
    await expect(page.getByText("of printing so far")).toBeVisible();
    await page
      .getByRole("button", { name: /more, all fine|tasks, all fine/ })
      .click({ timeout: 2000 })
      .catch(() => {});
    await expect(page.getByText(made.upkeep.name).first()).toBeVisible();
  } finally {
    await putAway(page, made);
  }
});

test("with nothing deleted the page says so for every kind", async ({ page }) => {
  await page.goto("/deleted");
  const sure = await (await page.request.get("/api/deleted")).json();
  test.skip(sure.items.length + sure.attempts.length + sure.things.length > 0, "something else was deleted");
  await expect(page.getByText("waits here first")).toBeVisible();
});

test("a Bring back that fails puts the row back and says whether it truly didn't happen", async ({ page }) => {
  const made = await deleteOneOfEach(page, crypto.randomUUID().slice(0, 8));
  try {
    await page.goto("/deleted");
    const row = page.getByRole("listitem").filter({ hasText: made.spool.name });
    await expect(row).toBeVisible();

    // Refused: "Couldn't …".
    await page.route("**/api/spools/*/restore", (route) =>
      route.fulfill({ status: 404, json: { error: { code: "not_found", message: "Gone." } } }),
    );
    await row.getByRole("button", { name: "Bring back" }).click();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Couldn't bring it back" })).toBeVisible();
    await expect(row).toBeVisible();

    // No answer: it may have gone through.
    await page.unroute("**/api/spools/*/restore");
    await page.route("**/api/spools/*/restore", (route) => route.abort());
    await row.getByRole("button", { name: "Bring back" }).click();
    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: "That may not have gone through" }),
    ).toBeVisible();
    await expect(row).toBeVisible();
  } finally {
    await putAway(page, made);
  }
});

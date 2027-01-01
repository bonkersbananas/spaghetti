import { readFileSync } from "node:fs";
import { type BrowserContext, expect, type Page, request, test } from "@playwright/test";
import { SEED_PASSWORD, SEED_USERS } from "../scripts/lib/local-app.ts";
import { cacheHolds, clearIdeas, signIn } from "./helpers";

// These run against the production build (the dev server has no service worker).

async function waitForServiceWorker(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}

const serverIdeas = async (page: Page) => (await (await page.request.get("/api/items")).json()).items;

test.afterEach(async ({ page, context }) => {
  await context.setOffline(false);
  await clearIdeas(page);
});

test("opens with no connection after a first visit, and a capture made offline lands when it's back", async ({
  page,
  context,
}) => {
  await signIn(page);
  await waitForServiceWorker(page);

  await context.setOffline(true);
  await page.reload();
  // The app opens, still signed in, and says once that it is offline.
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
  const notice = page.getByRole("status").filter({ hasText: "Offline" });
  await expect(notice).toBeVisible();
  await expect(page.getByRole("heading", { name: "The pot is out of reach" })).toBeVisible();

  // Capture, in an app that was opened offline.
  await page.getByRole("button", { name: "New idea" }).click();
  const sheet = page.getByRole("dialog", { name: "New idea" });
  await sheet.getByRole("textbox", { name: "Note" }).fill("Spool holder, drawn at the printer");
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("list", { name: "Ideas" }).getByRole("link").first()).toContainText("Spool holder");
  await expect(notice).toContainText("1 capture is waiting");
  expect(await serverIdeas(page)).toHaveLength(0);

  // Connection back: it goes up by itself.
  await context.setOffline(false);
  await expect.poll(async () => (await serverIdeas(page)).length).toBe(1);
  await expect(notice).toBeHidden();
  await page.reload();
  await expect(page.getByRole("list", { name: "Ideas" }).getByRole("link").first()).toContainText("Spool holder");
});

test("a capture made offline with a note longer than the field's limit and a photo arrives whole", async ({
  page,
  context,
}) => {
  await signIn(page);
  await waitForServiceWorker(page);
  // A pasted article: more than the 20,000 characters a note's field takes, which the server keeps for a capture.
  const note = "The bracket held three kilos before it cracked at the second layer line. ".repeat(350).slice(0, 25_000);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
  await page.getByRole("button", { name: "New idea" }).click();
  const sheet = page.getByRole("dialog", { name: "New idea" });
  await sheet.getByTestId("photo-input").setInputFiles("e2e/fixtures/tugboat.jpg");
  await sheet.getByRole("textbox", { name: "Note" }).fill(note);
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "1 capture is waiting" })).toBeVisible();

  await context.setOffline(false);
  await expect
    .poll(async () => {
      const ideas = await serverIdeas(page);
      return ideas.map((idea: { note: string; photos: unknown[] }) => [idea.note.length, idea.photos.length]);
    })
    .toEqual([[25_000, 1]]);
  expect((await serverIdeas(page))[0].note).toBe(note);
});

test("never serves the API from a cache, but keeps photos already seen", async ({ page, context }) => {
  await signIn(page);
  await waitForServiceWorker(page);

  await page.getByRole("button", { name: "New idea" }).click();
  const sheet = page.getByRole("dialog", { name: "New idea" });
  await page.getByTestId("photo-input").setInputFiles("e2e/fixtures/tugboat.jpg");
  await sheet.getByRole("textbox", { name: "Note" }).fill("Bath tugboat");
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect.poll(async () => (await serverIdeas(page))[0]?.photos.length ?? 0).toBe(1);
  const [{ id: photoId }] = (await serverIdeas(page))[0].photos;

  // Seen once, as a person looks at it.
  await page.reload();
  await expect(page.getByRole("img", { name: "Photo: Bath tugboat" })).toBeVisible();
  await page.evaluate((id) => fetch(`/api/photos/${id}/thumb`).then((r) => r.blob()), photoId);

  await context.setOffline(true);
  const [photo, items] = await page.evaluate(async (id) => {
    const status = async (url: string) => {
      try {
        return (await fetch(url)).ok;
      } catch {
        return "unreachable";
      }
    };
    return [await status(`/api/photos/${id}/thumb`), await status("/api/items")];
  }, photoId);
  expect(photo).toBe(true);
  expect(items).toBe("unreachable");
});

test("shows a build and the inbox as last seen with no connection, read-only, and sign-out forgets them", async ({
  page,
  context,
}) => {
  await signIn(page);
  await waitForServiceWorker(page);
  const headers = { Origin: new URL(page.url()).origin };

  // A build with two attempts, and an idea, as the other person might have left them.
  const buildId = crypto.randomUUID();
  await page.request.post("/api/items", { headers, data: { id: buildId, title: "Cable chain", stage: "building" } });
  await page.request.post(`/api/items/${buildId}/attempts`, {
    headers,
    data: { id: crypto.randomUUID(), outcome: "failed", note: "Let go of the bed at 40%", settings: { bedTemp: 55 } },
  });
  await page.request.post(`/api/items/${buildId}/attempts`, {
    headers,
    data: {
      id: crypto.randomUUID(),
      outcome: "success",
      note: "Brim and a hotter bed did it",
      settings: { bedTemp: 60 },
    },
  });
  await page.request.post("/api/items", { headers, data: { id: crypto.randomUUID(), title: "Spool holder" } });

  // Looked at once, online.
  await page.goto("/ideas");
  await expect(page.getByRole("list", { name: "Ideas" }).getByRole("link").first()).toContainText("Spool holder");
  // The saved copy is written about a second after the data arrives: leaving the page sooner loses the inbox.
  await expect.poll(() => cacheHolds(page, "Spool holder")).toBe(true);
  await page.goto(`/builds/${buildId}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Cable chain");
  const attempts = page.getByRole("list", { name: "Attempts, newest first" });
  await expect(attempts.getByRole("listitem")).toHaveCount(2);
  await expect.poll(() => cacheHolds(page, "Brim and a hotter bed did it")).toBe(true);
  // The journal, looked at once online (its last results are kept like the rest).
  await page.goto("/journal");
  await expect(page.getByText("Brim and a hotter bed did it").first()).toBeVisible();
  await expect.poll(() => cacheHolds(page, '"journal"')).toBe(true);
  await page.goto(`/builds/${buildId}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Cable chain");
  // Nothing in the notice while the connection is there.
  await expect(page.getByRole("status").filter({ hasText: "Showing what you saw" })).toHaveCount(0);

  // Reloaded with no signal, as next to the printer.
  await context.setOffline(true);
  await page.reload();
  const notice = page.getByRole("status").filter({ hasText: "Offline" });
  await expect(notice).toContainText("Showing what you saw");
  await expect(notice).toContainText("read-only");
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Cable chain");
  await expect(attempts.getByRole("listitem")).toHaveCount(2);
  await expect(attempts).toContainText("Brim and a hotter bed did it");
  await expect(page.getByText("What worked · attempt 2")).toBeVisible();
  // Saved fields don't pretend to save.
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveJSProperty("readOnly", true);
  await expect(page.getByRole("button", { name: "Finish build" })).toBeDisabled();
  await expect(page.getByRole("button", { name: /^(Delete build|Back to Ideas)$/ })).toBeDisabled();
  // Logging an attempt still works.
  await expect(page.getByRole("button", { name: /^(Log attempt|Log another try)$/ })).toBeEnabled();

  // Reloaded offline again: the failed refetch must not have wiped what was kept.
  // (The refetch retries once after a second, and the copy is written at most once a second.)
  await page.waitForTimeout(3500);
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Cable chain");
  await expect(attempts.getByRole("listitem")).toHaveCount(2);
  await expect(notice).toContainText("Showing what you saw");

  // The inbox, opened offline from the same visit.
  await page.goto("/ideas");
  await expect(page.getByRole("list", { name: "Ideas" }).getByRole("link").first()).toContainText("Spool holder");
  await expect(notice).toContainText("Showing what you saw");

  // The journal, from what was last seen.
  await page.goto("/journal");
  await expect(page.getByText("Brim and a hotter bed did it").first()).toBeVisible();
  await expect(notice).toContainText("Showing what you saw");

  // The connection is back; the other person has renamed the build meanwhile. The marker goes, and the server's title replaces what was kept.
  await context.setOffline(false);
  await page.request.patch(`/api/items/${buildId}`, { headers, data: { title: "Cable chain v2" } });
  await page.goto(`/builds/${buildId}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Cable chain v2");
  await expect(notice).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveJSProperty("readOnly", false);

  // Signing out forgets all of it (after clearing the test's data, which needs the session).
  await clearIdeas(page);
  await page.goto("/ideas");
  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in/);
  await expect.poll(() => cacheHolds(page)).toBe(false);
  await context.setOffline(true);
  await page.goto("/ideas");
  await expect(page.getByRole("heading", { level: 1, name: "Spaghetti" })).toBeVisible();
});

test("a session ended from another device forgets what this one kept, as signing out does", async ({
  page,
  baseURL,
}) => {
  await signIn(page);
  await waitForServiceWorker(page);
  const headers = { Origin: new URL(page.url()).origin };
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers, data: { id, title: "Lamp shade" } });
  const photoId = await addPhoto(page, id);
  await page.goto(`/ideas/${id}`);
  await page.evaluate((photo) => fetch(`/api/photos/${photo}/thumb`).then((r) => r.blob()), photoId);
  await expect.poll(() => cacheHolds(page, "Lamp shade")).toBe(true);
  await expect.poll(() => cachedPhotos(page)).toContain(`/api/photos/${photoId}/thumb`);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("sg-recent-items") ?? "")).toContain("Lamp shade");
  await clearIdeas(page);

  // The same person, on another device, signs this one out ("Sign out everywhere else"); this one never hears of it.
  const other = await request.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL ?? "" } });
  expect(
    (await other.post("/api/session", { data: { username: SEED_USERS[0].username, password: SEED_PASSWORD } })).ok(),
  ).toBe(true);
  expect((await other.post("/api/account/devices/sign-out-others")).ok()).toBe(true);
  await other.dispose();

  // Opened again, it shows sign-in and keeps nothing of the workspace: the browser's own cache of photos is emptied by
  // the server's sign-out answer, which the app asks for.
  const signOut = page.waitForResponse(
    (response) => response.request().method() === "DELETE" && new URL(response.url()).pathname === "/api/session",
  );
  await page.goto("/ideas");
  await expect(page).toHaveURL(/\/sign-in/);
  expect((await (await signOut).allHeaders())["clear-site-data"]).toBe('"cache"');
  await expect.poll(() => cacheHolds(page)).toBe(false);
  await expect.poll(() => cachedPhotos(page)).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("sg-recent-items"))).toBeNull();
});

const tugboat = readFileSync("e2e/fixtures/tugboat.jpg");

/** Puts a photo on an item (or one of its attempts) through the API, as the app's own upload does. */
async function addPhoto(page: Page, itemId: string, attemptId?: string) {
  const id = crypto.randomUUID();
  const file = (name: string) => ({ name, mimeType: "image/jpeg", buffer: tugboat });
  const response = await page.request.put(`/api/items/${itemId}/photos/${id}`, {
    headers: { Origin: new URL(page.url()).origin },
    multipart: {
      width: "1200",
      height: "800",
      color: "#c07040",
      ...(attemptId ? { attemptId } : {}),
      large: file("large"),
      thumb: file("thumb"),
    },
  });
  expect(response.ok()).toBe(true);
  return id;
}

const cachedPhotos = (page: Page) =>
  page.evaluate(async () =>
    (await (await caches.open("sg-photos")).keys()).map((request) => new URL(request.url).pathname),
  );

/**
 * Every picture in the main area has loaded (none is a flat color block), the ones scrolled past
 * aside: a jump straight to the end of a long list skips the lazy pictures it
 * passes, and WebKit leaves them unloaded where Chromium's wider margin loads some; they load as they come back.
 */
const picturesLoaded = (page: Page) =>
  page.evaluate(() => {
    const near = (img: HTMLImageElement) => {
      const { top, bottom } = img.getBoundingClientRect();
      return bottom > 0 && top < 3 * innerHeight;
    };
    const images = Array.from(document.querySelectorAll<HTMLImageElement>("main img")).filter(near);
    return images.length > 0 && images.every((img) => img.complete && img.naturalWidth > 0);
  });

test("photos seen online, and the thumbnails below the fold, show with no connection on the inbox, builds and a build", async ({
  page,
  context,
}) => {
  await signIn(page);
  await waitForServiceWorker(page);
  const headers = { Origin: new URL(page.url()).origin };

  // Forty ideas with a photo each (the last ones are far below the fold on a phone), and a build with photos.
  const ideaPhotos: string[] = [];
  for (let n = 0; n < 40; n++) {
    const id = crypto.randomUUID();
    await page.request.post("/api/items", { headers, data: { id, title: `Idea ${n}` } });
    ideaPhotos.push(await addPhoto(page, id));
  }
  const buildId = crypto.randomUUID();
  await page.request.post("/api/items", { headers, data: { id: buildId, title: "Tugboat", stage: "building" } });
  const cover = await addPhoto(page, buildId);
  const attemptId = crypto.randomUUID();
  await page.request.post(`/api/items/${buildId}/attempts`, { headers, data: { id: attemptId, outcome: "success" } });
  const attemptPhoto = await addPhoto(page, buildId, attemptId);

  // Only looked at as lists and one build page; nothing scrolled.
  await page.goto("/ideas");
  // All forty are this week's cards (decision 0099): no fold.
  await expect(page.getByRole("list", { name: "Ideas" }).getByRole("link")).toHaveCount(40);
  // The saved copy is written a moment after the list arrives, and a copy written as a page is left may not land
  // (a full page load is the next step here): wait until it holds all forty, or offline shows the one it had before.
  await expect.poll(() => cacheHolds(page, "Idea 39")).toBe(true);
  // The prefetch runs in the background of this page, so it is left to finish before moving on.
  const missing = async (paths: string[]) => {
    const have = new Set(await cachedPhotos(page));
    return paths.filter((path) => !have.has(path));
  };
  await expect.poll(() => missing(ideaPhotos.map((id) => `/api/photos/${id}/thumb`))).toEqual([]);
  await page.goto("/builds");
  await expect(page.getByRole("link", { name: /Tugboat/ }).first()).toBeVisible();
  await page.goto(`/builds/${buildId}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Tugboat");
  await expect.poll(() => picturesLoaded(page)).toBe(true);
  // The prefetch has fetched the cover and the attempt's large photo too.
  await expect
    .poll(() =>
      missing([`/api/photos/${cover}/thumb`, `/api/photos/${cover}/large`, `/api/photos/${attemptPhoto}/large`]),
    )
    .toEqual([]);

  await context.setOffline(true);
  await page.goto("/ideas");
  await expect(page.getByRole("status").filter({ hasText: "Showing what you saw" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Ideas" }).getByRole("link")).toHaveCount(40);
  const last = page.getByRole("list", { name: "Ideas" }).getByRole("link").last();
  await last.scrollIntoViewIfNeeded();
  await expect.poll(() => picturesLoaded(page)).toBe(true);
  await page.reload();
  await expect(page.getByRole("list", { name: "Ideas" }).getByRole("link")).toHaveCount(40);
  await page.getByRole("list", { name: "Ideas" }).getByRole("link").last().scrollIntoViewIfNeeded();
  await expect.poll(() => picturesLoaded(page)).toBe(true);

  await page.goto("/builds");
  await expect(page.getByRole("link", { name: /Tugboat/ }).first()).toBeVisible();
  await expect.poll(() => picturesLoaded(page)).toBe(true);

  await page.goto(`/builds/${buildId}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Tugboat");
  await expect.poll(() => picturesLoaded(page)).toBe(true);
});

test("what a page has just learned is written when it is hidden, without waiting for an idle moment", async ({
  page,
}) => {
  // No idle moment ever comes (a busy phone), so only the write on hiding can save the newer list.
  await page.addInitScript(() => {
    window.requestIdleCallback = () => 0;
  });
  await signIn(page);
  const headers = { Origin: new URL(page.url()).origin };
  await page.request.post("/api/items", { headers, data: { id: crypto.randomUUID(), title: "Fresh idea" } });
  await page.goto("/ideas");
  await expect(page.getByRole("link", { name: /Fresh idea/ })).toBeVisible();
  const saved = () =>
    page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          const open = indexedDB.open("spaghetti-cache", 1);
          open.onsuccess = () => {
            const get = open.result.transaction("queries").objectStore("queries").get("client");
            get.onsuccess = () => resolve(JSON.stringify(get.result ?? null));
          };
        }),
    );
  expect(await saved()).not.toContain("Fresh idea");
  await page.evaluate(() => dispatchEvent(new Event("pagehide")));
  await expect.poll(saved, { timeout: 2000 }).toContain("Fresh idea");
});

test("a page back from the back/forward cache saves again", async ({ page }) => {
  await signIn(page);
  const headers = { Origin: new URL(page.url()).origin };
  await page.request.post("/api/items", { headers, data: { id: crypto.randomUUID(), title: "Cached idea" } });
  await page.goto("/ideas");
  await expect(page.getByRole("link", { name: /Cached idea/ })).toBeVisible();
  // Hidden, then restored from the cache with no visibilitychange (only pageshow, persisted).
  await page.evaluate(() => {
    dispatchEvent(new Event("pagehide"));
    dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  });
  await page.request.post("/api/items", { headers, data: { id: crypto.randomUUID(), title: "Later idea" } });
  // The list answers again (the live feed or a return to the tab) and is saved without the page being left.
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  await expect(page.getByRole("link", { name: /Later idea/ })).toBeVisible();
  const holds = () =>
    page.evaluate(
      () =>
        new Promise<boolean>((resolve) => {
          const open = indexedDB.open("spaghetti-cache", 1);
          open.onsuccess = () => {
            const get = open.result.transaction("queries").objectStore("queries").get("client");
            get.onsuccess = () => resolve(JSON.stringify(get.result ?? null).includes("Later idea"));
          };
        }),
    );
  await expect.poll(holds).toBe(true);
});

test("a copy from another build is dropped and the first visit saves a new one", async ({ page }) => {
  await signIn(page);
  const headers = { Origin: new URL(page.url()).origin };
  await page.request.post("/api/items", { headers, data: { id: crypto.randomUUID(), title: "After deploy" } });
  await page.goto("/ideas");
  const copy = () =>
    page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          const open = indexedDB.open("spaghetti-cache", 1);
          open.onsuccess = () => {
            const get = open.result.transaction("queries").objectStore("queries").get("client");
            get.onsuccess = () => resolve(JSON.stringify(get.result ?? null));
          };
        }),
    );
  await expect.poll(copy).toContain("After deploy");
  // As a deploy leaves it: a copy with another build's buster.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open("spaghetti-cache", 1);
        open.onsuccess = () => {
          const store = open.result.transaction("queries", "readwrite").objectStore("queries");
          const get = store.get("client");
          get.onsuccess = () => {
            const row = get.result;
            row.client.buster = "an older build";
            row.client.clientState.queries = [];
            const put = store.put(row);
            put.onsuccess = () => resolve();
          };
        };
      }),
  );
  await page.reload();
  await expect(page.getByRole("link", { name: /After deploy/ })).toBeVisible();
  await expect.poll(copy).toContain("After deploy");
});

/** A build whose attempt 1 failed and attempt 2 is still printing, opened online and then read with no signal. */
async function printingBuild(page: Page) {
  const headers = { Origin: new URL(page.url()).origin };
  const buildId = crypto.randomUUID();
  const printing = crypto.randomUUID();
  await page.request.post("/api/items", { headers, data: { id: buildId, title: "Cable chain", stage: "building" } });
  await page.request.post(`/api/items/${buildId}/attempts`, {
    headers,
    data: { id: crypto.randomUUID(), outcome: "failed", note: "Let go of the bed", printedAt: Date.now() - 3_600_000 },
  });
  await page.request.post(`/api/items/${buildId}/attempts`, {
    headers,
    data: { id: printing, outcome: null, note: "Brim on" },
  });
  await page.goto(`/builds/${buildId}`);
  await expect(page.getByRole("list", { name: "Attempts, newest first" }).getByRole("listitem")).toHaveCount(2);
  await expect.poll(() => cacheHolds(page, "Brim on")).toBe(true);
  return { buildId, printing, headers };
}

const serverAttempt = async (page: Page, buildId: string, id: string) =>
  (await (await page.request.get(`/api/items/${buildId}`)).json()).item.attempts.find(
    (a: { id: string }) => a.id === id,
  );

test("finishes a print that is printing with no signal: outcome, note and photo wait in the outbox and go up when it's back", async ({
  page,
  context,
}) => {
  await signIn(page);
  await waitForServiceWorker(page);
  const { buildId, printing } = await printingBuild(page);

  await context.setOffline(true);
  await page.reload();
  const notice = page.getByRole("status").filter({ hasText: "Offline" });
  await expect(notice).toContainText("Showing what you saw");
  // The main action is there, not greyed out.
  const finish = page.getByRole("button", { name: "How did it go?" });
  await expect(finish).toBeEnabled();
  await finish.click();
  const sheet = page.getByRole("dialog", { name: "Attempt 2" });
  await sheet.getByTestId("photo-input").setInputFiles("e2e/fixtures/tugboat.jpg");
  await expect(sheet.getByRole("img", { name: "Attempt photo 1" })).toBeVisible();
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await sheet.getByRole("textbox", { name: "Note" }).press("End");
  await sheet.getByRole("textbox", { name: "Note" }).pressSequentially(" and a hotter bed");
  // What isn't about finishing stays read-only.
  await sheet.getByRole("button", { name: "More for this attempt" }).click();
  await expect(page.getByRole("button", { name: "Delete attempt" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await sheet.getByRole("button", { name: "Finish attempt" }).click();
  await expect(sheet).toBeHidden();

  // It shows as finished at once, and the strip says it is waiting.
  const story = page.getByRole("list", { name: "Attempts, newest first" });
  await expect(story.getByRole("listitem").first()).toContainText("Brim on · and a hotter bed");
  await expect(story.getByRole("listitem").first()).toContainText("Worked");
  await expect(notice).toContainText("1 finished print is waiting");
  expect((await serverAttempt(page, buildId, printing)).outcome).toBeNull();

  // Back online: it lands, with its photo.
  await context.setOffline(false);
  await expect.poll(async () => (await serverAttempt(page, buildId, printing)).outcome).toBe("success");
  const landed = await serverAttempt(page, buildId, printing);
  expect(landed.note).toBe("Brim on · and a hotter bed");
  expect(landed.finishedBy).toBeTruthy();
  await expect
    .poll(async () => {
      const { item } = await (await page.request.get(`/api/items/${buildId}`)).json();
      return item.photos.filter((p: { attemptId: string }) => p.attemptId === printing).length;
    })
    .toBe(1);
  await expect(notice).toBeHidden();
});

// The finish carries only what was added to the note, so the server can merge it with what the other person wrote.
// While the finished sheet is still on screen (its closing animation is frozen here) the held note must not also go
// out as a plain edit of the whole note, which would overwrite Sam's line.
test("a finish queued offline adds its note to the one on the server, even with the sheet still showing", async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(page);
  await waitForServiceWorker(page);
  const { buildId, printing } = await printingBuild(page);

  await context.setOffline(true);
  await page.reload();
  await page.getByRole("button", { name: "How did it go?" }).click();
  const sheet = page.getByRole("dialog", { name: "Attempt 2" });
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await sheet.getByRole("textbox", { name: "Note" }).press("End");
  await sheet.getByRole("textbox", { name: "Note" }).pressSequentially(" and a hotter bed");
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await sheet.getByRole("button", { name: "Finish attempt" }).click();
  // Long enough for autosave's pause to pass while the sheet is still there.
  await page.clock.runFor(3000);
  await page.clock.resume();

  const sam = await request.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL ?? "" } });
  expect(
    (await sam.post("/api/session", { data: { username: SEED_USERS[1].username, password: SEED_PASSWORD } })).ok(),
  ).toBe(true);
  expect((await sam.patch(`/api/attempts/${printing}`, { data: { note: "Sam's line" } })).ok()).toBe(true);
  await sam.dispose();

  await context.setOffline(false);
  await expect.poll(async () => (await serverAttempt(page, buildId, printing)).outcome).toBe("success");
  const landed = await serverAttempt(page, buildId, printing);
  expect(landed.note).toContain("Sam's line");
  expect(landed.note).toContain("and a hotter bed");
});

test("a finish queued offline keeps the other person's outcome, adds the photo and note, and says so", async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(page);
  await waitForServiceWorker(page);
  const { buildId, printing } = await printingBuild(page);

  await context.setOffline(true);
  await page.reload();
  await page.getByRole("button", { name: "How did it go?" }).click();
  const sheet = page.getByRole("dialog", { name: "Attempt 2" });
  await sheet.getByTestId("photo-input").setInputFiles("e2e/fixtures/tugboat.jpg");
  await expect(sheet.getByRole("img", { name: "Attempt photo 1" })).toBeVisible();
  await sheet.getByRole("radio", { name: "Spaghetti" }).click();
  await sheet.getByRole("textbox", { name: "Note" }).press("End");
  await sheet.getByRole("textbox", { name: "Note" }).pressSequentially(" then it let go");
  await sheet.getByRole("button", { name: "Finish attempt" }).click();
  await expect(sheet).toBeHidden();

  // Meanwhile Sam finishes it from the other phone.
  const sam = await request.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL ?? "" } });
  expect(
    (await sam.post("/api/session", { data: { username: SEED_USERS[1].username, password: SEED_PASSWORD } })).ok(),
  ).toBe(true);
  expect((await sam.patch(`/api/attempts/${printing}`, { data: { outcome: "success" } })).ok()).toBe(true);
  await sam.dispose();

  await context.setOffline(false);
  await expect(page.getByText("Sam Okafor had already finished attempt 2")).toBeVisible();
  await expect(page.getByText("Your photo and note were added.")).toBeVisible();
  await expect.poll(async () => (await serverAttempt(page, buildId, printing)).note).toBe("Brim on · then it let go");
  const landed = await serverAttempt(page, buildId, printing);
  expect(landed.outcome).toBe("success");
  await expect
    .poll(async () => {
      const { item } = await (await page.request.get(`/api/items/${buildId}`)).json();
      return item.photos.filter((p: { attemptId: string }) => p.attemptId === printing).length;
    })
    .toBe(1);
});

test("is installable: manifests for both themes, maskable icons, and a worker that precaches the shell", async ({
  page,
}) => {
  await page.goto("/sign-in");
  for (const [file, color] of [
    ["manifest.webmanifest", "#f6f1e8"],
    ["manifest-dark.webmanifest", "#1b1714"],
  ] as const) {
    const manifest = await (await page.request.get(`/${file}`)).json();
    expect(manifest).toMatchObject({ display: "standalone", start_url: "/today", theme_color: color });
    expect(manifest.background_color).toBe(color);
    expect(manifest.icons.map((icon: { purpose: string }) => icon.purpose)).toContain("maskable");
    for (const icon of manifest.icons) expect((await page.request.get(icon.src)).status()).toBe(200);
  }
  const worker = await (await page.request.get("/sw.js")).text();
  expect(worker).toContain("__BUILD__");
  expect(worker).toContain("/manifest.webmanifest");
  expect(worker).toMatch(/\/assets\/index-[\w-]+\.js/);
  expect(worker).toMatch(/\.woff2/);
});

test("with the worker installed, / is the landing page signed out, the app signed in, and the app offline", async ({
  page,
  context,
}) => {
  // A visitor who once opened Sign in has the worker, which must not answer / with the app shell.
  await page.goto("/sign-in");
  await waitForServiceWorker(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Spaghetti" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in" }).first()).toBeVisible();
  // Its pictures and code are the network's, not part of the app's precache.
  const worker = await (await page.request.get("/sw.js")).text();
  expect(worker).not.toContain("/assets/landing/");

  await signIn(page);
  await page.goto("/");
  // Phones have no Today: it leads to the Journal.
  await expect(page).toHaveURL(/\/(today|journal)$/);
  await expect(page.getByRole("heading", { level: 1, name: /^(Today|Journal)$/ })).toBeVisible();

  // No connection: / opens the app from the cache, as the person still signed in here.
  await context.setOffline(true);
  await page.goto("/");
  // Phones have no Today: it leads to the Journal.
  await expect(page).toHaveURL(/\/(today|journal)$/);
  await expect(page.getByRole("heading", { level: 1, name: /^(Today|Journal)$/ })).toBeVisible();
});

test("shows the pantry as last seen with no connection, read-only", async ({ page, context }) => {
  await signIn(page);
  await waitForServiceWorker(page);
  const headers = { Origin: new URL(page.url()).origin };
  const spoolId = crypto.randomUUID();
  await page.request.post("/api/spools", {
    headers,
    data: { id: spoolId, material: "PLA", colorName: "Jade white", colorHex: "#f4f1ea" },
  });
  try {
    // Looked at once, online.
    await page.goto(`/pantry/${spoolId}`);
    await expect(page.getByRole("button", { name: "Take out of the pantry" })).toBeEnabled();
    await page.goto("/pantry");
    await expect(page.getByRole("link", { name: /Jade white PLA/ })).toBeVisible();
    await expect.poll(() => cacheHolds(page, "Jade white")).toBe(true);

    // Reloaded with no signal: the pantry is there to read, not to change.
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole("link", { name: /Jade white PLA/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add spool" }).filter({ visible: true }).first()).toBeDisabled();
    await expect(page.getByRole("button", { name: /^A1 empty/ })).toBeDisabled();
    await page.getByRole("link", { name: /Jade white PLA/ }).click();
    await expect(page.getByRole("button", { name: "Take out of the pantry" })).toBeDisabled();
    await expect(page.getByRole("radio", { name: "Half" })).toBeDisabled();

    await context.setOffline(false);
    await expect(page.getByRole("button", { name: "Take out of the pantry" })).toBeEnabled();
  } finally {
    await context.setOffline(false);
    await page.request.delete(`/api/spools/${spoolId}`, { headers });
  }
});

test("Today opens with no connection from what was last seen, and a print can still be finished", async ({
  page,
  context,
}) => {
  await signIn(page);
  await waitForServiceWorker(page);
  const headers = { Origin: new URL(page.url()).origin };
  const buildId = crypto.randomUUID();
  await page.request.post("/api/items", { headers, data: { id: buildId, title: "Bath tugboat", stage: "building" } });
  await page.request.post(`/api/items/${buildId}/attempts`, {
    headers,
    data: {
      id: crypto.randomUUID(),
      outcome: null,
      printedAt: Date.now() - 20 * 60_000,
      settings: { estimatedMinutes: 120 },
    },
  });

  // Looked at once, online: its queries are kept on the device.
  await page.goto("/today");
  const bed = page.getByRole("region", { name: "On the bed" });
  await expect(bed.getByRole("heading", { name: "Bath tugboat" })).toBeVisible();
  await expect.poll(() => cacheHolds(page, "Bath tugboat")).toBe(true);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("status").filter({ hasText: "Offline" })).toContainText("Showing what you saw");
  await expect(bed.getByRole("heading", { name: "Bath tugboat" })).toBeVisible();
  // Finishing goes through the outbox, so it is still possible next to the printer.
  await bed.getByRole("button", { name: "How did it go?" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

// A page from the previous build whose route chunk is gone after a deploy. No service worker in these two, so
// route() sees the requests (what the worker keeps for old pages is the first-load budget's and sw.js's business).
test.describe("a deploy while the app is open", () => {
  test.use({ serviceWorkers: "block" });

  test("a missing build file is a real 404, an app route still gets the app", async ({ request }) => {
    for (const headers of [{} as Record<string, string>, { "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "script" }]) {
      const missing = await request.get("/assets/_app-gone.js", { headers });
      expect(missing.status()).toBe(404);
      expect(missing.headers()["content-type"]).not.toContain("html");
    }
    const route = await request.get("/builds/anything", { headers: { "Sec-Fetch-Mode": "navigate" } });
    expect(route.status()).toBe(200);
    expect(route.headers()["content-type"]).toContain("html");
  });

  test("an app whose route chunk is gone reloads into the new version once, with no error screen", async ({ page }) => {
    await signIn(page);
    const seen = new Set<string>();
    let failed = 0;
    // The deploy: the server's app now names another entry script than this page runs (what the reload looks for).
    await page.route(/\/\?shell$/, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<script type="module" src="/assets/index-newbuild.js"></script>',
      }),
    );
    await page.route("**/assets/*.js", async (route) => {
      const url = route.request().url();
      // The first chunk the page has not loaded yet is "gone"; after the reload everything is there.
      if (failed === 0 && !seen.has(url)) {
        failed++;
        await route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" });
        return;
      }
      seen.add(url);
      await route.continue();
    });
    // A screen nothing preloads: the styleguide, reached by the app's own navigation, not a page load.
    const reloaded = page.waitForEvent("load");
    await page.evaluate(() => {
      history.pushState({}, "", "/styleguide");
      dispatchEvent(new PopStateEvent("popstate"));
    });
    await reloaded;
    expect(failed).toBe(1);
    await expect(page.getByRole("heading", { level: 1, name: "Styleguide" })).toBeVisible();
    // (The styleguide shows the error screen as a specimen, so the screen itself is told by its heading.)
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
  });
});

/** A build long enough to scroll, offline, with the page's own strip showing. */
async function longBuildOffline(page: Page, context: BrowserContext) {
  await signIn(page);
  await waitForServiceWorker(page);
  const headers = { Origin: new URL(page.url()).origin };
  const buildId = crypto.randomUUID();
  await page.request.post("/api/items", { headers, data: { id: buildId, title: "Long build", stage: "building" } });
  for (const note of [
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
    "Seven",
    "Eight",
    "Nine",
    "Ten",
    "Eleven",
    "Twelve",
  ]) {
    await page.request.post(`/api/items/${buildId}/attempts`, {
      headers,
      data: {
        id: crypto.randomUUID(),
        outcome: "failed",
        note: `${note}, a long enough note to take room`,
        settings: {},
      },
    });
  }
  await page.goto(`/builds/${buildId}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Long build");
  await context.setOffline(true);
  await page.evaluate(() => dispatchEvent(new Event("offline")));
  const strip = page.getByRole("status").filter({ hasText: "Saved things are read-only" });
  await expect(strip).toBeVisible();
  return strip;
}

/** Where the compact "Offline" label is (null when it is not drawn) and whether any of the strip is in view. */
const handOff = (page: Page) =>
  page.evaluate(() => {
    const strip = Array.from(document.querySelectorAll("[role=status]")).find((e) =>
      e.textContent?.includes("read-only"),
    );
    const bar = document.querySelector("[data-sticky-bar]");
    // What the bar covers once it is stuck at the top (it sits further down while the page is at its top).
    const covered =
      bar && getComputedStyle(bar).position === "sticky"
        ? (Number.parseFloat(getComputedStyle(bar).top) || 0) + (bar as HTMLElement).offsetHeight
        : 0;
    const rect = strip?.getBoundingClientRect();
    const compact = Array.from(document.querySelectorAll("span")).find(
      (e) => e.textContent === "Offline" && e.getBoundingClientRect().width > 0,
    );
    // At the top of the page the strip's edge meets that line exactly (both 56 px), which an IntersectionObserver, and so
    // the app, takes for in view.
    return { stripSeen: !!rect && rect.bottom >= covered, compact: !!compact };
  });

test.describe("the notice's compact form", () => {
  test("a scrolled phone page says it is offline from its sticky bar, exactly while the strip is out of sight", async ({
    page,
    context,
  }) => {
    await longBuildOffline(page, context);
    // The hand-off follows the strip itself: at every scroll position, one of the two shows, never both, never neither.
    for (const y of [0, 20, 60, 100, 150, 250, 600, 150, 60, 0]) {
      await page.evaluate((top) => scrollTo(0, top), y);
      await expect
        .poll(
          async () => {
            const { stripSeen, compact } = await handOff(page);
            return stripSeen !== compact;
          },
          { message: `scrolled to ${y}` },
        )
        .toBe(true);
    }
    await page.evaluate(() => scrollTo(0, 600));
    await expect(page.locator("[data-sticky-bar]").getByText("Offline", { exact: true })).toBeVisible();
    await context.setOffline(false);
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await expect(page.getByText("Offline", { exact: true })).toHaveCount(0);
  });

  test.describe("on a laptop", () => {
    test.use({ viewport: { width: 1440, height: 560 } });
    test("the page's bar is not sticky, so the compact form is in the sidebar while the strip is out of sight", async ({
      page,
      context,
    }) => {
      await longBuildOffline(page, context);
      await expect.poll(async () => (await handOff(page)).compact).toBe(false);
      await page.evaluate(() => scrollTo(0, 900));
      expect(await page.evaluate(() => scrollY), "the page is long enough to scroll").toBeGreaterThan(150);
      await expect.poll(async () => (await handOff(page)).compact).toBe(true);
      expect((await handOff(page)).stripSeen).toBe(false);
      // It sits in the sidebar, which is always in view and covers no content.
      await expect(page.locator("aside").getByText("Offline", { exact: true })).toBeVisible();
      await page.evaluate(() => scrollTo(0, 0));
      await expect.poll(async () => (await handOff(page)).compact).toBe(false);
    });
  });
});

test("the offline strip is one line on a phone, with its detail a tap away", async ({ page, context }) => {
  await signIn(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  const notice = page.getByRole("status").filter({ hasText: "Offline" });
  await expect(notice).toBeVisible();
  const phone = (page.viewportSize()?.width ?? 1000) < 768;
  const box = await notice.locator("> div > div").first().boundingBox();
  expect(box?.height ?? 999).toBeLessThan(48);
  if (!phone) return;
  const toggle = notice.getByRole("button");
  await expect(toggle).toContainText("Offline.");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(
    notice.getByText("Saved things are read-only. Captures wait on this device until you're back.").first(),
  ).toBeVisible();
  await expect
    .poll(async () => (await notice.locator("> div > div").first().boundingBox())?.height ?? 0)
    .toBeGreaterThan((box?.height ?? 0) + 10);
});

test("a reason written with no connection keeps its own words, and they reach the server when it's back", async ({
  page,
  context,
}) => {
  await signIn(page);
  await waitForServiceWorker(page);
  // Words of this run's own: reasons are kept, and the worker's database is shared.
  const words = `Föremålet lossnade från plattan ${Math.random().toString(36).slice(2, 6)}`;
  const origin = new URL(page.url()).origin;
  const id = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: { Origin: origin },
    data: { id, title: "Tugboat", stage: "building" },
  });
  // The tags the server has, as it answers them (page.request isn't offline).
  const serverWords = async () =>
    (await (await page.request.get("/api/tags")).json()).tags.map((tag: { label: string }) => tag.label);
  await page.goto("/journal");
  await expect(page.getByRole("heading", { level: 1, name: "Journal" })).toBeVisible();
  await page.goto(`/builds/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Tugboat");
  await expect.poll(() => cacheHolds(page, "Tugboat")).toBe(true);

  await context.setOffline(true);
  await page
    .getByRole("button", { name: /^(Log an attempt|Log attempt|Log the first attempt)/ })
    .first()
    .click();
  const sheet = page.getByRole("dialog", { name: "Attempt 1" });
  await sheet.getByRole("radio", { name: "Spaghetti" }).click();
  await sheet.getByRole("button", { name: "Something else" }).click();
  await sheet.getByRole("textbox", { name: "New failure tag" }).fill(words);
  await sheet.getByRole("button", { name: /^Log attempt/ }).click();
  await expect(sheet).toBeHidden();

  const onBuild = page.getByRole("list", { name: "Tags" }).getByText(words);
  await expect(onBuild).toBeVisible();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "that tag" })).toHaveCount(0);

  // Closed and opened again, still with no signal.
  await page.reload();
  await expect(onBuild).toBeVisible();
  expect(await serverWords()).not.toContain(words);

  await context.setOffline(false);
  await expect.poll(serverWords, { timeout: 30_000 }).toContain(words);
  await page.reload();
  await expect(onBuild).toBeVisible();
  // The Journal lists the print once the server has it.
  await page.goto("/journal");
  await expect(page.getByRole("main").getByText(words).filter({ visible: true }).first()).toBeVisible();
  await page.goto(`/builds/${id}`);
  await expect(onBuild).toBeVisible();
});

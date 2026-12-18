import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

// These run against the production build: the share target's POST is answered by the service worker.

async function waitForServiceWorker(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}

/** What the OS does for a Web Share Target: a multipart POST navigation to the manifest's action. */
async function shareInto(
  page: Page,
  fields: { title?: string; text?: string; url?: string },
  ...photos: { name: string; type: string; base64: string }[]
) {
  await page.evaluate(
    ({ fields, photos }) => {
      const form = document.createElement("form");
      form.method = "POST";
      form.action = "/api/share";
      form.enctype = "multipart/form-data";
      for (const [name, value] of Object.entries(fields)) {
        const input = document.createElement("input");
        input.name = name;
        input.value = value;
        form.append(input);
      }
      if (photos.length) {
        const input = document.createElement("input");
        input.type = "file";
        input.name = "media";
        input.multiple = true;
        const transfer = new DataTransfer();
        for (const photo of photos) {
          const bytes = Uint8Array.from(atob(photo.base64), (c) => c.charCodeAt(0));
          transfer.items.add(new File([bytes], photo.name, { type: photo.type }));
        }
        input.files = transfer.files;
        form.append(input);
      }
      document.body.append(form);
      form.submit();
    },
    { fields, photos },
  );
}

const serverIdeas = async (page: Page) => (await (await page.request.get("/api/items")).json()).items;

test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

test("the share target saves a shared link and photo as an idea, and the Captured sheet adds a word", async ({
  page,
}) => {
  await signIn(page);
  await waitForServiceWorker(page);
  await clearIdeas(page);

  await shareInto(
    page,
    { title: "Cable clip remix", text: "Check this out", url: "https://example.com/clips/1" },
    { name: "clip.jpg", type: "image/jpeg", base64: readFileSync("e2e/fixtures/tugboat.jpg").toString("base64") },
  );

  const sheet = page.getByRole("dialog", { name: "Into the pot" });
  await expect(sheet).toBeVisible();
  await expect(page).toHaveURL(/\/ideas$/);
  // Prefilled: the words and the link are in the note, the photo is shown.
  const note = sheet.getByRole("textbox", { name: "Add a word" });
  await expect(note).toHaveValue("Check this out\nhttps://example.com/clips/1");
  await expect(sheet.getByRole("img", { name: "Shared photo 1" })).toBeVisible();
  // One picture needs no tab stop for its row.
  await expect(sheet.getByRole("group", { name: "Shared photos" })).not.toHaveAttribute("tabindex");

  // Saved already, before anything is typed.
  await expect.poll(async () => (await serverIdeas(page)).length).toBe(1);
  const [idea] = await serverIdeas(page);
  expect(idea.title).toBe("Cable clip remix");
  await expect.poll(async () => (await serverIdeas(page))[0].photos.length).toBe(1);

  await page.waitForTimeout(500);
  await note.fill("Check this out\nhttps://example.com/clips/1\nfor Mila's desk");
  await expect.poll(async () => (await serverIdeas(page))[0].note).toContain("for Mila's desk");
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("list", { name: "Ideas" }).getByRole("link").first()).toContainText("Cable clip remix");
});

test("a share made with no connection waits in the outbox and lands when it's back", async ({ page, context }) => {
  await signIn(page);
  await waitForServiceWorker(page);
  await clearIdeas(page);

  await context.setOffline(true);
  await shareInto(page, { text: "Hook for the garage", url: "https://example.com/hook" });
  const sheet = page.getByRole("dialog", { name: "Into the pot" });
  await expect(sheet).toBeVisible();
  expect(await serverIdeas(page).catch(() => [])).toHaveLength(0);
  // It doesn't claim what isn't true: the idea waits on this device, as the offline strip says too.
  await expect(sheet.getByText("Waiting on this device")).toBeVisible();
  await expect(sheet.getByText("Saved to your ideas")).toHaveCount(0);

  await context.setOffline(false);
  await expect.poll(async () => (await serverIdeas(page)).length).toBe(1);
});

test("a link to /share with the page's title and URL (the bookmarklet) captures it", async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
  const url = "https://example.com/model";
  await page.goto(`/share?title=${encodeURIComponent("A nice model")}&url=${encodeURIComponent(url)}`);
  const sheet = page.getByRole("dialog", { name: "Into the pot" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("textbox", { name: "Add a word" })).toHaveValue(url);
  await expect.poll(async () => (await serverIdeas(page))[0]?.title).toBe("A nice model");
});

test("without the service worker, a POST to the share route still brings the words", async ({ request, baseURL }) => {
  const response = await request.post("/api/share", {
    multipart: { title: "Hi", text: "words", url: "https://example.com/x" },
    maxRedirects: 0,
    headers: { Origin: "null" },
  });
  expect(response.status()).toBe(303);
  const location = new URL(response.headers().location ?? "", baseURL);
  expect(location.pathname).toBe("/share");
  expect(location.searchParams.get("url")).toBe("https://example.com/x");
});

test("several shared photos sit in a row the keyboard can scroll", async ({ page }) => {
  await signIn(page);
  await waitForServiceWorker(page);
  await clearIdeas(page);
  const base64 = readFileSync("e2e/fixtures/tugboat.jpg").toString("base64");
  await shareInto(
    page,
    { text: "Three views" },
    ...[1, 2, 3].map((n) => ({ name: `view${n}.jpg`, type: "image/jpeg", base64 })),
  );
  const sheet = page.getByRole("dialog", { name: "Into the pot" });
  const row = sheet.getByRole("group", { name: "Shared photos" });
  await expect(row.getByRole("img")).toHaveCount(3);
  await expect(row).toHaveAttribute("tabindex", "0");
  await row.focus();
  await expect(row).toBeFocused();
});

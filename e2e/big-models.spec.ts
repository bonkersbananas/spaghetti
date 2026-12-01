import { type APIRequestContext, type BrowserContext, devices, expect, type Page, test } from "@playwright/test";
import { bigBallModel } from "./fixtures/model-3mf";
import { boxStl } from "./fixtures/model-stl";
import { clearIdeas, signIn } from "./helpers";

// Big models on a phone (December 1, 2026: a 17 MB 3MF of about two million triangles took an iPhone's idea page down
// twice, and its card offered the same crash again). A phone leaves a model past its limit to a laptop or desktop and
// says so; a slice that takes a page down isn't tried again there; a file whose page died on its way is sent on the
// next visit, never deleted.

/** 1.6 million triangles, 16 MB: past a phone's limit (shared/slicing/model-weight.ts), about the size of hers. */
let ball: Buffer | undefined;
const bigBall = () => {
  ball ??= Buffer.from(bigBallModel(1_600_000));
  return ball;
};

const TOO_DETAILED = "Too detailed for a phone to slice. It will slice on a laptop or desktop.";
const RAN_OUT = "Slicing ran out of memory on this phone. It will finish on a laptop or desktop.";

async function ideaWith(page: Page, title: string) {
  const id = crypto.randomUUID();
  const response = await page.request.post("/api/items", {
    headers: { Origin: new URL(page.url()).origin },
    data: { id, title, note: "" },
  });
  expect(response.ok()).toBe(true);
  await page.goto(`/ideas/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(title);
  return id;
}

const fileOf = async (request: APIRequestContext, id: string) =>
  (await (await request.get(`/api/items/${id}`)).json()).item.files?.[0] ?? null;

/**
 * Ends the page's renderer as a phone ends a page out of memory: no pagehide, nothing more from it. The page is done
 * with; the context (the device's storage) goes on, as Safari's next try at the page does.
 */
async function crash(page: Page) {
  const crashed = page.waitForEvent("crash");
  await page.goto("chrome://crash").catch(() => undefined);
  await crashed;
}

/** Every DELETE the app sends, in all of the context's pages. */
function deletes(context: BrowserContext) {
  const sent: string[] = [];
  context.on("request", (request) => {
    if (request.method() === "DELETE" && /\/api\/items\/[^/]+\/files\//.test(request.url())) sent.push(request.url());
  });
  return sent;
}

test("a phone leaves a model too detailed for it to a laptop, says so, and stays in use; a laptop slices it", {
  tag: "@phone",
}, async ({ page, browser, isMobile }) => {
  test.skip(!isMobile, "what a phone slices");
  test.setTimeout(180_000);
  await signIn(page);
  const id = await ideaWith(page, "Ball");
  await page
    .getByTestId("idea-file-input")
    .setInputFiles({ name: "ball.3mf", mimeType: "model/3mf", buffer: bigBall() });
  const files = page.getByRole("region", { name: /^Files/ });
  await expect(files.getByText("ball.3mf")).toBeVisible();
  // Said at once, with nothing to tap that would try it here.
  await expect(files.getByText(TOO_DETAILED)).toBeVisible({ timeout: 60_000 });
  await expect(files.getByRole("button", { name: "Slice it" })).toHaveCount(0);
  await expect(files.getByRole("button", { name: "Try again" })).toHaveCount(0);
  // The model is kept whole, and the server knows why it isn't sliced: any device that shows it reads the same.
  await expect
    .poll(async () => {
      const file = await fileOf(page.request, id);
      return (
        file && { stored: file.stored, slice: file.slice && { ...file.slice, settings: undefined, at: undefined } }
      );
    })
    .toMatchObject({ stored: true, slice: { status: "failed", problem: "memory", device: "phone", skipped: true } });

  // The page is in use all along, and opening it again tries nothing.
  const title = page.getByRole("textbox", { name: "Title" });
  await title.fill("Ball case");
  await expect(title).toHaveValue("Ball case");
  await page.reload();
  await expect(files.getByText(TOO_DETAILED)).toBeVisible();
  await expect(files.getByRole("progressbar", { name: "Slicing" })).toHaveCount(0);

  // A laptop that opens the idea slices it by itself. (Its engine isn't what this checks: held, the slice shows going.)
  const laptop = await browser.newContext({
    ...devices["Desktop Chrome"],
    viewport: { width: 1440, height: 900 },
    baseURL: test.info().project.use.baseURL,
  });
  try {
    const desk = await laptop.newPage();
    await desk.route("**/slicer/*/engine-st.wasm", () => undefined);
    await signIn(desk);
    await desk.goto(`/ideas/${id}`);
    const deskFiles = desk.getByRole("region", { name: /^Files/ });
    await expect(deskFiles.getByRole("progressbar", { name: "Slicing" })).toBeVisible({ timeout: 30_000 });
    await expect(deskFiles.getByText(TOO_DETAILED)).toHaveCount(0);
  } finally {
    await laptop.close();
  }
  await clearIdeas(page);
});

test("a slice that takes a phone's page down isn't tried again: the next visit says it ran out of memory there", {
  tag: "@phone",
}, async ({ page, context, isMobile }) => {
  test.skip(!isMobile, "what a phone slices");
  test.setTimeout(120_000);
  // The engine never comes: the slice is under way when the page dies.
  await context.route("**/slicer/*/engine-st.wasm", () => undefined);
  await signIn(page);
  const id = await ideaWith(page, "Pi case");
  await page
    .getByTestId("idea-file-input")
    .setInputFiles({ name: "case.stl", mimeType: "model/stl", buffer: Buffer.from(boxStl(30)) });
  const files = page.getByRole("region", { name: /^Files/ });
  await expect(files.getByRole("progressbar", { name: "Slicing" })).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await fileOf(page.request, id))?.stored ?? false).toBe(true);
  await crash(page);

  // Opened again, as Safari does after a crash: a new renderer, the same device's storage.
  const again = await context.newPage();
  await again.goto(`/ideas/${id}`);
  const shown = again.getByRole("region", { name: /^Files/ });
  await expect(shown.getByText(RAN_OUT)).toBeVisible({ timeout: 30_000 });
  await expect(shown.getByRole("button", { name: "Slice it" })).toHaveCount(0);
  await expect(shown.getByRole("progressbar", { name: "Slicing" })).toHaveCount(0);
  // Saved, so a laptop finishes it; a third visit doesn't change it.
  await expect
    .poll(async () => (await fileOf(again.request, id))?.slice ?? null)
    .toMatchObject({ status: "failed", problem: "memory", device: "phone" });
  await again.reload();
  await expect(shown.getByText(RAN_OUT)).toBeVisible();
  await clearIdeas(again);
});

test("a model whose page died before the server had it is sent on the next visit, and never taken off", async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  const removed = deletes(context);
  await context.route("**/slicer/*/engine-st.wasm", (route) => route.abort());
  await signIn(page);
  const id = await ideaWith(page, "Pi case");
  // The page dies with the file on its way: the send never reaches the server.
  let held = true;
  const sent = page.waitForRequest((request) => request.method() === "PUT" && request.url().includes("/files/"));
  await context.route(`**/api/items/${id}/files/*`, (route) =>
    held && route.request().method() === "PUT" ? undefined : route.fallback(),
  );
  await page
    .getByTestId("idea-file-input")
    .setInputFiles({ name: "case.stl", mimeType: "model/stl", buffer: Buffer.from(boxStl(30)) });
  await sent;
  await crash(page);
  expect(await fileOf(context.request, id)).toBeNull();

  held = false;
  const again = await context.newPage();
  await again.goto(`/ideas/${id}`);
  await expect(again.getByRole("region", { name: /^Files/ }).getByText("case.stl")).toBeVisible();
  await expect.poll(async () => (await fileOf(again.request, id))?.stored ?? false, { timeout: 30_000 }).toBe(true);
  // A visit after that finds it there, and nothing ever asked to take it off.
  await again.reload();
  await expect(again.getByRole("region", { name: /^Files/ }).getByText("case.stl")).toBeVisible();
  expect(removed).toEqual([]);
  await clearIdeas(again);
});

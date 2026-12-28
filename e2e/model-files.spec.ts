import { expect, type Page, test } from "@playwright/test";
import { bambuStudioProblems } from "../test/unit/slicing/bambu-rules";
import { boxStl } from "./fixtures/model-stl";
import { clearIdeas, signIn } from "./helpers";

// Slicing an .stl in the browser with OrcaSlicer's engine (decision 0046): the engine (11 MB of WebAssembly) loads
// on first use, so the first slice of a run waits for it.
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

const SLICED = 60_000;

async function ideaWith(page: Page, title: string) {
  const id = crypto.randomUUID();
  const response = await page.request.post("/api/items", {
    headers: { Origin: new URL(page.url()).origin },
    data: { id, title, note: "" },
  });
  expect(response.ok()).toBe(true);
  await page.goto(`/ideas/${id}`);
  return id;
}

test("an .stl kept with an idea is sliced in the browser, kept beside its original, opens in 3D, and is the cover until a photo comes", {
  tag: "@phone",
}, async ({ page, isMobile }) => {
  // Honestly long: slicing in the browser (~6 s on a CI runner) and the 3D view's first frame (~6 s) are two of its
  // steps, and green runs took 15-27.5 s of the default 30 (a try that took 29.7 s passed, another ran out).
  test.setTimeout(60_000);
  await signIn(page);
  const id = await ideaWith(page, "Cube");
  await page.getByTestId("idea-file-input").setInputFiles({
    name: "cube.stl",
    mimeType: "model/stl",
    buffer: Buffer.from(boxStl(20)),
  });
  const files = page.getByRole("region", { name: /^Files/ });
  await expect(files.getByText("cube.stl")).toBeVisible();
  const open = files.getByRole("button", { name: "Slice with…" });
  // Sliced: the card says how (each piece of the line carries its dot: they are matched at their end), and leads
  // with the print, not the file. ("Slice with…" is there while it slices too.)
  await expect(files.getByText(/Sliced by Spaghetti$/)).toBeVisible({ timeout: SLICED });
  await expect(files.getByText(/^About \d+\smin$/)).toBeVisible();
  await expect(files.getByRole("button", { name: /^Slice with… Standard,/ })).toBeVisible();

  // It is on the server: after a reload it is still sliced. With no photo, its plate picture is the idea's cover.
  await page.reload();
  await expect(open).toBeVisible();
  const cover = page.getByRole("img", { name: "Slicer preview: Cube" });
  await expect(cover).toBeVisible();

  // How to slice it, with what it was sliced with, the engine's source and the original. The sliced file is a
  // .gcode.3mf: on desktop the card downloads it, on a phone (where the card keeps its width for the estimate) the
  // settings do.
  await open.click();
  const settings = page.getByRole("dialog", { name: "How to slice it" });
  await expect(
    settings.getByRole("group", { name: "Quality" }).getByRole("radio", { name: /^Standard/ }),
  ).toBeChecked();
  await expect(settings.getByRole("group", { name: "Supports" }).getByRole("radio", { name: /^Off/ })).toBeChecked();
  const download = isMobile
    ? settings.getByRole("link", { name: "The sliced file" })
    : files.getByRole("link", { name: "Download cube.gcode.3mf" });
  await expect(download).toHaveAttribute("href", /\/sliced$/);
  const sliced = await page.request.get((await download.getAttribute("href")) ?? "");
  expect(sliced.headers()["content-disposition"]).toContain("cube.gcode.3mf");
  // What Bambu Studio's own reader needs of a sliced file, from its source (test/unit/slicing/bambu-rules.ts).
  expect(bambuStudioProblems(new Uint8Array(await sliced.body()))).toEqual([]);
  await expect(settings.getByRole("link", { name: "Its source" })).toHaveAttribute("href", /releases\/tag\/slicer-v/);
  await expect(settings.getByRole("link", { name: "The original" })).toHaveAttribute("href", /\/api\/files\/[^/]+$/);
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();

  await files.getByRole("button", { name: "See cube.stl in 3D" }).click();
  const viewer = page.getByRole("dialog", { name: "3D view" });
  await expect(viewer.locator("[data-viewer=ready]")).toBeVisible({ timeout: 30_000 });
  await expect(viewer.getByText(/Layer \d+ of 100/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();

  // The plate is its card's picture in the list too, until the first photo takes its place.
  await page.goto("/ideas");
  await expect(page.getByRole("img", { name: "Slicer preview: Cube" })).toBeVisible();

  // Started, the build keeps the idea's cover where it was, with the add-photo wells under it, and in the Builds list.
  const origin = { Origin: new URL(page.url()).origin };
  expect((await page.request.patch(`/api/items/${id}`, { headers: origin, data: { stage: "building" } })).ok()).toBe(
    true,
  );
  await page.goto(`/builds/${id}`);
  await expect(page.getByRole("img", { name: "Slicer preview: Cube" })).toBeVisible();
  await expect(page.getByText("From the model")).toBeVisible();
  await page.goto("/builds");
  await expect(page.getByRole("img", { name: "Slicer preview: Cube" })).toBeVisible();
  expect((await page.request.patch(`/api/items/${id}`, { headers: origin, data: { stage: "idea" } })).ok()).toBe(true);
  // The page was a build when this device last saw it, and the idea's page follows what it has kept: it opens on the
  // build, then goes back to the idea once the server's answer comes. A file chosen before then goes to a page that is
  // about to be replaced, so wait for the answer and for the idea to settle.
  const answered = page.waitForResponse((r) => r.request().method() === "GET" && r.url().endsWith(`/api/items/${id}`));
  await page.goto(`/ideas/${id}`);
  await answered;
  await expect(page).toHaveURL(new RegExp(`/ideas/${id}$`));
  await expect(cover).toBeVisible();
  await page.getByTestId("photo-input").setInputFiles("e2e/fixtures/tugboat.jpg");
  await expect(page.getByRole("img", { name: "Photo: Cube" }).first()).toBeVisible();
  await expect(cover).toBeHidden();
});

test("a model too big for the plate says so, and is sliced scaled to fit", async ({ page }) => {
  await signIn(page);
  await ideaWith(page, "Big cube");
  await page.getByTestId("idea-file-input").setInputFiles({
    name: "big.stl",
    mimeType: "model/stl",
    buffer: Buffer.from(boxStl(400, 40, 20)),
  });
  const files = page.getByRole("region", { name: /^Files/ });
  await expect(files.getByText("Too big for the plate: 400 mm wide, the X2D takes 256.")).toBeVisible({
    timeout: SLICED,
  });
  await files.getByRole("button", { name: "Scale to 61% and slice" }).click();
  // Sliced at that size, which the model keeps: its line says so.
  await expect(files.getByText(/61%$/)).toBeVisible({ timeout: SLICED });
  // The original stays as it was.
  await expect(files.getByText("big.stl")).toBeVisible();
});

test("an .stl dropped in the attempt sheet is sliced there, fills in the attempt, and its slice follows it", async ({
  page,
}) => {
  await signIn(page);
  const id = crypto.randomUUID();
  const headers = { Origin: new URL(page.url()).origin };
  await page.request.post("/api/items", { headers, data: { id, title: "Cube", stage: "building" } });
  await page.goto(`/builds/${id}`);
  await page.getByRole("button", { name: "Log attempt" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Attempt 1" });
  await page.getByTestId("slicer-file-input").setInputFiles({
    name: "cube.stl",
    mimeType: "model/stl",
    buffer: Buffer.from(boxStl(20)),
  });
  await expect(sheet.getByText("cube.stl")).toBeVisible();
  await expect(sheet.getByText("Sliced by Spaghetti")).toBeVisible({
    timeout: SLICED,
  });
  // The card leads with what the slice says, which is now the attempt's too, as a dropped .gcode.3mf's would be.
  await expect(sheet.getByText(/^About \d+\smin$/)).toBeVisible();
  await sheet.getByRole("button", { name: "Start print" }).click();
  await expect(sheet).toBeHidden();

  // The model goes with the attempt, and its sliced file follows once the attempt is on the server.
  await expect
    .poll(
      async () => {
        const item = await (await page.request.get(`/api/items/${id}`)).json();
        const attempt = item.item.attempts[0];
        const file = attempt?.file;
        return [
          file?.kind,
          file?.slice?.status,
          file?.prefill?.estimatedMinutes !== undefined,
          attempt?.settings?.estimatedMinutes !== undefined,
        ];
      },
      { timeout: SLICED },
    )
    .toEqual(["model", "sliced", true, true]);
  await page.reload();
  await expect(page.getByRole("button", { name: "See cube.stl in 3D" })).toBeVisible();
});

test("an .stl dropped on a logged attempt is kept on it at once, while it slices, and its slice follows", async ({
  page,
}) => {
  await signIn(page);
  const headers = { Origin: new URL(page.url()).origin };
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers, data: { id, title: "Cube", stage: "building" } });
  await page.request.post(`/api/items/${id}/attempts`, {
    headers,
    data: { id: crypto.randomUUID(), outcome: "success" },
  });
  // The engine is held until the model is on the server: slicing can't be what keeps it.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/slicer/*/engine-st.wasm", async (route) => {
    await held;
    await route.fallback();
  });
  const fileOf = async () => (await (await page.request.get(`/api/items/${id}`)).json()).item.attempts[0]?.file;

  await page.goto(`/builds/${id}`);
  await page.getByRole("button", { name: "Attempt 1: success. Open" }).click({ position: { x: 24, y: 24 } });
  const sheet = page.getByRole("dialog", { name: "Attempt 1" });
  await expect(sheet).toBeVisible();
  await page.getByTestId("slicer-file-input").setInputFiles({
    name: "cube.stl",
    mimeType: "model/stl",
    buffer: Buffer.from(boxStl(20)),
  });
  await expect(sheet.getByText("cube.stl")).toBeVisible();
  await expect.poll(async () => [(await fileOf())?.kind, (await fileOf())?.slice ?? null]).toEqual(["model", null]);

  release();
  await expect.poll(async () => (await fileOf())?.slice?.status, { timeout: SLICED }).toBe("sliced");
});

import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, test } from "@playwright/test";
import { build } from "vite";

/**
 * Opening an idea on a phone once ended on "That got tangled" (pull-to-go.spec, Dec 27): motion's idle load arrived
 * while a draggable row was being drawn again. The page here is built around the app's own lib/motion-max.ts.
 */
test("motion's idle load arriving while a draggable row is drawn again doesn't break the page", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The same code on both: once is enough");
  const out = await mkdtemp(join(tmpdir(), "late-motion-"));
  try {
    await build({
      configFile: false,
      logLevel: "error",
      root: "e2e/fixtures/late-motion",
      base: "/late-motion/",
      build: { outDir: out, emptyOutDir: true, rolldownOptions: { input: "e2e/fixtures/late-motion/main.ts" } },
    });
    const entry = (await readdir(join(out, "assets"))).find((name) => name.startsWith("main-"));
    await page.route("**/late-motion/**", async (route) => {
      const name = basename(new URL(route.request().url()).pathname);
      if (name === "page")
        return route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><div id="root"></div><script type="module" src="/late-motion/assets/${entry}"></script>`,
        });
      await route.fulfill({ contentType: "text/javascript", body: await readFile(join(out, "assets", name)) });
    });
    await page.goto("/late-motion/page");
    await expect(page.locator("#root")).toHaveText("Drawn 2");
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

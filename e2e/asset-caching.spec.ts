import { readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

/**
 * What a browser may keep of the built files (public/_headers, docs/deploy.md). A year for a file that is there, and
 * nothing for one that isn't: a page open across a deploy asks for chunks that are gone, and a 404 kept for a year
 * would leave that phone broken.
 */

const KEPT = "public, max-age=31536000, immutable";
const assets = join(import.meta.dirname, "../.cloudflare/output/v1/workers/default/assets/assets");
const built = readdirSync(assets, { recursive: true, encoding: "utf8" }).filter((name) => /\.\w+$/.test(name));

test("a built file is kept for a year, under a name made from its content", async ({ request }) => {
  // Every file there falls under the rule, so none may be there under a name of its own.
  expect(built.filter((name) => !/-?[\w-]{8}\.\w+$/.test(name))).toEqual([]);
  const samples = [
    built.find((name) => /^index-.*\.js$/.test(name)),
    built.find((name) => name.endsWith(".css")),
    built.find((name) => name.endsWith(".woff2")),
    built.find((name) => name.startsWith("landing/")),
    built.find((name) => name.startsWith("guest/")),
  ];
  for (const name of samples) {
    const response = await request.get(`/assets/${name}`);
    expect(response.status(), name).toBe(200);
    // Exactly: two rules for one path would join into a doubled header.
    expect(response.headers()["cache-control"], name).toBe(KEPT);
  }
});

test("a missing file under /assets/ is never kept, and never the app's page", async ({ request }) => {
  const missing = [
    "/assets/AAAAAAAA.js",
    "/assets/index-AAAAAAAA.css",
    "/assets/landing/gone-AAAAAAAA.js",
    "/assets/guest/gone-AAAAAAAA.js",
    "/assets/gone",
    "/assets/",
  ];
  for (const path of missing) {
    for (const headers of [{}, { "Sec-Fetch-Mode": "navigate", Accept: "text/html" }] as Record<string, string>[]) {
      const response = await request.get(path, { headers });
      expect(response.status(), path).toBe(404);
      expect(response.headers()["cache-control"], path).toBe("no-store");
      expect(response.headers()["content-type"], path).toContain("text/plain");
    }
  }
});

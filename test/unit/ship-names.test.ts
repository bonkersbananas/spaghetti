import { describe, expect, it } from "vitest";
import { checkNames } from "../../scripts/lib/ship-names.ts";

const bytes = (text: string) => new TextEncoder().encode(text);
const kept = (text: string) =>
  new Response(text, { headers: { "Cache-Control": "public, max-age=31536000, immutable" } });
const built = () => bytes("new build");
const check = (live: (file: string) => Response | Promise<Response>, files = ["a.js"]) =>
  checkNames(files, built, async (file) => live(file));

describe("checkNames", () => {
  it("passes the same content under the same name", async () => {
    expect(await check(() => kept("new build"))).toEqual({ shared: 1, clashes: [], unkept: [], unchecked: [] });
  });

  it("passes a name the live site doesn't have", async () => {
    const found = await check(() => new Response("Not found", { status: 404 }));
    expect(found).toEqual({ shared: 0, clashes: [], unkept: [], unchecked: [] });
  });

  it("names the files whose content changed under a name that is kept", async () => {
    const found = await check((file) => kept(file === "b.js" ? "new build" : "old build"), ["c.js", "b.js", "a.js"]);
    expect(found).toMatchObject({ shared: 3, clashes: ["a.js", "c.js"] });
  });

  it("lets other content through where the live file is asked about again", async () => {
    const found = await check(
      () => new Response("old build", { headers: { "Cache-Control": "public, max-age=0, must-revalidate" } }),
    );
    expect(found).toMatchObject({ clashes: [], unkept: ["a.js"] });
  });

  it("says what it couldn't compare, on no connection or a failing site", async () => {
    const offline = await check(() => Promise.reject(new Error("no connection")));
    expect(offline).toMatchObject({ clashes: [], unchecked: ["a.js"] });
    const down = await check(() => new Response("oops", { status: 503 }));
    expect(down).toMatchObject({ clashes: [], unchecked: ["a.js"] });
  });

  it("stops asking a site that is down", async () => {
    let asked = 0;
    const files = Array.from({ length: 100 }, (_, i) => `${i}.js`);
    const found = await check(() => {
      asked++;
      return Promise.reject(new Error("no connection"));
    }, files);
    expect(found.unchecked).toHaveLength(100);
    expect(asked).toBeLessThan(40);
  });
});

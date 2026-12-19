import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import config from "../../cloudflare.config.ts";
import { parseJsonc } from "../../scripts/lib/built-config.ts";

/**
 * The deployed Worker is described twice: cloudflare.config.ts (the Vite plugin and `cf deploy` read it) and
 * wrangler.jsonc (the Wrangler commands that need a config: D1, `wrangler types`, the Worker tests). This turns
 * wrangler.jsonc into what cloudflare.config.ts should say and compares the two whole, so anything declared in only one
 * of them (a binding of any kind, a var, a flag, a cron, a route, a setting) fails.
 */
type Json = Record<string, any>;
const wrangler = parseJsonc(readFileSync("wrangler.jsonc", "utf8")) as Json;
const worker = (config as unknown as { worker: Json }).worker;

/** What wrangler.jsonc says, in cloudflare.config.ts's words. A key wrangler.jsonc has and this doesn't know fails the test below. */
function expected(w: Json): Json {
  const rest = { ...w };
  const take = (key: string) => {
    const value = rest[key];
    delete rest[key];
    return value;
  };
  const env: Json = {};
  const out: Json = {
    name: take("name"),
    entrypoint: take("main"),
    compatibilityDate: take("compatibility_date"),
    workersDev: take("workers_dev"),
    previewUrls: take("preview_urls"),
    observability: take("observability"),
  };
  const flags = take("compatibility_flags");
  if (flags) out.compatibilityFlags = flags;
  take("$schema");
  const assets = take("assets");
  if (assets) {
    env[assets.binding] = { type: "assets" };
    out.assets = { notFoundHandling: assets.not_found_handling, runWorkerFirst: assets.run_worker_first };
  }
  for (const d1 of take("d1_databases") ?? []) {
    env[d1.binding] = { type: "d1", name: d1.database_name, id: d1.database_id };
  }
  for (const r2 of take("r2_buckets") ?? []) env[r2.binding] = { type: "r2", name: r2.bucket_name };
  for (const [name, value] of Object.entries(take("vars") ?? {})) env[name] = { type: "text", value };
  out.env = env;
  out.domains = (take("routes") ?? []).map((route: Json) => {
    if (!route.custom_domain)
      throw new Error(`wrangler.jsonc has a route that isn't a custom domain: ${route.pattern}`);
    return route.pattern;
  });
  out.triggers = (take("triggers")?.crons ?? []).map((schedule: string) => ({ type: "scheduled", schedule }));
  expect(Object.keys(rest), "wrangler.jsonc has a setting this test doesn't compare").toEqual([]);
  return out;
}

/** cloudflare.config.ts as built values: the builders' own shapes, minus undefined. */
const actual = JSON.parse(JSON.stringify(worker)) as Json;

describe("cloudflare.config.ts and wrangler.jsonc", () => {
  it("describe the same Worker", () => {
    expect(actual).toEqual(JSON.parse(JSON.stringify(expected(wrangler))));
  });

  it("notice a binding or flag in only one of them", () => {
    const withExtra = { ...wrangler, kv_namespaces: [{ binding: "KV" }] };
    expect(() => expected(withExtra)).toThrow();
    const withFlag = { ...wrangler, compatibility_flags: ["nodejs_compat"] };
    expect(actual).not.toEqual(JSON.parse(JSON.stringify(expected(withFlag))));
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import config from "../../cloudflare.config.ts";
import { parseJsonc } from "../../scripts/lib/built-config.ts";

/**
 * The deployed Worker is described twice: cloudflare.config.ts (the Vite plugin and `cf deploy` read it) and
 * wrangler.jsonc (the Wrangler commands that need a config: D1, `wrangler types`, the Worker tests). This keeps them
 * saying the same thing.
 */
const wrangler = parseJsonc(readFileSync("wrangler.jsonc", "utf8"));
const worker = (config as { worker: Record<string, any> }).worker;
const env = worker.env as Record<string, { type: string; [key: string]: unknown }>;

describe("cloudflare.config.ts and wrangler.jsonc", () => {
  it("name the same Worker, entry and compatibility date", () => {
    expect(worker.name).toBe(wrangler.name);
    expect(worker.entrypoint).toBe(wrangler.main);
    expect(worker.compatibilityDate).toBe(wrangler.compatibility_date);
  });

  it("have the same database and bucket", () => {
    const [d1] = wrangler.d1_databases;
    expect(env[d1.binding]).toMatchObject({ type: "d1", name: d1.database_name, id: d1.database_id });
    const [r2] = wrangler.r2_buckets;
    expect(env[r2.binding]).toMatchObject({ type: "r2", name: r2.bucket_name });
    expect(env[wrangler.assets.binding]?.type).toBe("assets");
  });

  it("have the same vars", () => {
    const texts = Object.fromEntries(
      Object.entries(env)
        .filter(([, binding]) => binding.type === "text")
        .map(([name, binding]) => [name, binding.value]),
    );
    expect(texts).toEqual(wrangler.vars);
  });

  it("serve the same assets, domain, crons and settings", () => {
    expect(worker.assets.notFoundHandling).toBe(wrangler.assets.not_found_handling);
    expect(worker.assets.runWorkerFirst).toEqual(wrangler.assets.run_worker_first);
    expect(worker.domains).toEqual(wrangler.routes.map((route: { pattern: string }) => route.pattern));
    expect(worker.workersDev).toBe(wrangler.workers_dev);
    expect(worker.previewUrls).toBe(wrangler.preview_urls);
    expect(worker.observability).toEqual(wrangler.observability);
    expect(worker.triggers.map((trigger: { schedule: string }) => trigger.schedule)).toEqual(wrangler.triggers.crons);
  });
});

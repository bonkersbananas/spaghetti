import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "./wrangler.ts";

/** Where `vite build` (Vite plugin 2.x) puts the Worker and its static assets. */
export const OUTPUT = join(root, ".cloudflare/output/v1");
export const BUILT_WORKER = join(OUTPUT, "workers/default");

/** JSON with comments: a line comment starts outside a string (the URLs in the strings have `//` too). */
export function parseJsonc(text: string) {
  return JSON.parse(
    text
      .split("\n")
      .map((line) => line.replace(/^((?:[^"\\]|"(?:[^"\\]|\\.)*")*?)\s*\/\/.*$/, "$1"))
      .join("\n")
      .replace(/,(\s*[}\]])/g, "$1"),
  );
}

export function hasBuild(): boolean {
  try {
    readFileSync(join(OUTPUT, "config.json"));
    return true;
  } catch {
    return false;
  }
}

/**
 * The config `wrangler dev` runs the build with: wrangler.jsonc, with the Worker and the assets from the build rather
 * than the source (the Vite plugin 2.x writes no wrangler config of its own, and Wrangler can't read its Build Output).
 * The built Worker is already bundled, so wrangler runs it as it is. Returns the file's path; it sits in .cloudflare,
 * so every path in it is relative to that directory, and the local state is always named with --persist-to.
 */
export function writeBuiltWranglerConfig(): string {
  const config = parseJsonc(readFileSync(join(root, "wrangler.jsonc"), "utf8"));
  const dir = join(root, ".cloudflare");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "wrangler.built.json");
  delete config.$schema;
  writeFileSync(
    file,
    `${JSON.stringify(
      {
        ...config,
        main: "output/v1/workers/default/bundle/index.js",
        no_bundle: true,
        find_additional_modules: true,
        rules: [{ type: "ESModule", globs: ["**/*.js"] }],
        assets: { ...config.assets, directory: "output/v1/workers/default/assets" },
        d1_databases: config.d1_databases.map((d1: Record<string, unknown>) => ({
          ...d1,
          migrations_dir: "../migrations",
        })),
      },
      null,
      2,
    )}\n`,
  );
  return file;
}

/**
 * node scripts/wrapped/film.ts <document.json> --photos <folder> --out <film.mp4> [--slides 4-6] [--seconds 1]
 *
 * Films 2026 Wrapped: the story's own player, every slide at its own pace with its cut, without its controls, as an
 * MP4 a phone can keep and send on (1080 x 1920, 60 frames a second, H.264, no sound). Frame by frame, on a clock that
 * waits for each (film/clock.ts), so that a slow machine makes the same film as a fast one.
 *
 * The photos are files named by their ids in <folder>/large and <folder>/thumb, or one for both in <folder> itself.
 * Every slide is a film of its own first, in <film>.parts, half a minute's work or so each: stopped on the way, it goes
 * on from there the next time. `--slides` (from 1) and `--seconds` (at most, of each) make a shorter film, for a look.
 * It needs ffmpeg and the tests' Chromium (scripts/lib/browser.ts), and it checks what it made (film/check.ts).
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build } from "vite";
import { launchOptions } from "../lib/browser.ts";
import { checkFilm, FILM, probe } from "./film/check.ts";
import { type FilmClock, stopTheClock } from "./film/clock.ts";
import { wrappedSchema } from "./schema.ts";

/** How long the last slide, the year on one page, stays: about six seconds from when it is all there. */
const LAST = 8.5;
/**
 * The first frame is what a phone shows of a film it isn't playing: the cover as it is once drawn, for that one frame,
 * and then its drawing, from where there is something of it to see (seconds).
 */
const BLANK = 0.2;

const root = resolve(import.meta.dirname, "../..");
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    photos: { type: "string" },
    out: { type: "string" },
    slides: { type: "string" },
    seconds: { type: "string", default: "Infinity" },
  },
});
const [file] = positionals;
if (!file || !values.photos || !values.out) {
  console.error(
    "Usage: node scripts/wrapped/film.ts <document.json> --photos <folder> --out <film.mp4> [--slides 4-6] [--seconds 1]",
  );
  process.exit(1);
}
const atMost = Number(values.seconds);
const photos = resolve(values.photos);
const out = resolve(values.out);
const story = readFileSync(file);
const parsed = wrappedSchema.safeParse(JSON.parse(story.toString()));
if (!parsed.success) {
  console.error("✗ That document can't be told: node scripts/wrapped/check.ts says why.");
  process.exit(1);
}

const site = mkdtempSync(join(tmpdir(), "wrapped-film-"));
process.on("exit", () => rmSync(site, { recursive: true, force: true }));
await build({
  configFile: false,
  root,
  logLevel: "error",
  publicDir: false,
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": join(root, "src/client"), "@shared": join(root, "src/shared") } },
  build: {
    outDir: site,
    emptyOutDir: true,
    target: "esnext",
    modulePreload: { polyfill: false },
    reportCompressedSize: false,
    chunkSizeWarningLimit: 5000,
    rolldownOptions: {
      input: join(root, "src/client/wrapped/film.tsx"),
      output: { entryFileNames: "film.js", assetFileNames: "film[extname]", codeSplitting: false },
    },
  },
});

/** The files of a photo, by the size the story asks for. */
const photoFile = (size: string, id: string) => {
  for (const folder of [join(photos, size), photos]) {
    const name = existsSync(folder) && readdirSync(folder).find((one) => one.slice(0, -extname(one).length) === id);
    if (name) return join(folder, name);
  }
};
const missing = new Set<string>();
const TYPES: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
const PAGE =
  '<!doctype html><html lang="en"><meta charset="utf-8"><link rel="stylesheet" href="/film.css"><div id="film"></div><script type="module" src="/film.js"></script></html>';
const server = createServer((request, response) => {
  const { pathname } = new URL(request.url ?? "/", "http://film");
  const [, folder, size = "", id = ""] = pathname.split("/");
  const send = (body: Buffer | string, type: string) => response.writeHead(200, { "Content-Type": type }).end(body);
  if (pathname === "/") return send(PAGE, "text/html");
  if (pathname === "/document.json") return send(story, "application/json");
  const found = folder === "photos" ? photoFile(size, id) : join(site, pathname);
  if (found && existsSync(found)) return send(readFileSync(found), TYPES[extname(found)] ?? "image/webp");
  if (folder === "photos") missing.add(id);
  response.writeHead(404).end();
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;

const encode = [
  ...["-c:v", "libx264", "-preset", "slow", "-tune", "animation", "-crf", "17", "-profile:v", "high", "-level", "4.2"],
  ...["-g", "120", "-pix_fmt", "yuv420p"],
  ...["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv"],
];

/** Slices are kept for as long as what they were made of is the same. */
const parts = `${out}.parts`;
const made = createHash("sha256").update(story).update(String(atMost));
for (const name of readdirSync(site).sort()) made.update(readFileSync(join(site, name)));
for (const name of ["film.ts", "film/clock.ts", "film/check.ts"])
  made.update(readFileSync(join(import.meta.dirname, name)));
for (const id of new Set([...story.toString().matchAll(/"id":\s*"([^"]+)"/g)].map(([, id]) => id as string)))
  for (const size of ["large", "thumb"]) {
    const found = photoFile(size, id);
    if (found) made.update(id).update(readFileSync(found));
  }
const stamp = made.digest("hex");
const kept = join(parts, "made-of");
if (!existsSync(kept) || readFileSync(kept, "utf8") !== stamp) rmSync(parts, { recursive: true, force: true });
mkdirSync(parts, { recursive: true, mode: 0o700 });
writeFileSync(kept, stamp);

/** Opens the story at a slide, its clock standing. */
async function open(start: number) {
  const browser = await chromium.launch({
    ...launchOptions(),
    // Letters that are scaled as they come in keep their shape, and a photo is decoded before the frame it is in.
    args: ["--font-render-hinting=none", "--disable-checker-imaging", "--force-color-profile=srgb"],
  });
  const page = await browser.newPage({ viewport: { width: FILM.width, height: FILM.height } });
  let broken = "";
  page.on("pageerror", (error) => {
    broken ||= error.message;
  });
  await page.addInitScript(stopTheClock);
  await page.goto(`${address}?start=${start}`);
  await page.locator('.wr-page[data-state="showing"]').waitFor();
  const slides = JSON.parse((await page.locator("html").getAttribute("data-slides")) ?? "[]") as {
    id: string;
    seconds: number;
  }[];
  /** Moves on by a frame, and says which slide is on show. */
  const step = async () => {
    const slide = await page.evaluate(async (ms) => {
      const { film } = window as unknown as { film: FilmClock };
      await film.step(ms);
      return film.slide();
    }, 1000 / FILM.fps);
    if (broken) throw new Error(broken);
    return slide;
  };
  const session = await page.context().newCDPSession(page);
  const shoot = async () => {
    const { data } = await session.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true });
    return Buffer.from(data, "base64");
  };
  return { browser, slides, step, shoot };
}

const partOf = (index: number, id: string) => join(parts, `${String(index + 1).padStart(2, "0")}-${id}.mp4`);

/** One slide, from the first line of its cut to the last frame before the next one's. */
async function filmSlide(index: number) {
  // It comes out of the slide before, which plays first, unseen.
  const { browser, slides, step, shoot } = await open(Math.max(0, index - 1));
  try {
    const { id, seconds } = slides[index] as { id: string; seconds: number };
    const part = partOf(index, id);
    const began = performance.now();
    let cover: Buffer | undefined;
    if (index === 0) {
      const once = await open(0);
      for (let frame = 1; frame < seconds * FILM.fps; frame++) await once.step();
      cover = await once.shoot();
      await once.browser.close();
      for (let frame = 0; frame < BLANK * FILM.fps; frame++) await step();
    }
    while ((await step()) !== id);
    const unfinished = part.replace(/mp4$/, "part.mp4");
    const ffmpeg = spawn(
      "ffmpeg",
      [
        ...["-y", "-v", "error", "-f", "image2pipe", "-framerate", String(FILM.fps), "-c:v", "png", "-i", "-"],
        ...["-vf", "scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p"],
        ...encode,
        unfinished,
      ],
      { stdio: ["pipe", "inherit", "inherit"] },
    );
    const ended = new Promise<number | null>((done) => ffmpeg.on("close", done));
    const most = Math.min(atMost, index === slides.length - 1 ? LAST : Number.POSITIVE_INFINITY) * FILM.fps;
    let frames = 0;
    do {
      if (!ffmpeg.stdin.write(cover ?? (await shoot()))) await new Promise((done) => ffmpeg.stdin.once("drain", done));
      frames++;
      cover = undefined;
    } while (frames < most && (await step()) === id);
    ffmpeg.stdin.end();
    if ((await ended) !== 0) throw new Error("ffmpeg stopped.");
    if (missing.size) throw new Error(`No file for ${[...missing].join(", ")} in ${photos}.`);
    renameSync(unfinished, part);
    const took = ((performance.now() - began) / 1000).toFixed(0);
    console.log(`  ${index + 1} ${id}: ${(frames / FILM.fps).toFixed(1)} s, filmed in ${took}`);
  } finally {
    await browser.close();
  }
}

const first = await open(0);
const { slides } = first;
await first.browser.close();
const [from = 1, to = from] = (values.slides ?? `1-${slides.length}`).split("-").map(Number);
const all = slides.slice(from - 1, to).map(({ id }, at) => partOf(from - 1 + at, id));
if (!all.length) throw new Error(`There are ${slides.length} slides.`);
for (const [at, part] of all.entries()) if (!existsSync(part)) await filmSlide(from - 1 + at);
server.close();

const frames = all.reduce((sum, part) => sum + Number(probe(part).streams[0]?.nb_read_packets), 0);
const list = join(parts, "all.txt");
writeFileSync(list, all.map((part) => `file '${part}'\n`).join(""));
execFileSync("ffmpeg", [
  ...["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy"],
  ...["-metadata", "title=2026 Wrapped", "-movflags", "+faststart", out],
]);
const wrong = checkFilm(out, frames);
for (const line of wrong) console.error(`✗ ${line}`);
if (wrong.length) process.exit(1);
const { format } = probe(out);
console.log(`✓ ${out}: ${(frames / FILM.fps).toFixed(1)} s, ${(Number(format.size) / 1024 / 1024).toFixed(1)} MB.`);

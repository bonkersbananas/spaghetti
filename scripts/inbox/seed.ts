/**
 * `node scripts/inbox/seed.ts --port 5300` starts the seeded dev app and tops it up to ~100 production-shaped ideas
 * (what the Ideas page looks like after weeks of Share from iPhone): MakerWorld-style titles and notes, 1-4 photos each
 * (the seed's drawings, cropped and tinted into variants; never production photos), spread over six weeks in evening
 * bursts of three to five, a few without a title and a few with a note only. Nothing is in Up next. Stays up until Ctrl-C;
 * `scripts/inbox/shots.ts` takes the Ideas screens from it. Takes about four minutes.
 */
import { chromium, request } from "@playwright/test";
import { launchOptions } from "../lib/browser.ts";
import { SEED_PASSWORD, SEED_USERS } from "../lib/local-app.ts";
import { startSeededApp } from "../lib/seeded-app.ts";
import { render } from "../seed/ideas.ts";
import { seedPhotoSvg } from "../seed/stand-ins.ts";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const portArg = process.argv.indexOf("--port");
const port = portArg >= 0 ? Number(process.argv[portArg + 1]) : 5300;
const now = Date.now();

const TITLES = [
  "Spool clip, snap-on",
  "Gridfinity bin 2x1 with label",
  "Snowflake ornament, layered",
  "Candle earrings, tiny taper",
  "Star garland, 12 points",
  "Cable comb for the desk",
  "Headphone hook, under-shelf",
  "Fidget gear ring",
  "Hex planter, drip tray",
  "Pencil cup, ribbed",
  "Ornament ball, voronoi",
  "Christmas tree, spiral vase",
  "Lithophane lamp base",
  "Filament dry box hinge",
  "AMS lite spool adapter",
  "Phone stand, foldable",
  "Bag clip, twist",
  "Bookmark, cat tail",
  "Skadis hook set",
  "Coaster set, honeycomb",
  "Screw organiser tray",
  "Wall switch plate, rounded",
  "Dice tower, compact",
  "Gift tag, snowman",
  "Cookie cutter, gingerbread",
  "Nozzle storage rack",
  "Bambu scraper handle",
  "Plant label stakes",
  "Pumpkin lantern, twist",
  "Heart keychain, flexi",
  "Tealight holder, geometric",
  "Cord winder, pocket",
  "Flexi dragon, articulated",
  "Soap dish, draining",
  "Desk lamp shade, spiral",
  "Wine bottle stopper, bee",
  "Card holder, wallet-size",
  "Mini toolbox, print-in-place",
  "Door stop wedge",
  "Napkin ring, wave",
  "Garden gnome, hat swap",
  "Tape dispenser, weighted",
  "Drawer divider, adjustable",
  "Stackable bowl, nested",
  "Jar lid opener",
  "Pen holder for the iPad",
  "Magnet board tiles",
  "Reindeer ornament, flat",
  "Bell ornament, two-colour",
  "Snow globe base",
  "Spice rack label clips",
  "Ear saver, mask strap",
  "Calendar flip, perpetual",
  "Mushroom lamp",
  "Pegboard bin, tilted",
  "Keycap, spaghetti",
  "Moon lamp stand",
  "Egg cup, chicken",
  "Cable chain, 10 mm",
  "Candy cane hook",
  "Angel ornament, thin",
  "Paper clip dispenser",
  "Bike light mount",
  "Tree topper star",
  "Wall planter, hexagon",
  "Washer sorting tray",
  "Rubber duck, low poly",
  "Bath boat, tugs",
  "Robot desk buddy",
  "Cupcake stand, 3 tier",
  "Business card box",
  "Hook for the broom",
  "Whistle, mini",
  "Tool wall, 1/4 drive",
  "Owl bookend",
  "Corner shelf bracket",
  "Wreath, interlocking",
  "Gift box, hinged",
  "Marble run, tower",
  "Chess pawn set",
  "Camera lens cap, 58 mm",
  "Hair clip, claw",
  "Soap pump lid",
  "Sticker holder, rolls",
  "Ring box, fold flat",
  "Name plate, stacked",
];

const NOTES = [
  "Prints in one piece, no supports. Looks sturdy at 0.2 mm.",
  "Four colours with the AMS. Gradient top, plain base.",
  "Tiny enough for a quick print. Good first one for the new PETG.",
  "Print-in-place hinge, needs 0.4 mm clearance. Reviews say it works first try.",
  "Seasonal: could be gifts for the family. About 40 minutes each.",
  "Great reviews, over 3k prints. Remix of a classic with a better latch.",
  "Needs a brim on the X2D. Skip supports, orient on its back.",
  "Pretty in silk PLA. Maybe test with the leftover gold first.",
  "Sized for the Skadis board in the hall. Uses 12 g.",
  "Says no supports but the overhang looks bold. Check the preview before slicing.",
  "Sam liked this one. Try in white with a warm light behind.",
  "Multi-part, snaps together. Total maybe two hours.",
];

const SOURCES: Array<[string, string]> = [
  ["https://makerworld.com/en/models/", "MakerWorld"],
  ["https://makerworld.com/en/models/", "MakerWorld"],
  ["https://makerworld.com/en/models/", "MakerWorld"],
  ["https://www.printables.com/model/", "Printables"],
];

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

// A small seeded random, so every run draws the same ideas.
let state = 7;
const rand = () => {
  state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
  return state / 4_294_967_296;
};
const pick = <T>(list: T[]): T => list[Math.floor(rand() * list.length)] as T;

const DRAWINGS = [
  "ams-hook.svg",
  "cable-clips.svg",
  "drawer-organizer.svg",
  "gear-set.svg",
  "headphone-stand.svg",
  "lithophane-lamp.svg",
  "phone-stand.svg",
  "planter-self-watering.svg",
  "spool-holder.svg",
  "spool-label.svg",
  "tugboat.svg",
];
const FILTERS = [
  "none",
  "hue-rotate(40deg) saturate(1.2)",
  "hue-rotate(160deg)",
  "hue-rotate(250deg) saturate(1.3)",
  "sepia(0.5) saturate(1.4)",
  "hue-rotate(320deg) brightness(1.05)",
  "grayscale(0.4) brightness(1.05)",
];
const CROPS: Array<[number, number, number, number] | undefined> = [
  undefined,
  [100, 60, 900, 675],
  [250, 150, 800, 600],
  [0, 100, 800, 600],
  [300, 0, 900, 675],
];

interface Plan {
  title?: string;
  note: string;
  photos: number;
  by: "alex" | "sam";
  at: number;
}

// When ideas came in: evenings in bursts of five (shared from the phone), a few from the app in the day.
const plans: Plan[] = [];
const burstDays = [1, 2, 3, 5, 6, 8, 9, 12, 13, 16, 19, 23, 26, 30, 34, 37, 40];
let n = 0;
const next = () => TITLES[n++ % TITLES.length] as string;
const note = (title: string, withLink: boolean, shared: boolean) => {
  const [base, site] = pick(SOURCES);
  const link = withLink
    ? `${base}${100_000 + Math.floor(rand() * 900_000)}-${slug(title)}${site === "Printables" ? "" : ""}`
    : "";
  const words = shared || rand() < 0.5 ? pick(NOTES) : "";
  return [words, link].filter(Boolean).join("\n\n");
};
for (const day of burstDays) {
  const size = day < 15 ? 3 + Math.floor(rand() * 3) : 2 + Math.floor(rand() * 3);
  for (let i = 0; i < size; i++) {
    const title = next();
    const roll = rand();
    plans.push({
      title: roll < 0.08 ? undefined : title,
      note: roll < 0.08 ? note(title, true, true) : note(title, true, true),
      photos: roll < 0.05 ? 0 : 3 + Math.floor(rand() * 2),
      by: rand() < 0.6 ? "alex" : "sam",
      at: now - day * DAY + (20 - 24) * HOUR + i * 9 * 60_000 + Math.floor(rand() * 5 * 60_000),
    });
  }
}
// From the app, in the daytime: a title, a short own note, some with no photos.
for (let i = 0; i < 24; i++) {
  const title = next();
  const roll = rand();
  plans.push({
    title: roll < 0.15 ? undefined : title,
    note: roll < 0.3 ? `${title}? For the shelf in the hall.` : roll < 0.5 ? note(title, true, false) : "",
    photos: roll < 0.2 ? 0 : 1 + Math.floor(rand() * 3),
    by: rand() < 0.5 ? "alex" : "sam",
    at: now - Math.floor(rand() * 42 * DAY) - 3 * HOUR,
  });
}
plans.sort((a, b) => a.at - b.at);

const app = await startSeededApp({ port, now, log: (message) => console.log(`  ${message}`) });
const browser = await chromium.launch(launchOptions());
const people = Object.fromEntries(
  await Promise.all(
    SEED_USERS.map(async (user) => {
      const context = await request.newContext({ baseURL: app.url });
      await context.post("/api/session", {
        data: { username: user.username, password: SEED_PASSWORD },
        headers: { Origin: app.url },
      });
      return [user.username, context] as const;
    }),
  ),
);
const origin = app.url;
const rendered = new Map<string, { large: Buffer; thumb: Buffer; width: number; height: number }>();
const variantKeys: string[] = [];
async function photoFor(file: string, crop: number, filter: number) {
  const key = `${file}|${crop}|${filter}`;
  let found = rendered.get(key);
  if (!found) {
    const svg = seedPhotoSvg(file);
    const variant = { crop: CROPS[crop], filter: FILTERS[filter] };
    const large = await render(browser, svg, 900, variant);
    const thumb = await render(browser, svg, 500, variant);
    found = { large: large.jpeg, thumb: thumb.jpeg, width: large.width, height: large.height };
    rendered.set(key, found);
    variantKeys.push(key);
  }
  return found;
}

let made = 0;
for (const plan of plans) {
  const who = people[plan.by];
  if (!who) throw new Error("no person");
  const id = crypto.randomUUID();
  const created = await who.post("/api/items", {
    headers: { Origin: origin },
    data: { id, title: plan.title ?? null, note: plan.note, createdAt: plan.at },
  });
  if (!created.ok()) throw new Error(`idea failed: ${created.status()}`);
  const drawing = pick(DRAWINGS);
  for (let p = 0; p < plan.photos; p++) {
    const images = await photoFor(drawing, (p + made) % CROPS.length, Math.floor(rand() * FILTERS.length));
    const response = await who.put(`/api/items/${id}/photos/${crypto.randomUUID()}`, {
      headers: { Origin: origin },
      multipart: {
        width: String(images.width),
        height: String(images.height),
        color: "#8a7766",
        position: String(p),
        large: { name: "large.jpg", mimeType: "image/jpeg", buffer: images.large },
        thumb: { name: "thumb.jpg", mimeType: "image/jpeg", buffer: images.thumb },
      },
    });
    if (!response.ok()) throw new Error(`photo failed: ${response.status()}`);
  }
  made++;
}
// Nobody uses Up next in production.
const list = await people.alex?.get("/api/items");
const body = (await list?.json()) as
  | { items?: Array<{ id: string; upNext?: boolean }> }
  | Array<{ id: string; upNext?: boolean }>;
const items = Array.isArray(body) ? body : (body.items ?? []);
for (const item of items.filter((i) => i.upNext)) {
  await people.alex?.patch(`/api/items/${item.id}`, { headers: { Origin: origin }, data: { upNext: false } });
}
await browser.close();
console.log(`\n✓ ${made} more ideas (${items.length} in all). ${app.url}  alex / ${SEED_PASSWORD}`);
const stop = () => {
  app.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
setInterval(() => {}, 1 << 30);

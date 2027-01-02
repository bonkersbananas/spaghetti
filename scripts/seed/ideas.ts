/**
 * A dozen convincing ideas for screenshots, most with photos. The photos
 * are hand-drawn SVG stand-ins (scripts/seed/photos, drawn for this repo),
 * rendered to JPEG in the browser and uploaded through the real API, so the
 * screenshots exercise the same path a phone does.
 */
import type { APIRequestContext, Browser } from "@playwright/test";
import { TUGBOAT_FILE_NAME, tugboatFile } from "../../e2e/fixtures/gcode-tugboat.ts";
import { readThreeMf, settingsFromFile } from "../../src/shared/threemf/index.ts";
import { seedPhotoSvg } from "./stand-ins.ts";

interface SeedIdea {
  id: string;
  by: "alex" | "sam";
  /** How long ago it was captured. */
  ago: number;
  title?: string;
  note?: string;
  photos: Array<{ file: string; color: string }>;
  /** Its place in the Up next queue (1 is first). */
  upNext?: number;
  /** Who it is for. */
  forWhom?: string;
  /** Keeps the tugboat's sliced file (e2e/fixtures/gcode-tugboat.ts) with the idea. */
  tugboatFile?: boolean;
  /** Its tags (decision 0100). */
  tags?: string[];
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Stable ids, so screenshots can open a particular idea. */
export const SEED_IDS = {
  deskTidy: "5eed0000-0000-4000-8000-000000000006",
  tugboat: "5eed0000-0000-4000-8000-000000000002",
  headphoneStand: "5eed0000-0000-4000-8000-000000000004",
  planter: "5eed0000-0000-4000-8000-000000000005",
  desiccantHook: "5eed0000-0000-4000-8000-000000000008",
  lithophane: "5eed0000-0000-4000-8000-000000000009",
  spoolHolder: "5eed0000-0000-4000-8000-000000000010",
  cableChain: "5eed0000-0000-4000-8000-000000000012",
  bigTugboat: "5eed0000-0000-4000-8000-000000000030",
  /** Untitled link ideas: named by their pages' titles (the second one long). */
  gridfinity: "5eed0000-0000-4000-8000-000000000016",
  /** A photo and no words: "Untitled idea". */
  gearSet: "5eed0000-0000-4000-8000-000000000007",
  amsRoller: "5eed0000-0000-4000-8000-000000000017",
  /** A short note and nothing else: named by its first line. */
  helmetHook: "5eed0000-0000-4000-8000-000000000015",
  /** Suggested tags (decision 0101): Claude's from its photo, and its words'. */
  lanyardClip: "5eed0000-0000-4000-8000-000000000018",
  /** The last of the 40C3 burst, untagged: its page offers 40C3 from the burst. */
  burstLast: "5eed0000-0000-4000-8000-0000000040c5",
};

export const SEED_IDEAS: SeedIdea[] = [
  {
    id: SEED_IDS.bigTugboat,
    by: "alex",
    ago: 3 * HOUR,
    title: "Tugboat for the big tub",
    note: "Sliced for the X2D already: 0.16 mm, brim on. Try it at 130% once the small one floats right.",
    photos: [{ file: "tugboat.svg", color: "#867362" }],
    tugboatFile: true,
  },
  {
    id: "5eed0000-0000-4000-8000-000000000001",
    by: "sam",
    ago: 25 * MIN,
    note: "Found this on the bed this morning. Retry the cable chain with a brim and a slower first layer.",
    photos: [{ file: "spaghetti-fail.svg", color: "#777065" }],
  },
  {
    id: SEED_IDS.tugboat,
    by: "alex",
    ago: 3 * DAY + 2 * HOUR,
    title: "Bath tugboat for Mila",
    tags: ["Gifts"],
    note: "Chunky enough for small hands. Print the hull in two halves so it floats upright?\n\nhttps://www.printables.com/model/512340-bath-tugboat",
    photos: [{ file: "tugboat.svg", color: "#867362" }],
  },
  {
    id: "5eed0000-0000-4000-8000-000000000003",
    by: "alex",
    ago: 5 * HOUR,
    note: "Replacement knob for the oven, 6 mm D-shaft. Measure the old one before it breaks completely.",
    tags: ["Kitchen"],
    upNext: 2,
    forWhom: "the kitchen",
    photos: [],
  },
  {
    id: SEED_IDS.headphoneStand,
    by: "sam",
    ago: 6 * DAY + 3 * HOUR,
    title: "Headphone stand",
    tags: ["Desk"],
    note: "Charcoal matte PLA. Needs a heavier base, or rubber feet.",
    photos: [{ file: "headphone-stand.svg", color: "#98846c" }],
  },
  {
    id: SEED_IDS.planter,
    by: "alex",
    ago: 11 * DAY + 6 * HOUR,
    title: "Self-watering planter",
    forWhom: "Noor",
    note: "Terracotta PLA with a water window. Seal the reservoir with two extra walls.",
    photos: [{ file: "planter-self-watering.svg", color: "#c7c0af" }],
  },
  {
    id: SEED_IDS.deskTidy,
    by: "sam",
    ago: 2 * DAY + 2 * HOUR,
    title: "Desk tidy-up",
    tags: ["Desk"],
    upNext: 1,
    note: "Clips for the desk edge, a bin for the drawer of screws, and a phone stand in that blue PETG.\n\nThe bin's grid is from https://makerworld.com/en/models/487213-drawer-bins, scaled to 42 mm.",
    photos: [
      { file: "cable-clips.svg", color: "#a5967e" },
      { file: "drawer-organizer.svg", color: "#c1b198" },
      { file: "phone-stand.svg", color: "#aca69f" },
    ],
  },
  {
    id: SEED_IDS.gearSet,
    by: "alex",
    ago: 3 * DAY,
    tags: ["Gifts"],
    photos: [{ file: "gear-set.svg", color: "#5f7058" }],
  },
  {
    id: SEED_IDS.desiccantHook,
    by: "sam",
    ago: 4 * DAY,
    title: "Hook for the desiccant bag",
    forWhom: "Mila & Sam",
    note: "The bag keeps sliding off the stock hook beside the AMS.",
    photos: [{ file: "ams-hook.svg", color: "#c3ab8e" }],
  },
  {
    id: SEED_IDS.lithophane,
    by: "alex",
    ago: 5 * DAY,
    title: "Lithophane lamp",
    tags: ["Gifts"],
    note: "Photo from the Dolomites trip. 0.12 mm layers in white PLA, warm LED strip inside.",
    photos: [{ file: "lithophane-lamp.svg", color: "#584230" }],
  },
  {
    id: SEED_IDS.spoolHolder,
    by: "sam",
    ago: 7 * DAY,
    note: "Roller spool holder for the shelf above the printer, so the AMS isn't the only home for spools.",
    forWhom: "Jo",
    tags: ["Upgrades for the printer corners"],
    photos: [{ file: "spool-holder.svg", color: "#a5a28f" }],
  },
  {
    id: "5eed0000-0000-4000-8000-000000000011",
    by: "alex",
    ago: 9 * DAY,
    title: "Calibration cube, but useful",
    forWhom: "Robin",
    tags: ["Fidget"],
    note: "A small cube with a hole for a 608 bearing: checks tolerances and ends up a fidget toy.\nhttps://files.example.org/bearing-cube.stl",
    photos: [],
  },
  {
    id: SEED_IDS.cableChain,
    by: "sam",
    ago: 12 * DAY,
    title: "Cable chain",
    forWhom: "Grandma and Grandpa Lindqvist",
    note: "For the back of the X2D. Check the clearance to the wall first.",
    photos: [],
  },
  {
    // Pasted from MakerWorld and never named: it goes by its page's title (seed/index.ts keeps the page's preview).
    id: SEED_IDS.gridfinity,
    by: "sam",
    ago: 2 * DAY + 5 * HOUR,
    note: "https://makerworld.com/en/models/1234567-gridfinity-baseplate",
    tags: ["Workshop"],
    photos: [],
  },
  {
    // A page whose title runs long: it wraps, on cards and in search, rather than being cut mid-word.
    id: SEED_IDS.amsRoller,
    by: "alex",
    ago: 8 * DAY,
    note: "https://www.printables.com/model/734512-ams-roller-spool-holder",
    forWhom: "the neighbours",
    tags: ["Upgrades for the printer corners"],
    photos: [],
  },
  {
    // A short note, the way most get jotted next to the printer.
    id: SEED_IDS.helmetHook,
    by: "alex",
    ago: 3 * HOUR,
    note: "Hook for the bike helmet",
    tags: ["Bike"],
    photos: [],
  },
  {
    id: "5eed0000-0000-4000-8000-000000000013",
    by: "sam",
    ago: 47 * DAY,
    note: "Bag clips for the coffee, with a little spoon holder on the side.",
    tags: ["Kitchen"],
    forWhom: "Alex",
    photos: [],
  },
  {
    // A photo of a lanyard and words that name a tag in use: Claude offers 40C3 from the photo, its words offer Desk
    // (decision 0101).
    id: SEED_IDS.lanyardClip,
    by: "alex",
    ago: 2 * DAY + 4 * HOUR,
    title: "Lanyard clip that doesn't spin",
    note: "Swivel clip for the congress lanyard. One for the desk too, for the keys.",
    photos: [{ file: "cable-clips.svg", color: "#a5967e" }],
  },
  // A burst from an event (40C3, decision 0100): one evening at the congress, every idea tagged.
  ...[
    "Badge holder that clips to the 40C3 lanyard",
    "Diffuser for the blinking badge LEDs",
    "Cable comb for the assembly's long table",
    "Pocket stand for a soldering iron, folds flat",
    "Tiny rocket for the fairy dust, as a keychain",
    "Hex nut organiser for the hardware hacking area",
  ].map(
    (note, index): SeedIdea => ({
      id: `5eed0000-0000-4000-8000-0000000040c${index}`,
      by: "sam",
      ago: 8 * DAY + 3 * HOUR - index * 25 * MIN,
      note,
      // The last of the evening was never tagged: its page offers 40C3, from the burst (decision 0101).
      ...(index < 5 ? { tags: ["40C3"] } : {}),
      photos: index === 2 ? [{ file: "cable-clips.svg", color: "#a5967e" }] : [],
    }),
  ),
  {
    id: "5eed0000-0000-4000-8000-000000000014",
    by: "alex",
    ago: 71 * DAY,
    title: "Wall mount for the router",
    forWhom: "Mila",
    tags: ["Workshop"],
    note: "Keyhole slots, 160 mm apart. Leave room for the cables underneath.",
    photos: [],
  },
];

/** A different shot of the same drawing: a crop of its viewBox, and a CSS filter for light. */
export interface PhotoVariant {
  /** x, y, width, height in the drawing's viewBox units. */
  crop?: [number, number, number, number];
  filter?: string;
}

/** Renders an SVG stand-in at a given long edge as JPEG. */
export async function render(
  browser: Browser,
  source: string,
  longEdge: number,
  variant: PhotoVariant = {},
): Promise<{ jpeg: Buffer; width: number; height: number }> {
  const svg = variant.crop ? source.replace(/viewBox="[^"]+"/, `viewBox="${variant.crop.join(" ")}"`) : source;
  const [, , vbWidth = 1200, vbHeight = 900] = (svg.match(/viewBox="([^"]+)"/)?.[1] ?? "0 0 1200 900")
    .split(/\s+/)
    .map(Number);
  const scale = longEdge / Math.max(vbWidth, vbHeight);
  const width = Math.round(vbWidth * scale);
  const height = Math.round(vbHeight * scale);
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(
    `<style>html,body{margin:0;overflow:hidden}svg{display:block;width:${width}px;height:${height}px;filter:${variant.filter ?? "none"}}</style>${svg}`,
  );
  const jpeg = await page.screenshot({ type: "jpeg", quality: 82 });
  await page.close();
  return { jpeg, width, height };
}

/** Creates the seed ideas through the API, as whoever captured each one. */
export async function seedIdeas(
  browser: Browser,
  requests: Record<"alex" | "sam", APIRequestContext>,
  origin: string,
  now: number,
) {
  const rendered = new Map<string, { large: Buffer; thumb: Buffer; width: number; height: number }>();
  // Oldest first, as they would have been captured.
  for (const idea of [...SEED_IDEAS].reverse()) {
    const request = requests[idea.by];
    const created = await request.post("/api/items", {
      headers: { Origin: origin },
      data: {
        id: idea.id,
        title: idea.title ?? null,
        note: idea.note ?? "",
        createdAt: now - idea.ago,
        ...(idea.tags ? { tags: idea.tags } : {}),
      },
    });
    if (!created.ok()) throw new Error(`Seeding ${idea.id} failed: ${created.status()}`);
    if (idea.forWhom) {
      await request.patch(`/api/items/${idea.id}`, { headers: { Origin: origin }, data: { forWhom: idea.forWhom } });
    }
    if (idea.tugboatFile) {
      const bytes = tugboatFile();
      const read = readThreeMf(bytes);
      const thumb = read.plates[0]?.thumbnail?.bytes;
      const kept = await request.put(`/api/items/${idea.id}/files/${crypto.randomUUID()}`, {
        headers: { Origin: origin },
        multipart: {
          name: TUGBOAT_FILE_NAME,
          size: String(bytes.length),
          plate: "1",
          plateCount: String(read.plates.length),
          slicer: "BambuStudio 02.01.00.00",
          prefill: JSON.stringify(settingsFromFile(read, 1)),
          objects: JSON.stringify((read.plates[0]?.objects ?? []).map((object) => object.name)),
          file: { name: TUGBOAT_FILE_NAME, mimeType: "application/octet-stream", buffer: Buffer.from(bytes) },
          ...(thumb ? { thumb: { name: "plate_1.png", mimeType: "image/png", buffer: Buffer.from(thumb) } } : {}),
        },
      });
      if (!kept.ok()) throw new Error(`Keeping the slicer file with ${idea.id} failed: ${kept.status()}`);
    }
    for (const [position, photo] of idea.photos.entries()) {
      let images = rendered.get(photo.file);
      if (!images) {
        const svg = seedPhotoSvg(photo.file);
        const large = await render(browser, svg, 1600);
        const thumb = await render(browser, svg, 600);
        images = { large: large.jpeg, thumb: thumb.jpeg, width: large.width, height: large.height };
        rendered.set(photo.file, images);
      }
      const photoId = crypto.randomUUID();
      const uploaded = await request.put(`/api/items/${idea.id}/photos/${photoId}`, {
        headers: { Origin: origin },
        multipart: {
          width: String(images.width),
          height: String(images.height),
          color: photo.color,
          position: String(position),
          large: { name: "large.jpg", mimeType: "image/jpeg", buffer: images.large },
          thumb: { name: "thumb.jpg", mimeType: "image/jpeg", buffer: images.thumb },
        },
      });
      if (!uploaded.ok())
        throw new Error(`Uploading ${photo.file} failed: ${uploaded.status()} ${await uploaded.text()}`);
    }
  }
  // The Up next queue, marked in its order.
  for (const idea of SEED_IDEAS.filter((i) => i.upNext).sort((a, b) => (a.upNext ?? 0) - (b.upNext ?? 0))) {
    await requests[idea.by].patch(`/api/items/${idea.id}`, { headers: { Origin: origin }, data: { upNext: true } });
  }
}

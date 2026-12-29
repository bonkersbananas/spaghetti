/**
 * A build that holds many identical reprints (decision 0107): an idea with a cover and four more photos, one print of
 * it on Monday, then the same file six more times on the seed's "now" day. Every print is the printer's own, worked,
 * says nothing and has one dim frame from the printer's camera. With `asking`, the third print still asks which build
 * it is and the last one is printing now; with `waiting`, that many of the last are off the bed and unanswered. Not part of the seed itself (it would bury every other screen's data under
 * seven prints of one thing): the shots named `reprints-…` add it and take it out again.
 */
import type { APIRequestContext, Browser } from "@playwright/test";
import type { AttemptSettings } from "../../src/shared/attempts.ts";
import { executeSql } from "../lib/wrangler.ts";
import { SEED_PRINTER_AGENT } from "./builds.ts";
import { type PhotoVariant, render } from "./ideas.ts";
import { seedPhotoSvg } from "./stand-ins.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** What the printer calls the print, and what the idea it belongs to is called. */
export const REPRINTS = { title: "Party headband", file: "party-headband-v2" };

type Rendered = Awaited<ReturnType<typeof render>>;
const drawn = new Map<string, { large: Rendered; thumb: Rendered }>();

async function draw(browser: Browser, key: string, file: string, longEdge: number, variant: PhotoVariant) {
  const kept = drawn.get(key);
  if (kept) return kept;
  const svg = seedPhotoSvg(file);
  const made = {
    large: await render(browser, svg, longEdge, variant),
    thumb: await render(browser, svg, 600, variant),
  };
  drawn.set(key, made);
  return made;
}

const settings: AttemptSettings = {
  filaments: [
    { type: "PLA", brand: "Bambu", colorHex: "#f2c230", colorName: "Sunflower yellow", amsSlot: "A2", grams: 18 },
  ],
  bedType: "Textured PEI Plate",
  nozzleDiameter: 0.4,
  layerHeight: 0.2,
  infillDensity: 15,
  estimatedMinutes: 52,
  weightGrams: 18,
};

/** Makes the build and returns its id. */
export async function seedReprints({
  browser,
  request,
  origin,
  stateDir,
  now,
  asking = false,
  waiting = 0,
}: {
  browser: Browser;
  request: APIRequestContext;
  origin: string;
  stateDir: string;
  now: number;
  asking?: boolean;
  waiting?: number;
}): Promise<string> {
  const headers = { Origin: origin };
  const id = crypto.randomUUID();
  const sql: string[] = [];
  const ok = (response: { ok(): boolean; status(): number }, what: string) => {
    if (!response.ok()) throw new Error(`Seeding the reprints: ${what} failed: ${response.status()}`);
  };
  const captured = now - 5 * DAY;
  ok(
    await request.post("/api/items", {
      headers,
      data: { id, title: REPRINTS.title, note: "One for everybody at the party.", createdAt: captured },
    }),
    "the idea",
  );
  const addPhoto = async (
    picture: { large: Rendered; thumb: Rendered },
    color: string,
    at: number,
    place: Record<string, string>,
  ) => {
    const photo = crypto.randomUUID();
    ok(
      await request.put(`/api/items/${id}/photos/${photo}`, {
        headers,
        multipart: {
          width: String(picture.large.width),
          height: String(picture.large.height),
          color,
          ...place,
          large: { name: "large.jpg", mimeType: "image/jpeg", buffer: picture.large.jpeg },
          thumb: { name: "thumb.jpg", mimeType: "image/jpeg", buffer: picture.thumb.jpeg },
        },
      }),
      "a photo",
    );
    sql.push(`UPDATE photos SET created_at = ${at}, from_printer = ${place.attemptId ? 1 : 0} WHERE id = '${photo}';`);
  };
  // The idea's own pictures: bright, and each another look at the thing.
  const looks: PhotoVariant[] = [
    {},
    { crop: [250, 100, 700, 525] },
    { crop: [100, 200, 800, 600], filter: "brightness(1.08)" },
    { crop: [350, 250, 500, 375], filter: "saturate(1.15)" },
    { crop: [300, 50, 525, 700] },
  ];
  for (const [position, look] of looks.entries()) {
    const picture = await draw(browser, `own-${position}`, "headphone-stand.svg", 1600, look);
    await addPhoto(picture, "#c9b79c", captured, { position: String(position) });
  }
  ok(await request.patch(`/api/items/${id}`, { headers, data: { stage: "building" } }), "starting the build");

  const today = now - 6 * HOUR - 20 * MIN;
  const prints = [now - 2 * DAY - 3 * HOUR, ...Array.from({ length: 6 }, (_, index) => today + index * 64 * MIN)];
  for (const [index, printedAt] of prints.entries()) {
    const attempt = crypto.randomUUID();
    const printing = asking && index === prints.length - 1;
    const unanswered = index >= prints.length - waiting;
    ok(
      await request.post(`/api/items/${id}/attempts`, {
        headers,
        data: {
          id: attempt,
          outcome: printing || unanswered ? null : "success",
          printedAt,
          settings: printing ? settings : { ...settings, actualMinutes: 51 + (index % 3) },
        },
      }),
      "a print",
    );
    const ended = printedAt + 53 * MIN;
    if (!printing) {
      // The printer's camera: 1920 × 1080, dim, nearly the same frame every time.
      const frame = await draw(browser, `frame-${index}`, "headphone-stand.svg", 1920, {
        crop: [10 + index * 6, 190, 832, 468],
        filter: "brightness(0.42) saturate(0.55)",
      });
      await addPhoto(frame, "#4b453c", ended, { attemptId: attempt });
    }
    const asks = asking && index === 2;
    const reasons = asks
      ? []
      : index === 0
        ? [{ kind: "words" }, { kind: "fresh" }]
        : asking && index > 2
          ? // These joined the print that asks, and go where it goes.
            [{ kind: "printed", name: REPRINTS.file, attempt: 3, exact: true, own: true }]
          : [{ kind: "printed", name: REPRINTS.file, attempt: 1, exact: true }];
    sql.push(
      `UPDATE attempts SET created_at = ${printedAt}, finished_at = ${printing || unanswered ? "NULL" : ended}, ended_at = ${unanswered ? ended : "NULL"}, created_via = '${SEED_PRINTER_AGENT}', started_by = NULL WHERE id = '${attempt}';`,
      `INSERT INTO print_jobs (attempt_id, name, gcode_file, plate, estimate_minutes, placed, reasons, item_id, own_item_id, asking, created_at) VALUES ('${attempt}', '${REPRINTS.file}', 'Metadata/plate_1.gcode', 1, 52, '${asks ? "new" : "matched"}', '${JSON.stringify(reasons)}', '${id}', ${asks ? "NULL" : `'${crypto.randomUUID()}'`}, ${asks ? 1 : 0}, ${printedAt});`,
    );
  }
  sql.push(`UPDATE items SET started_at = ${now - 2 * DAY - 4 * HOUR} WHERE id = '${id}';`);
  executeSql(sql.join("\n"), { persistTo: stateDir });
  return id;
}

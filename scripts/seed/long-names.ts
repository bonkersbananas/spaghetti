/**
 * The seed with names as long as the real ones (`--long` on pnpm dev:seed and pnpm screenshots; pnpm design:measure
 * --cut always). The usual seed's names are short and tidy; a real notebook's are not: 41 of 138 ideas have a title
 * over 40 characters (79 at most), and the builds the printer makes are called after the job, sizes and all.
 *
 * Every name keeps its usual start (a file's its usual end), so the shots of scripts/screenshot-routes.ts find what
 * they look for: "Bath tugboat for Mila" becomes "Bath tugboat for Mila, floats upright, …". All of them are made up.
 */
import type { APIRequestContext } from "@playwright/test";
import { executeSql } from "../lib/wrangler.ts";
import { SEED_PRINTER_AGENT } from "./builds.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** One long word, as a German name for a part is. */
export const LONG_WORD = "Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft";
const LONG_LINK =
  "https://www.printables.com/model/1234567-quick-release-poop-bucket-for-p2s-x2d-h2s-h2d-and-more/files?lang=en&utm_source=share-sheet";

/** What follows a usual title. */
const TITLES: Record<string, string> = {
  "Bath tugboat for Mila": ", floats upright, hull in two halves with a brim (110%)",
  "Headphone stand": " with a weighted base for over-ear headphones (T1) R10",
  "Self-watering planter": " with Wasserstandsanzeigerhalterung, 140 mm",
  "Desk tidy-up": ": clips, bins and a phone stand for the long desk",
  "Hook for the desiccant bag": " beside the AMS 2 Pro (P2S / X2D / H2D) v3",
  "Lithophane lamp": " from the Dolomites trip, 0.12 mm, curved 120° shade",
  "Towel hook": " Large 110% (Badezimmertürhandtuchhalterung)",
  "Drawer divider": " 40x70x15 mm R10 1R2C for the cutlery tray",
  "Star ornament": " (T1) three colors, 60 mm, with a loop for the ribbon",
  "Lid clip": " for the 1.5 l flour tub, spring-loaded, print in place",
  "Phone stand in blue PETG": ", 65° for video calls, cable slot left",
  "Paddle steamer": " with a turning wheel, four parts (Schaufelraddampfer)",
  "Cable chain": " for the back of the X2D, 12 links, snap-together",
};
/** What any other title gets, in turn. */
const TAILS = [
  " (T1) 40x70x15 mm R10 1R2C",
  " Large 110%, no supports needed",
  " with Kabelkanalabdeckungshalterung",
  " for Bambu Lab P1S / P2S / X1C / X2D",
];

/** Three builds of the printer's whose names only differ at the end. */
const LOOKALIKES = ["R10 1R2C", "R10 2R2C", "R10 1R3C"].map((end, index) => ({
  id: `5eed0000-0000-4000-8000-0000000070${index}1`,
  attemptId: `5eed0000-0000-4000-8000-0000000070${index}2`,
  title: `Pocket Slide Box (T1) 40x70x15 mm ${end}`,
  ago: (index + 2) * DAY + 3 * HOUR,
}));

const quote = (text: string) => `'${text.replaceAll("'", "''")}'`;

export async function lengthenNames(alex: APIRequestContext, origin: string, stateDir: string, now: number) {
  const headers = { Origin: origin };
  const send = async (method: "post" | "patch", url: string, data: unknown) => {
    const response = await alex[method](url, { headers, data });
    if (!response.ok()) throw new Error(`${method} ${url} failed: ${response.status()} ${await response.text()}`);
  };
  const sql: string[] = [];

  for (const { id, attemptId, title, ago } of LOOKALIKES) {
    await send("post", "/api/items", { id, title, note: "", stage: "building", createdAt: now - ago });
    await send("post", `/api/items/${id}/attempts`, {
      id: attemptId,
      outcome: "success",
      printedAt: now - ago,
      settings: {
        filaments: [{ type: "PLA", brand: "Bambu", colorHex: "#f4f1ea", colorName: "Jade white", grams: 41 }],
        layerHeight: 0.2,
        estimatedMinutes: 95,
        weightGrams: 41,
      },
    });
    await send("patch", `/api/items/${id}`, { stage: "done" });
    sql.push(
      `UPDATE attempts SET created_at = ${now - ago}, finished_at = ${now - ago + 2 * HOUR}, created_via = ${quote(SEED_PRINTER_AGENT)}, started_by = NULL WHERE id = ${quote(attemptId)};`,
      `UPDATE items SET created_via = ${quote(SEED_PRINTER_AGENT)}, started_at = ${now - ago}, finished_at = ${now - ago + 2 * HOUR} WHERE id = ${quote(id)};`,
    );
  }
  // An idea that is one long word, one that is a bare link, and one that is a word in a sentence.
  for (const [index, note] of [LONG_WORD, LONG_LINK, `${LONG_WORD}, but as a keychain`].entries())
    await send("post", "/api/items", {
      id: `5eed0000-0000-4000-8000-00000000710${index}`,
      note,
      createdAt: now - (index + 1) * HOUR,
    });

  // Titles. A trigger does the same for what a shot makes for itself.
  const tail = `(CASE length(title) % ${TAILS.length} ${TAILS.map((words, n) => `WHEN ${n} THEN ${quote(words)}`).join(" ")} END)`;
  for (const [title, end] of Object.entries(TITLES))
    sql.push(`UPDATE items SET title = ${quote(title + end)} WHERE title = ${quote(title)};`);
  sql.push(
    `UPDATE items SET title = title || ${tail} WHERE title IS NOT NULL AND length(title) <= 40;`,
    `CREATE TRIGGER long_titles AFTER INSERT ON items WHEN NEW.title IS NOT NULL AND length(NEW.title) <= 40 BEGIN UPDATE items SET title = title || ${tail} WHERE id = NEW.id; END;`,
    `UPDATE twists SET name = name || ' for the shallow Werkzeugschubladeneinsatz', designer = designer || ' für Modellbau und Gestaltung';`,
    `UPDATE recipes SET name = name || ' (Außenwandgeschwindigkeit 60 mm/s)';`,
    `UPDATE parts SET name = name || ' (Schaufelradgehäuse, left and right)';`,
    `UPDATE link_previews SET title = title || ' for P1S, P2S, X1C and X2D, with Kabelkanalabdeckungshalterung' WHERE title IS NOT NULL;`,
    `UPDATE shopping_items SET name = name || ', Ersatzteilaufbewahrungsset, 1 000 pcs' WHERE length(name) BETWEEN 1 AND 40;`,
    `UPDATE upkeep_tasks SET name = name || ' and the Abstreifersilikonkappe behind it' WHERE id IN ('plate', 'nozzle', 'rods');`,
    // Tags are at most 32 characters (MAX_TAG_LENGTH).
    `UPDATE item_tags SET label = 'Gifts for everyone we promised 1', key = 'gifts for everyone we promised 1' WHERE key = 'gifts';`,
    `UPDATE item_tags SET label = 'Workshop Werkzeugwandhalterungen', key = 'workshop werkzeugwandhalterungen' WHERE key = 'workshop';`,
    // People: a double name, as long as one gets.
    `UPDATE users SET name = 'Sam Okafor-Vandersteenhoven Lindqvist' WHERE username = 'sam';`,
    `UPDATE items SET for_whom = 'the kitchen at the allotment house' WHERE for_whom = 'the kitchen';`,
    // Files, as Bambu Studio and the printer name them.
    ...["attempt_files", "item_files"].map(
      (table) =>
        `UPDATE ${table} SET name = 'Pocket Slide Box (T1) 40x70x15 mm R10 1R2C_Plate 1_' || name WHERE length(name) <= 40;`,
    ),
    `UPDATE print_jobs SET name = name || '_Pocket Slide Box (T1) 40x70x15 mm R10 1R2C_Plate 1';`,
    // Spools.
    `UPDATE spools SET line = 'PLA Basic Gradient', color_name = color_name || ' Mint Lime' WHERE brand = 'Bambu' AND material = 'PLA';`,
    `UPDATE spools SET brand = 'Bambu Lab' WHERE brand = 'Bambu';`,
    `UPDATE spools SET color_name = color_name || ' Translucent Iridescent' WHERE brand NOT LIKE 'Bambu%' AND material = 'PLA';`,
    `UPDATE spools SET net_grams = 3000 WHERE net_grams IS NOT NULL;`,
    `UPDATE spool_weighings SET grams_left = 1240 + grams_left WHERE grams_left > 300;`,
    // Attempts: the same colours, long times and heavy prints.
    ...["Jade white", "Sunflower yellow", "Charcoal", "Terracotta"].map(
      (color) =>
        `UPDATE attempts SET settings = replace(settings, '"colorName":"${color}"', '"colorName":"${color} Mint Lime Gradient"');`,
    ),
    `UPDATE attempts SET settings = json_set(settings, '$.estimatedMinutes', 1425) WHERE json_extract(settings, '$.estimatedMinutes') > 100;`,
    `UPDATE attempts SET settings = json_set(settings, '$.actualMinutes', 1468) WHERE json_extract(settings, '$.actualMinutes') > 100;`,
    `UPDATE attempts SET settings = json_set(settings, '$.weightGrams', 1240) WHERE json_extract(settings, '$.weightGrams') > 40;`,
    `UPDATE attempts SET note = ${quote(`${LONG_WORD}. `)} || note WHERE note <> '' AND rowid % 3 = 0;`,
    `UPDATE attempts SET note = note || ${quote(` ${LONG_LINK}`)} WHERE note <> '' AND rowid % 3 = 1;`,
    `UPDATE comments SET body = body || ${quote(` ${LONG_WORD}?`)} WHERE rowid % 2 = 0;`,
  );
  executeSql(sql.join("\n"), { persistTo: stateDir });
}

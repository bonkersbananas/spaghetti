import type { APIRequestContext } from "@playwright/test";
import type { ItemsResponse } from "../../src/shared/api.ts";
import { bestPhoto } from "../../src/shared/cover.ts";
import { type InventedPhoto, inventedDocument } from "../../src/shared/wrapped/invented.ts";
import { executeSql } from "../lib/wrangler.ts";
import { SEED_BUILD_IDS } from "./builds.ts";
import { SEED_IDS } from "./ideas.ts";

/** Whose photo each of the story's pictures is; the ones the seed hasn't got are drawn as a coil (Picture). */
const SHOWS: Partial<Record<InventedPhoto, string>> = {
  tugboat: SEED_IDS.tugboat,
  organizer: SEED_BUILD_IDS.drawerDivider,
  "headphone-stand": SEED_IDS.headphoneStand,
  planter: SEED_IDS.planter,
  lamp: SEED_IDS.lithophane,
  "gear-set": SEED_IDS.gearSet,
  "spool-holder": SEED_IDS.spoolHolder,
  clips: SEED_IDS.cableChain,
  octopus: SEED_IDS.bigTugboat,
  spaghetti: SEED_BUILD_IDS.starOrnament,
};

/** 2026 Wrapped, told with the invented document (src/shared/wrapped/invented.ts). */
export async function seedWrapped(alex: APIRequestContext, stateDir: string) {
  const { items } = (await (await alex.get("/api/items")).json()) as ItemsResponse;
  const story = inventedDocument((name) => {
    const item = items.find(({ id }) => id === SHOWS[name]);
    return (item && bestPhoto(item.photos, item.attempts, item.coverPhotoId)?.id) ?? null;
  });
  const data = JSON.stringify(story).replaceAll("'", "''");
  executeSql(`INSERT INTO wrapped (year, data, created_at) VALUES (2026, '${data}', ${Date.now()});`, {
    persistTo: stateDir,
  });
}

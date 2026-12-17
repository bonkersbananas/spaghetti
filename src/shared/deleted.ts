import type { DeletedThing, ItemStage } from "./api.ts";

/** Deleted things stay restorable this long, then the daily purge removes them (decision 0006). */
export const PURGE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Whether a build began as an idea: it was captured, and started later. A build made from scratch
 * (the New build tile, the printer bridge) starts when it is created, so its two times are equal.
 * Scrapping such a build sends it back to Ideas instead of deleting it.
 */
export function beganAsIdea(item: { stage: ItemStage; createdAt: number; startedAt: number | null }): boolean {
  return item.stage !== "idea" && item.startedAt !== null && item.startedAt > item.createdAt;
}

/**
 * Whole days left before something deleted at `deletedAt` goes for good; at least 1 while it is still here, and never
 * more than the 30 it is kept (a phone whose clock runs behind would say more).
 */
export function daysLeft(deletedAt: number, now: number): number {
  const days = Math.ceil((deletedAt + PURGE_AFTER_MS - now) / (24 * 60 * 60 * 1000));
  return Math.min(PURGE_AFTER_MS / (24 * 60 * 60 * 1000), Math.max(1, days));
}

const KIND_NAMES: Array<[DeletedThing["kind"], string]> = [
  ["file", "files"],
  ["comment", "comments"],
  ["spool", "spools"],
  ["recipe", "recipes"],
  ["upkeep", "upkeep tasks"],
  ["twist", "twists"],
];

/** The heading over the rest: what is in it, in the kinds present ("Files, spools and twists"). */
export function thingsHeading(things: DeletedThing[]): string {
  const kinds = new Set(things.map((thing) => thing.kind));
  const names = KIND_NAMES.filter(([kind]) => kinds.has(kind)).map(([, name]) => name);
  const text =
    names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : (names[0] ?? "things");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

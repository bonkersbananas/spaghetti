import type { AttemptFilament, AttemptSettings } from "./attempts.ts";

/**
 * What changed since the attempt before, in words and in rows, and the small helpers that merge attempts' words. Apart
 * from shared/attempts.ts (which exports it all again) so the app's item cache, in every screen's first load, carries
 * these without the tags, the settings lists and the summaries (e2e/first-load.spec.ts).
 */

/** One line of "what changed since the attempt before", such as "bed 60 → 65 °C". */
export interface SettingChange {
  key: string;
  text: string;
}

const num = (value: number) => String(Number(value.toFixed(2)));
const mm2 = (value: number) => value.toFixed(2);
/**
 * A plate as people say it: "Textured PEI Plate" → "Textured PEI", but
 * "Cool Plate" stays whole (plain "Cool" reads as a temperature).
 */
export const plateName = (bed: string) => {
  const short = bed.trim().replace(/\s+plate$/i, "");
  return /\bPEI$/i.test(short) ? short : bed.trim();
};
/** A slicer profile's name without its machine ("0.20mm Standard @BBL X2D" is "0.20 mm Standard"): units get their space. */
export const shortPreset = (preset: string) => preset.replace(/\s*@.*$/, "").replace(/^(\d+(?:\.\d+)?)mm\b/, "$1 mm");

function numberChange(
  key: string,
  label: string,
  before: number | undefined,
  after: number | undefined,
  format: (value: number) => string,
  unit: string,
  /** What it reads as once cleared, when "no <label>" would be unclear. */
  cleared = `no ${label}`,
): SettingChange | null {
  if (before === after) return null;
  if (after === undefined) return { key, text: cleared };
  if (before === undefined) return { key, text: `${label} ${format(after)}${unit}` };
  return { key, text: `${label} ${format(before)} → ${format(after)}${unit}` };
}

function textChange(
  key: string,
  before: string | undefined,
  after: string | undefined,
  phrase: (before: string | undefined, after: string | undefined) => string,
): SettingChange | null {
  if ((before ?? "") === (after ?? "")) return null;
  return { key, text: phrase(before || undefined, after || undefined) };
}

function filamentName(filament: AttemptFilament): string {
  const parts = [filament.colorName, filament.brand, filament.type].filter(Boolean);
  return parts.length ? parts.join(" ") : "a filament";
}

function filamentChanges(before: AttemptFilament[] = [], after: AttemptFilament[] = []): SettingChange[] {
  const changes: SettingChange[] = [];
  const many = Math.max(before.length, after.length) > 1;
  for (let i = 0; i < Math.max(before.length, after.length); i++) {
    const a = before[i];
    const b = after[i];
    const key = `filaments.${i}`;
    if (!a && b) {
      changes.push({ key, text: `added ${filamentName(b)}` });
      continue;
    }
    if (a && !b) {
      changes.push({ key, text: `dropped ${filamentName(a)}` });
      continue;
    }
    if (!a || !b) continue;
    const prefix = many ? `filament ${i + 1}: ` : "";
    if ((a.type ?? "") !== (b.type ?? "") && b.type) {
      changes.push({ key: `${key}.type`, text: `${prefix}${b.type}${a.type ? ` instead of ${a.type}` : ""}` });
    }
    if ((a.brand ?? "") !== (b.brand ?? "") && b.brand) {
      changes.push({ key: `${key}.brand`, text: `${prefix}${b.brand}${a.brand ? ` instead of ${a.brand}` : ""}` });
    }
    if ((a.profile ?? "") !== (b.profile ?? "") && b.profile) {
      changes.push({ key: `${key}.profile`, text: `${prefix}${a.profile ? `${a.profile} → ` : ""}${b.profile}` });
    }
    if ((a.colorHex ?? "") !== (b.colorHex ?? "") || (a.colorName ?? "") !== (b.colorName ?? "")) {
      const text =
        a.colorName && b.colorName ? `${a.colorName} → ${b.colorName}` : b.colorName ? b.colorName : "another color";
      changes.push({ key: `${key}.color`, text: `${prefix}${text}` });
    }
  }
  return changes;
}

/** One known setting of an attempt, set against the same setting on another one. */
export interface SettingDiff {
  /** The setting: "bedTemperature", "brim", "filament.0". */
  key: string;
  /** What to call it in a table: "Bed", "Filament", "Plate". */
  label: string;
  /** How the first attempt had it, as words: "60 °C", "not dried", "none". */
  before: string;
  after: string;
  /** The two differ. */
  changed: boolean;
  /** Neither attempt says anything about it (so there is nothing to show, changed or not). */
  unset: boolean;
  /** The plain-words chips for what changed ("bed 60 → 65 °C"), empty when nothing did. */
  changes: SettingChange[];
}

function numberDiff(
  key: string,
  label: string,
  words: string,
  before: number | undefined,
  after: number | undefined,
  format: (value: number) => string,
  unit: string,
  cleared?: string,
  empty = "not set",
): SettingDiff {
  const show = (value: number | undefined) => (value === undefined ? empty : `${format(value)}${unit}`);
  const change = numberChange(key, words, before, after, format, unit, cleared);
  return {
    key,
    label,
    before: show(before),
    after: show(after),
    changed: change !== null,
    unset: before === undefined && after === undefined,
    changes: change ? [change] : [],
  };
}

function textDiff(
  key: string,
  label: string,
  before: string | undefined,
  after: string | undefined,
  show: (value: string) => string,
  phrase: (before: string | undefined, after: string | undefined) => string,
  empty = "not set",
): SettingDiff {
  const change = textChange(key, before, after, phrase);
  return {
    key,
    label,
    before: before ? show(before) : empty,
    after: after ? show(after) : empty,
    changed: change !== null,
    unset: !before && !after,
    changes: change ? [change] : [],
  };
}

function flagDiff(
  key: string,
  label: string,
  before: boolean | undefined,
  after: boolean | undefined,
  [off, on]: [string, string],
  phrase: [string, string],
): SettingDiff {
  const changed = !!before !== !!after;
  return {
    key,
    label,
    before: before ? on : off,
    after: after ? on : off,
    changed,
    unset: before === undefined && after === undefined,
    changes: changed ? [{ key, text: after ? phrase[1] : phrase[0] }] : [],
  };
}

function supportsDiff(before: AttemptSettings, after: AttemptSettings): SettingDiff {
  const show = (settings: AttemptSettings) =>
    settings.supportEnabled ? (settings.supportType === "tree" ? "tree" : "normal") : "none";
  const change = supportChange(before, after);
  return {
    key: "supports",
    label: "Supports",
    before: show(before),
    after: show(after),
    changed: change !== null,
    unset: before.supportEnabled === undefined && after.supportEnabled === undefined,
    changes: change ? [change] : [],
  };
}

function filamentDiffs(before: AttemptFilament[] = [], after: AttemptFilament[] = []): SettingDiff[] {
  const rows: SettingDiff[] = [];
  const count = Math.max(before.length, after.length);
  const all = filamentChanges(before, after);
  for (let i = 0; i < count; i++) {
    const key = `filaments.${i}`;
    const changes = all.filter((change) => change.key === key || change.key.startsWith(`${key}.`));
    const a = before[i];
    const b = after[i];
    rows.push({
      key,
      label: count > 1 ? `Filament ${i + 1}` : "Filament",
      before: a ? filamentName(a) : "none",
      after: b ? filamentName(b) : "none",
      changed: changes.length > 0,
      unset: !a && !b,
      changes,
    });
  }
  return rows;
}

/**
 * Every setting an attempt can carry, one against another: what the table in
 * the compare sheet shows, changed or not. `describeChanges` is made from
 * these rows, so the chips on an attempt and the table can never disagree.
 * Results (times, weight, where it failed) and AMS slots are not settings.
 */
export function diffSettings(before: AttemptSettings, after: AttemptSettings): SettingDiff[] {
  return [
    ...filamentDiffs(before.filaments, after.filaments),
    textDiff("bedType", "Plate", before.bedType, after.bedType, plateName, (a, b) =>
      b
        ? a
          ? `${plateName(a)} → ${plateName(b)}`
          : /plate$/i.test(plateName(b))
            ? plateName(b)
            : `${plateName(b)} plate`
        : "no plate set",
    ),
    textDiff(
      "nozzle",
      "Nozzle",
      before.nozzle,
      after.nozzle,
      (value) => value,
      (a, b) => (b ? (a ? `${a} → ${b} nozzle` : `${b} nozzle`) : "no nozzle set"),
    ),
    numberDiff(
      "nozzleDiameter",
      "Nozzle size",
      "nozzle",
      before.nozzleDiameter,
      after.nozzleDiameter,
      num,
      " mm",
      "no nozzle size",
    ),
    numberDiff("layerHeight", "Layers", "layers", before.layerHeight, after.layerHeight, mm2, " mm"),
    numberDiff("infillDensity", "Infill", "infill", before.infillDensity, after.infillDensity, num, "%"),
    numberDiff("wallLoops", "Walls", "walls", before.wallLoops, after.wallLoops, num, "", "no wall count"),
    supportsDiff(before, after),
    flagDiff("brim", "Brim", before.brim, after.brim, ["no brim", "brim"], ["no brim", "added a brim"]),
    textDiff("processPreset", "Profile", before.processPreset, after.processPreset, shortPreset, (a, b) =>
      b ? (a ? `${shortPreset(a)} → ${shortPreset(b)}` : `${shortPreset(b)} profile`) : "no profile set",
    ),
    numberDiff(
      "nozzleTemperature",
      "Nozzle temp",
      "nozzle",
      before.nozzleTemperature,
      after.nozzleTemperature,
      num,
      " °C",
      "no nozzle temperature",
    ),
    numberDiff(
      "bedTemperature",
      "Bed",
      "bed",
      before.bedTemperature,
      after.bedTemperature,
      num,
      " °C",
      "no bed temperature",
    ),
    numberDiff(
      "chamberTemperature",
      "Chamber",
      "chamber",
      before.chamberTemperature,
      after.chamberTemperature,
      num,
      " °C",
      "no chamber temperature",
      "none",
    ),
    flagDiff(
      "filamentDried",
      "Filament",
      before.filamentDried,
      after.filamentDried,
      ["not dried", "dried"],
      ["filament not dried", "dried the filament"],
    ),
  ];
}

/**
 * What someone tried differently from one attempt to the next, in a few
 * plain words each: "bed 60 → 65 °C", "added a brim", "PETG instead of PLA".
 * Results (times, weight, where it failed) and AMS slots are left out.
 */
export function describeChanges(before: AttemptSettings, after: AttemptSettings): SettingChange[] {
  return diffSettings(before, after).flatMap((row) => row.changes);
}

/**
 * What changed since the attempt before, as the chips on an attempt say it. An attempt the printer bridge (or another
 * agent) filed says only what it knew, which is nothing at all when it couldn't read the file: a setting it left out
 * is unknown, not taken away, which matters once the print is moved next to attempts that said more (decision 0076).
 */
export function changesSince(
  before: AttemptSettings,
  attempt: { settings: AttemptSettings; createdVia: string | null },
): SettingChange[] {
  if (!attempt.createdVia) return describeChanges(before, attempt.settings);
  const said = Object.fromEntries(
    Object.entries(before).filter(([key]) => attempt.settings[key as keyof AttemptSettings] !== undefined),
  ) as AttemptSettings;
  return describeChanges(said, attempt.settings);
}

function supportChange(before: AttemptSettings, after: AttemptSettings): SettingChange | null {
  const a = before.supportEnabled ? (before.supportType ?? "normal") : null;
  const b = after.supportEnabled ? (after.supportType ?? "normal") : null;
  if (a === b) return null;
  if (!b) return { key: "supports", text: "no supports" };
  if (!a) return { key: "supports", text: b === "tree" ? "added tree supports" : "added supports" };
  return { key: "supports", text: `${a} → ${b} supports` };
}

/** Attempts in the order they were printed: the first is attempt 1. */
export function byPrintTime<T extends { printedAt: number; createdAt: number; id: string }>(attempts: T[]): T[] {
  return [...attempts].sort((a, b) => a.printedAt - b.printedAt || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
}

/**
 * Adds a line to an attempt's note without losing what is there: an empty
 * note takes it as is, and the same line twice (a retried request) stays once.
 */
export function mergeNote(existing: string, added: string): string {
  const line = added.trim();
  const before = existing.trim();
  if (!line) return existing;
  if (!before) return line;
  return before.includes(line) ? existing : `${before} · ${line}`;
}

/** Tag slugs of both lists, each once, in order. */
export const unionTags = (a: readonly string[], b: readonly string[]): string[] => [...new Set([...a, ...b])];

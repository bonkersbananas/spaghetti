/**
 * What the app (and Claude, through MCP) says about a model's slicing: one quiet line for how it was sliced, and one
 * short human sentence for why it couldn't be.
 */
import { DEFAULT_SLICER } from "./defaults.ts";
import { filamentStandIn } from "./orca.ts";
import {
  filamentWords,
  orientationWords,
  patternWords,
  qualityOf,
  type SlicingSettings,
  slicerWords,
  slicingLine,
  supportWords,
} from "./settings.ts";
import type { FileSlice, SliceSettings } from "./types.ts";

/** "Bambu Lab X2D 0.4 nozzle" → "X2D". */
export function printerName(machine: string): string {
  return machine.replace(/^Bambu Lab\s+/i, "").replace(/\s+[\d.]+\s*(mm\s+)?nozzle$/i, "") || machine;
}

/** "0.2" → "0.20 mm", as slicers write layer heights (the details' "Layers" line). */
export const layerHeightText = (millimetres: number) => `${millimetres.toFixed(2)}\u00A0mm`;

/** "0.2" → "0.2 mm layers", "0.16" → "0.16 mm layers": the layer height in plain words, for the card's line. */
export const layersText = (millimetres: number) => `${Number(millimetres.toFixed(2))}\u00A0mm layers`;

/**
 * The quality word of a process preset, "0.20mm Standard @BBL X2D" → "Standard", when the preset is for the layer
 * height the slice used (a project from another printer keeps its own height under our preset): else null.
 */
export function processQuality(process: string, layerHeight: number): string | null {
  const match = /^\s*(\d+(?:\.\d+)?)\s*mm\s+([^@]+?)\s*(?:@.*)?$/i.exec(process);
  if (!match?.[2] || Math.abs(Number(match[1]) - layerHeight) > 0.001) return null;
  return match[2];
}

/** The details' "Layers" line: "0.20 mm (Standard)", or only the height when the preset's word doesn't apply. */
export function layersDetail(settings: Pick<SliceSettings, "process" | "layerHeight">): string {
  const quality = processQuality(settings.process, settings.layerHeight);
  return quality ? `${layerHeightText(settings.layerHeight)} (${quality})` : layerHeightText(settings.layerHeight);
}

/** "PLA", "PLA + PETG", "PLA ×3": the materials of a slice, said once each. */
export function materialsText(materials: string[]): string {
  const unique = [...new Set(materials)];
  if (unique.length === 1 && materials.length > 1) return `${unique[0]} ×${materials.length}`;
  return unique.join(" + ") || "PLA";
}

/**
 * The card's line after "Sliced by Spaghetti": "Fine · PLA Basic orange · supports where needed" (settings.ts
 * `slicingLine`); for a slice made before the settings, "PLA · 0.2 mm layers", with supports or a scale.
 */
export function sliceSummary(settings: SliceSettings): string[] {
  if (settings.slicing) return slicingLine(settings.slicing);
  return [
    materialsText(settings.materials),
    layersText(settings.layerHeight),
    settings.supports ? "supports" : "",
    settings.scale !== 100 ? `${settings.scale}%` : "",
  ].filter(Boolean);
}

/**
 * Every setting of a slice in words, for Claude (MCP's get_build) and anyone reading a build's story: "Fine (0.12 mm
 * layers), 2 walls and 15% crosshatch infill, tree supports where needed, a brim where needed, PLA Basic orange
 * (Bambu Lab), Textured PEI Plate, 0.4 mm nozzle", and the size when it was scaled, and the slicer when it isn't
 * the usual one ("by Spaghetti's own slicer"), unless `slicer` is false (a slice's line says who made it).
 */
export function slicingDetail(settings: SlicingSettings, { slicer = true }: { slicer?: boolean } = {}): string {
  const quality = qualityOf(settings.layerHeight, settings.nozzle);
  const layers = `${settings.layerHeight.toFixed(2)}\u00A0mm layers`;
  const standIn = settings.filaments.map((filament) => filamentStandIn(filament, settings.nozzle)).find(Boolean);
  return [
    quality ? `${quality.label} (${layers})` : layers,
    `${settings.walls} walls and ${settings.infill}% ${patternWords(settings.pattern)} infill`,
    supportWords(settings, true) || "no supports",
    settings.brim === "auto" ? "a brim where needed" : settings.brim === "on" ? "a brim" : "no brim",
    settings.filaments
      .map((filament) => `${filamentWords(filament)}${filament.brand ? ` (${filament.brand})` : ""}`)
      .join(" + "),
    settings.plate,
    `${settings.nozzle}\u00A0mm nozzle${standIn ? ` (${standIn.material} sliced as ${standIn.as}, which has a preset for it)` : ""}`,
    orientationWords(settings) ? `laid ${orientationWords(settings)}` : "",
    settings.scale !== 100 ? `scaled to ${settings.scale}%` : "",
    slicer && settings.slicer !== DEFAULT_SLICER ? `by ${slicerWords(settings.slicer)}` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * "No 0.2 mm preset for PETG-CF: sliced as PETG.": a filament that slices as another material on its nozzle,
 * because Bambu has none for it there (orca.ts `filamentStandIn`); null when every filament has its own.
 */
export function standInSentence(settings: Pick<SlicingSettings, "filaments" | "nozzle">): string | null {
  for (const filament of settings.filaments) {
    const standIn = filamentStandIn(filament, settings.nozzle);
    if (standIn) return `No ${settings.nozzle}\u00A0mm preset for ${standIn.material}: sliced as ${standIn.as}.`;
  }
  return null;
}

/**
 * "Sliced for a 0.2 mm nozzle; the main nozzle has the 0.4 mm. Fit the 0.2 mm first.": a slice made for a size that isn't
 * the main nozzle's, which every file prints through (decisions 0056 and 0057). One sentence for the card, the sheet and
 * "Print it"; null when it is the main nozzle's. Calm, and no block: people may swap the nozzle first.
 */
export function nozzleSentence(settings: Pick<SlicingSettings, "nozzle">, mainNozzle: number): string | null {
  return settings.nozzle === mainNozzle
    ? null
    : `Sliced for a ${settings.nozzle}\u00A0mm nozzle; the main nozzle has the ${mainNozzle}\u00A0mm. Fit the ${settings.nozzle}\u00A0mm first.`;
}

/** "312 mm" */
const mm = (value: number) => `${Math.round(value)}\u00A0mm`;

/** Why a model couldn't be sliced, in one short sentence. `phone` says it about the device in hand. */
export function problemSentence(slice: FileSlice, options: { phone?: boolean } = {}): string {
  const printer = `the ${printerName(slice.settings.machine)}`;
  const [x = 0, y = 0, z = 0] = slice.dimensions ?? [];
  const [width = 256, depth = 256, height = 256] = slice.volume ?? [];
  switch (slice.problem) {
    case "too-big": {
      const across = x / width >= y / depth;
      return `Too big for the plate: ${mm(across ? x : y)} ${across ? "wide" : "deep"}, ${printer} takes ${Math.round(across ? width : depth)}.`;
    }
    case "too-tall":
      return `Too tall for ${printer}: ${mm(z)} high, it prints ${Math.round(height)}.`;
    case "too-many":
      return "Too many objects for one plate.";
    case "no-model":
      return "This file has no model in it.";
    case "unreadable":
      return "Spaghetti can't read this file as an STL or a 3MF.";
    case "memory":
      if (slice.device === "phone" && slice.skipped)
        return "Too detailed for a phone to slice. It will slice on a laptop or desktop.";
      return slice.device === "phone"
        ? `Slicing ran out of memory on ${options.phone ? "this" : "a"} phone. It will finish on a laptop or desktop.`
        : "Slicing ran out of memory.";
    case "engine":
      return "The slicer couldn't start. It needs a connection the first time.";
    case "too-large":
      return "The sliced file is over 25\u00A0MB, too large to keep.";
    case "nozzle": {
      const size = slice.settings.slicing?.nozzle;
      return `This slicer has no presets for ${size ? `the ${size}\u00A0mm` : "this"} nozzle.`;
    }
    default: {
      // The engine refusing a setting says it in its own keys and ranges: a person gets what happened, and the
      // engine's words stay under the card's button (`problemDetail`) for whoever has to look.
      if (refusedSetting(slice)) {
        return "The slicer refused a setting that came with this file.";
      }
      const said = (slice.message ?? "").trim().replace(/\s+/g, " ");
      return said ? `OrcaSlicer couldn't slice it: ${said.replace(/[.!]*$/, "")}.` : "OrcaSlicer couldn't slice it.";
    }
  }
}

/** The engine refused a value ("Invalid setting values: key: -1 not in range [0, 3]"). */
const refusedSetting = (slice: FileSlice) =>
  slice.problem === "orca" && /^Invalid setting values/i.test(slice.message ?? "");

/**
 * The engine's own words for a failure the sentence puts plainly, to show quietly under it; null where the sentence
 * already says it all.
 */
export function problemDetail(slice: FileSlice): string | null {
  // A no-break space before a value's minus sign, so a line never starts with "-1" like a list dash.
  return refusedSetting(slice)
    ? (slice.message ?? "")
        .trim()
        .replace(/\s+/g, " ")
        .replace(/ (?=-\d)/g, "\u00A0")
    : null;
}

/**
 * Whether slicing it again the same way could go differently, so "Try again" makes sense: the engine or memory, and
 * the engine refusing the settings it was given ("Invalid setting values: …"), which a newer Spaghetti hands over
 * differently (a project's value out of Orca's range now falls back to the preset's).
 */
export const worthRetrying = (slice: FileSlice) =>
  slice.problem === "engine" || slice.problem === "memory" || refusedSetting(slice);

/** A phone that ran out of memory: a laptop or desktop that shows the file slices it by itself. */
export const finishesOnComputer = (slice: FileSlice | null | undefined) =>
  slice?.status === "failed" && slice.problem === "memory" && slice.device === "phone";

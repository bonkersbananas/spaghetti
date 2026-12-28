import { type AttemptFilament, type AttemptSettings, plateName, shortPreset } from "@shared/attempts";
import { formatDuration as formatMinutes } from "@shared/time";

export { formatMinutes };

/** "Jade white Bambu PLA" or "PLA". */
export function filamentLabel(filament: AttemptFilament): string {
  return [filament.colorName, filament.brand, filament.type].filter(Boolean).join(" ") || "Filament";
}

/**
 * The names of a line's filaments, a brand and type they share said once, on the last: "Sunflower yellow · Jade white
 * Bambu PLA" rather than "Sunflower yellow Bambu PLA · Jade white Bambu PLA". Different ones are named in full.
 */
export function filamentNames(filaments: readonly AttemptFilament[]): string[] {
  const kind = (f: AttemptFilament) => [f.brand, f.type].filter(Boolean).join(" ");
  const shared =
    filaments.length > 1 &&
    filaments.every((f) => f.colorName && kind(f) && kind(f) === kind(filaments[0] as AttemptFilament));
  return filaments.map((f, index) =>
    shared && index < filaments.length - 1 ? (f.colorName as string) : filamentLabel(f),
  );
}

const decimals = (value: number, places: number) => value.toFixed(places);

/**
 * The settings in a few short pieces, for a timeline entry or a collapsed
 * settings row: "Textured PEI", "0.20 mm", "15% infill", "bed 60 °C".
 * Filaments are shown on their own, with their swatches.
 */
export function summarizeSettings(settings: AttemptSettings): string[] {
  const parts: string[] = [];
  if (settings.processPreset) parts.push(shortPreset(settings.processPreset));
  // "0.20mm Standard" already says the layer height.
  const layer = settings.layerHeight === undefined ? undefined : decimals(settings.layerHeight, 2);
  if (layer && !settings.processPreset?.startsWith(`${layer}mm`)) parts.push(`${layer}\u00A0mm`);
  if (settings.infillDensity !== undefined) parts.push(`${settings.infillDensity}% infill`);
  if (settings.wallLoops !== undefined)
    parts.push(`${settings.wallLoops} ${settings.wallLoops === 1 ? "wall" : "walls"}`);
  if (settings.bedType) parts.push(plateName(settings.bedType));
  if (settings.nozzle === "auxiliary") parts.push("aux nozzle");
  if (settings.nozzleDiameter !== undefined && settings.nozzleDiameter !== 0.4) {
    parts.push(`${settings.nozzleDiameter}\u00A0mm nozzle`);
  }
  if (settings.supportEnabled) parts.push(settings.supportType === "tree" ? "tree supports" : "supports");
  if (settings.brim) parts.push("brim");
  if (settings.nozzleTemperature !== undefined) parts.push(`nozzle ${settings.nozzleTemperature}\u00A0°C`);
  if (settings.bedTemperature !== undefined) parts.push(`bed ${settings.bedTemperature}\u00A0°C`);
  if (settings.chamberTemperature !== undefined) parts.push(`chamber ${settings.chamberTemperature}\u00A0°C`);
  if (settings.filamentDried) parts.push("dried");
  return parts;
}

/**
 * The words a lone setting says when nothing sits beside it: "brim" among other settings reads as one of a list, but
 * on a line of its own it is a bare tag word. Anything else is left as it is.
 */
const LONE_PHRASES: Record<string, string> = {
  brim: "Added a brim",
  supports: "Added supports",
  "tree supports": "Added tree supports",
  dried: "Dried the filament",
  "aux nozzle": "Used the aux nozzle",
};
export const lonePhrase = (part: string) => LONE_PHRASES[part] ?? part;

/** What happened, in short pieces: "took 2 h 25 min", "38 g", "failed at 40%". */
export function summarizeResults(settings: AttemptSettings): string[] {
  const parts: string[] = [];
  if (settings.failedAtPercent !== undefined) parts.push(`failed at ${settings.failedAtPercent}%`);
  if (settings.failedAtLayer !== undefined) parts.push(`failed at layer ${settings.failedAtLayer}`);
  // With both, the estimate-vs-actual line says it.
  if (settings.actualMinutes !== undefined && settings.estimatedMinutes === undefined) {
    parts.push(`took ${formatMinutes(settings.actualMinutes)}`);
  } else if (settings.estimatedMinutes !== undefined && settings.actualMinutes === undefined) {
    parts.push(`est. ${formatMinutes(settings.estimatedMinutes)}`);
  }
  if (settings.weightGrams !== undefined) parts.push(`${settings.weightGrams}\u00A0g`);
  return parts;
}

/** Whether there is anything to show at all. */
export function hasSettings(settings: AttemptSettings): boolean {
  return (
    !!settings.filaments?.length ||
    summarizeSettings(settings).length > 0 ||
    summarizeResults(settings).length > 0 ||
    settings.actualMinutes !== undefined
  );
}

export { doneBy, type PrintProgressResult, type PrintProgressState, printProgress } from "@shared/print-progress";

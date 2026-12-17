import { formatDuration } from "./time.ts";

/** How long an idea says it prints: the slicer's own estimate in the files kept with it. */
export interface PrintEstimate {
  /** The estimate in minutes: the one file's, or the shortest when the files differ. */
  minutes: number;
  /** The files differ: say "from …", never a total or an average. */
  from: boolean;
  /** Where it comes from: the slicer's own estimate in a kept file, or MakerWorld's prediction for the linked model. */
  source: "files" | "makerworld";
}

/**
 * The simplest honest reading of the estimates in an idea's kept slicer files (`prefill.estimatedMinutes`, what the
 * slicer wrote, or what the browser's slice of a model came to): one file's is that file's; several that agree are
 * that; several that differ are "from" the shortest. Nothing is added up (it is not known which files print together)
 * and nothing is guessed: no estimate, no answer. Only when no file has one does the linked MakerWorld model's own
 * prediction (`modelTime`, kept by the Worker, decision 0105) count: a slice of the real file beats a guess.
 */
export function printEstimate(item: {
  files?: ReadonlyArray<{ prefill?: { estimatedMinutes?: number } | null }>;
  modelTime?: { minutes: number; from: boolean } | null;
}): PrintEstimate | null {
  const minutes = (item.files ?? [])
    .map((file) => file.prefill?.estimatedMinutes)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0);
  if (!minutes.length) {
    const kept = item.modelTime;
    return kept && Number.isFinite(kept.minutes) && kept.minutes > 0
      ? { minutes: kept.minutes, from: kept.from, source: "makerworld" }
      : null;
  }
  const shortest = Math.min(...minutes);
  return { minutes: shortest, from: minutes.some((value) => value !== shortest), source: "files" };
}

/**
 * An estimate as short as a phone card has room for (it shares ~75 px with the avatar and the menu): "15m" under an
 * hour (to 5 minutes), then the half hour up to 3 h ("1½h", "2½h": there it matters), whole hours above ("4h", "12h").
 * The exact figure is in the accessible label and on the idea's page.
 */
export function compactEstimate(minutes: number): string {
  if (minutes < 60) {
    const five = Math.max(5, Math.round(minutes / 5) * 5);
    return five >= 60 ? "1h" : `${five}m`;
  }
  if (minutes < 180) {
    const halves = Math.round(minutes / 30);
    return halves % 2 ? `${Math.floor(halves / 2)}½h` : `${halves / 2}h`;
  }
  return `${Math.round(minutes / 60)}h`;
}

/**
 * What the card's line says beside its clock, one short form at every width: "~15m", "~4h", or "~1h+" when its files
 * differ (the shortest, "or more"). The "~" and the clock say it is an estimate, not an age.
 */
export const estimateWords = (estimate: PrintEstimate): string =>
  `~${compactEstimate(estimate.minutes)}${estimate.from ? "+" : ""}`;

/** For screen readers: "Prints in about 4 h", "Prints in from 1 h 10 min" read badly, so "Prints in 1 h 10 min or more". */
export const estimateLabel = (estimate: PrintEstimate): string =>
  estimate.from
    ? `Prints in ${formatDuration(estimate.minutes)} or more`
    : `Prints in about ${formatDuration(estimate.minutes)}`;

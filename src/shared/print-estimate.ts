import { formatDuration } from "./time.ts";

/** How long an idea says it prints: the slicer's own estimate in the files kept with it. */
export interface PrintEstimate {
  /** The estimate in minutes: the one file's, or the shortest when the files differ. */
  minutes: number;
  /** The files differ: say "from …", never a total or an average. */
  from: boolean;
}

/**
 * The simplest honest reading of the estimates in an idea's kept slicer files (`prefill.estimatedMinutes`, what the
 * slicer wrote, or what the browser's slice of a model came to): one file's is that file's; several that agree are
 * that; several that differ are "from" the shortest. Nothing is added up (it is not known which files print together)
 * and nothing is guessed: no estimate, no answer. A MakerWorld page's own prediction is not stored as data, so it
 * never counts.
 */
export function printEstimate(item: {
  files?: ReadonlyArray<{ prefill?: { estimatedMinutes?: number } | null }>;
}): PrintEstimate | null {
  const minutes = (item.files ?? [])
    .map((file) => file.prefill?.estimatedMinutes)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0);
  if (!minutes.length) return null;
  const shortest = Math.min(...minutes);
  return { minutes: shortest, from: minutes.some((value) => value !== shortest) };
}

/** "4 h" or "from 1 h 10 min": what the card's line says beside its clock. */
export const estimateWords = (estimate: PrintEstimate): string =>
  `${estimate.from ? "from " : ""}${formatDuration(estimate.minutes)}`;

/** For screen readers: "Prints in about 4 h", "Prints in from 1 h 10 min" read badly, so "Prints in 1 h 10 min or more". */
export const estimateLabel = (estimate: PrintEstimate): string =>
  estimate.from
    ? `Prints in ${formatDuration(estimate.minutes)} or more`
    : `Prints in about ${formatDuration(estimate.minutes)}`;

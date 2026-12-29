/**
 * Prints that say nothing the one beside them doesn't (decision 0107 puts them in one build): the printer's own, the
 * same job in the same build with the same settings, worked, with no word, tag or part from anyone. The Journal, Today,
 * the week and Search say such a run once. Small on purpose: it is in those screens' first load.
 */
import type { AttemptSettings } from "./attempts.ts";

interface MaybeSamePrint {
  itemId: string;
  outcome: string | null;
  note: string;
  failureTags: readonly string[];
  successNotes: readonly string[];
  parts?: readonly unknown[] | null;
  settings: AttemptSettings;
  fromPrinter?: boolean;
  startedBy?: string | null;
}

/**
 * What two such prints share, or null for a print with something of its own to say. `job` is the printer's;
 * `photographed` says a person took a photo of it (one that isn't the printer's frame), which is never folded away.
 */
export function samePrintKey(
  print: MaybeSamePrint,
  job: { name: string | null; plate?: number | null } | null | undefined,
  photographed: boolean,
): string | null {
  if (!print.fromPrinter || !job?.name || print.outcome !== "success" || photographed) return null;
  if (print.note.trim() || print.failureTags.length || print.successNotes.length || print.parts?.length) return null;
  return printKey(print, { name: job.name, plate: job.plate });
}

/** The thing that was printed: the build, the file and plate, who started it and what was chosen. */
export function printKey(
  print: Pick<MaybeSamePrint, "itemId" | "settings" | "startedBy">,
  job: { name: string; plate?: number | null },
): string {
  // What the print measured is left out: how long it took and which slot fed it. What the slicer said stays, to the
  // digit: a model scaled under the same name takes another time and weight, and identical prints say the same.
  const { actualMinutes: _took, filaments = [], ...chosen } = print.settings;
  return JSON.stringify([
    print.itemId,
    // A copy is still the same file: "headband(2)".
    job.name.trim().replace(/\s*\(\d+\)$/, ""),
    // Another plate of the file is another thing.
    job.plate ?? null,
    print.startedBy ?? null,
    Object.entries(chosen).sort(([a], [b]) => (a < b ? -1 : 1)),
    filaments.map((one) => [one.type, one.colorHex, one.colorName, one.brand, one.profile, one.grams]),
  ]);
}

/** Whether a person took a photo of this attempt: any live one that isn't the printer's frame. */
export const isPhotographed = (
  photos: readonly { attemptId: string | null; fromPrinter?: boolean }[],
  attemptId: string,
): boolean => photos.some((photo) => photo.attemptId === attemptId && !photo.fromPrinter);

/** What one card or row stands for: "attempt 3", or "7 prints alike" (attempts are tries: "1–7" would read as six failures). */
export const runWords = (numbers: readonly number[]): string =>
  numbers.length === 1 ? `attempt ${numbers[0]}` : `${numbers.length} prints alike`;

/** Each thing once, in its place, with the later ones in the list that are the same under it. */
export function foldSame<T>(list: readonly T[], keyOf: (one: T) => string | null): Array<{ head: T; same: T[] }> {
  const folded: Array<{ head: T; same: T[] }> = [];
  const heads = new Map<string, { head: T; same: T[] }>();
  for (const one of list) {
    const key = keyOf(one);
    const known = key === null ? undefined : heads.get(key);
    if (known) {
      known.same.push(one);
      continue;
    }
    const fold = { head: one, same: [] };
    folded.push(fold);
    if (key !== null) heads.set(key, fold);
  }
  return folded;
}

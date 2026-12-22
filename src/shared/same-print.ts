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

/** What two such prints share, or null for a print with something of its own to say. `job` is the printer's. */
export function samePrintKey(
  print: MaybeSamePrint,
  job: { name: string | null; plate?: number | null } | null | undefined,
): string | null {
  if (!print.fromPrinter || !job?.name || print.outcome !== "success") return null;
  if (print.note.trim() || print.failureTags.length || print.successNotes.length || print.parts?.length) return null;
  // How long it took, what it weighed and which slot fed it are results: the rest is what someone may have changed.
  const {
    actualMinutes: _took,
    estimatedMinutes: _estimate,
    weightGrams: _weight,
    filaments = [],
    ...chosen
  } = print.settings;
  return JSON.stringify([
    print.itemId,
    // A copy is still the same file: "headband(2)".
    job.name.trim().replace(/\s*\(\d+\)$/, ""),
    // Another plate of the file is another thing.
    job.plate ?? null,
    print.startedBy ?? null,
    Object.entries(chosen).sort(([a], [b]) => (a < b ? -1 : 1)),
    filaments.map((one) => [one.type, one.colorHex, one.brand, one.profile]),
  ]);
}

/** The attempts one card or row stands for: "attempts 2–7" for a run, "6 prints alike" when others came between them. */
export function runWords(numbers: readonly number[]): string {
  const [first, last] = [Math.min(...numbers), Math.max(...numbers)];
  if (numbers.length === 1) return `attempt ${first}`;
  return last - first === numbers.length - 1 ? `attempts ${first}–${last}` : `${numbers.length} prints alike`;
}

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

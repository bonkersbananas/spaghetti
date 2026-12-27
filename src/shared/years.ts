/**
 * Which years the Year page has something to say about, and which one it shows. A year counts once one of its
 * prints has a verdict (the page adds up nothing else). The year is the device's, as the page's months are.
 */
interface Printed {
  attempts: readonly { outcome: string | null; printedAt: number }[];
}

/** The years with a print that has a verdict, oldest first. */
export function yearsWithPrints(items: readonly Printed[]): number[] {
  const years = new Set<number>();
  for (const item of items) {
    for (const attempt of item.attempts) {
      if (attempt.outcome) years.add(new Date(attempt.printedAt).getFullYear());
    }
  }
  return [...years].sort((a, b) => a - b);
}

/**
 * The year to show: the one asked for, else this one. This year only once it has something to say: until then the
 * latest year that does, so January 1 opens on the year just ended rather than on an empty page.
 */
export function shownYear(asked: number | undefined, current: number, years: readonly number[]): number {
  const wanted = asked ?? current;
  if (wanted !== current || years.includes(current)) return wanted;
  return years.filter((year) => year < current).at(-1) ?? current;
}

/** The nearest years either side with something in them: there is no step to an empty year. */
export function neighbourYears(year: number, years: readonly number[]) {
  return {
    previous: years.filter((other) => other < year).at(-1),
    next: years.find((other) => other > year),
  };
}

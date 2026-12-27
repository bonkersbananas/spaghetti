/**
 * The year's story as one document, made once from the notebook and kept in one row (`wrapped`). Every sentence that
 * says something about the two people is in it, never in the code; photos are ids the app already serves. The page
 * draws it and counts nothing.
 */
export interface WrappedDocument {
  names: [string, string];
  cover: { dates: string };
  first: {
    when: string;
    figure: string;
    line: string;
    photo: string | null;
    after: string;
    failure: string;
    failurePhoto: string | null;
  };
  hours: { hours: number; layers: number; headline: string; line: string };
  days: { prints: number[]; total: number; line: string; marks: { day: number; label: string }[]; note: string };
  night: {
    byHour: number[];
    headline: string;
    line: string;
    lone: { hour: number; at: string; line: string };
  };
  colours: { figure: string; what: string; layers: { name: string; hex: string; prints: number }[]; line: string };
  longest: { figure: [string, string]; title: string; line: string; photo: string | null; rings: string[] };
  failures: {
    count: number;
    headline: string;
    line: string;
    quote: string;
    quoteLine: string;
    quotePhoto: string | null;
  };
  streak: { count: number; headline: string; line: string; second: string };
  /** The first is the most printed. */
  top: { title: string; prints: number; line: string; photo: string | null }[];
  two: { people: [WrappedPerson, WrappedPerson]; together: string };
  photos: { figure: string; line: string; ids: string[] };
  /** `shares`: how many prints of a hundred worked, came out partly, and failed. */
  pasta: { type: string; lines: string[]; shares: [number, number, number] };
  poster: { figures: { figure: string; what: string }[]; next: string };
}

export interface WrappedPerson {
  name: string;
  figure: string;
  what: string;
  line: string;
}

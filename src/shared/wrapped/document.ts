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
    photo: WrappedPhoto | null;
    after: string;
    failure: string;
    failurePhoto: WrappedPhoto | null;
  };
  /** A layer of the tower is a day of printing. */
  hours: { hours: number; layers: number; headline: string; line: string };
  /** The colours by prints, the most used first. */
  colours: { figure: string; what: string; layers: { name: string; hex: string; prints: number }[]; line: string };
  /** The first is the most printed; a name fits two lines (40 letters). */
  top: { title: string; prints: number; photo: WrappedPhoto | null }[];
  night: { byHour: number[]; headline: string; line: string; lone: { hour: number; line: string } };
  longest: { figure: string; title: string; line: string; photo: WrappedPhoto | null; rings: string[] };
  /** Prints by day from the first one; `marks` are the days to name, by their place in the row. */
  days: {
    prints: number[];
    total: number;
    first: string;
    headline: string;
    line: string;
    marks: { day: number; label: string }[];
  };
  failures: {
    count: number;
    headline: string;
    line: string;
    quote: string;
    quoteLine: string;
    quotePhoto: WrappedPhoto | null;
  };
  streak: { count: number; headline: string; line: string };
  /** `together` is one sentence for each of them, either side of the knot. */
  two: { people: [WrappedPerson, WrappedPerson]; together: [string, string] };
  photos: { figure: string; what: string; line: string; shots: WrappedPhoto[] };
  pasta: { type: string; lines: string[] };
  poster: { figures: { figure: string; what: string }[]; winner: string; next: string };
}

/** A photo of the notebook's: `x` and `y` are what to keep in view, in percent, and `zoom` how close to go. */
export interface WrappedPhoto {
  id: string;
  x?: number;
  y?: number;
  zoom?: number;
}

export interface WrappedPerson {
  name: string;
  figure: string;
  what: string;
  line: string;
}

/** What the server answers: the document, and the size of its film in bytes, once there is one to save (video.ts). */
export type WrappedStory = WrappedDocument & { video?: number | null };

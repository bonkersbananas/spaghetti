import type { WrappedDocument, WrappedPhoto } from "./document.ts";

/** The pictures the invented story asks for, by name; whoever seeds it says which photo each one is. */
export const INVENTED_PHOTOS = [
  "octopus",
  "tugboat",
  "organizer",
  "laptop-stand",
  "headphone-stand",
  "planter",
  "lamp",
  "gear-set",
  "phone-stand",
  "desk-left",
  "spool-holder",
  "parts",
  "clips",
  "printing",
  "spaghetti",
] as const;
export type InventedPhoto = (typeof INVENTED_PHOTOS)[number];

const prints = [
  3, 6, 8, 5, 2, 0, 4, 7, 9, 6, 5, 3, 0, 0, 6, 8, 7, 4, 5, 10, 6, 3, 2, 0, 5, 7, 6, 12, 8, 4, 3, 6, 5, 0, 7, 9, 12, 6,
  4, 5, 2,
];
const total = prints.reduce((sum, count) => sum + count, 0);

/**
 * A story about two people who don't exist and a printer nobody has: the same shape and the same lengths as a real one
 * (a long name, å ä ö, a title on two lines), for the seed, the tests, the styleguide and every published picture.
 */
export const inventedDocument = (idOf: (name: InventedPhoto) => string | null): WrappedDocument => {
  const photo = (name: InventedPhoto, view: Omit<WrappedPhoto, "id"> = {}): WrappedPhoto | null => {
    const id = idOf(name);
    return id ? { id, ...view } : null;
  };
  return {
    names: ["Märta", "Karl Johan"],
    cover: { dates: `The printer’s first ${prints.length} days` },
    first: {
      when: "Saturday, October 10, 18:05",
      figure: "1.2 g",
      line: "Your first print: one tiny tugboat. It floated.",
      photo: photo("tugboat"),
      after: "48 minutes later",
      failure: "The first failure. It was the holder for the filament, of all things.",
      failurePhoto: photo("spaghetti", { x: 26, y: 40, zoom: 1.7 }),
    },
    hours: {
      hours: 418,
      layers: 18,
      headline: "17 days and 10 hours, end to end",
      line: "The printer has been busy 42 % of the time you have had it.",
    },
    colours: {
      figure: "28",
      what: "colours, give or take",
      layers: [
        { name: "Tomatröd", hex: "#e5341f", prints: 61 },
        { name: "Signal White", hex: "#ffffff", prints: 44 },
        { name: "Ink", hex: "#000000", prints: 29 },
        { name: "Pistachio", hex: "#a9c56b", prints: 22 },
        { name: "Himmelsblå", hex: "#5fb4e6", prints: 17 },
      ],
      line: "The white spool ran out twice.",
    },
    top: [
      { title: "Drawer bins, 42 mm grid", prints: 21, photo: photo("organizer") },
      { title: "Stand för hörlurar", prints: 11, photo: photo("headphone-stand") },
      { title: "Roller spool holder with bearings", prints: 8, photo: photo("spool-holder") },
      { title: "Bath tugboat", prints: 7, photo: photo("tugboat") },
      { title: "Laptop stand", prints: 6, photo: photo("laptop-stand") },
    ],
    night: {
      byHour: [5, 2, 0, 0, 0, 1, 3, 6, 8, 5, 7, 9, 12, 8, 10, 7, 9, 13, 11, 16, 27, 22, 18, 11],
      headline: "20:00",
      line: "More prints started in this hour than in any other: 27.",
      lone: { hour: 5, line: "One started at 05:15. It was for the cat." },
    },
    longest: {
      figure: "21 h 07 min",
      title: "Lighthouse for Märta’s desk",
      line: "Your longest print, in six colours. On at 20:12, off at 17:19 the next day.",
      photo: photo("lamp"),
      rings: ["#5fb4e6", "#ffffff", "#000000", "#e5341f", "#a9c56b", "#f0b53a"],
    },
    days: {
      prints,
      total,
      first: "Oct 10",
      headline: "Father’s Day tied for first, with 12 prints",
      line: "88 different things, on 36 of 41 days",
      marks: [
        { day: 27, label: "Nov 6" },
        { day: 36, label: "Nov 15" },
      ],
    },
    failures: {
      count: 14,
      headline: "failures",
      line: "6 of them real spaghetti. 3 flew off the plate. One managed both.",
      quote: "It was supposed to be a horse 🙈",
      quoteLine: "Not a failure, though. Partly right.",
      quotePhoto: photo("octopus"),
    },
    streak: {
      count: 87,
      headline: "prints without a failure",
      line: "October 21 to November 5. Fifteen days without spaghetti.",
    },
    two: {
      people: [
        { name: "Märta", figure: "164", what: "ideas", line: "and the verdict on 121 prints" },
        { name: "Karl Johan", figure: "31", what: "spools", line: "and all 12 things you ran out of" },
      ],
      together: ["One of you draws it.", "The other one finds the nozzle."],
    },
    photos: {
      figure: "231",
      what: "pictures by the printer",
      line: "About 140 by the two of you. These are yours.",
      shots: INVENTED_PHOTOS.slice(0, 14)
        .map((name) => photo(name))
        .filter((shot) => shot !== null),
    },
    pasta: {
      type: "Al forno",
      lines: [
        "Slow to start, golden at the edges.",
        "68 % came out right, 24 % partly and 8 % as spaghetti.",
        "You start things after dinner, and 19 of them were still going at midnight.",
      ],
    },
    poster: {
      figures: [
        { figure: String(total), what: "prints" },
        { figure: "418", what: "hours" },
        { figure: "87", what: "without a failure" },
      ],
      winner: "Drawer bins, 21 times",
      next: "96 ideas still simmering for 2027",
    },
  };
};

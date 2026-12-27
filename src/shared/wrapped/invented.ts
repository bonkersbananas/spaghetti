import type { WrappedDocument } from "./document.ts";

/** The pictures the invented story asks for, by name; whoever seeds it says which photo each one is. */
export const INVENTED_PHOTOS = [
  "tugboat",
  "spaghetti",
  "octopus",
  "organizer",
  "laptop-stand",
  "spool-holder",
  "gear-set",
  "planter",
  "lamp",
  "headphone-stand",
  "phone-stand",
  "desk-left",
  "desk-right",
  "parts",
  "printing",
  "clips",
] as const;
export type InventedPhoto = (typeof INVENTED_PHOTOS)[number];

const prints = [
  3, 6, 8, 5, 2, 0, 4, 7, 9, 6, 5, 3, 0, 0, 6, 8, 7, 4, 5, 10, 6, 3, 2, 0, 5, 7, 6, 12, 8, 4, 3, 6, 5, 0, 7, 9, 12, 6,
  4, 5, 2,
];

/**
 * A story about two people who don't exist and a printer nobody has: the same shape and the same lengths as a real one
 * (a long name, å ä ö, a title that doesn't fit), for the seed, the tests, the styleguide and every published picture.
 */
export const inventedDocument = (photo: (name: InventedPhoto) => string | null): WrappedDocument => ({
  names: ["Märta", "Karl Johan"],
  cover: { dates: `The printer’s first ${prints.length} days` },
  first: {
    when: "Saturday, October 10, 18:05",
    figure: "1.2 g",
    line: "Your first print: one tiny tugboat. It floated.",
    photo: photo("tugboat"),
    after: "48 minutes later",
    failure: "The first failure. It was the holder for the filament, of all things.",
    failurePhoto: photo("spaghetti"),
  },
  hours: {
    hours: 418,
    layers: 18,
    headline: "17 days and 10 hours without a pause",
    line: "The printer has been busy 42 % of all the time since.",
  },
  days: {
    prints,
    total: prints.reduce((sum, count) => sum + count, 0),
    line: "of 88 different things, on 36 of 41 days",
    marks: [
      { day: 27, label: "Nov 6" },
      { day: 36, label: "Nov 15" },
    ],
    note: "Two days share first place with 12 prints each. One of them was Father’s Day.",
  },
  night: {
    byHour: [4, 2, 0, 0, 0, 1, 3, 6, 8, 5, 7, 9, 12, 8, 10, 7, 9, 13, 11, 16, 27, 22, 18, 11],
    headline: "20–21",
    line: "More prints started here than in any other hour of the day: 27.",
    lone: { hour: 5, at: "05:15", line: "One started at 05:15. It was a bat." },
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
  longest: {
    figure: ["21 h", "07 min"],
    title: "Lighthouse for Märta’s desk",
    line: "Your longest print, in six colours. It went on at 19:12 and came off at 16:19 the next day.",
    photo: photo("lamp"),
    rings: ["#5fb4e6", "#ffffff", "#000000", "#e5341f", "#a9c56b", "#f0b53a"],
  },
  failures: {
    count: 14,
    headline: "failures",
    line: "6 of them real spaghetti. 3 flew off the plate. One managed both.",
    quote: "It was supposed to be a horse 🙈",
    quoteLine: "It came out partly right.",
    quotePhoto: photo("octopus"),
  },
  streak: {
    count: 87,
    headline: "in a row without a failure",
    line: "October 21 to November 5. Fifteen days without spaghetti.",
    second: "In October, 19 in a row came out right. 12 of them were drawer bins.",
  },
  top: [
    { title: "Drawer bins, 42 mm grid", prints: 21, line: "38 hours", photo: photo("organizer") },
    { title: "Stand för hörlurar", prints: 11, line: "", photo: photo("headphone-stand") },
    {
      title: "Roller spool holder with bearings and quick-swap hubs",
      prints: 8,
      line: "",
      photo: photo("spool-holder"),
    },
    { title: "Bath tugboat", prints: 7, line: "", photo: photo("tugboat") },
    { title: "Laptop stand", prints: 6, line: "", photo: photo("laptop-stand") },
  ],
  two: {
    people: [
      { name: "Märta", figure: "164", what: "ideas", line: "and 512 photos to go with them" },
      {
        name: "Karl Johan",
        figure: "31",
        what: "of 38 spools",
        line: "on the shelf, and all but one of the printer’s services so far",
      },
    ],
    together: "One of you draws it. The other one finds the nozzle.",
  },
  photos: {
    figure: "640",
    line: "photos since October 2. Here are the good ones.",
    ids: INVENTED_PHOTOS.concat(INVENTED_PHOTOS.slice(0, 8))
      .map(photo)
      .filter((id) => id !== null),
  },
  pasta: {
    type: "Al forno",
    lines: [
      "Slow to start, golden at the edges.",
      "68 % came out right, 24 % partly and 8 % as spaghetti.",
      "You start things after dinner, and 19 of them were still going at midnight.",
    ],
    shares: [68, 24, 8],
  },
  poster: {
    figures: [
      { figure: String(prints.reduce((sum, count) => sum + count, 0)), what: "prints" },
      { figure: "418", what: "hours" },
      { figure: "88", what: "things" },
      { figure: "87", what: "in a row" },
    ],
    next: "96 ideas still simmering for 2027",
  },
});

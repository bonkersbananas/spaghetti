import type { MatchCandidate } from "../../src/shared/print-match.ts";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** A build two people have had going for days, with nothing in it but what is said. */
export const someone = (
  now: number,
  over: Partial<MatchCandidate> & Pick<MatchCandidate, "id" | "title">,
): MatchCandidate => ({
  stage: "building",
  startedAt: now - 5 * DAY,
  madeAt: now - 6 * DAY,
  attempts: over.prints?.length ?? 1,
  files: [],
  sends: [],
  ...over,
});

/** Everyday things: what it is called, its files with the slicer's minutes, and hours since one was taken away. */
export const THINGS: ReadonlyArray<{ title: string; files: Array<[string, number]>; sentHoursAgo?: number }> = [
  { title: "Herb planter", files: [["planter-v2.3mf", 182]] },
  { title: "Skadis hooks", files: [["skadis-hook-25mm.3mf", 34]], sentHoursAgo: 30 },
  {
    title: "Desk cable tray",
    files: [
      ["cable-tray-left.3mf", 95],
      ["cable-tray-right.3mf", 97],
    ],
  },
  { title: "Tea box with a lid", files: [["tea-box-lid.3mf", 23]] },
  { title: "Reading lamp shade", files: [["lampshade_ribbed.3mf", 240]], sentHoursAgo: 2 },
  { title: "Bike light mount", files: [["bike-mount-31mm.3mf", 52]] },
  {
    title: "Cookie cutters, forest",
    files: [
      ["fox-cutter.3mf", 18],
      ["hedgehog-cutter.3mf", 16],
    ],
  },
  { title: "Tugboat for the bath", files: [["tugboat_v3.3mf", 58]] },
  {
    title: "Spice rack",
    files: [
      ["spice-rack-end.3mf", 130],
      ["spice-rack-shelf.3mf", 118],
    ],
    sentHoursAgo: 5,
  },
  { title: "Plant labels", files: [["labels-basil-mint.3mf", 12]] },
  { title: "Toothbrush holder", files: [["toothbrush-stand.3mf", 74]] },
  {
    title: "Dice tower",
    files: [
      ["dice-tower-upper.3mf", 205],
      ["dice-tower-tray.3mf", 88],
    ],
  },
  { title: "Napkin rings", files: [["napkin-ring-wave.3mf", 27]] },
  { title: "Key hanger", files: [["key-hanger-oak-leaf.3mf", 50]], sentHoursAgo: 11 },
  {
    title: "Drawer dividers",
    files: [
      ["divider-120.3mf", 41],
      ["divider-160.3mf", 53],
    ],
  },
  {
    title: "Bird feeder",
    files: [
      ["feeder-roof.3mf", 160],
      ["feeder-bowl.3mf", 143],
    ],
  },
];

const IDEAS = [
  "Soap dish that drains",
  "Marble run",
  "Umbrella stand foot",
  "Phone stand for the kitchen",
  "Snowflake garland",
  "Coat hook, whale tail",
  "Seed sorter",
  "Bookend, cat silhouette",
  "Bag clips",
  "Sewing bobbin case",
  "Wall vase",
  "Headphone hanger",
  "Chess set, low poly",
  "Egg cups",
  "Pen tray",
  "Window latch spare",
  "Paint brush rest",
  "Camera lens cap",
  "Door stop wedge",
  "Puzzle cube",
  "Compost bin clip",
  "Coin sorter",
];

/** A few dozen unrelated ideas and builds, with files, estimates and downloads. Nothing here is what a test prints. */
export function notebook(now: number): MatchCandidate[] {
  const builds = THINGS.map(({ title, files, sentHoursAgo }, i) => {
    const kept = files.map(([name, estimatedMinutes], n) => ({
      id: `build-${i}-file-${n}`,
      name,
      estimatedMinutes,
      addedAt: now - (4 + i) * DAY,
    }));
    return someone(now, {
      id: `build-${i}`,
      title,
      startedAt: now - (3 + i) * DAY,
      madeAt: now - (5 + i) * DAY,
      attempts: i % 3,
      files: kept,
      prints: kept.slice(0, i % 3).map((file, n) => ({ name: file.name.replace(".3mf", ""), attempt: n + 1 })),
      sends:
        sentHoursAgo === undefined
          ? []
          : [{ fileId: `build-${i}-file-0`, at: now - sentHoursAgo * HOUR, how: "studio" as const }],
    });
  });
  const ideas = IDEAS.map((title, i) =>
    someone(now, {
      id: `idea-${i}`,
      title,
      stage: "idea",
      startedAt: null,
      madeAt: now - (i + 1) * 9 * HOUR,
      attempts: 0,
      // Every third idea links a model someone has kept with it already.
      files:
        i % 3 === 0
          ? [{ id: `idea-${i}-file`, name: `model-${title.split(/\W/)[0]}.3mf`, estimatedMinutes: 20 + i * 9 }]
          : [],
    }),
  );
  return [...builds, ...ideas];
}

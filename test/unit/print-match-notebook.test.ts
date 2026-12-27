/**
 * The matcher's exact-name rules (decisions 0091, 0096, 0107) in a notebook as full as a real one (decision 0108). In an
 * empty notebook every rule that files "when nothing else has anything going for it" works; among a few dozen builds
 * with files, estimates and downloads, something nearly always has.
 */
import { describe, expect, it } from "vitest";
import { type MatchCandidate, type PrintFacts, placePrint, scorePrint } from "../../src/shared/print-match.ts";
import { DAY, HOUR, MINUTE, notebook, someone } from "../helpers/notebook.ts";

const START = Date.UTC(2026, 11, 25, 15, 0);
const GECKO = "Pocket_Gecko_Buddy";
const SLIDE_BOX = "Tuck-away slide box";

const noise = notebook(START);
const placed = (print: Partial<PrintFacts>, candidates: MatchCandidate[]) => {
  const all = [...candidates, ...noise];
  const unplaced = new Set(all.filter((one) => one.unplaced && !one.reopened).map((one) => one.id));
  const facts = { name: null, startedAt: START, ...print };
  return placePrint(scorePrint(facts, all), unplaced, all);
};

/** The build the printer made for a print that still asks which build it is. */
const asking = (id: string, name: string, ago: number, over: Partial<MatchCandidate> = {}) =>
  someone(START, {
    id,
    title: name.replaceAll("_", " "),
    startedAt: START - ago,
    madeAt: START - ago,
    attempts: 1,
    unplaced: true,
    placedAt: START - ago,
    prints: [{ name, attempt: 1, own: true, at: START - ago }],
    ...over,
  });

const idea = (id: string, title: string, over: Partial<MatchCandidate> = {}) =>
  someone(START, { id, title, stage: "idea", startedAt: null, madeAt: START - 9 * DAY, attempts: 0, ...over });

describe("the notebook itself", () => {
  it("has a few dozen ideas and builds, and an estimate near any ordinary print's", () => {
    expect(noise.length).toBeGreaterThanOrEqual(36);
    for (const estimateMinutes of [21, 35, 54, 95, 180]) {
      const near = scorePrint({ name: GECKO, startedAt: START, estimateMinutes }, noise);
      expect(near.some((one) => one.reasons.some((reason) => reason.kind === "estimate"))).toBe(true);
    }
  });
  it("holds nothing a gecko or a slide box would be filed in", () => {
    for (const name of [GECKO, SLIDE_BOX]) {
      for (let estimateMinutes = 5; estimateMinutes < 400; estimateMinutes += 7) {
        expect(placed({ name, estimateMinutes }, []).kind).not.toBe("match");
      }
    }
  });
});

describe("Dec 25-26: an identical reprint joins its build past builds that only take as long (decision 0108)", () => {
  it("the second gecko (54 min), with three files of 50 to 58 minutes elsewhere", () => {
    expect(placed({ name: GECKO, estimateMinutes: 54 }, [asking("gecko", GECKO, 3 * HOUR)])).toMatchObject({
      kind: "match",
      best: {
        itemId: "gecko",
        reasons: [{ kind: "printed", exact: true, own: true }, { kind: "title" }, { kind: "run" }],
      },
    });
  });
  it("the second slide box (21 min), with one file of 23 minutes elsewhere", () => {
    expect(placed({ name: SLIDE_BOX, estimateMinutes: 21 }, [asking("box", SLIDE_BOX, 2 * HOUR)])).toMatchObject({
      kind: "match",
      best: { itemId: "box" },
    });
  });
  it("joins whatever the estimate is", () => {
    for (let estimateMinutes = 5; estimateMinutes < 400; estimateMinutes += 7) {
      expect(placed({ name: GECKO, estimateMinutes }, [asking("gecko", GECKO, HOUR)]).kind).toBe("match");
    }
  });
});

describe("an estimate alone is no rival to the other exact names either", () => {
  it("files a print in the idea of its name (0091)", () => {
    expect(placed({ name: GECKO, estimateMinutes: 54 }, [idea("i", "Pocket gecko buddy")])).toMatchObject({
      kind: "match",
      best: { itemId: "i", reasons: [{ kind: "title", exact: true }] },
    });
  });
  it("files a reprint in the build that holds the first print (0096)", () => {
    const holder = someone(START, { id: "b", title: "For the shelf", prints: [{ name: GECKO, attempt: 1 }] });
    expect(placed({ name: GECKO, estimateMinutes: 54 }, [holder])).toMatchObject({
      kind: "match",
      best: { itemId: "b", reasons: [{ kind: "printed", exact: true }] },
    });
  });
  it("files it in the idea of its name (0091) ahead of the printer's build that asks, as before", () => {
    const both = [asking("gecko", GECKO, HOUR), idea("i", "Pocket gecko buddy")];
    expect(placed({ name: GECKO, estimateMinutes: 54 }, both)).toMatchObject({ kind: "match", best: { itemId: "i" } });
  });
  it("still backs up a name by points: an earlier print of a one-word name and its estimate file", () => {
    const ring = someone(START, {
      id: "ring",
      title: "Other",
      prints: [{ name: "Ring", attempt: 1 }],
      files: [{ id: "r", name: "band.3mf", estimatedMinutes: 9 }],
    });
    expect(placed({ name: "Ring", estimateMinutes: 9 }, [ring]).kind).toBe("match");
    expect(placed({ name: "Ring" }, [ring]).kind).toBe("ask");
  });
});

/** Builds with something going for a print of the gecko's name, but none that has its name. */
const nameless: Array<[string, MatchCandidate]> = [
  [
    "an unrelated file taken away minutes before",
    someone(START, {
      id: "r",
      title: "Desk lamp",
      files: [{ id: "f", name: "lamp-foot.3mf" }],
      sends: [{ fileId: "f", at: START - 5 * MINUTE, how: "studio" }],
    }),
  ],
  [
    "a file sharing one word, taken away the day before",
    someone(START, {
      id: "r",
      title: "Terrarium",
      files: [{ id: "f", name: "gecko-feeding-dish.3mf" }],
      sends: [{ fileId: "f", at: START - 20 * HOUR, how: "download" }],
    }),
  ],
  ["a title much like it (words)", someone(START, { id: "r", title: "Pocket gecko buddy stand" })],
  [
    "a file much like it (like-file)",
    someone(START, { id: "r", title: "Zoo", files: [{ id: "f", name: "pocket-gecko-buddy-stand.3mf" }] }),
  ],
  [
    "an earlier print much like it (like printed)",
    someone(START, { id: "r", title: "Zoo", prints: [{ name: "Pocket_Gecko_Buddy_stand", attempt: 1 }] }),
  ],
  [
    "a build started moments before, with a word in common",
    someone(START, { id: "r", title: "Gecko family", startedAt: START - 5 * MINUTE, attempts: 0 }),
  ],
];

describe("only a build that has the name keeps a reprint from the build that still asks (0107, amended)", () => {
  it.each(nameless)("joins past %s", (_what, rival) => {
    // The rival does have something firm: it is not simply nothing.
    const [scored] = scorePrint({ name: GECKO, startedAt: START }, [rival]);
    expect(scored?.score).toBeGreaterThan(0);
    expect(placed({ name: GECKO, estimateMinutes: 54 }, [asking("gecko", GECKO, HOUR), rival])).toMatchObject({
      kind: "match",
      best: { itemId: "gecko" },
    });
  });
  it.each(nameless)("0091 and 0096 file for good, so they still ask with %s", (_what, rival) => {
    const holder = someone(START, { id: "b", title: "For the shelf", prints: [{ name: GECKO, attempt: 1 }] });
    expect(placed({ name: GECKO }, [holder, rival]).kind).toBe("ask");
    expect(placed({ name: GECKO }, [idea("i", "Pocket gecko buddy"), rival]).kind).toBe("ask");
  });
});

describe("it still asks when it should (decision 0108)", () => {
  it.each<[string, MatchCandidate]>([
    ["a file of the name", someone(START, { id: "r", title: "Zoo", files: [{ id: "f", name: `${GECKO}.3mf` }] })],
    ["a copy of the file", someone(START, { id: "r", title: "Zoo", files: [{ id: "f", name: `${GECKO}-2.3mf` }] })],
    ["the title", someone(START, { id: "r", title: "Pocket gecko buddy" })],
    ["the title, an idea with a print in it", idea("r", "Pocket gecko buddy", { attempts: 1 })],
    ["a print of the name", someone(START, { id: "r", title: "Zoo", prints: [{ name: GECKO, attempt: 1 }] })],
  ])("when another build has %s, for one asking build and for two", (_what, rival) => {
    const first = asking("a", GECKO, 5 * HOUR);
    expect(placed({ name: GECKO, estimateMinutes: 54 }, [first, rival]).kind).toBe("ask");
    expect(placed({ name: GECKO, estimateMinutes: 54 }, [first, asking("b", GECKO, HOUR), rival]).kind).toBe("ask");
  });
  it("when a person put a model of the name in the asking build (0093): it is judged by that model alone", () => {
    const reopened = asking("gecko", GECKO, HOUR, {
      reopened: true,
      files: [{ id: "m", name: `${GECKO}.3mf`, addedAt: START - 30 * MINUTE }],
    });
    expect(placed({ name: GECKO, estimateMinutes: 54 }, [reopened]).kind).toBe("ask");
    // And it is a rival of another asking build of the name.
    expect(placed({ name: GECKO, estimateMinutes: 54 }, [reopened, asking("b", GECKO, 2 * HOUR)]).kind).toBe("ask");
  });
  it("when a person put another model in the asking build: its own print's name takes nothing", () => {
    const reopened = asking("gecko", GECKO, HOUR, {
      reopened: true,
      files: [{ id: "m", name: "lamp-foot.3mf", addedAt: START - 30 * MINUTE }],
    });
    expect(placed({ name: GECKO, estimateMinutes: 54 }, [reopened]).kind).not.toBe("match");
  });
  it("when the name differs by a version or a number", () => {
    expect(placed({ name: "gecko-buddy-v3" }, [asking("a", "gecko-buddy-v2", HOUR)]).kind).not.toBe("match");
    expect(placed({ name: "gecko buddy 40mm" }, [asking("a", "gecko buddy 60mm", HOUR)]).kind).not.toBe("match");
  });
  it("when the earlier print is more than 7 days old, or both are", () => {
    const old = asking("a", GECKO, 7 * DAY + HOUR);
    expect(placed({ name: GECKO, estimateMinutes: 54 }, [old]).kind).not.toBe("match");
    expect(placed({ name: GECKO }, [old, asking("b", GECKO, 8 * DAY)]).kind).not.toBe("match");
  });
});

describe("several of the printer's builds that ask, all of the very same name (decision 0108)", () => {
  it("joins the oldest, in whatever order they come and whatever else they score", () => {
    const three = [
      asking("c", SLIDE_BOX, 2 * HOUR),
      asking("a", SLIDE_BOX, 26 * HOUR),
      // Scores more: its own print's file takes as long, too.
      asking("b", SLIDE_BOX, 3 * HOUR, { files: [{ id: "f", name: "plate.3mf", estimatedMinutes: 35, attempt: 1 }] }),
    ];
    for (const order of [three, [...three].reverse(), [...three.slice(1), ...three.slice(0, 1)]]) {
      expect(placed({ name: SLIDE_BOX, estimateMinutes: 35 }, order)).toMatchObject({
        kind: "match",
        best: { itemId: "a" },
      });
    }
  });
  it("still joins the oldest after a person moved a newer one's print into it", () => {
    const oldest = asking("a", GECKO, DAY, {
      attempts: 2,
      prints: [
        { name: GECKO, attempt: 2 },
        { name: GECKO, attempt: 1, own: true, at: START - DAY },
      ],
    });
    for (const others of [[], [asking("b", GECKO, HOUR)]]) {
      expect(placed({ name: GECKO, estimateMinutes: 54 }, [...others, oldest])).toMatchObject({
        kind: "match",
        best: { itemId: "a", reasons: [{ kind: "printed", attempt: 1, own: true }, { kind: "title" }] },
      });
    }
  });
  it("joins the oldest still within the 7 days", () => {
    const builds = [asking("old", GECKO, 9 * DAY), asking("mid", GECKO, 2 * DAY), asking("new", GECKO, HOUR)];
    expect(placed({ name: GECKO }, builds)).toMatchObject({ kind: "match", best: { itemId: "mid" } });
  });
});

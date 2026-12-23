import { describe, expect, it } from "vitest";
import {
  bridgeTitle,
  coreKey,
  filedWords,
  looseKey,
  type MatchCandidate,
  type PrintFacts,
  placePrint,
  printKey,
  readableTitle,
  rowWords,
  scorePrint,
  sharedWords,
  shownName,
} from "../../src/shared/print-match.ts";

const MINUTE = 60_000;
/** Nov 21 2026, 19:29 in Stockholm: when Carl Oscar's fit-test ring began. */
const START = 1795285756492;

const build = (over: Partial<MatchCandidate> & Pick<MatchCandidate, "id">): MatchCandidate => ({
  title: null,
  stage: "building",
  startedAt: START - 3 * 24 * 60 * MINUTE,
  attempts: 2,
  files: [],
  sends: [],
  ...over,
});

/** The workshop as it was that evening: the glass markers just started, and a few other builds going. */
const glassMarkers = build({
  id: "glass",
  title: "UÖBF glass markers",
  startedAt: START - 26_000,
  attempts: 0,
  files: [
    { id: "marker-file", name: "UOBF-glass-marker.3mf", estimatedMinutes: 50 },
    { id: "ring-file", name: "UOBF-fit-test-ring.3mf", estimatedMinutes: 9 },
  ],
});
const tugboat = build({
  id: "tug",
  title: "Tugboat for Mila",
  files: [{ id: "tug-file", name: "tugboat_v3.gcode.3mf", estimatedMinutes: 182, attempt: 2 }],
});
const hooks = build({
  id: "hooks",
  title: "Skadis hooks",
  files: [{ id: "hook-file", name: "skadis-hook-25mm_plate_2.gcode.3mf", estimatedMinutes: 34, attempt: 1 }],
});
const workshop = [tugboat, glassMarkers, hooks];

const ring: PrintFacts = { name: "UOBF-fit-test-ring(2)", startedAt: START };

describe("printKey", () => {
  it.each([
    ["UOBF-fit-test-ring(2)", "uobf fit test ring"],
    ["UOBF-fit-test-ring.3mf", "uobf fit test ring"],
    ["UÖBF glass markers", "uobf glass markers"],
    ["UOBF-fit-test-ring.gcode (1).3mf", "uobf fit test ring"],
    ["UOBF-fit-test-ring(2).gcode.3mf", "uobf fit test ring"],
    ["/sdcard/cache/Skadis_hook_25mm_plate_2.gcode.3mf", "skadis hook 25mm"],
    ["bracket v2 copy.stl", "bracket v2"],
    ["Metadata/plate_1.gcode", ""],
    ["Smörgåsbräda – hållare", "smorgasbrada hallare"],
    ["", ""],
  ])("%s → %s", (name, key) => {
    expect(printKey(name)).toBe(key);
  });
});

describe("Carl Oscar's fit-test ring", () => {
  it("goes straight into the glass markers: same file as the one kept there, in a build started just before", () => {
    const scored = scorePrint(ring, workshop);
    expect(scored[0]).toMatchObject({ itemId: "glass", score: 70 });
    expect(scored[0]?.reasons.map((reason) => reason.kind)).toEqual(["file", "fresh"]);
    expect(placePrint(scored)).toMatchObject({ kind: "match", best: { itemId: "glass" } });
    expect(filedWords(scored[0]?.reasons ?? [])).toBe("Filed here: it printed UOBF-fit-test-ring, this build's file.");
  });

  it("says it was opened in Bambu Studio just before, when it was", () => {
    const sent = { ...glassMarkers, sends: [{ fileId: "ring-file", at: START - 20_000, how: "studio" as const }] };
    const scored = scorePrint(ring, [tugboat, sent, hooks]);
    expect(scored[0]).toMatchObject({ itemId: "glass", score: 115 });
    expect(filedWords(scored[0]?.reasons ?? [])).toBe(
      "Filed here: it printed UOBF-fit-test-ring, this build's file, opened in Bambu Studio just before it began.",
    );
    expect(rowWords(scored[0]?.reasons ?? [])).toBe("Same file: UOBF-fit-test-ring");
  });

  it("says the strongest reason, in a sentence for the print and a few words for a row", () => {
    const bracket = build({ id: "bracket", title: "bracket", files: [{ id: "b", name: "bracket.3mf" }] });
    const [best] = scorePrint({ name: "bracket", startedAt: START }, [bracket]);
    expect(best?.reasons.map((reason) => reason.kind)).toEqual(["file", "title"]);
    expect(filedWords(best?.reasons ?? [])).toBe("Filed here: it printed bracket, this build's file.");
    expect(rowWords(best?.reasons ?? [])).toBe("Same file: bracket");
  });

  it("says once what every offer has in common", () => {
    const file = { kind: "file" as const, file: "planter-v2.gcode.3mf" };
    expect(sharedWords([{ reasons: [file] }, { reasons: [file, { kind: "fresh" }] }])).toBe("Both print planter-v2.");
    expect(sharedWords([{ reasons: [file] }, { reasons: [file] }, { reasons: [file] }])).toBe(
      "All three print planter-v2.",
    );
    expect(sharedWords([{ reasons: [file] }, { reasons: [{ kind: "title" }] }])).toBeNull();
    expect(sharedWords([{ reasons: [file] }])).toBeNull();
  });

  it.each([
    ["UOBF-fit-test-ring.3mf", "UOBF-fit-test-ring"],
    ["/sdcard/cache/bath-boat.gcode.3mf", "bath-boat"],
    ["tugboat_v3.gcode", "tugboat_v3"],
    ["Benchy.STL", "Benchy"],
  ])("shows %s as %s", (name, shown) => {
    expect(shownName(name)).toBe(shown);
  });

  it.each([
    // Bambu's copy number goes, hyphens and underscores are spaces, the first letter is a capital.
    ["UOBF-fit-test-ring(2)", "UOBF fit test ring"],
    ["spaghetti-mascot-tomato-40mm-v2(2)", "Spaghetti mascot tomato 40mm v2"],
    ["/sdcard/cache/UOBF-fit-test-ring(2).gcode.3mf", "UOBF fit test ring"],
    ["bath-boat (1).3mf", "Bath boat"],
    ["planter-v2(2)(1)", "Planter v2"],
    ["bracket_v2.gcode.3mf", "Bracket v2"],
    ["Desk  hook__final", "Desk hook final"],
    ["öresund-bridge", "Öresund bridge"],
    // Only a trailing number in parentheses is a copy: words in parentheses stay, and so does the rest's case.
    ["Smiley Box (print in place)", "Smiley Box (print in place)"],
    ["3DBenchy", "3DBenchy"],
    // '+' joining words is a space; ' + ' with spaces is a real plus; a mangled ".3mf" ending ("+3+mf") goes.
    ["X+and+P+Series+Poop+Tray.3mf", "X and P Series Poop Tray"],
    ["Contenitori+Impilabili+v2+altezze.3mf", "Contenitori Impilabili v2 altezze"],
    ["Keychain Chain + Key Ring", "Keychain Chain + Key Ring"],
    ["Base - salt keeper + Lid - rimming dish", "Base salt keeper + Lid rimming dish"],
    ["robot+ramp+3+mf", "Robot ramp"],
    ["robot+ramp+3mf", "Robot ramp"],
    ["C++ holder", "C++ holder"],
    // Copy number, '+' ending and real extension in any order.
    ["Custom+Name+Plate+3mf(4)", "Custom Name Plate"],
    ["Custom+Name+Plate+3+mf (2)(3)", "Custom Name Plate"],
    ["x(4).3mf", "X"],
    ["x.3mf(4)", "X"],
    ["x.gcode.3mf", "X"],
    ["Boing!+Frog", "Boing! Frog"],
    ["Model (2) of the bridge", "Model (2) of the bridge"],
  ])("titles a build the printer makes for %s as %s", (name, title) => {
    expect(readableTitle(name)).toBe(title);
  });

  it.each(["", "  ", ".gcode.3mf", "(2)", "--__"])("titles nothing when %j says nothing", (name) => {
    expect(readableTitle(name)).toBeNull();
  });

  it("asks when the build was started yesterday: a name alone is a suggestion, not a match", () => {
    const older = { ...glassMarkers, startedAt: START - 26 * 60 * MINUTE };
    const scored = scorePrint(ring, [tugboat, older, hooks]);
    expect(scored[0]).toMatchObject({ itemId: "glass", score: 60 });
    expect(placePrint(scored)).toMatchObject({ kind: "ask", suggestions: [{ itemId: "glass" }] });
  });

  it("asks between two builds that both keep the ring", () => {
    const spare = build({
      id: "spare",
      title: "Spare markers",
      attempts: 1,
      files: [{ id: "spare-ring", name: "UOBF fit test ring.3mf" }],
    });
    const placement = placePrint(scorePrint(ring, [glassMarkers, spare]));
    expect(placement.kind).toBe("ask");
    if (placement.kind === "ask") expect(placement.suggestions.map((s) => s.itemId)).toEqual(["glass", "spare"]);
  });
});

describe("names", () => {
  it("knows an attempt's file and says which attempt printed it", () => {
    const scored = scorePrint({ name: "tugboat_v3", startedAt: START }, workshop);
    expect(scored[0]).toMatchObject({ itemId: "tug", reasons: [{ kind: "file", attempt: 2 }] });
    expect(filedWords(scored[0]?.reasons ?? [])).toBe("Filed here: it printed tugboat_v3, as attempt 2 did.");
    expect(rowWords(scored[0]?.reasons ?? [])).toBe("Attempt 2 printed tugboat_v3");
  });

  it("drops the plate from a job's name", () => {
    expect(scorePrint({ name: "skadis-hook-25mm_plate_2", startedAt: START }, workshop)[0]?.itemId).toBe("hooks");
  });

  it("takes a browser's numbered copy as very likely the same file", () => {
    const [best] = scorePrint({ name: "tugboat_v3-2", startedAt: START }, workshop);
    expect(best).toMatchObject({ itemId: "tug", score: 50 });
  });

  it("matches a build named like the print, without a file", () => {
    const benchy = build({ id: "benchy", title: "3DBenchy" });
    const [best] = scorePrint({ name: "3DBenchy", startedAt: START }, [benchy]);
    expect(best).toMatchObject({ itemId: "benchy", reasons: [{ kind: "title" }] });
    expect(filedWords(best?.reasons ?? [])).toBe("Filed here: it has this build's name.");
  });

  it("finds a file named much like it, but only suggests it", () => {
    const [best] = scorePrint({ name: "UOBF fit test ring v2", startedAt: START }, workshop);
    expect(best?.itemId).toBe("glass");
    expect(best?.reasons[0]).toMatchObject({ kind: "like-file", file: "UOBF-fit-test-ring.3mf" });
    expect(placePrint(scorePrint({ name: "UOBF fit test ring v2", startedAt: START }, workshop)).kind).toBe("ask");
  });

  it("makes nothing of a name that says nothing", () => {
    const untitled = build({ id: "u", title: "Untitled", files: [{ id: "f", name: "Untitled.3mf" }] });
    expect(scorePrint({ name: "Untitled", startedAt: START }, [untitled])).toEqual([]);
    expect(placePrint([])).toEqual({ kind: "none" });
  });

  it.each(["Untitled 2", "Model 3", "Part 2", "untitled"])(
    "makes nothing of %s, a copy of a name that says nothing",
    (name) => {
      const plain = build({ id: "plain", title: "Desk", files: [{ id: "u", name: "Untitled.3mf" }] });
      const numbered = build({ id: "numbered", title: "Shelf", files: [{ id: "u2", name: "Model 2.3mf" }] });
      expect(scorePrint({ name, startedAt: START }, [plain, numbered])).toEqual([]);
    },
  );

  it("starts a build of its own for a print nothing knows", () => {
    expect(placePrint(scorePrint({ name: "cable-clip", startedAt: START }, workshop))).toEqual({ kind: "none" });
  });
});

describe("other signals", () => {
  it("counts a download hours before for less than one minutes before", () => {
    const soon = { ...tugboat, sends: [{ fileId: "tug-file", at: START - 10 * MINUTE, how: "download" as const }] };
    const hours = {
      ...tugboat,
      sends: [{ fileId: "tug-file", at: START - 2 * 60 * MINUTE, how: "download" as const }],
    };
    const day = { ...tugboat, sends: [{ fileId: "tug-file", at: START - 20 * 60 * MINUTE, how: "download" as const }] };
    const later = { ...tugboat, sends: [{ fileId: "tug-file", at: START + 30 * MINUTE, how: "download" as const }] };
    // A print whose name says nothing: what was taken away just before is all there is to go on.
    const print = { name: "Untitled", startedAt: START };
    expect(scorePrint(print, [soon])[0]?.score).toBe(45);
    expect(scorePrint(print, [hours])[0]?.score).toBe(25);
    expect(scorePrint(print, [day])[0]?.score).toBe(10);
    expect(scorePrint(print, [later])).toEqual([]);
    expect(filedWords(scorePrint(print, [soon])[0]?.reasons ?? [])).toBe(
      "Filed here: tugboat_v3 was downloaded 10 min before it began.",
    );
  });

  it("matches a renamed job by its download and the printer's estimate", () => {
    const sent = { ...hooks, sends: [{ fileId: "hook-file", at: START - 4 * MINUTE, how: "download" as const }] };
    const scored = scorePrint({ name: "hook", startedAt: START, estimateMinutes: 36 }, [tugboat, sent]);
    // "hook" is also a word of the build's title: a little more, never the reason.
    expect(scored[0]).toMatchObject({ itemId: "hooks", score: 75 });
    expect(scored[0]?.reasons.map((reason) => reason.kind)).toEqual(["sent", "kin", "estimate"]);
  });

  it("is certain of a file that carries our mark, whatever it is called", () => {
    const scored = scorePrint({ name: "Plate 1", startedAt: START, fileId: "ring-file" }, workshop);
    expect(scored[0]?.itemId).toBe("glass");
    expect(scored[0]?.reasons[0]).toMatchObject({ kind: "marker" });
    expect(placePrint(scored).kind).toBe("match");
    expect(filedWords(scored[0]?.reasons ?? [])).toBe(
      "Filed here: it printed UOBF-fit-test-ring, sliced here for this build.",
    );
  });

  it("offers at most three suggestions", () => {
    const many = ["a", "b", "c", "d"].map((id) =>
      build({ id, title: `Ring ${id}`, files: [{ id, name: "ring.3mf" }] }),
    );
    const placement = placePrint(scorePrint({ name: "ring", startedAt: START }, many));
    expect(placement.kind === "ask" && placement.suggestions).toHaveLength(3);
  });

  it("puts builds in progress before ideas, then the one started last, when they are as likely", () => {
    const file = (id: string) => [{ id, name: "planter-v2.gcode.3mf" }];
    const older = build({ id: "a-older", startedAt: START - 5 * 24 * 60 * MINUTE, files: file("older") });
    const newer = build({ id: "b-newer", startedAt: START - 2 * 24 * 60 * MINUTE, files: file("newer") });
    const idea = build({ id: "0-idea", stage: "idea", startedAt: null, attempts: 0, files: file("idea") });
    const scored = scorePrint({ name: "planter-v2(2)", startedAt: START }, [idea, older, newer]);
    expect(scored.map((one) => one.itemId)).toEqual(["b-newer", "a-older", "0-idea"]);
  });
});

/**
 * A made-up print, "BRKT-shelf-peg-v5(2)-print": the shelf pegs build has printed it (and the plain "(2)") before and
 * keeps its file, while a file of an unrelated idea was opened in Bambu Studio 37 minutes earlier.
 */
describe("a strong name against a file opened shortly before", () => {
  const shelfPegs = build({
    id: "pegs",
    title: "BRKT shelf pegs",
    startedAt: START - 3 * 24 * 60 * MINUTE,
    attempts: 9,
    files: [
      { id: "peg", name: "BRKT-shelf-peg.3mf" },
      { id: "peg-v4", name: "BRKT-shelf-peg-v4.3mf" },
      { id: "peg-v5", name: "BRKT-shelf-peg-v5.3mf" },
      { id: "gauge", name: "BRKT-hole-gauge-v2.3mf" },
    ],
    prints: [
      { name: "BRKT-shelf-peg-v5(2)", attempt: 6 },
      { name: "BRKT-shelf-peg-v5", attempt: 4 },
      { name: "BRKT-hole-gauge-v2(3)", attempt: 2 },
    ],
  });
  const lanterns = build({
    id: "lanterns",
    title: "Paper lanterns, five shapes",
    stage: "idea",
    startedAt: null,
    attempts: 0,
    files: [{ id: "lantern-file", name: "paper_lanterns.3mf" }],
    sends: [{ fileId: "lantern-file", at: START - 37 * MINUTE, how: "studio" }],
  });
  const print: PrintFacts = { name: "BRKT-shelf-peg-v5(2)-print", startedAt: START };

  it("reads the name without its filler, copy number and version", () => {
    expect(printKey("BRKT-shelf-peg-v5(2)-print")).toBe("brkt shelf peg v5 print");
    expect(looseKey("brkt shelf peg v5 print")).toBe("brkt shelf peg v5");
    // Both sides are stemmed alike, so a plural never costs the match.
    expect(coreKey("brkt shelf peg v5 print")).toBe("brkt shelf peg");
    expect(coreKey(printKey("BRKT shelf pegs"))).toBe("brkt shelf peg");
    expect(coreKey("tool boxes")).toBe("tool box");
    expect(coreKey("tray assemblies")).toBe("tray assembly");
    // Numbers stay: they say which thing it is.
    expect(coreKey("gear 24 v2")).toBe("gear 24");
  });

  it("goes straight into the build whose earlier prints and file have its name", () => {
    const scored = scorePrint(print, [lanterns, shelfPegs]);
    expect(scored[0]).toMatchObject({ itemId: "pegs", score: 150 });
    expect(scored[0]?.reasons.map((reason) => reason.kind)).toEqual(["file", "printed", "title"]);
    expect(placePrint(scored)).toMatchObject({ kind: "match", best: { itemId: "pegs" } });
    expect(filedWords(scored[0]?.reasons ?? [])).toBe("Filed here: it printed BRKT-shelf-peg-v5, this build's file.");
    expect(filedWords(scored[0]?.reasons.slice(1) ?? [])).toBe(
      "Filed here: attempt 6 had the same name, BRKT-shelf-peg-v5(2).",
    );
  });

  it("makes little of an unrelated file opened in Bambu Studio before it", () => {
    // 37 minutes before it is nothing; within half an hour it is still a little something.
    expect(scorePrint(print, [lanterns])).toEqual([]);
    const soon = { ...lanterns, sends: [{ fileId: "lantern-file", at: START - 10 * MINUTE, how: "studio" as const }] };
    expect(scorePrint(print, [soon])[0]).toMatchObject({ score: 10, reasons: [{ kind: "sent", unrelated: true }] });
    expect(placePrint(scorePrint(print, [soon]))).toEqual({ kind: "none" });
  });

  it("still counts the file opened before it when its name agrees", () => {
    const opened = { ...shelfPegs, sends: [{ fileId: "peg-v5", at: START - 37 * MINUTE, how: "studio" as const }] };
    const sent = scorePrint(print, [opened])[0]?.reasons.find((reason) => reason.kind === "sent");
    expect(sent).toMatchObject({ kind: "sent", minutes: 37 });
    expect(sent).not.toHaveProperty("unrelated");
  });

  it("knows a build by its earlier prints alone", () => {
    const bare = { ...shelfPegs, title: "Closet", files: [] };
    const scored = scorePrint({ name: "BRKT-shelf-peg-v5(3)", startedAt: START }, [bare, lanterns]);
    expect(scored[0]).toMatchObject({ itemId: "pegs", score: 55 });
    expect(rowWords(scored[0]?.reasons ?? [])).toBe("Same name as attempt 6");
    // A newer version of what it printed is much like it, not the same.
    const newer = scorePrint({ name: "BRKT-shelf-pegs-v6", startedAt: START }, [bare]);
    expect(newer[0]?.reasons[0]).toMatchObject({ kind: "printed", like: true, attempt: 6 });
    expect(rowWords(newer[0]?.reasons ?? [])).toBe("Named like attempt 6");
  });

  it("takes plurals, versions and filler as the build's name", () => {
    const shades = build({ id: "shades", title: "Lamp shades" });
    const [best] = scorePrint({ name: "lamp-shade-v2-final", startedAt: START }, [shades]);
    expect(best).toMatchObject({ itemId: "shades", reasons: [{ kind: "title" }] });
  });
});

describe("a printer's build still asking", () => {
  it("is offered but never matched into", () => {
    const scored = [{ itemId: "own", score: 100, reasons: [] }];
    expect(placePrint(scored).kind).toBe("match");
    expect(placePrint(scored, new Set(["own"]))).toMatchObject({ kind: "ask", suggestions: [{ itemId: "own" }] });
  });
});

describe("numbers in names", () => {
  // A size, a count or a year says which thing it is: a different one is never a match, and never placed.
  it.each([
    ["gear-24", "Gear 12", "gear-12.3mf"],
    ["spacer_10", "Spacer 15", "spacer_15.3mf"],
    ["cube 20 mm", "Cube 10 mm", "cube_10mm.3mf"],
    ["calendar-2025", "Calendar 2024", "calendar-2024.3mf"],
    ["knob-20mm", "Knob 30mm", "knob-30mm.3mf"],
  ])("makes nothing of %s for the build %s keeping %s", (name, title, file) => {
    const other = build({
      id: "other",
      title,
      startedAt: START - 26_000,
      attempts: 0,
      files: [{ id: "f", name: file }],
    });
    expect(scorePrint({ name, startedAt: START }, [other])).toEqual([]);
  });

  it("makes nothing of an earlier print with a different number", () => {
    const bolts = build({ id: "bolts", title: "Bolts", prints: [{ name: "M3 bolt 30", attempt: 1 }] });
    const [best] = scorePrint({ name: "M3 bolt 20", startedAt: START }, [bolts]);
    expect(best?.reasons.find((reason) => reason.kind === "printed")).toBeUndefined();
  });

  it("still takes the same number, a version or a copy as the same thing", () => {
    const gear = build({ id: "gear", title: "Gear 24", files: [{ id: "g", name: "gear-24-v2.3mf" }] });
    const [best] = scorePrint({ name: "gear-24-v2(3)-print", startedAt: START }, [gear]);
    expect(best?.reasons.map((reason) => reason.kind)).toEqual(["file", "title"]);
  });
});

describe("a copy's number after a name that ends in a number", () => {
  // A browser's "-2" on "pot_4color_30mm(5)-12" gives "pot_4color_30mm(5)-12-2": a copy of the same print.
  const pot = build({
    id: "pot",
    title: "Flower pot",
    files: [{ id: "pot-file", name: "pot_4color_30mm.3mf" }],
    prints: [{ name: "pot_4color_30mm(5)-12", attempt: 1 }],
  });
  const other = build({ id: "other", title: "Gear 24", files: [{ id: "g", name: "gear-24.3mf" }] });

  it("files the print with the earlier one and the file it comes from, not asking", () => {
    const scored = scorePrint({ name: "pot_4color_30mm(5)-12-2", startedAt: START }, [pot, other]);
    expect(scored[0]?.reasons.map((reason) => reason.kind)).toEqual(expect.arrayContaining(["printed", "file"]));
    expect(placePrint(scored)).toMatchObject({ kind: "match", best: { itemId: "pot" } });
  });

  it("knows the earlier print by its own name, number and all", () => {
    const [best] = scorePrint({ name: "pot_4color_30mm(5)-12", startedAt: START }, [pot]);
    expect(best?.reasons.map((reason) => reason.kind)).toEqual(["printed"]);
  });

  it("still keeps different numbers apart, however they end", () => {
    const sizes = build({ id: "sizes", prints: [{ name: "pot_4color_30mm(5)-12", attempt: 1 }] });
    for (const name of ["pot_4color_30mm(5)-24", "pot_4color_40mm(5)-12-2", "pot_4color_40mm(5)-12"]) {
      expect(scorePrint({ name, startedAt: START }, [sizes])).toEqual([]);
    }
  });

  it("never reads a pair of sizes as a copy of the first", () => {
    const box = build({ id: "box", prints: [{ name: "box-20", attempt: 1 }], files: [{ id: "b", name: "box.3mf" }] });
    // The word "box" alone is not a suggestion, though; and never the copy of a print.
    const scored = scorePrint({ name: "box-20-10", startedAt: START }, [box]);
    expect(scored.flatMap((one) => one.reasons.map((reason) => reason.kind))).toEqual(["kin"]);
    expect(placePrint(scored)).toEqual({ kind: "none" });
  });

  it("never reads a number as a copy of a different one", () => {
    const gear = build({ id: "gear", prints: [{ name: "gear-24", attempt: 1 }] });
    expect(scorePrint({ name: "gear-12", startedAt: START }, [gear])).toEqual([]);
  });
});

describe("Claude's reason", () => {
  it("reads as a few words after the colon", () => {
    expect(rowWords([{ kind: "claude", why: "Earlier prints in it had this name." }])).toBe(
      "Claude thinks so: earlier prints in it had this name",
    );
    expect(rowWords([{ kind: "claude", why: "LMPS is in all its file names" }])).toBe(
      "Claude thinks so: LMPS is in all its file names",
    );
  });
});

describe("a run of different prints into a build made just before", () => {
  // A person made "Cable organizer" an hour or two before printing, then six parts (six names) came off the printer.
  const RUN = START + 3 * 60 * MINUTE;
  const made = (over: Partial<MatchCandidate> = {}) =>
    build({
      id: "organizer",
      title: "Cable organizer",
      stage: "idea",
      startedAt: null,
      madeAt: RUN - 100 * MINUTE,
      attempts: 0,
      ...over,
    });
  const elsewhere = build({ id: "other", title: "Tugboat for Mila", startedAt: RUN - 5 * 24 * 60 * MINUTE });

  it("asks with the idea made just before first when one word of its title is in the print's name", () => {
    const scored = scorePrint({ name: "organizer-base-plate", startedAt: RUN }, [elsewhere, made()]);
    expect(scored[0]).toMatchObject({ itemId: "organizer", score: 25 });
    expect(scored[0]?.reasons.map((reason) => reason.kind)).toEqual(["kin", "fresh"]);
    expect(placePrint(scored)).toMatchObject({ kind: "ask", suggestions: [{ itemId: "organizer" }] });
  });

  it("never files on one word and a fresh idea alone", () => {
    const scored = scorePrint({ name: "organizer-lid", startedAt: RUN }, [made({ madeAt: RUN - MINUTE })]);
    expect(placePrint(scored).kind).toBe("ask");
    expect(scored[0]?.score).toBeLessThan(70);
  });

  it("does not offer an idea made a day ago for one word", () => {
    const old = made({ madeAt: RUN - 24 * 60 * MINUTE });
    expect(placePrint(scorePrint({ name: "organizer-lid", startedAt: RUN }, [old]))).toEqual({ kind: "none" });
  });

  it("offers the build a person put the last print in, six different names in a row", () => {
    const names = ["organizer-base", "clip-small", "clip-large", "organizer-lid", "spacer-4mm", "hinge-pin"];
    let placed = RUN - 40 * MINUTE;
    for (const name of names) {
      const home = made({ stage: "building", startedAt: RUN - 200 * MINUTE, attempts: 2, placedAt: placed });
      const scored = scorePrint({ name, startedAt: RUN }, [elsewhere, home]);
      const offered = placePrint(scored);
      // A run alone is not a suggestion; with one word of the title it is, and never a silent filing.
      if (/organizer/.test(name)) {
        expect(offered).toMatchObject({ kind: "ask", suggestions: [{ itemId: "organizer" }] });
      } else {
        expect(offered.kind).not.toBe("match");
      }
      placed += MINUTE;
    }
  });

  it("forgets the run after six hours", () => {
    const home = made({
      stage: "building",
      startedAt: RUN - 700 * MINUTE,
      attempts: 2,
      placedAt: RUN - 7 * 60 * MINUTE,
    });
    const scored = scorePrint({ name: "organizer-lid", startedAt: RUN }, [home]);
    expect(scored[0]?.reasons.map((reason) => reason.kind)).toEqual(["kin"]);
  });

  it("offers the idea before the printer's own build of a print of the same name still waiting", () => {
    const sibling = build({
      id: "sibling",
      title: "Organizer base",
      startedAt: RUN - 2 * MINUTE,
      attempts: 1,
      unplaced: true,
      prints: [],
    });
    const scored = scorePrint({ name: "organizer-base", startedAt: RUN }, [
      sibling,
      made({ madeAt: RUN - 6 * MINUTE }),
    ]);
    const offered = placePrint(scored, new Set(["sibling"]));
    expect(offered).toMatchObject({ kind: "ask" });
    if (offered.kind === "ask") expect(offered.suggestions.map((one) => one.itemId)).toEqual(["organizer", "sibling"]);
  });

  it("says why in a few words", () => {
    const scored = scorePrint({ name: "organizer-lid", startedAt: RUN }, [
      made({ stage: "building", attempts: 1, startedAt: RUN - 300 * MINUTE, placedAt: RUN - 30 * MINUTE }),
    ]);
    expect(rowWords(scored[0]?.reasons ?? [])).toBe("An earlier print went here 30 min before it began");
    expect(filedWords([{ kind: "kin", word: "organizer" }])).toContain("organizer");
  });
});

describe("two prints of the same name a minute apart", () => {
  it("asks with the idea made before the first for both, the first's own build after it", () => {
    const FIRST = START;
    const idea = build({
      id: "bracket",
      title: "Bracket for the shelf",
      stage: "idea",
      startedAt: null,
      madeAt: FIRST - 6 * MINUTE,
      attempts: 0,
    });
    const own = build({
      id: "own",
      title: "Shelf bracket arm",
      startedAt: FIRST,
      attempts: 1,
      unplaced: true,
    });
    const second = scorePrint({ name: "shelf-bracket-arm", startedAt: FIRST + 90_000 }, [own, idea]);
    const placed = placePrint(second, new Set(["own"]));
    expect(placed.kind).toBe("ask");
    if (placed.kind === "ask") expect(placed.suggestions[0]?.itemId).toBe("bracket");
  });
});

describe("a shared word and a run never file a print", () => {
  it("asks where a download and the estimate alone were 60, though a word is shared", () => {
    const hooksSent = {
      ...hooks,
      sends: [{ fileId: "hook-file", at: START - 4 * MINUTE, how: "download" as const }],
    };
    const scored = scorePrint({ name: "hook", startedAt: START, estimateMinutes: 36 }, [hooksSent]);
    expect(scored[0]?.score).toBe(75);
    expect(placePrint(scored).kind).toBe("ask");
  });
});

describe("words that say nothing are never kin", () => {
  const RUN = START + 5 * 60 * MINUTE;
  const run = (title: string, files: string[] = []) =>
    build({
      id: "b",
      title,
      stage: "building",
      startedAt: RUN - 200 * MINUTE,
      attempts: 2,
      placedAt: RUN - 10 * MINUTE,
      files: files.map((name, index) => ({ id: `f${index}`, name })),
    });
  const kinOf = (name: string, candidate: MatchCandidate) =>
    scorePrint({ name, startedAt: RUN }, [candidate])[0]?.reasons.find((reason) => reason.kind === "kin");

  it("takes no function word, English or Swedish, for a shared word", () => {
    expect(kinOf("stand-for-phone", run("Tugboat for Mila"))).toBeUndefined();
    expect(kinOf("stand-for-phone", run("Gift for Sam"))).toBeUndefined();
    expect(kinOf("hållare-för-kabel", run("Lampa för Mila"))).toBeUndefined();
    expect(kinOf("skruv-och-mutter", run("Lock och nyckel"))).toBeUndefined();
    expect(kinOf("fäste-med-krok", run("Hylla med lock"))).toBeUndefined();
    expect(kinOf("the-lid", run("The tugboat"))).toBeUndefined();
  });

  it("takes no part word, material or unit for one", () => {
    expect(kinOf("base-plate", run("Plate for the shelf"))).toBeUndefined();
    expect(kinOf("test-cube", run("Test of the hinge"))).toBeUndefined();
    expect(kinOf("clip-pla", run("Spool in PLA"))).toBeUndefined();
    expect(kinOf("clip-petg", run("Brackets in PETG"))).toBeUndefined();
    expect(kinOf("clip-20mm", run("Spacer 20mm"))).toBeUndefined();
  });

  it("still takes the thing's own name, and a file's", () => {
    expect(kinOf("organizer-lid", run("Cable organizer"))).toMatchObject({ word: "organizer" });
    expect(kinOf("hinge-pin", run("Box", ["Hinge for the box.3mf"]))).toMatchObject({ word: "hinge" });
  });

  it("does not let a junk word push a printer's own waiting build out of the offers", () => {
    const junk = [1, 2, 3].map((n) => run(`Gift for Sam ${n}`));
    const waiting = build({ id: "waiting", title: "Stand for phone", attempts: 1, unplaced: true, startedAt: RUN - 1 });
    const scored = scorePrint({ name: "stand-for-phone", startedAt: RUN }, [
      ...junk.map((one, i) => ({ ...one, id: `junk${i}` })),
      waiting,
    ]);
    const offered = placePrint(scored, new Set(["waiting"]));
    expect(offered.kind).toBe("ask");
    if (offered.kind === "ask") expect(offered.suggestions.map((one) => one.itemId)).toEqual(["waiting"]);
  });
});

describe("a run answered after the next print began", () => {
  const FIRST = START;
  const home = build({
    id: "home",
    title: "Cable organizer",
    stage: "building",
    startedAt: FIRST - 60 * MINUTE,
    attempts: 2,
    placedAt: FIRST + 90 * MINUTE,
  });

  it("counts a placement up to six hours after the print began, and says so", () => {
    const scored = scorePrint({ name: "organizer-lid", startedAt: FIRST }, [home]);
    expect(scored[0]?.reasons.map((reason) => reason.kind)).toEqual(["run", "kin"]);
    expect(scored[0]?.reasons[0]).toEqual({ kind: "run", minutes: 90, after: true });
    expect(rowWords(scored[0]?.reasons ?? [])).toBe("A print of the same run went here 1 h 30 min after it began");
    expect(filedWords(scored[0]?.reasons ?? [])).toContain("after it began");
  });

  it("forgets a placement more than six hours after", () => {
    const late = { ...home, placedAt: FIRST + 7 * 60 * MINUTE };
    expect(scorePrint({ name: "organizer-lid", startedAt: FIRST }, [late])[0]?.reasons.map((r) => r.kind)).toEqual([
      "kin",
    ]);
  });
});

describe("who is the rival, and who is the match", () => {
  const T = START;
  const file = (id: string) => ({ id, name: "ring.3mf", estimatedMinutes: 9 });
  const sentAt = (fileId: string, minutes: number) => ({ fileId, at: T - minutes * MINUTE, how: "studio" as const });

  it("leaves a printer's waiting build out of the lead", () => {
    const strong = build({ id: "strong", title: "Ring", files: [file("f1")], sends: [sentAt("f1", 5)] });
    const waiting = build({ id: "waiting", title: "Ring", attempts: 1, unplaced: true, startedAt: T - 1000 });
    const scored = scorePrint({ name: "ring", startedAt: T }, [strong, waiting]);
    const both = scored.map((one) => one.score);
    expect(both[0]).toBeGreaterThanOrEqual(70);
    expect(placePrint(scored, new Set(["waiting"])).kind).toBe("match");
  });

  it("chooses the build to file in by what is firm, so a shared word cannot hide the match", () => {
    // X: a file opened 100 min before (25), the estimate (15), a run and a word: 70, but 40 firm.
    // Z: the same file by name (60) and made just before (10): 70, all firm.
    const x = build({
      id: "x",
      title: "Cable organizer",
      stage: "building",
      startedAt: T - 10 * MINUTE,
      attempts: 2,
      placedAt: T - 20 * MINUTE,
      files: [{ id: "xf", name: "lid-part.3mf", estimatedMinutes: 30 }],
      sends: [sentAt("xf", 100)],
    });
    const z = build({
      id: "z",
      title: "Lid",
      stage: "building",
      startedAt: T - 20 * MINUTE,
      attempts: 0,
      files: [{ id: "zf", name: "organizer-lid.3mf", estimatedMinutes: 99 }],
    });
    const scored = scorePrint({ name: "organizer-lid", startedAt: T, estimateMinutes: 30 }, [x, z]);
    expect(scored.map((one) => [one.itemId, one.score])).toEqual(expect.arrayContaining([["z", 70]]));
    const placed = placePrint(scored);
    expect(placed).toMatchObject({ kind: "match", best: { itemId: "z" } });
  });
});

describe("an idea made just before, with its file's name", () => {
  it("is filed in (and so started) when the file's name is the print's", () => {
    const idea = build({
      id: "idea",
      title: "Shelf bracket",
      stage: "idea",
      startedAt: null,
      madeAt: START - 30 * MINUTE,
      attempts: 0,
      files: [{ id: "f", name: "shelf-bracket-arm.3mf" }],
    });
    const placed = placePrint(scorePrint({ name: "shelf-bracket-arm(2)", startedAt: START }, [idea]));
    expect(placed).toMatchObject({ kind: "match", best: { itemId: "idea" } });
  });
});

describe("a job name is not a path", () => {
  const scraper = "Modern Scraper for Bambu Lab P1S / P2S / X1C / X2D";
  it("keeps a MakerWorld title with slashes whole", () => {
    expect(printKey(scraper)).toBe("modern scraper for bambu lab p1s p2s x1c x2d");
    expect(readableTitle(scraper)).toBe(scraper);
    expect(shownName(scraper)).toBe(scraper);
    expect(readableTitle("Lid for A/B boxes")).toBe("Lid for A/B boxes");
  });
  it("still cuts real paths", () => {
    expect(printKey("/cache/bath-boat.gcode.3mf")).toBe("bath boat");
    expect(printKey("C:\\Users\\sam\\bath-boat.3mf")).toBe("bath boat");
    expect(printKey("Metadata/shelf-peg.gcode")).toBe("shelf peg");
    expect(shownName("/cache/bath-boat.gcode.3mf")).toBe("bath-boat");
    expect(readableTitle("cache/bath-boat.gcode.3mf")).toBe("Bath boat");
  });
  it("finds the idea of exactly that title, and not one ending in the same printer name", () => {
    const idea = build({ id: "scraper", title: scraper, stage: "idea", startedAt: null, attempts: 0 });
    const other = build({ id: "other", title: "Scraper for Ender / X2D", stage: "idea", startedAt: null, attempts: 0 });
    const scored = scorePrint({ name: scraper, startedAt: START }, [other, idea]);
    expect(scored[0]?.itemId).toBe("scraper");
    expect(scored[0]?.score).toBeGreaterThan(scored[1]?.score ?? 0);
    expect(placePrint(scored)).toMatchObject({ kind: "match", best: { itemId: "scraper" } });
  });
});

describe("a run of letter prints", () => {
  const letter = (id: string, ch: string, minutes: number) =>
    build({
      id,
      title: `${ch} adaptive ${ch}`,
      attempts: 1,
      startedAt: START - minutes * MINUTE,
      unplaced: true,
      placedAt: START - minutes * MINUTE,
      prints: [],
    });
  it("offers the earlier print's build, after any other, and never files into it", () => {
    const earlier = [letter("c", "C", 40), letter("l", "L", 20)];
    const scored = scorePrint({ name: "A_adaptive_A", startedAt: START }, earlier);
    expect(scored.map((one) => one.itemId).sort()).toEqual(["c", "l"]);
    expect(scored[0]?.reasons.map((reason) => reason.kind)).toEqual(expect.arrayContaining(["run", "kin"]));
    expect(placePrint(scored, new Set(["c", "l"]))).toMatchObject({ kind: "ask" });
  });
  it("offers the run's builds for a name written without separators, never files", () => {
    const clara = build({
      id: "clara",
      title: "Bubble letters spelling CLARA",
      attempts: 4,
      placedAt: START - 40 * MINUTE,
    });
    const scored = scorePrint({ name: "letrasbubblecursivaa1_mini", startedAt: START }, [clara]);
    expect(scored[0]?.reasons).toEqual(expect.arrayContaining([{ kind: "kin", word: "bubble" }]));
    expect(placePrint(scored)).toMatchObject({ kind: "ask", suggestions: [{ itemId: "clara" }] });
  });
  it("does not make a word of a long glued name kin when it is no real word of the title", () => {
    const x = build({ id: "x", title: "Box lid" });
    expect(scorePrint({ name: "sandboxlidsmall", startedAt: START }, [x])).toEqual([]);
  });
});

describe("a model added just before the print", () => {
  const added = (minutes: number) =>
    build({
      id: "robot",
      title: "Yellow robot head case",
      stage: "idea",
      startedAt: null,
      madeAt: START - 9 * 24 * 60 * MINUTE,
      attempts: 0,
      files: [{ id: "f", name: "robot-head-base.3mf", addedAt: START - minutes * MINUTE }],
    });
  it("files the print in the idea that holds the model of its name, so it starts", () => {
    const scored = scorePrint({ name: "robot-head-base", startedAt: START }, [added(17)]);
    expect(scored[0]).toMatchObject({ score: 70 });
    expect(placePrint(scored)).toMatchObject({ kind: "match", best: { itemId: "robot" } });
  });
  it("asks when the model has been there for hours, or the name is another's", () => {
    expect(placePrint(scorePrint({ name: "robot-head-base", startedAt: START }, [added(300)]))).toMatchObject({
      kind: "ask",
    });
    expect(
      scorePrint({ name: "robot-head-lid", startedAt: START }, [added(17)])[0]?.reasons.map((r) => r.kind),
    ).not.toContain("fresh");
  });
  it("asks when a model of the same name was added to two ideas", () => {
    const other = { ...added(20), id: "other" };
    expect(placePrint(scorePrint({ name: "robot-head-base", startedAt: START }, [added(17), other]))).toMatchObject({
      kind: "ask",
    });
  });
});

describe("only a print still waiting, and words glued in a name", () => {
  it("says a waiting build is waiting, never that a print went there", () => {
    const waiting = build({
      id: "w",
      title: "C adaptive C",
      attempts: 1,
      unplaced: true,
      placedAt: START - 20 * MINUTE,
    });
    const [scored] = scorePrint({ name: "L_adaptive_L", startedAt: START }, [waiting]);
    expect(scored?.reasons.map((reason) => reason.kind)).toEqual(["kin", "run"]);
    const run = scored?.reasons.find((reason) => reason.kind === "run");
    expect(run).toMatchObject({ waiting: true });
    expect(rowWords(run ? [run] : [])).toBe("Another print waiting for its build, 20 min before it began");
  });
  it.each([
    ["standard-bracket-holder-mounting", "Stand"],
    ["flashlight-adapter-for-bikes", "Light kit"],
    ["propellerbladeguardsmall", "Eller"],
  ])("does not make a long word kin by a few letters of it (%s)", (name, title) => {
    expect(scorePrint({ name, startedAt: START }, [build({ id: "x", title })])).toEqual([]);
  });
});

describe("a print named exactly like an idea (Dec 3: the flexy ring)", () => {
  const NAME = "Ultra Satisfying Fidget Flexy Ring! (NO TPU!)";
  /** Made the day before with a note and a link: no file, nothing printed. */
  const idea = build({
    id: "flexy",
    title: NAME,
    stage: "idea",
    startedAt: null,
    madeAt: START - 33 * 60 * MINUTE,
    attempts: 0,
  });
  const others = [tugboat, hooks];

  it("scores the idea as having the print's name, though the title ends in '!' and a parenthesis", () => {
    const [scored] = scorePrint({ name: NAME, startedAt: START }, [...others, idea]);
    expect(scored).toMatchObject({ itemId: "flexy", score: 45, reasons: [{ kind: "title" }] });
  });
  it("files it in the idea, which it starts, unasked (decision 0091)", () => {
    const placement = placePrint(scorePrint({ name: NAME, startedAt: START }, [...others, idea]));
    expect(placement).toMatchObject({
      kind: "match",
      best: { itemId: "flexy", score: 45, reasons: [{ kind: "title", exact: true }] },
    });
  });
  it("still scores it when the printer adds a copy number or the idea's title is spelled in plain letters", () => {
    for (const name of [`${NAME}(2)`, "Ultra-Satisfying-Fidget-Flexy-Ring-NO-TPU"]) {
      expect(scorePrint({ name, startedAt: START }, [idea])[0]?.reasons[0]).toMatchObject({ kind: "title" });
    }
  });
  it("files it with its copy number or plain-letter spelling too", () => {
    for (const name of [`${NAME}(2)`, "Ultra-Satisfying-Fidget-Flexy-Ring-NO-TPU"]) {
      expect(placePrint(scorePrint({ name, startedAt: START }, [idea])).kind).toBe("match");
    }
  });
});

describe("an exact idea title files only when it is certain (decision 0091)", () => {
  const idea = (id: string, title: string, over: Partial<MatchCandidate> = {}) =>
    build({ id, title, stage: "idea", startedAt: null, madeAt: START - 30 * 60 * MINUTE, attempts: 0, ...over });
  const placed = (name: string, candidates: MatchCandidate[]) =>
    placePrint(scorePrint({ name, startedAt: START }, candidates));

  it.each([
    ["Modular ramp for robot vacuum cleaner any length"],
    ["Modern Scraper for Bambu Lab P1S / P2S / X1C / X2D"],
  ])("files the real name %s", (name) => {
    expect(placed(name, [tugboat, idea("i", name)])).toMatchObject({
      kind: "match",
      best: { itemId: "i", reasons: [{ kind: "title", exact: true }] },
    });
  });
  it("files a long one-word title, but a short one-word title asks", () => {
    expect(placed("Bookshelfdividers", [idea("i", "Bookshelfdividers")]).kind).toBe("match");
    expect(placed("Ring", [idea("i", "Ring")]).kind).toBe("ask");
    expect(placed("Test", [idea("i", "Test")]).kind).toBe("ask");
  });
  it("asks when a rival idea shares the name", () => {
    expect(placed("Cable comb", [idea("a", "Cable comb"), idea("b", "Cable comb")]).kind).toBe("ask");
  });
  it("asks when a same-named build, or a build whose earlier print had the name, is a rival", () => {
    expect(placed("Cable comb", [idea("a", "Cable comb"), build({ id: "b", title: "Cable comb" })]).kind).toBe("ask");
    const printed = build({ id: "b", title: "Other", prints: [{ name: "Cable comb", attempt: 1 }] });
    expect(placed("Cable comb", [idea("a", "Cable comb"), printed]).kind).toBe("ask");
  });
  it("asks when another idea's title is much like the name, but a word in common alone is no rival", () => {
    expect(placed("Cable comb holder", [idea("a", "Cable comb holder"), idea("b", "Comb holder cable")]).kind).toBe(
      "ask",
    );
    expect(placed("Cable comb", [idea("a", "Cable comb"), idea("b", "Comb holder")]).kind).toBe("match");
  });
  it("asks when the idea already has a print, and does not take a version's title for the name", () => {
    expect(placed("Cable comb", [idea("a", "Cable comb", { attempts: 1 })]).kind).toBe("ask");
    expect(placed("Cable comb v2", [idea("a", "Cable comb")]).kind).toBe("ask");
  });
  it("leaves a build named like the print to the rules it has", () => {
    const named = build({ id: "b", title: "Cable comb", attempts: 1, prints: [{ name: "Cable comb", attempt: 1 }] });
    expect(placed("Cable comb", [named])).toMatchObject({ kind: "match", best: { itemId: "b" } });
  });
});

describe("a build made moments ago is nothing firm by itself (decision 0093, Dec 5: the tea bag organiser)", () => {
  const NAME = "Stackable Tea Bag Organiser";
  const idea = build({
    id: "organiser",
    title: NAME,
    stage: "idea",
    startedAt: null,
    madeAt: START - 94 * MINUTE,
    attempts: 0,
  });
  // Made an hour before too, with nothing printed in it: a word in common (tea), and fresh on top of the word.
  const dispenser = build({
    id: "dispenser",
    title: "Cozy Tea House Dispenser",
    stage: "idea",
    startedAt: null,
    madeAt: START - 60 * MINUTE,
    attempts: 0,
  });
  const placed = (candidates: MatchCandidate[]) => placePrint(scorePrint({ name: NAME, startedAt: START }, candidates));

  it("scores the other idea 25: a word and a fresh start", () => {
    const rival = scorePrint({ name: NAME, startedAt: START }, [idea, dispenser]).find(
      (one) => one.itemId === "dispenser",
    );
    expect(rival).toMatchObject({ score: 25, reasons: [{ kind: "kin" }, { kind: "fresh" }] });
  });
  it("files the print in the idea named exactly like it", () => {
    expect(placed([tugboat, idea, dispenser])).toMatchObject({ kind: "match", best: { itemId: "organiser" } });
  });
  it("asks when the rival has a firm reason too, such as a file of the name", () => {
    const withFile = { ...dispenser, files: [{ id: "f", name: "Stackable Tea Bag Organiser.3mf" }] };
    expect(placed([idea, withFile]).kind).toBe("ask");
  });
});

describe("a fresh start is firm for a build, not for an idea (decision 0093)", () => {
  const NAME = "Stackable Tea Bag Organiser";
  const month = build({
    id: "organiser",
    title: NAME,
    stage: "idea",
    startedAt: null,
    madeAt: START - 30 * 24 * 60 * MINUTE,
    attempts: 0,
  });
  it("asks when a build with a word in common was started minutes before the print", () => {
    const station = build({ id: "station", title: "Tea station", startedAt: START - 5 * MINUTE, attempts: 0 });
    expect(placePrint(scorePrint({ name: NAME, startedAt: START }, [month, station])).kind).toBe("ask");
  });
  it("files it when the rival is only an idea made minutes before", () => {
    const idea = build({
      id: "dispenser",
      title: "Tea dispenser",
      stage: "idea",
      startedAt: null,
      madeAt: START - 5 * MINUTE,
      attempts: 0,
    });
    expect(placePrint(scorePrint({ name: NAME, startedAt: START }, [month, idea]))).toMatchObject({ kind: "match" });
  });
});

describe("a reopened printer build is scored on what a person put in it (decision 0093)", () => {
  const reprint = "lotus_white_yellow";
  const reopened = build({
    id: "b",
    title: reprint,
    startedAt: START - 3 * 60 * MINUTE,
    attempts: 1,
    unplaced: true,
    reopened: true,
    placedAt: START - 3 * 60 * MINUTE,
    files: [{ id: "m", name: "lotus_holder_recessed.3mf", addedAt: START - 40 * MINUTE }],
    sends: [{ fileId: "m", at: START - 40 * MINUTE, how: "download" }],
  });
  it("scores its own print's name as nothing (a, b)", () => {
    const [scored] = scorePrint({ name: reprint, startedAt: START }, [reopened]);
    expect(scored?.reasons.some((reason) => reason.kind === "title")).toBe(false);
    expect(placePrint(scorePrint({ name: reprint, startedAt: START }, [reopened])).kind).not.toBe("match");
  });
  it("leaves a person's build that keeps the file in front (c)", () => {
    const kept = build({
      id: "x",
      title: "Lotus box",
      files: [{ id: "k", name: "lotus_white_yellow.3mf", estimatedMinutes: 48 }],
    });
    const placed = placePrint(scorePrint({ name: reprint, startedAt: START, estimateMinutes: 48 }, [reopened, kept]));
    expect(placed).toMatchObject({ kind: "match", best: { itemId: "x" } });
  });
  it("keeps its run saying it is waiting", () => {
    const [scored] = scorePrint({ name: "lotus_holder_recessed", startedAt: START }, [reopened]);
    expect(scored?.reasons).toContainEqual(expect.objectContaining({ kind: "run", waiting: true }));
  });
});

describe("Dec 5-6: prints a person moved by hand, six shapes (decision 0093, amended)", () => {
  const idea = (id: string, title: string, over: Partial<MatchCandidate> = {}) =>
    build({ id, title, stage: "idea", startedAt: null, madeAt: START - 11 * 60 * MINUTE, attempts: 0, ...over });
  const place = (name: string, candidates: MatchCandidate[]) =>
    placePrint(scorePrint({ name, startedAt: START }, candidates));

  describe("the exact title of an idea made an hour and a half before, with a fresher rival", () => {
    const organiser = idea("organiser", "Stackable Spice Jar Rack", { madeAt: START - 94 * MINUTE });
    const rival = idea("rival", "Cozy Spice House Dispenser", { madeAt: START - 60 * MINUTE });
    it("files it in the idea", () => {
      expect(place("Stackable Spice Jar Rack", [tugboat, organiser, rival])).toMatchObject({
        kind: "match",
        best: { itemId: "organiser" },
      });
    });
  });

  describe("a compound written as two words, in camelCase", () => {
    const rack = build({
      id: "rack",
      title: "Stackable Spice Jar Rack",
      attempts: 1,
      startedAt: START - 30 * 60 * MINUTE,
      prints: [{ name: "Stackable Spice Jar Rack", attempt: 1 }],
    });
    it("asks about the build instead of starting a new one, and never files it", () => {
      const placement = place("LidSpicejarBox", [tugboat, hooks, rack]);
      expect(placement).toMatchObject({
        kind: "ask",
        suggestions: [{ itemId: "rack", score: 25, reasons: [{ kind: "kin", word: "spice jar", phrase: true }] }],
      });
    });
    it("reads the other way round: 'Spice Jar' in the name, 'spicejar' in the title", () => {
      const glued = build({ id: "glued", title: "Spicejar rack" });
      expect(place("Spice_jar_lid", [glued])).toMatchObject({ kind: "ask", suggestions: [{ itemId: "glued" }] });
    });
    it("leaves an uppercase file ending alone", () => {
      const glued = build({ id: "glued", title: "Spicejar rack" });
      expect(place("Spice_jar_lid.3MF", [glued])).toMatchObject({ kind: "ask", suggestions: [{ itemId: "glued" }] });
    });
    it("does not make one word of two ordinary ones that happen to join", () => {
      const other = build({ id: "other", title: "Top hat stand" });
      expect(place("Tophat_lid", [other]).kind).toBe("none");
    });
  });

  describe("two words in a row in common", () => {
    const tie = idea("tie", "Holiday bow tie - snowflake version", { madeAt: START - 4 * 24 * 60 * MINUTE });
    const bowl = idea("bowl", "Silk Bow Makeup Brush Holder", { madeAt: START - 4 * 24 * 60 * MINUTE });
    it("offers the idea that has both, and not one that has only the first", () => {
      const placement = place("Bow_tie_1_slide_print_plate-1", [bowl, tie]);
      expect(placement).toMatchObject({
        kind: "ask",
        suggestions: [{ itemId: "tie", reasons: [{ kind: "kin", word: "bow tie", phrase: true }] }],
      });
    });
    it("never files it, even when it is fresh and the only one", () => {
      const fresh = idea("fresh", "Holiday bow tie - snowflake version", { madeAt: START - 20 * MINUTE });
      expect(place("Bow_tie_1_slide_print_plate-1", [fresh]).kind).toBe("ask");
    });
    it("does not count words that say nothing (a size or a part)", () => {
      const other = idea("other", "Small base for lamp");
      expect(place("Small_base_plate", [other]).kind).toBe("none");
    });
  });

  describe("a model added just before, and the printer's own earlier build for it", () => {
    const lotus = build({
      id: "lotus",
      title: "Lotus white yellow",
      attempts: 1,
      startedAt: START - 11 * 60 * MINUTE,
      unplaced: true,
      reopened: true,
      files: [
        { id: "lf1", name: "lotus_holder_recessed.3mf", addedAt: START - 5 * MINUTE },
        { id: "lf2", name: "lotus_holder_flat.3mf", addedAt: START - 5 * MINUTE },
      ],
      sends: [{ fileId: "lf1", at: START - 3 * MINUTE, how: "studio" }],
      placedAt: START - 10 * 60 * MINUTE,
    });
    it("files it there: the file of its name, opened in Studio minutes before", () => {
      expect(place("lotus_holder_recessed", [tugboat, lotus])).toMatchObject({
        kind: "match",
        best: { itemId: "lotus" },
      });
    });
  });

  describe("a name in another language shares nothing with its idea", () => {
    const gnome = idea("gnome", "Gnome fireplace for tealights", { madeAt: START - 12 * 60 * MINUTE });
    const bowl = idea("bowl", "Peanut bowl with hidden shell bin", { madeAt: START - 3 * 60 * MINUTE });
    it("scores nothing, so Claude is asked (the Worker shows it the newest ideas)", () => {
      for (const name of ["Wichtel_Kamin_Rohr M=40mm", "Taca_-_amendoins_plate_2"]) {
        expect(place(name, [tugboat, hooks, gnome, bowl])).toEqual({ kind: "none" });
      }
    });
  });
});

describe("bridgeTitle", () => {
  it("is the title before '+' read as a space", () => {
    expect(bridgeTitle("robot+ramp+3+mf")).toBe("Robot+ramp+3+mf");
    expect(bridgeTitle("bath-boat(2)")).toBe("Bath boat");
  });
});

describe("a reprint named like a print already in a build files itself (decision 0096, Dec 8: Taca - amendoins)", () => {
  const peanut = (over: Partial<MatchCandidate> = {}) =>
    build({
      id: "peanut",
      title: "Peanut Bowl with Hidden Shell Bin – No Supports",
      attempts: 1,
      prints: [{ name: "Taca_-_amendoins_plate_2", attempt: 1 }],
      placedAt: START - 3 * 24 * 60 * MINUTE,
      ...over,
    });
  const placed = (name: string, candidates: MatchCandidate[]) =>
    placePrint(scorePrint({ name, startedAt: START }, candidates));

  it("files it where the earlier print is, with the reason kept", () => {
    expect(placed("Taca - amendoins", [tugboat, peanut()])).toMatchObject({
      kind: "match",
      best: { itemId: "peanut", reasons: [{ kind: "printed", attempt: 1, exact: true }] },
    });
  });
  it("is not thrown by a copy number, a file ending or the plate's name", () => {
    for (const name of ["Taca - amendoins(2)", "Taca_-_amendoins.gcode.3mf", "Taca_-_amendoins_plate_2"]) {
      expect(placed(name, [peanut()])).toMatchObject({ kind: "match", best: { itemId: "peanut" } });
    }
  });
  it("asks about a one-word name", () => {
    const ring = build({ id: "r", title: "Other", prints: [{ name: "Ring", attempt: 1 }] });
    expect(placed("Ring", [ring]).kind).toBe("ask");
  });
  it("asks about a name that differs by a version (a like name)", () => {
    const named = build({ id: "n", title: "Other", prints: [{ name: "cable-comb-v2", attempt: 1 }] });
    expect(placed("cable-comb-v3", [named]).kind).toBe("ask");
  });
  it("asks when a rival has a file of that name, or holds the same-named print too", () => {
    const withFile = build({ id: "f", title: "Other", files: [{ id: "x", name: "Taca - amendoins.3mf" }] });
    expect(placed("Taca - amendoins", [peanut(), withFile]).kind).toBe("ask");
    const twin = peanut({ id: "twin", title: "Another bowl" });
    expect(placed("Taca - amendoins", [peanut(), twin]).kind).toBe("ask");
  });
  it("is not rivalled by a word in common", () => {
    const kin = build({ id: "k", title: "Taca holder", attempts: 0 });
    expect(placed("Taca - amendoins", [peanut(), kin])).toMatchObject({ kind: "match", best: { itemId: "peanut" } });
  });
});

describe("an identical reprint joins the printer's build that still asks (decision 0107, Dec 19: Haarreif_2027)", () => {
  const asking = (over: Partial<MatchCandidate> = {}) =>
    build({
      id: "own",
      title: "Haarreif 2027",
      attempts: 1,
      unplaced: true,
      prints: [{ name: "Haarreif_2027", attempt: 1, own: true, at: START - 20 * MINUTE }],
      ...over,
    });
  const placed = (name: string, candidates: MatchCandidate[], unplaced = ["own"]) =>
    placePrint(scorePrint({ name, startedAt: START }, candidates), new Set(unplaced));

  it("files the print there, with the reason kept as the printer's own", () => {
    const result = placed("Haarreif_2027", [asking(), tugboat]);
    expect(result).toMatchObject({ kind: "match", best: { itemId: "own" } });
    expect(result.kind === "match" && result.best.reasons).toContainEqual(
      expect.objectContaining({ kind: "printed", exact: true, own: true }),
    );
  });
  it("is not thrown by a copy number or a file ending, as in 0096", () => {
    for (const name of ["Haarreif_2027(2)", "Haarreif_2027.gcode.3mf"]) {
      expect(placed(name, [asking()])).toMatchObject({ kind: "match", best: { itemId: "own" } });
    }
  });
  it("asks about a name that is only like it, and a one-word name", () => {
    expect(placed("Haarreif_2028", [asking()]).kind).not.toBe("match");
    const ring = asking({ prints: [{ name: "Ring", attempt: 1, own: true, at: START - MINUTE }] });
    expect(placed("Ring", [ring]).kind).not.toBe("match");
  });
  it("asks after the question's own life: a name soon after counts, a week and more later does not", () => {
    const soon = asking({
      prints: [{ name: "Haarreif_2027", attempt: 1, own: true, at: START - 6 * 24 * 60 * MINUTE }],
    });
    expect(placed("Haarreif_2027", [soon]).kind).toBe("match");
    const late = asking({
      prints: [{ name: "Haarreif_2027", attempt: 1, own: true, at: START - 8 * 24 * 60 * MINUTE }],
    });
    expect(placed("Haarreif_2027", [late]).kind).not.toBe("match");
  });
  it("asks when another build has anything firm going for the print, or holds the name too", () => {
    const withFile = build({ id: "f", title: "Other", files: [{ id: "x", name: "Haarreif_2027.3mf" }] });
    expect(placed("Haarreif_2027", [asking(), withFile]).kind).toBe("ask");
    const twin = asking({ id: "twin" });
    expect(placed("Haarreif_2027", [asking(), twin], ["own", "twin"]).kind).toBe("ask");
    const placedTwin = build({ id: "p", title: "Headband", prints: [{ name: "Haarreif_2027", attempt: 1 }] });
    expect(placed("Haarreif_2027", [asking(), placedTwin]).kind).toBe("ask");
  });
  it("is not rivalled by a word in common", () => {
    const kin = build({ id: "k", title: "Haarreif holder", attempts: 0 });
    expect(placed("Haarreif_2027", [asking(), kin])).toMatchObject({ kind: "match", best: { itemId: "own" } });
  });
  it("counts nothing for a print that is not its own: a print a person put there, the name of an unplaced build", () => {
    const moved = asking({ prints: [{ name: "Haarreif_2027", attempt: 1 }] });
    expect(placed("Haarreif_2027", [moved]).kind).not.toBe("match");
  });
  it("says it goes where the print that asks goes", () => {
    expect(filedWords([{ kind: "printed", name: "Haarreif_2027", attempt: 1, exact: true, own: true }])).toBe(
      "Same print as attempt 1. It moves with that one.",
    );
  });
  it("says another plate of the file is the same file, not the same print", () => {
    expect(
      filedWords([{ kind: "printed", name: "Haarreif_plate_1", attempt: 1, exact: true, own: true, plate: 2 }]),
    ).toBe("Same file as attempt 1, plate 2. It moves with that one.");
  });
  it("lists the build among the offers when asked, with the print named", () => {
    const [offer] = scorePrint({ name: "Haarreif_2027", startedAt: START }, [asking()]);
    expect(offer?.reasons).toContainEqual(
      expect.objectContaining({ kind: "printed", name: "Haarreif_2027", attempt: 1, own: true }),
    );
  });
});

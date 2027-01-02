import { describe, expect, it } from "vitest";
import { joinNames, nameKey, namesIn, nameUses, peopleFirst, spellYou } from "../../src/shared/for-names.ts";
import { asYou } from "../../src/shared/people.ts";

const DAY = 24 * 60 * 60 * 1000;
const sam = { id: "s", name: "Sam Okafor" };
const alex = { id: "a", name: "Alex" };
const used = (forWhom: string | null, daysAgo = 0) => ({ forWhom, createdAt: 1000 * DAY - daysAgo * DAY });
const names = (items: ReturnType<typeof used>[], people = [sam, alex]) =>
  nameUses(items, people).map((use) => use.name);

describe("namesIn", () => {
  it("splits at &, a comma and the word and", () => {
    for (const line of ["Mila & Jo", "Mila and Jo", "Mila AND Jo", "Mila, Jo", "Mila&Jo"]) {
      expect(namesIn(line)).toEqual(["Mila", "Jo"]);
    }
    expect(namesIn("Mila, Jo and Noor")).toEqual(["Mila", "Jo", "Noor"]);
    expect(namesIn("Mila, Jo, and Noor")).toEqual(["Mila", "Jo", "Noor"]);
    expect(namesIn("Mila, Andrea")).toEqual(["Mila", "Andrea"]);
    expect(namesIn("Mila and ")).toEqual(["Mila"]);
    expect(namesIn(null)).toEqual([]);
  });

  it("never guesses inside a name", () => {
    expect(namesIn("Andrea")).toEqual(["Andrea"]);
    expect(namesIn("Rolland Sandy")).toEqual(["Rolland Sandy"]);
    expect(namesIn("and")).toEqual(["and"]);
  });
});

describe("asYou on a line with two names", () => {
  it("names each of them", () => {
    expect(asYou("Sam & Mila", sam)).toBe("you & Mila");
    expect(asYou("Mila and Sam Okafor", sam)).toBe("Mila and you");
    expect(asYou("Mila, alex", alex)).toBe("Mila, you");
    expect(asYou("Mila, and Sam", sam)).toBe("Mila, and you");
    expect(asYou("Sam", sam)).toBe("you");
    expect(asYou("Samira & Jo", sam)).toBe("Samira & Jo");
    expect(asYou("the kitchen", undefined)).toBe("the kitchen");
  });
});

describe("nameUses", () => {
  it("lists each name once, whatever its case or spaces, as most often spelled", () => {
    expect(names([used("Mila"), used("mila "), used("Mila"), used("the  kitchen"), used("The kitchen", 1)])).toEqual([
      "Mila",
      "the kitchen",
    ]);
  });

  it("puts those used most and lately first", () => {
    expect(names([used("Often", 10), used("Often", 20), used("Lately"), used("Long ago", 400)])).toEqual([
      "Often",
      "Lately",
      "Long ago",
    ]);
    // Twice a year ago weighs less than once today.
    expect(names([used("Old", 365), used("Old", 370), used("New")])).toEqual(["New", "Old"]);
  });

  it("counts each name of a line, and one of the two people under their own name", () => {
    const uses = nameUses([used("Sam & Mila"), used("sam okafor"), used("Alex, Mila and Sam")], [sam, alex]);
    expect(uses.map((use) => [use.name, use.personId])).toEqual([
      ["Sam Okafor", "s"],
      ["Mila", undefined],
      ["Alex", "a"],
    ]);
    expect(nameKey("Sam", [sam])).toBe(nameKey("SAM OKAFOR", [sam]));
  });

  it("has nothing with no name used", () => {
    expect(names([used(null), used("  ")])).toEqual([]);
  });
});

describe("peopleFirst", () => {
  it("never leaves one of the two people behind the fold, and keeps the order of use", () => {
    const uses = nameUses(
      [used("A"), used("B", 1), used("C", 2), used("D", 3), used("E", 4), used("F", 5), used("Alex", 900)],
      [sam, alex],
    );
    expect(peopleFirst(uses, 5).map((use) => use.name)).toEqual(["A", "B", "C", "D", "Alex", "E", "F"]);
  });
});

describe("spellYou", () => {
  it("stores the reader's name for you, alone or beside others", () => {
    expect(spellYou("you", "Sam")).toBe("Sam");
    expect(spellYou("You & Mila", "Sam")).toBe("Sam & Mila");
    expect(spellYou("Mila and you", "Sam")).toBe("Mila and Sam");
    expect(spellYou("Youssef & your mum", "Sam")).toBe("Youssef & your mum");
  });
});

describe("joinNames", () => {
  it("reads as a line", () => {
    expect(joinNames([])).toBe("");
    expect(joinNames(["Sam"])).toBe("Sam");
    expect(joinNames(["Sam", "Mila"])).toBe("Sam & Mila");
    expect(joinNames(["Sam", "Mila", "Jo"])).toBe("Sam, Mila & Jo");
  });
});

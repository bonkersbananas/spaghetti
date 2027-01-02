import { displayName, JOINER, namesPerson } from "./people.ts";

/* The names the "for" line offers again. Read only once a "for" line is edited, never by a first load. */

export interface NameUse {
  /** What two spellings of a name share. */
  key: string;
  /** What a tap writes: a person's own name, anyone else's as most often spelled. */
  name: string;
  /** The person, if it is one of the two. */
  personId?: string;
}

/** The names on a "for" line: "Sam & Mila" names two. */
export const namesIn = (line: string | null | undefined): string[] =>
  (line ?? "")
    .split(JOINER)
    .filter((_, index) => index % 2 === 0)
    .map((name) => name.trim())
    .filter(Boolean);

interface Person {
  id: string;
  name: string;
}

const HALF_LIFE = 90 * 24 * 60 * 60 * 1000;
const tidy = (name: string) => name.trim().replace(/\s+/g, " ");

/** One name's key, whatever its case or spaces; "Sam" and "Sam Okafor" are the same person. */
export function nameKey(name: string, people: readonly Person[] = []): string {
  const person = people.find((one) => namesPerson(name, one));
  return tidy(person ? person.name : name).toLocaleLowerCase("en");
}

/**
 * The names on these ideas and builds, each once, those used most and lately first: every use counts, one three months
 * older than the newest half as much, and so on.
 */
export function nameUses(
  items: readonly { forWhom: string | null; createdAt: number }[],
  people: readonly Person[] = [],
): NameUse[] {
  const newest = Math.max(0, ...items.map((item) => item.createdAt));
  const found = new Map<string, { score: number; spellings: Map<string, number>; person?: Person }>();
  for (const item of items) {
    const weight = 2 ** ((item.createdAt - newest) / HALF_LIFE);
    const names = new Map(namesIn(item.forWhom).map((name) => [nameKey(name, people), tidy(name)]));
    for (const [key, spelled] of names) {
      const use = found.get(key) ?? {
        score: 0,
        spellings: new Map<string, number>(),
        person: people.find((one) => namesPerson(spelled, one)),
      };
      use.score += weight;
      use.spellings.set(spelled, (use.spellings.get(spelled) ?? 0) + weight);
      found.set(key, use);
    }
  }
  return [...found]
    .sort(([a, one], [b, other]) => other.score - one.score || a.localeCompare(b, "en"))
    .map(([key, { spellings, person }]) => ({
      key,
      name: person ? displayName(person) : ([...spellings].sort((a, b) => b[1] - a[1])[0]?.[0] ?? key),
      ...(person ? { personId: person.id } : {}),
    }));
}

/**
 * Neither of the two people is folded away: those among these names count among the first `first`, and others give
 * way to them. The first ones stay in the order they came, by use.
 */
export function peopleFirst(uses: readonly NameUse[], first: number): NameUse[] {
  const people = uses.filter((use) => use.personId);
  const others = uses.filter((use) => !use.personId).slice(0, Math.max(0, first - people.length));
  const head = uses.filter((use) => people.includes(use) || others.includes(use));
  return [...head, ...uses.filter((use) => !head.includes(use))];
}

/** "you" typed on a line is the reader: stored under their name, or it would read "for you" to both people. */
export const spellYou = (line: string, reader: string) =>
  line
    .split(JOINER)
    .map((part) => (part.trim().toLowerCase() === "you" ? reader : part))
    .join("")
    .slice(0, 80);

/** "Sam", "Sam & Mila", "Sam, Mila & Jo". */
export function joinNames(names: readonly string[]): string {
  const last = names.at(-1) ?? "";
  return names.length < 2 ? last : `${names.slice(0, -1).join(", ")} & ${last}`;
}

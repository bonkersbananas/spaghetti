/**
 * The colors a person can pick. Each maps to a `--color-person-*` token, so
 * the UI never stores or renders raw color values for people.
 */
export const PERSON_COLORS = ["tomato", "basil", "semolina", "plum", "sea", "clay"] as const;
export type PersonColor = (typeof PERSON_COLORS)[number];

export function isPersonColor(value: string): value is PersonColor {
  return (PERSON_COLORS as readonly string[]).includes(value);
}

/** Usernames are short, lowercase handles used only to sign in. */
export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9_-]{1,31}$/;

/**
 * How a person is named in the app: the name they chose, as stored. Carl Oscar
 * and Marie picked first names only, and "Carl Oscar" is one name, so it is
 * never cut at the first space. Initials (client/lib/initials.ts) are separate.
 */
export function displayName(person: { name: string } | null | undefined, fallback = ""): string {
  const name = person?.name.trim();
  return name || fallback;
}

/**
 * What joins two names on a "for" line: "&", a comma, or the word "and"; nothing inside a name is guessed at. A line
 * split by it has its names at the even places and what joins them between.
 */
export const JOINER = /( *, *and +| *[&,] *| and )/i;

/**
 * Whether the free-text "for …" on an idea or build names this person: their name as stored ("Carl Oscar") or its
 * first word ("Sam" for "Sam Okafor"), in any case. "for Mila" names nobody of the two. It reads one name: a line with
 * two goes through `asYou`, or `JOINER`, first.
 */
export function namesPerson(forWhom: string | null | undefined, person: { name: string } | null | undefined): boolean {
  const asked = forWhom?.trim().toLowerCase();
  const name = person?.name.trim().toLowerCase();
  if (!asked || !name) return false;
  return asked === name || asked === name.split(/\s+/)[0];
}

/** A "for" line as this person reads it: "you" in place of their own name, alone or beside others ("you & Mila"). */
export const asYou = (line: string, person: { name: string } | null | undefined) =>
  line
    .split(JOINER)
    .map((part) => (namesPerson(part, person) ? "you" : part))
    .join("");

/** An agent's name beside its owner: "Claude for Alex" next to Alex (or Alex Rivera) is "Claude"; any other name stays as it is. */
export function withoutOwner(name: string, person?: string) {
  if (!person) return name;
  const names = [person, person.split(" ")[0]].map((owner) => ` for ${owner}`.toLowerCase());
  const suffix = names.find((owner) => name.toLowerCase().endsWith(owner) && name.length > owner.length);
  return suffix ? name.slice(0, -suffix.length) : name;
}

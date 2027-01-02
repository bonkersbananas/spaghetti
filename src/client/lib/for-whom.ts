import { asYou } from "@shared/people";
import { useQuery } from "@tanstack/react-query";
import { peopleQuery, sessionQuery } from "./queries";

/**
 * How a "for …" line reads to this person: "you" in place of their own name ("for you", "for you & Mila"), the rest as
 * typed. Nothing while nobody is named. The line is free text; only the two people's own names are understood.
 */
export function useForLine(): (forWhom: string | null | undefined) => string | undefined {
  const { data: me } = useQuery(sessionQuery);
  const { data: people } = useQuery(peopleQuery);
  const self = people?.find((person) => person.id === me?.id);
  return (forWhom) => {
    const named = forWhom?.trim();
    if (!named) return undefined;
    return `for ${asYou(named, self)}`;
  };
}

/** The other person, for the quick "For Sam" chip (nobody until the two are known). */
export function useOtherPerson() {
  const { data: me } = useQuery(sessionQuery);
  const { data: people } = useQuery(peopleQuery);
  return people?.find((person) => person.id !== me?.id);
}

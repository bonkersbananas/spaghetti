import { spellYou } from "@shared/for-names";
import { displayName } from "@shared/people";
import { useQuery } from "@tanstack/react-query";
import { peopleQuery, sessionQuery } from "./queries";

/** A "for" line as it is to be stored: "you" as the reader's own name (as typed until the two people are known). */
export function useSpellYou(): (forWhom: string) => string {
  const { data: me } = useQuery(sessionQuery);
  const { data: people } = useQuery(peopleQuery);
  const self = people?.find((person) => person.id === me?.id);
  return (forWhom) => (self ? spellYou(forWhom, displayName(self)) : forWhom);
}

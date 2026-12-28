import { useRouterState } from "@tanstack/react-router";

/** The story is open over this page: kept in its history entry, so the phone's back button closes it. */
export interface Told {
  wrapped?: boolean;
}

export const useTold = () => useRouterState({ select: ({ location }) => !!(location.state as Told).wrapped });

export const CARD = "sg-wrapped";

/** What this phone keeps of the card: seen here before, put away, or neither. (Written by `keepCard`, place.ts.) */
export function cardIs(): "seen" | "away" | undefined {
  try {
    return (localStorage.getItem(CARD) as "seen" | "away" | null) ?? undefined;
  } catch {
    return undefined;
  }
}

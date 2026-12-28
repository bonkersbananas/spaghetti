import { wrappedIsOn } from "@shared/wrapped/gate";
import { useRouterState } from "@tanstack/react-router";
import { lazy, Suspense, useState } from "react";
import { useIsDesktop } from "@/lib/use-media-query";

const Card = lazy(() => import("./Card.tsx"));

/** The story is open over this page: kept in its history entry, so the phone's back button closes it. */
export interface Told {
  wrapped?: boolean;
}

/** What this phone keeps of the card: seen here before, put away, or neither. (Written by `keepCard`, place.ts.) */
export type Kept = "seen" | "away" | undefined;

function cardIs(): Kept {
  try {
    return (localStorage.getItem("sg-wrapped") as "seen" | "away" | null) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * The way into 2026 Wrapped, on a phone, while there is a story: at the top of the Journal and of Ideas until it is put
 * away there, and on the Year page (`stays`) for as long as the story is on; a laptop's Year page has its film to
 * download. This much is in those screens' own code: the card, its drawing and the story load after them.
 */
export function WrappedWayIn({ stays = false }: { stays?: boolean }) {
  const isDesktop = useIsDesktop();
  const told = useRouterState({ select: ({ location }) => !!(location.state as Told).wrapped });
  const [was] = useState(cardIs);
  // A phone turned on its side is as wide as a small laptop: a story that is open stays open.
  if ((isDesktop && !told && !stays) || !wrappedIsOn(Date.now()) || (was === "away" && !stays)) return null;
  // Once seen, its room is kept from the start, so that nothing moves as it comes back.
  return (
    <Suspense fallback={was && <div className="mb-6 aspect-[350/124] md:aspect-auto md:h-24" />}>
      <Card stays={stays} asked={told} seen={was} />
    </Suspense>
  );
}

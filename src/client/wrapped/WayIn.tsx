import { wrappedIsOn } from "@shared/wrapped/gate";
import { lazy, Suspense, useState } from "react";
import { useIsDesktop } from "@/lib/use-media-query";
import { useTold } from "./opened.ts";
import { cardIs } from "./place.ts";

const Card = lazy(() => import("./Card.tsx"));

/**
 * The way into 2026 Wrapped, on a phone, while there is a story: at the top of the Journal and of Ideas until it is put
 * away there, and on the Year page (`stays`) for as long as the story is on; a laptop's Year page has its film to
 * download. This much is in those screens' own code: the card, its drawing and the story load after them.
 */
export function WrappedWayIn({ stays = false }: { stays?: boolean }) {
  const isDesktop = useIsDesktop();
  const told = useTold();
  const [was] = useState(cardIs);
  // A phone turned on its side is as wide as a small laptop: a story that is open stays open.
  if ((isDesktop && !told && !stays) || !wrappedIsOn(Date.now()) || (was === "away" && !stays)) return null;
  // Once seen, its room is kept from the start, so that nothing moves as it comes back.
  return (
    <Suspense fallback={was && <div className="mb-6 aspect-[350/124]" aria-hidden />}>
      <Card stays={stays} />
    </Suspense>
  );
}

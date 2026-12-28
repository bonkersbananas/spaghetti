import type { Person } from "@shared/api";
import { creditedTo } from "@shared/attempts";
import { isOffTheBed } from "@shared/print-progress";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { PrintingCard } from "@/components/builds/PrintingCard";
import { HeldPlace } from "@/components/ui/HeldPlace";
import { ArrowRightIcon } from "@/components/ui/icons";
import { Section } from "@/components/ui/Section";
import { useVia } from "@/lib/agents-query";
import { useAnswerHere, waitingRun } from "@/lib/answer-here";
import { printingAttempts } from "@/lib/builds";
import { useBuilds } from "@/lib/items";
import { printerQuery } from "@/lib/pantry-queries";
import { peopleQuery } from "@/lib/queries";
import { useNow } from "@/lib/use-now";

/**
 * What the printer is printing now, at the top of the Printer page: the print as one compact `PrintingCard` (the same
 * card as Today and Builds), or, with nothing on the bed, "The bed is clear". The X2D prints one at a time. Prints it stopped that nobody has
 * answered don't get cards here (that is Today's job): at most one quiet line says how many wait, and where. Lazy:
 * the card comes with its own code, so the page's first load stays small.
 */
export function OnTheBed() {
  const { items, isPending } = useBuilds();
  const { data: people } = useQuery(peopleQuery);
  const byId = useMemo(() => new Map<string, Person>(people?.map((person) => [person.id, person])), [people]);
  const via = useVia();
  const now = useNow(60_000);
  const live = useQuery(printerQuery).data?.bridge?.progress;
  const onBed = useMemo(() => printingAttempts(items, now, live), [items, now, live]);
  const printing = onBed.find(({ attempt }) => !isOffTheBed(attempt));
  const waitingPrints = onBed.filter(({ attempt }) => isOffTheBed(attempt));
  const waiting = waitingPrints.length;
  // "N to answer" opens the one that came off the printer first, here, and the sheet walks the rest in that order.
  const firstId = waitingRun(waitingPrints, [])[0];
  const firstWaiting = waitingPrints.find(({ attempt }) => attempt.id === firstId);
  const answerHere = useAnswerHere();

  // The page's own place for it, until the builds say what is on the bed: as tall as it was last time.
  if (isPending) return <HeldPlace name="printer-bed" className="h-104 md:h-52" />;
  return (
    <Section
      id="printer-printing"
      // An empty bed says so in its heading, once, instead of "Printing now" over "Nothing printing."
      title={printing ? "Printing now" : "The bed is clear"}
      aside={
        // Said on the heading's line, not as a row of its own under the card: the page stays one column of things.
        waiting > 0 ? (
          <button
            type="button"
            onClick={() => firstWaiting && answerHere(firstWaiting.attempt.id, null, firstWaiting.item.id)}
            className="focus-ring touch-target text-small text-ink hover:text-ink-soft relative inline-flex items-center gap-1 rounded-sm font-semibold whitespace-nowrap"
          >
            {waiting} to answer
            <ArrowRightIcon size={14} aria-hidden />
          </button>
        ) : undefined
      }
    >
      {printing ? (
        <PrintingCard
          compact
          // The picture leads, as in the Journal's Now (one layout for the print on the bed everywhere).
          lead="wide"
          item={printing.item}
          attempt={printing.attempt}
          person={byId.get(creditedTo(printing.attempt) ?? "")}
          via={via(printing.attempt.createdVia)}
        />
      ) : (
        <p className="text-body text-ink-soft">The next print shows up here.</p>
      )}
    </Section>
  );
}

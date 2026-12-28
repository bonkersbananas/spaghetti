import { HeldPlace } from "@/components/ui/HeldPlace";
import { Skeleton } from "@/components/ui/Skeleton";
import { cn } from "@/lib/cn";

interface BedPlaceProps {
  /** What the height is kept under (`HeldPlace`). */
  name: string;
  className?: string;
  /** How many print cards are coming; 0 is a line of text ("The bed is clear"), or the row alone. */
  cards: number;
  /** A heading comes with it (the Printer page, which doesn't know its words yet). */
  heading?: boolean;
  /** The phone's "2 prints to answer" row under the cards. */
  row?: boolean;
}

/**
 * Where the prints on the bed come, in the shape of their cards: the picture's well, the name, the progress. One card
 * lies beside its picture from tablets up (three quarters of Builds on a wide screen); several stand side by side on a laptop, as `BedCards` draws them on Builds.
 */
export function BedPlace({ name, className, cards, heading, row }: BedPlaceProps) {
  const many = cards > 1;
  return (
    <HeldPlace name={name} className={className}>
      <div aria-hidden className="flex h-full flex-col gap-4 md:gap-5">
        {heading && <Skeleton className="my-1 h-6 w-40 shrink-0" />}
        {!cards && !row && <Skeleton className="my-1 h-4 w-56 shrink-0" />}
        {cards > 0 && (
          <div
            className={cn(
              "grid min-h-0 flex-1 auto-rows-fr gap-4 md:gap-5",
              many ? (cards % 2 ? "lg:grid-cols-3" : "lg:grid-cols-2") : !heading && "xl:grid-cols-4",
            )}
          >
            {Array.from({ length: cards }, (_, index) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity.
                key={index}
                className={cn(
                  "bg-cream shadow-soft flex min-h-0 flex-col rounded-lg p-1.5",
                  !many && "md:flex-row",
                  !many && !heading && "xl:col-span-3",
                )}
              >
                <Skeleton className="min-h-0 flex-1 rounded-md" />
                <div className={cn("flex flex-col gap-3 px-2 pt-4 pb-14", !many && "md:flex-1 md:px-4")}>
                  <Skeleton className="h-5 w-3/4" />
                  <Skeleton className="h-3.5 w-1/2" />
                  <Skeleton className="rounded-pill mt-2 h-1.5" />
                </div>
              </div>
            ))}
          </div>
        )}
        {row && (
          <div className="bg-cream shadow-soft flex h-17 shrink-0 items-center gap-3 rounded-lg p-2.5">
            <Skeleton className="size-12 rounded-md" />
            <Skeleton className="h-4 w-36" />
          </div>
        )}
      </div>
    </HeldPlace>
  );
}

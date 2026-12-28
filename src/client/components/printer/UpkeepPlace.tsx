import { HeldPlace } from "@/components/ui/HeldPlace";
import { Section } from "@/components/ui/Section";
import { Skeleton } from "@/components/ui/Skeleton";

/** Where Upkeep comes, under its own heading: the card with a few chores, and the two quiet lines under it. */
export function UpkeepPlace() {
  return (
    <HeldPlace name="printer-upkeep">
      <Section id="printer-upkeep" title="Upkeep" className="h-full">
        <div aria-hidden className="bg-cream shadow-soft min-h-0 flex-[1_1_12rem] overflow-hidden rounded-lg">
          {Array.from({ length: 6 }, (_, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed number of identical rows.
            <div key={index} className="flex h-16 items-center gap-3 px-4">
              <span className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-4 w-3/5" />
                <Skeleton className="h-3 w-2/5" />
              </span>
              <Skeleton className="h-8 w-20 rounded-md" />
            </div>
          ))}
        </div>
        <div aria-hidden className="flex h-19 shrink-0 flex-col justify-around px-4">
          <Skeleton className="h-3 w-32" />
          <Skeleton className="h-3 w-24" />
        </div>
      </Section>
    </HeldPlace>
  );
}

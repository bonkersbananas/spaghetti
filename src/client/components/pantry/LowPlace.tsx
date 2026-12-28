import { HeldPlace, lastHeight } from "@/components/ui/HeldPlace";
import { Skeleton } from "@/components/ui/Skeleton";

/** Where the Printer page's "Running low" comes, if anything was low last time; else nothing, and no gap. */
export function LowPlace() {
  if (!lastHeight("printer-low")) return null;
  return (
    <HeldPlace name="printer-low">
      <div aria-hidden className="flex h-full flex-col gap-4 md:gap-5">
        <Skeleton className="my-1 h-6 w-40 shrink-0" />
        <div className="bg-cream shadow-soft min-h-0 flex-[1_1_4rem] overflow-hidden rounded-lg">
          {Array.from({ length: 6 }, (_, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed number of identical rows.
            <div key={index} className="flex h-16 items-center gap-3.5 px-4">
              <Skeleton className="size-9 rounded-full" />
              <span className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-4 w-2/5" />
                <Skeleton className="h-3 w-3/5" />
              </span>
            </div>
          ))}
        </div>
      </div>
    </HeldPlace>
  );
}

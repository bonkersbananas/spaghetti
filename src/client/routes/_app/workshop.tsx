import { amsUnitLetters, unitSlots } from "@shared/spools";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/shell/PageHeader";
import { HubTile } from "@/components/ui/HubTile";
import { PrinterIcon, ShoppingIcon, TwistIcon } from "@/components/ui/icons";
import { Photo } from "@/components/ui/Photo";
import { SpoolDisc } from "@/components/ui/SpoolDisc";
import { cn } from "@/lib/cn";
import { printerQuery, spoolsQuery } from "@/lib/pantry-queries";
import { photoSrc } from "@/lib/previews";
import { useRunningLow } from "@/lib/running-low";
import { useShopping } from "@/lib/shopping";
import { useTwists } from "@/lib/twists";
import { useDueUpkeep } from "@/lib/upkeep";
import { useIsDesktop } from "@/lib/use-media-query";

export const Route = createFileRoute("/_app/workshop")({
  component: Workshop,
});

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** What needs attention, in the ink "due" uses on a print's progress. */
const Attention = ({ children }: { children: string }) => (
  <span className="text-semolina-ink font-semibold">{children}</span>
);

/** The most pictures the shopping tile shows; the rest are counted. */
const PICTURES = 3;

/**
 * The phone's fourth tab: the places that are not a tab of their own, each drawn with what is in it. On a phone
 * the four tiles are one column of wide tiles (each caption on one line); from xl, two by two, so no tile is left
 * alone on a row. The sidebar lists the same places, so on desktop this page is a picture of the workshop.
 */
function Workshop() {
  const spools = useQuery(spoolsQuery).data;
  const printer = useQuery(printerQuery).data;
  const { low } = useRunningLow();
  const due = useDueUpkeep();
  const { toBuy, isPending: shoppingPending } = useShopping();
  const { twists } = useTwists();
  // The pictures are drawn smaller on a phone, where the tile is as wide as the screen but short (72 px wells), so all four tiles show at once.
  const isDesktop = useIsDesktop();

  // Every AMS unit's four slots in their places, as on the machine (units side by side, a little air between): a
  // loaded one as its spool's disc, a free one as a faint dot (never a dashed ring), so the tile shows what is in
  // the printer and where. With nothing loaded (or no AMS) it is the printer's glyph.
  const units = (printer ? amsUnitLetters(printer.setup.amsUnits) : []).map((letter) =>
    unitSlots(letter).map((slot) => ({
      slot,
      spool: spools?.find((candidate) => candidate.id === printer?.slots[slot]),
    })),
  );
  const bays = units.flat();
  const loaded = bays.filter((bay) => bay.spool).length;
  // Two or more units: smaller discs so eight stay on one row, even on a phone.
  const tight = units.length > 1;
  // Three or four units (twelve or sixteen slots) can't carry labels on a phone: discs only, as small as it takes to fit one row.
  const dense = units.length > 2;
  const denseSize = units.length > 3 ? "xs" : "sm";
  const pictured = toBuy.filter((thing) => thing.picture);
  const shown = pictured.slice(0, PICTURES);

  const pantryLine = spools ? (
    spools.length === 0 ? (
      "No spools yet"
    ) : (
      <>
        {plural(spools.length, "spool")}
        {low.length > 0 && (
          <>
            {" · "}
            <Attention>{`${low.length} running low`}</Attention>
          </>
        )}
      </>
    )
  ) : null;
  const chores = printer ? (
    due.length ? (
      <Attention>{`${plural(due.length, "chore")} due`}</Attention>
    ) : (
      "All in order"
    )
  ) : null;
  const printerLine =
    printer && spools && units.length ? (
      <>
        {loaded ? `${loaded} of ${bays.length} loaded` : "AMS empty"}
        {" · "}
        {chores}
      </>
    ) : (
      chores
    );
  // The newest twist says how things stand; its picture (and the one before it) lean on each other like prints on a desk.
  const newest = twists?.[0];
  const twistPictures = (twists ?? []).flatMap((twist) => (twist.source.photo ? [twist.source.photo] : [])).slice(0, 2);
  const twistsLine = twists ? (newest ? `Latest: ${newest.name}` : "Nothing twisted yet") : null;
  const shoppingLine = shoppingPending ? null : toBuy.length ? `${toBuy.length} to buy` : "Nothing to buy";

  return (
    <>
      <PageHeader title="Workshop" subtitle="Spools, printer, shopping and twists." />
      <div className="grid grid-cols-1 gap-3 md:gap-5 xl:grid-cols-2">
        <HubTile
          to="/pantry"
          title="Pantry"
          summary={pantryLine}
          visual={
            <span className="flex">
              {(spools ?? []).slice(0, isDesktop ? 5 : 6).map((spool) => (
                <SpoolDisc
                  key={spool.id}
                  color={spool.colorHex}
                  colors={spool.colors}
                  size={isDesktop ? "xl" : "md"}
                  className="-ml-3 ring-2 first:ml-0 md:-ml-9 md:ring-1"
                />
              ))}
              {spools?.length === 0 && <SpoolDisc empty size={isDesktop ? "xl" : "md"} />}
            </span>
          }
        />
        <HubTile
          to="/printer"
          title="Printer"
          summary={printerLine}
          visual={
            loaded > 0 ? (
              <span
                className={cn(
                  "flex w-full justify-center",
                  dense ? "gap-2" : tight ? "max-w-md gap-6 md:gap-8" : "max-w-sm",
                )}
              >
                {units.map((unitBays) => (
                  <span
                    key={unitBays[0]?.slot}
                    data-unit={unitBays[0]?.slot[0]}
                    className={cn("grid grid-cols-4", dense ? "gap-px" : tight ? "gap-1 md:gap-2" : "w-full gap-2")}
                  >
                    {unitBays.map(({ slot, spool }) => (
                      <span
                        key={slot}
                        data-slot-disc={spool ? "" : undefined}
                        className="flex flex-col items-center gap-1"
                      >
                        {spool ? (
                          <SpoolDisc
                            size={dense ? denseSize : tight ? "bay" : isDesktop ? "lg" : "md"}
                            color={spool.colorHex}
                            colors={spool.colors}
                            // A firmer rim at this size, so a black spool doesn't vanish on the dark well.
                            className={dense ? "ring-1" : "ring-2 md:ring-1"}
                          />
                        ) : (
                          // A free bay: a faint dot where its spool would sit, as tall as a disc so the labels line up.
                          <span
                            className={cn(
                              "flex items-center justify-center",
                              dense
                                ? units.length > 3
                                  ? "size-4"
                                  : "size-6"
                                : tight
                                  ? "size-8 md:size-12"
                                  : "size-11 md:size-16",
                            )}
                          >
                            <span className="bg-ink/15 size-1.5 rounded-full" />
                          </span>
                        )}
                        <span
                          className={cn(
                            dense && "hidden",
                            "text-caption tabular font-semibold tracking-wider uppercase",
                            spool ? "text-ink-faint" : "text-ink-ghost",
                          )}
                        >
                          {slot}
                        </span>
                      </span>
                    ))}
                  </span>
                ))}
              </span>
            ) : (
              <PrinterIcon size={44} className="text-ink-faint" />
            )
          }
        />
        <HubTile
          to="/shopping"
          title="Shopping list"
          summary={shoppingLine}
          visual={
            shown.length > 0 ? (
              <span className="flex items-center">
                {shown.map((thing) =>
                  thing.picture ? (
                    <Photo
                      key={thing.id}
                      src={thing.picture.url}
                      alt=""
                      className="ring-cream -ml-3 size-16 rounded-md ring-2 first:ml-0 md:-ml-4 md:size-20"
                    />
                  ) : null,
                )}
                {toBuy.length > shown.length && (
                  <span className="bg-cream text-ink-soft shadow-soft ring-cream tabular text-small -ml-3 flex size-16 items-center justify-center rounded-md font-semibold ring-2 md:-ml-4 md:size-20">
                    +{toBuy.length - shown.length}
                  </span>
                )}
              </span>
            ) : (
              <ShoppingIcon size={44} className="text-ink-faint" />
            )
          }
        />
        <HubTile
          to="/twists"
          title="Twists"
          summary={twistsLine}
          visual={
            twistPictures.length > 0 ? (
              <span className="flex items-center justify-center">
                {twistPictures.map((photo, index) => (
                  <Photo
                    key={photo.id}
                    src={photoSrc(photo.id, "thumb")}
                    alt=""
                    color={photo.color || undefined}
                    className={cn(
                      "ring-cream shadow-raised h-16 w-[5.5rem] rounded-md ring-2 md:h-24 md:w-32 md:ring-4",
                      index === 0 ? "z-10 -rotate-3" : "-ml-5 rotate-6 opacity-90 md:-ml-8",
                    )}
                  />
                ))}
              </span>
            ) : (
              <TwistIcon size={44} className="text-ink-faint" />
            )
          }
        />
      </div>
    </>
  );
}

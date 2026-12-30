import type { Person, ShoppingItem } from "@shared/api";
import { formatKr } from "@shared/prisjakt";
import { priceSearchUrl, shoppingName, tidyPageTitle } from "@shared/shopping";
import { filamentFromName } from "@shared/shopping-filament";
import { inlineTime } from "@shared/time";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { lazy, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { ChecklistName, ChecklistRow, TickBox } from "@/components/ui/Checklist";
import { PantryIcon, PriceIcon } from "@/components/ui/icons";
import { LinkChip } from "@/components/ui/LinkChip";
import { SpoolDisc } from "@/components/ui/SpoolDisc";
import { Thumb } from "@/components/ui/Thumb";
import { TimeText } from "@/components/ui/TimeText";
import { spoolsQuery } from "@/lib/pantry-queries";
import { linkPreviewQuery } from "@/lib/queries";
import { canEdit } from "@/lib/read-only";
import { keepInPantry, tickWaits } from "@/lib/shopping";

// Its code loads with the first tap on "Add to pantry", not with the list.
const AddSpoolSheet = lazy(() =>
  import("@/components/pantry/AddSpoolSheet").then((m) => ({ default: m.AddSpoolSheet })),
);

/** How long a ticked row stays where it was before it moves to Bought. */
const TICK_PAUSE = 450;

/** "eu.store.bambulab.com" → "bambulab.com": the shop as people say it. */
export function shopName(url: string): string {
  try {
    const parts = new URL(url).hostname.toLowerCase().split(".");
    // Keep a country's second level ("co.uk") with its name.
    const keep = parts.length > 2 && ["co", "com"].includes(parts.at(-2) ?? "") ? 3 : 2;
    return parts.slice(-keep).join(".");
  } catch {
    return url;
  }
}

/**
 * Whether a list keeps a slot before its names: only a list where some row has a picture or a colour (a filament's
 * name says one) does, so the names line up there; a list with none (Bought, mostly) gives the room to the names.
 */
export const listHasSlot = (items: readonly ShoppingItem[]) =>
  items.some(
    (item) =>
      !!item.picture ||
      !!filamentFromName(shoppingName(item, null))?.colorHex ||
      // A bare link is named by its page's title once the preview has come, and that name may say a colour: keep the
      // slot for it from the start, so the names never jump sideways when it arrives.
      (!item.name.trim() && !!(item.link ?? item.priceLink)),
  );

/** What a thing on the list is called, with its page's title standing in while it has no name of its own. */
export function useShoppingName(item: ShoppingItem): string {
  const url = !item.name.trim() ? (item.link ?? item.priceLink) : null;
  const { data } = useQuery({ ...linkPreviewQuery(url ?? ""), enabled: !!url });
  return shoppingName(item, data?.title ? tidyPageTitle(data.title, data.site) : null);
}

interface ShoppingRowProps {
  item: ShoppingItem;
  /** Who ticked it off, for a bought row. */
  boughtBy?: Person;
  /** With the name as the row shows it (a bare link's page title), for the toast. */
  onTick: (bought: boolean, name: string) => void;
  /**
   * A tick has been made and waits its short pause before it is sent: the toast can show with the tap. `cancel` takes
   * the tick back while it still waits (true), or says it has gone out already (false).
   */
  onPending?: (name: string, cancel: () => boolean) => void;
  /** The tick that waited was taken back by hand within its pause. */
  onUnpended?: () => void;
  onOpen: () => void;
  readOnly?: boolean;
  handle?: ReactNode;
  lifted?: boolean;
  last?: boolean;
  /** The list keeps a slot before the names (`listHasSlot`). */
  slot?: boolean;
}

/**
 * A thing on the shopping list: the tick box, its colour when its name says one (a filament) or else its picture (from
 * `sm`), its name (a button that opens it, where the whole name, the shop and its Prisjakt page are; two lines at
 * most) and the cheapest price found. A bought row says who
 * got it and when at the line's end, and its name steps back; bought filament offers the pantry under it.
 */
export function ShoppingRow({
  item,
  boughtBy,
  onTick,
  onPending,
  onUnpended,
  onOpen,
  readOnly,
  handle,
  lifted,
  last,
  slot,
}: ShoppingRowProps) {
  const name = useShoppingName(item);
  const bought = item.boughtAt !== null;
  // What its name says of a filament: its colour, before the name; bought, it offers the pantry with what it says.
  const read = useMemo(() => filamentFromName(name), [name]);
  const filament = bought ? read : null;
  const queryClient = useQueryClient();
  // The spool it became, for both people (the server drops it once the spool is gone; here it goes at once).
  const { data: spools } = useQuery({ ...spoolsQuery, enabled: !!item.spoolId });
  const inPantry =
    item.spoolId && (!spools || spools.some((spool) => spool.id === item.spoolId)) ? item.spoolId : undefined;
  const [adding, setAdding] = useState(false);
  // A tick shows at once and the row stays a beat, so the check is seen landing before it moves to Bought.
  const [ticking, setTicking] = useState(false);
  const pause = useRef<number | null>(null);
  const tickRef = useRef((next: boolean) => onTick(next, name));
  tickRef.current = (next: boolean) => onTick(next, name);
  function send() {
    pause.current = null;
    tickRef.current(true);
    tickWaits(item.id, false);
    // Once sent, the box shows the item's own state: if the tick failed or wasn't allowed, it's open again.
    setTicking(false);
  }
  /** Takes back a tick that still waits its pause: nothing is sent. False when none waits (it has gone out). */
  function cancel() {
    if (pause.current === null) return false;
    window.clearTimeout(pause.current);
    pause.current = null;
    tickWaits(item.id, false);
    setTicking(false);
    return true;
  }
  function tick(next: boolean) {
    if (cancel()) return onUnpended?.();
    if (!next || bought) return onTick(next, name);
    setTicking(true);
    tickWaits(item.id, true);
    pause.current = window.setTimeout(send, TICK_PAUSE);
    // The toast and its Undo come with the tap, not after the pause.
    onPending?.(name, cancel);
  }
  // Leaving the screen mid-pause still buys it: the tick was made.
  // The page going away (a reload, the app swiped off a phone) counts as leaving too: unmount doesn't run then.
  useEffect(() => {
    const sendNow = () => {
      if (pause.current === null) return;
      window.clearTimeout(pause.current);
      pause.current = null;
      tickRef.current(true);
      tickWaits(item.id, false);
    };
    window.addEventListener("pagehide", sendNow);
    return () => {
      window.removeEventListener("pagehide", sendNow);
      sendNow();
    };
  }, [item.id]);
  const first = boughtBy?.name.split(" ")[0];
  return (
    <ChecklistRow
      done={bought}
      swatch={
        read?.colorHex ? (
          <SpoolDisc color={read.colorHex} size="sm" className={bought ? "opacity-60" : undefined} />
        ) : undefined
      }
      thumb={item.picture ? <Thumb src={item.picture.url} alt="" faded={bought} /> : undefined}
      lifted={lifted}
      last={last}
      slot={slot}
      tick={<TickBox checked={bought || ticking} onChange={tick} disabled={readOnly} label={`Bought: ${name}`} />}
      aside={
        bought ? (
          // Who got it and when, quiet at the line's end.
          <>
            {boughtBy && <Avatar person={boughtBy} size="xs" decorative />}
            <span>
              <span className="sr-only">{first ? `${first} got it ` : "Got it "}</span>
              {item.boughtAt && <TimeText time={item.boughtAt} as={inlineTime} />}
            </span>
          </>
        ) : item.prices ? (
          // The cheapest price found, quietly: the shops and when it was checked are in its sheet.
          <span className="text-ink-soft tabular-nums">
            <span className="sr-only">Cheapest found: </span>
            {formatKr(item.prices.lowest)}
          </span>
        ) : undefined
      }
      meta={
        filament &&
        (inPantry ? (
          <Link
            to="/pantry/$spoolId"
            params={{ spoolId: inPantry }}
            className="focus-ring touch-target text-small text-ink-faint hover:text-ink decoration-ink/25 relative inline-flex items-center gap-1 rounded-xs underline underline-offset-4"
          >
            <PantryIcon size={14} aria-hidden />
            In the pantry
          </Link>
        ) : (
          !readOnly && (
            <Button
              variant="quiet"
              size="sm"
              icon={PantryIcon}
              onClick={() => canEdit() && setAdding(true)}
              className="touch-target relative -ml-2.5"
            >
              Add to pantry
            </Button>
          )
        ))
      }
      handle={handle}
    >
      <ChecklistName onOpen={onOpen} done={bought}>
        {name}
      </ChecklistName>
      {adding && filament && (
        <Suspense fallback={null}>
          <AddSpoolSheet
            open
            onOpenChange={(open) => !open && setAdding(false)}
            initial={{
              material: filament.material,
              brand: filament.brand,
              finish: filament.finish,
              colorName: filament.colorName,
              colorHex: filament.colorHex,
            }}
            description={`From the list: ${name}.`}
            stayPut
            shoppingItemId={item.id}
            onAdded={(spool, saved) => void keepInPantry(queryClient, item, spool.id, saved)}
          />
        </Suspense>
      )}
    </ChecklistRow>
  );
}

/** "Find it on Prisjakt": Prisjakt's search for the name, for a thing whose Prisjakt page isn't linked yet. */
export function PriceSearchLink({ name }: { name: string }) {
  return (
    <LinkChip href={priceSearchUrl(name)} icon={PriceIcon}>
      Find it on Prisjakt
    </LinkChip>
  );
}

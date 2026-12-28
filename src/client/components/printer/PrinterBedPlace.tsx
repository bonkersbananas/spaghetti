import { BedPlace } from "@/components/builds/BedPlace";
import { lastHeight } from "@/components/ui/HeldPlace";
import { useBuilds } from "@/lib/items";
import { bedName } from "@/lib/printer-bed";

/** Lower than this, the block said "The bed is clear". */
const CARD_FROM = 160;

/** Where the Printer page's bed comes. Until the builds say what is on it, it is taken to be as it was last time. */
export function PrinterBedPlace() {
  const { items, isPending } = useBuilds();
  const name = isPending ? "printer-bed" : bedName(items);
  const last = lastHeight(name);
  const card = last ? last >= CARD_FROM : name !== "printer-bed-clear";
  return <BedPlace name={name} heading cards={card ? 1 : 0} className={card ? "h-104 md:h-52" : undefined} />;
}

import { useQuery } from "@tanstack/react-query";
import { useKeepHeight } from "@/components/ui/HeldPlace";
import { printerQuery, spoolsQuery, waitsFor } from "@/lib/pantry-queries";
import { useRunningLow } from "@/lib/running-low";
import { LowPlace } from "./LowPlace";
import { RunningLow } from "./RunningLow";

/**
 * "Running low" for the Printer page, which loads it after its first screen: only the spools that are in the bays or
 * on the external holder (the rest are the Pantry's list), with the shopping button and no copy button.
 */
export function LowUnderBays() {
  const { low } = useRunningLow();
  const spools = useQuery(spoolsQuery);
  const slots = useQuery(printerQuery).data?.slots ?? {};
  const keep = useKeepHeight("printer-low");
  // Until the spools are here nothing is known to be low: its place stays, so the chores under it do too.
  if (waitsFor(spools)) return <LowPlace />;
  const loaded = new Set(Object.values(slots));
  return (
    <div ref={spools.data && keep}>
      <RunningLow low={low.filter(({ spool }) => loaded.has(spool.id))} copy={false} />
    </div>
  );
}

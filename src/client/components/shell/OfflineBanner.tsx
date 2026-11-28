import { inlineTime } from "@shared/time";
import { OfflineIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { useNow } from "@/lib/use-now";

/**
 * The strip itself: what the offline notice says, how many captures are
 * waiting and, over data kept from earlier, when it was last fetched. That
 * marker stays until the server answers again.
 */
export function OfflineBanner({
  waiting,
  finishes = 0,
  seenAt,
  className,
}: {
  waiting: number;
  /** Prints finished here, queued to be sent. */
  finishes?: number;
  /** When the data on screen last came from the server. */
  seenAt?: number | null;
  className?: string;
}) {
  const now = useNow();
  const queued = [
    waiting > 0 && `${waiting} ${waiting === 1 ? "capture" : "captures"}`,
    finishes > 0 && `${finishes} finished ${finishes === 1 ? "print" : "prints"}`,
  ].filter(Boolean);
  const captures = queued.length
    ? `${queued.join(" and ")} ${waiting + finishes === 1 ? "is" : "are"} waiting on this device.`
    : "Captures wait on this device until you're back.";
  return (
    <div
      className={cn(
        "bg-semolina-soft text-semolina-ink text-small flex w-fit max-w-full items-start gap-2.5 px-3.5 py-2",
        seenAt ? "rounded-lg" : "rounded-pill items-center",
        className,
      )}
    >
      <OfflineIcon size={18} weight="bold" className={cn("shrink-0", !!seenAt && "mt-0.5")} aria-hidden />
      {seenAt ? (
        <p>
          <span className="font-medium">Offline. Showing what you saw {inlineTime(seenAt, now)}.</span>{" "}
          <span>Saved things are read-only. {captures}</span>
        </p>
      ) : (
        <p className="font-medium">Offline. {captures}</p>
      )}
    </div>
  );
}

import { inlineTime } from "@shared/time";
import { useState } from "react";
import { ExpandIcon, OfflineIcon } from "@/components/ui/icons";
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
  const [open, setOpen] = useState(false);
  const queued = [
    waiting > 0 && `${waiting} ${waiting === 1 ? "capture" : "captures"}`,
    finishes > 0 && `${finishes} finished ${finishes === 1 ? "print" : "prints"}`,
  ].filter(Boolean);
  const captures = queued.length
    ? `${queued.join(" and ")} ${waiting + finishes === 1 ? "is" : "are"} waiting on this device.`
    : "Captures wait on this device until you're back.";
  // A phone has one line for it: what matters now (what waits, else how old the screen is), the rest a tap away.
  const short = queued.length
    ? `Offline. ${[
        waiting > 0 && `${waiting} ${waiting === 1 ? "capture" : "captures"}`,
        finishes > 0 && `${finishes} ${finishes === 1 ? "print" : "prints"}`,
      ]
        .filter(Boolean)
        .join(", ")} waiting.`
    : seenAt
      ? `Offline. Showing what you saw ${inlineTime(seenAt, now)}.`
      : "Offline. Captures wait here.";
  const detail = [
    seenAt && queued.length > 0 && `Showing what you saw ${inlineTime(seenAt, now)}.`,
    seenAt && "Saved things are read-only.",
    captures,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      className={cn(
        "bg-semolina-soft text-semolina-ink text-small w-fit max-w-full rounded-lg",
        seenAt ? "md:rounded-lg" : "md:rounded-pill",
        className,
      )}
    >
      <div className="md:hidden">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="pressable focus-ring touch-target relative flex w-full items-center gap-2.5 rounded-lg px-3.5 py-2 text-left"
        >
          <OfflineIcon size={18} weight="bold" className="shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 font-medium">{short}</span>
          <ExpandIcon
            size={14}
            weight="bold"
            className={cn("duration-fast shrink-0 transition-transform", open && "rotate-180")}
            aria-hidden
          />
        </button>
        <div
          className={cn(
            "duration-base grid transition-[grid-template-rows,opacity] ease-out",
            open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
          )}
        >
          <div className="overflow-hidden" inert={!open}>
            <p className="flex gap-2.5 px-3.5 pb-2">
              <span className="w-4.5 shrink-0" aria-hidden />
              <span className="min-w-0">{detail}</span>
            </p>
          </div>
        </div>
      </div>
      <div className={cn("hidden gap-2.5 px-3.5 py-2 md:flex", seenAt ? "items-start" : "items-center")}>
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
    </div>
  );
}

/**
 * The strip's compact form, for when the strip is out of sight: the icon and one word, a label in semolina. It sits
 * where it covers nothing: a sticky detail bar on phones (OfflineNoticeCompact, set apart from the actions by a
 * hairline) and the sidebar's top on desktop (OfflineNoticeInSidebar). Never a control: taps pass through it.
 */
export function OfflineCompact({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "text-semolina-ink text-caption pointer-events-none inline-flex items-center gap-1.5 font-medium",
        className,
      )}
    >
      <OfflineIcon size={14} weight="bold" aria-hidden />
      Offline
    </span>
  );
}

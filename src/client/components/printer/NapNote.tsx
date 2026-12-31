import { AnimatePresence, m } from "motion/react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/Button";
import { ExpandIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { duration, ease } from "@/lib/motion";

/**
 * The bridge's Mac sleeps while it prints (`macNaps`): what that costs, in one quiet line, and what to do about it
 * folded under it. The steps are docs/bridge.md's "Keep the Mac awake", in the app's words.
 */
export function NapNote({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={cn("flex flex-col items-start gap-1", className)} data-naps>
      <p className="text-small text-ink-soft">
        The Mac with the bridge naps during prints, so times can be off and photos missing.
      </p>
      <Button
        variant="quiet"
        size="sm"
        className="-ml-3"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        How to keep it awake
        <ExpandIcon
          size={16}
          weight="bold"
          className={cn("duration-base shrink-0 transition-transform ease-out", open && "rotate-180")}
          aria-hidden
        />
      </Button>
      <AnimatePresence initial={false}>
        {open && (
          <m.div
            id={id}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: duration.base, ease: ease.out }}
            className="overflow-hidden"
          >
            <div className="text-small text-ink-soft flex flex-col gap-3 pt-1 pb-3">
              <p>Set it once, in System Settings on that Mac. The display can still turn off.</p>
              <p>
                <strong className="text-ink block font-semibold">Mac mini, iMac or Studio</strong>
                Energy → turn on “Prevent automatic sleeping when the display is off”.
              </p>
              <p>
                <strong className="text-ink block font-semibold">MacBook</strong>
                Keep it on its charger with the lid open. Battery → Options (on some macOS versions, Displays →
                Advanced) → turn on “Prevent automatic sleeping on power adapter when the display is off”.
              </p>
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

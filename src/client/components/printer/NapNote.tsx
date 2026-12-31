import { useState } from "react";
import { Disclosure } from "@/components/ui/Disclosure";
import { cn } from "@/lib/cn";

/**
 * The bridge's Mac sleeps while it prints (`macNaps`): what that costs, in one quiet line, and what to do about it
 * folded under it. The steps are docs/bridge.md's "Keep the Mac awake", in the app's words.
 */
export function NapNote({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={cn("flex flex-col gap-1", className)} data-naps>
      <p className="text-body text-ink-soft">
        The Mac with the bridge naps while it prints, so times can be off and photos missing.
      </p>
      <Disclosure appearance="plain" open={open} onOpenChange={setOpen} title="Keep the Mac awake">
        <div className="text-small text-ink-soft flex flex-col gap-3 pt-1 pb-2">
          <p>Set it once, in System Settings on that Mac. The display can still turn off.</p>
          <p>
            <strong className="text-ink block">Mac mini, iMac or Studio</strong>
            Energy → turn on “Prevent automatic sleeping when the display is off”.
          </p>
          <p>
            <strong className="text-ink block">MacBook</strong>
            Keep it on its charger with the lid open. Battery → Options → turn on “Prevent automatic sleeping on power
            adapter when the display is off”.
          </p>
        </div>
      </Disclosure>
    </div>
  );
}

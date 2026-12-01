import { Suspense, useState } from "react";
import { preloaded } from "@/lib/preloaded";
import { useWarmSoon } from "@/lib/warm-soon";

// The phone's account sheet (with the sheet library) loads just after the first screen, or at the first touch. It
// renders from the loaded module, not through React.lazy, which held it back ~300 ms after the tap even with the
// code in (lib/preloaded.ts).
const sheet = preloaded(() => import("./AccountSheet"));
const warmAccountSheet = () => sheet.start();

export function LazyAccountSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [wanted, setWanted] = useState(open);
  if (open && !wanted) setWanted(true);
  useWarmSoon(warmAccountSheet);
  const loaded = sheet.use();
  if (wanted && !loaded) void warmAccountSheet();
  return wanted && loaded ? (
    <Suspense fallback={null}>
      <loaded.AccountSheet open={open} onOpenChange={onOpenChange} />
    </Suspense>
  ) : null;
}

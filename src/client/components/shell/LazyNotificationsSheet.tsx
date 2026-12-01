import { useState } from "react";
import { preloaded } from "@/lib/preloaded";

// The settings sheet (and the push code behind it) loads when the account menu opens, not with every first screen. It
// renders from the loaded module, not through React.lazy, which held it back ~300 ms after the tap (lib/preloaded.ts).
const sheet = preloaded(() => import("./NotificationsSheet"));
export const warmNotificationsSheet = () => sheet.start();

export function LazyNotificationsSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [wanted, setWanted] = useState(open);
  if (open && !wanted) setWanted(true);
  const loaded = sheet.use();
  if (wanted && !loaded) void warmNotificationsSheet();
  return wanted && loaded ? <loaded.NotificationsSheet open={open} onOpenChange={onOpenChange} /> : null;
}

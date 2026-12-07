import { useState } from "react";
import { preloaded } from "@/lib/preloaded";
import { useWarmSoon } from "@/lib/warm-soon";

// The overlay shown while photos are dragged over the window is not part of any screen's first load: it is fetched
// just after the first screen (or at the first key press or touch), long before a drag, and from then on stays mounted
// so it can fade out (straight from the loaded module, not through React.lazy: see lib/preloaded.ts).
const overlay = preloaded(() => import("./DropOverlay"));
const warmOverlay = () => overlay.start();

export function LazyDropOverlay({ visible }: { visible: boolean }) {
  const [wanted, setWanted] = useState(visible);
  if (visible && !wanted) setWanted(true);
  useWarmSoon(warmOverlay);
  const loaded = overlay.use();
  if (wanted && !loaded) void warmOverlay();
  return wanted && loaded ? <loaded.DropOverlay visible={visible} /> : null;
}

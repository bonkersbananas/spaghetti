import { useEffect, useState } from "react";
import { heldHeight, useKeepHeight } from "@/components/ui/HeldPlace";
import { useIdle } from "./use-idle";

/**
 * For something that grows a line once the page is idle ("Dry first", its rules load late): it is at least as tall as
 * this device drew it last until that line has had the time to come, then follows what is in it. Spread the answer on
 * the element.
 */
export function useSettlingHeight(name: string) {
  const keep = useKeepHeight(name);
  const [held] = useState(() => heldHeight(name));
  const idle = useIdle();
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!idle) return;
    const timer = setTimeout(() => setSettled(true), 3000);
    return () => clearTimeout(timer);
  }, [idle]);
  return settled ? { ref: keep } : { style: { minHeight: held } };
}

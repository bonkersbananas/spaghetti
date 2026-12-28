import { heldHeight } from "@/lib/held-height";
import { Skeleton } from "./Skeleton";

interface HeldPlaceProps {
  /** What `useKeepHeight` keeps the height under, once the real thing is drawn. */
  name: string;
  /** Its height the first time, before this device has drawn it: about what it will be ("h-44"). */
  className: string;
}

/**
 * The place of something whose code or answer is still on its way, as tall as it was when this device last drew it, so
 * nothing under it moves when it comes. Put `ref={useKeepHeight(name)}` on what takes its place.
 */
export function HeldPlace({ name, className }: HeldPlaceProps) {
  return (
    <div aria-hidden className={className} style={{ height: heldHeight(name) }}>
      <Skeleton className="h-full rounded-lg" />
    </div>
  );
}

import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { useOnline } from "@/lib/connection";
import { OfflineIcon } from "./icons";

/** Scrolled this far (px), the page's own strip (OfflineNotice, at the top of the page) is out of sight. */
const STRIP_GONE = 80;

function useScrolledPast(px: number) {
  const [past, setPast] = useState(() => typeof window !== "undefined" && window.scrollY > px);
  useEffect(() => {
    const check = () => setPast(window.scrollY > px);
    check();
    window.addEventListener("scroll", check, { passive: true });
    return () => window.removeEventListener("scroll", check);
  }, [px]);
  return past;
}

/**
 * A small "Offline" marker for a sticky top bar on phones. The OfflineNotice strip sits at the top of the page, so a
 * person scrolled down a long page would see saved things go read-only and dimmed with nothing saying why: this
 * chip says it from the bar, only while the strip is out of sight (never twice). It is words, not a control.
 */
export function OfflineChip({
  className,
  show,
}: {
  className?: string /** Shown whatever the connection and scroll (the styleguide). */;
  show?: boolean;
}) {
  const online = useOnline();
  const scrolled = useScrolledPast(STRIP_GONE);
  const shown = show ?? (!online && scrolled);
  if (!shown) return null;
  return (
    <span
      className={cn(
        "bg-semolina-soft text-semolina-ink text-caption rounded-pill inline-flex h-7 items-center gap-1.5 px-2.5 font-medium",
        className,
      )}
    >
      <OfflineIcon size={14} weight="bold" aria-hidden />
      Offline
    </span>
  );
}

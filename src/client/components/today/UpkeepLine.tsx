import { dueLine, fitDueLine } from "@shared/upkeep";
import { Link } from "@tanstack/react-router";
import { useLayoutEffect, useState } from "react";
import { ClockIcon } from "@/components/ui/icons";
import { QuietRowContent, quietRowClass } from "@/components/ui/QuietRow";
import { cn } from "@/lib/cn";
import { useDueUpkeep } from "@/lib/upkeep";

/**
 * At most one quiet line when something is due, leading to the Printer page. Nothing when all is well. `oneLine` keeps
 * it to one line (the phone's Now block: the Printer page has the rest): "· 2 more due" goes first, then the time words
 * shorten, and the name is cut last, at a word (`fitDueLine`).
 */
export default function UpkeepLine({ oneLine = false }: { oneLine?: boolean }) {
  const due = useDueUpkeep();
  const line = dueLine(due);
  const [box, setBox] = useState<HTMLAnchorElement | null>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = box;
    if (!oneLine || !el) return;
    // What the words may take: the row less its padding, the icon and the gap (the text's own box shrinks to fit).
    const measure = () => {
      const style = getComputedStyle(el);
      const taken = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight);
      setRoom(el.clientWidth - taken - 16 - Number.parseFloat(style.columnGap || "0"));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [oneLine, box]);
  if (!line) return null;
  let shown: { name: string; words: string; more: string | null } = line;
  if (oneLine && room > 0 && box) {
    const style = getComputedStyle(box);
    const context = document.createElement("canvas").getContext("2d");
    if (context) {
      // Everything is measured at the semibold weight: a hair wide for "· 2 more due", never narrow.
      context.font = `600 ${style.fontSize} ${style.fontFamily}`;
      shown = fitDueLine(line, (text) => context.measureText(text).width <= room - 2);
    }
  }
  return (
    <Link ref={setBox} to="/printer" className={quietRowClass}>
      <QuietRowContent icon={ClockIcon}>
        <span className={cn("block", oneLine && "truncate whitespace-nowrap")}>
          <span className="text-ink font-semibold">
            {shown.name}: {shown.words}
          </span>
          {shown.more && <span className="text-ink-faint ml-1.5">· {shown.more}</span>}
        </span>
      </QuietRowContent>
    </Link>
  );
}

import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { drawnName, fitName } from "@/lib/fit-name";
import type { CutNameProps } from "./CutName";

/** What the padding of a search's marks may add to a line (`Highlight`): two or three words. */
const MARKS = 12;

/** A `CutName` once a name on the screen didn't fit: measured, and measured again when its room changes. */
export function FittedName({ children, className, draw, file, two, keep }: CutNameProps) {
  const marked = !!draw;
  const name = drawnName(children, file);
  const box = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState<string | null>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    let width = -1;
    const measure = () => {
      // An observer speaks at once too, of the width just measured: in a list of 40 spools that is half the work.
      if (width === element.clientWidth) return;
      width = element.clientWidth;
      setCut(fitName(element, name, file || two ? 2 : 1, marked && !keep ? MARKS : 0, file, keep));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [name, file, two, marked, keep]);
  return (
    <span ref={box} title={cut === null ? undefined : children} className={cn("relative block min-w-0", className)}>
      <span
        aria-hidden={cut === null ? undefined : true}
        // For what measures the cuts (scripts/lib/cut-texts.ts).
        data-whole={cut === null ? undefined : children}
        className={file ? "line-clamp-2 wrap-anywhere" : two ? "line-clamp-2 break-words" : "block truncate"}
      >
        {draw ? draw(cut ?? name) : (cut ?? name)}
      </span>
      {/* The whole name keeps the width (a button is as wide as its words) and is what is read out. Last, so what stands
        beside the name shares the line of the words that show. */}
      {cut !== null && <span className="-mt-px block h-px overflow-hidden whitespace-nowrap opacity-0">{name}</span>}
    </span>
  );
}

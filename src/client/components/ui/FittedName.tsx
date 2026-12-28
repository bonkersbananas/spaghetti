import { cutName } from "@shared/name-end";
import { keepUnits } from "@shared/typography";
import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import type { CutNameProps } from "./CutName";

/**
 * What of a name fits in `box` on so many lines, measured in its own type (`cutName`), with `spare` px to go; null when
 * all of it does.
 */
function fit(box: HTMLElement, name: string, lines: number, spare: number, file?: boolean): string | null {
  const ruler = document.createElement("span");
  ruler.style.cssText = "position:absolute;inset:0 0 auto;visibility:hidden;white-space:normal;overflow-wrap:anywhere";
  ruler.style.right = `${spare}px`;
  ruler.textContent = "x";
  box.append(ruler);
  const most = ruler.offsetHeight * lines + 1;
  const fits = (text: string) => {
    ruler.textContent = text;
    return ruler.offsetHeight <= most;
  };
  const cut = fits(name) ? null : cutName(name, fits, file);
  ruler.remove();
  return cut;
}

/** What the padding of a search's marks may add to a line (`Highlight`): two or three words. */
const MARKS = 12;

/** A `CutName` once a name on the screen didn't fit: measured, and measured again when its room changes. */
export function FittedName({ children, className, draw, file }: CutNameProps) {
  const marked = !!draw;
  const name = keepUnits(file ? children.replace(/_(?=.)/g, "_\u200b") : children);
  const box = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState<string | null>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => setCut(fit(element, name, file ? 2 : 1, marked ? MARKS : 0, file));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [name, file, marked]);
  return (
    <span ref={box} title={cut === null ? undefined : children} className={cn("relative block min-w-0", className)}>
      {/* The whole name keeps the width (a button is as wide as its words) and is what is read out. */}
      {cut !== null && <span className="-mb-px block h-px overflow-hidden whitespace-nowrap opacity-0">{name}</span>}
      <span
        aria-hidden={cut === null ? undefined : true}
        // For what measures the cuts (scripts/lib/cut-texts.ts).
        data-whole={cut === null ? undefined : children}
        className={file ? "line-clamp-2 wrap-anywhere" : "block truncate"}
      >
        {draw ? draw(cut ?? name) : (cut ?? name)}
      </span>
    </span>
  );
}

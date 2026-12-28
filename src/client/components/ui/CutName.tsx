import { keepUnits } from "@shared/typography";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";

interface CutNameProps {
  children: string;
  /** The face, size and ink. */
  className?: string;
  /** Draws the name, or what is left of it (a search marks the words it matched). */
  draw?: (part: string) => ReactNode;
  /** A file's name: two lines, may break after a "_", and keeps the file's own end ("… Plate 1.gcode.3mf"). */
  file?: boolean;
}

/**
 * A name on one line that keeps the end that tells it from its siblings: "Pocket Slide Box … R10 1R2C", so three prints
 * of one family never look the same. Cut only between words, never inside a measurement (`cutName` in
 * shared/name-end.ts). A name that fits, or ends in plain words, reads as with `truncate`. For a row or a card whose
 * whole name is a tap away. What cuts it loads with the first name that doesn't fit.
 */
export function CutName({ children, className, draw = (part) => part, file }: CutNameProps) {
  const name = keepUnits(file ? children.replace(/_(?=.)/g, "_\u200b") : children);
  const box = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState<{ name: string; text: string } | null>(null);
  const text = cut?.name === name ? cut.text : null;
  const isCut = text !== null;
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    let live = true;
    const observer = new ResizeObserver(() => {
      const line = element.lastElementChild;
      if (!line || (!isCut && line.scrollWidth <= line.clientWidth && line.scrollHeight <= line.clientHeight + 1))
        return;
      void import("@/lib/fit-name").then(({ fitName }) => {
        if (!live) return;
        const next = fitName(element, name, file ? 2 : 1, file);
        setCut(next === null ? null : { name, text: next });
      });
    });
    observer.observe(element);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [name, file, isCut]);
  const line = cn("block", file ? "line-clamp-2 wrap-anywhere" : "truncate");
  return (
    <span ref={box} title={isCut ? children : undefined} className={cn("relative block min-w-0", className)}>
      {/* The whole name keeps the width (a button is as wide as its words) and is what is read out. */}
      {isCut && <span className="-mb-px block h-px overflow-hidden whitespace-nowrap opacity-0">{name}</span>}
      <span aria-hidden={isCut || undefined} className={line}>
        {draw(text ?? name)}
      </span>
    </span>
  );
}

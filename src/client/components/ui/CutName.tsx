import { type ReactNode, useCallback } from "react";
import { cn } from "@/lib/cn";
import { preloaded } from "@/lib/preloaded";

export interface CutNameProps {
  children: string;
  /** The face, size and ink. */
  className?: string;
  /** Draws the name, or what is left of it (a search marks the words it matched). */
  draw?: (part: string) => ReactNode;
  /** A file's name: two lines, may break after a "_", and keeps the file's own end ("… Plate 1.gcode.3mf"). */
  file?: boolean;
  /** On up to two lines, under a picture with room for them. */
  two?: boolean;
  /** The words at its end that always stay: what a filament is made of ("Sunflower yellow… PLA"). */
  keep?: string;
}

const fitted = preloaded(() => import("./FittedName"));

/** Sends for `FittedName` as soon as the text in `element` doesn't fit. */
function watch(element: HTMLElement | null) {
  if (!element) return;
  const observer = new ResizeObserver(() => {
    if (element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight + 2)
      void fitted.start();
  });
  observer.observe(element);
  return () => observer.disconnect();
}

/**
 * A name on one line that keeps the end that tells it from its siblings: "Pocket Slide Box … R10 1R2C", so three prints
 * of one family never look the same. Cut only between words, never inside a measurement (`cutName` in
 * shared/name-end.ts). For a row or a card whose whole name is a tap away. Names mostly fit: what cuts them well comes
 * with the first that doesn't, and until then it is cut as with `truncate`.
 */
export function CutName(props: CutNameProps) {
  const FittedName = fitted.use()?.FittedName;
  const ref = useCallback(watch, []);
  if (FittedName) return <FittedName {...props} />;
  const { children, className, draw, file, two } = props;
  return (
    <span
      ref={ref}
      className={cn(
        file ? "line-clamp-2 wrap-anywhere" : two ? "line-clamp-2 break-words" : "block min-w-0 truncate",
        className,
      )}
    >
      {draw ? draw(children) : children}
    </span>
  );
}

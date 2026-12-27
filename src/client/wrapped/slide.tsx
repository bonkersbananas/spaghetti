import type { WrappedDocument } from "@shared/wrapped/document";
import { createContext, type ReactNode, use, useLayoutEffect, useRef, useState } from "react";
import type { Art } from "./art/stage.ts";

export interface Page {
  height: number;
  top: number;
  bottom: number;
}

export interface Slide {
  id: string;
  /** What a screen reader calls it. */
  name: string;
  seconds: number;
  /** The colour behind it, edge to edge, and of the phone's status bar. */
  ground: string;
  ink: string;
  art: Art;
  words: (page: Page) => ReactNode;
}

export type SlideMaker = (doc: WrappedDocument) => Slide;

export const PhotoUrl = createContext((id: string, size: "large" | "thumb") => `/api/photos/${id}/${size}`);

/** One line of the display face, as large as fits `width`. */
export function Fit({
  width,
  max = 999,
  className = "",
  children,
}: {
  width: number;
  max?: number;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const line = ref.current;
    if (!line) return;
    line.style.fontSize = "100px";
    // offsetWidth is the page's own pixels, whatever the page is scaled by.
    line.style.fontSize = `${Math.min(max, (100 * width) / line.offsetWidth)}px`;
  });
  return (
    <div ref={ref} className={`wr-fit ${className}`}>
      {children}
    </div>
  );
}

/** A photo of the notebook's, or a coil of strand where one is gone. */
export function Picture({
  id,
  size = "large",
  className = "",
  style,
}: {
  id: string | null;
  size?: "large" | "thumb";
  className?: string;
  style?: React.CSSProperties;
}) {
  const url = use(PhotoUrl);
  const [gone, setGone] = useState(!id);
  return (
    <div className={`wr-picture ${className}`} data-gone={gone || undefined} style={style}>
      {id && !gone && <img src={url(id, size)} alt="" draggable={false} onError={() => setGone(true)} />}
    </div>
  );
}

export const at = (left: number, top: number, width?: number, height?: number): React.CSSProperties => ({
  left,
  top,
  width,
  height,
});

/** Marks a title too long for one line of a list, which is then set smaller, on two. */
export const long = (title: string) => (title.length > 32 ? "" : undefined);

import type { WrappedDocument, WrappedPhoto } from "@shared/wrapped/document";
import { createContext, type ReactNode, use, useLayoutEffect, useRef, useState } from "react";
import type { Cut } from "./art/curtain.ts";
import type { Art } from "./art/stage.ts";

export interface Page {
  height: number;
  top: number;
  bottom: number;
}

/** Below this a page is a short one (an old phone, or Safari with its bars): some slides set their words smaller. */
export const SHORT = 760;

export interface Slide {
  id: string;
  /** What a screen reader calls it. */
  name: string;
  seconds: number;
  /** The colour behind it, edge to edge, and what the phone's status bar stands on. */
  ground: string;
  /** Other grounds it comes to, and when (ms), for a slide that changes its own. */
  turns?: { at: number; ground: string }[];
  ink: string;
  /** How its ground is laid over the slide before; by default in six lines across. */
  cut?: Cut;
  /** It paints its own ground, over the slide before (Stage.before): no curtain comes between them. */
  over?: true;
  /** It takes something of the slide before along (Stage.before), and draws from the first moment of the cut. */
  carries?: true;
  /** A drag inside it is the slide's own (Play.drag), from this far down the page. */
  holds?: number;
  /** Where a button can stand on it without covering a word or a face: its middle, from the top of the page. */
  room?: (page: Page) => number;
  /** The photos it shows, fetched ahead. */
  photos?: { photo: WrappedPhoto | null; size: "large" | "thumb" }[];
  art: Art;
  words: (page: Page) => ReactNode;
}

export type SlideMaker = (doc: WrappedDocument) => Slide;

export const PhotoUrl = createContext((id: string, size: "large" | "thumb") => `/api/photos/${id}/${size}`);

/**
 * One line of the display face, as large as fits `width`. With `says`, the drawing writes in it as it counts
 * (Stage.say), and it is as large as what it says in the end needs, whatever it has come to.
 */
export function Fit({
  width,
  max = 999,
  className = "",
  says,
  children,
}: {
  width: number;
  max?: number;
  className?: string;
  says?: string;
  children: string | number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const line = ref.current;
    if (!line) return;
    const measure = () => {
      const now = line.textContent;
      line.textContent = String(children);
      line.style.fontSize = "100px";
      // offsetWidth is the page's own pixels, whatever the page is scaled by.
      line.style.fontSize = `${Math.min(max, (100 * width) / line.offsetWidth)}px`;
      line.textContent = now;
    };
    measure();
    // The face may still be on its way, and every letter of it is another width: the line itself says when it is here.
    const observer = new ResizeObserver(measure);
    observer.observe(line);
    return () => observer.disconnect();
  }, [width, max, children]);
  return (
    <div ref={ref} className={`wr-fit ${className}`} data-says={says}>
      {String(children)}
    </div>
  );
}

/**
 * A name in the display face, in the room its class gives it: one that needs more lines than that, or has a word wider
 * than the line, is set smaller until it fits.
 */
export function Name({
  className = "",
  style,
  children,
}: {
  className?: string;
  style?: React.CSSProperties;
  children: string;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    const words = box?.firstElementChild as HTMLElement | null | undefined;
    if (!box || !words) return;
    const measure = () => {
      box.style.fontSize = "";
      let size = Number.parseFloat(getComputedStyle(box).fontSize);
      while (size > 12 && (words.offsetHeight > box.clientHeight || words.offsetWidth > box.clientWidth))
        box.style.fontSize = `${--size}px`;
    };
    measure();
    // As in Fit: the face may still be on its way.
    const observer = new ResizeObserver(measure);
    observer.observe(words);
    return () => observer.disconnect();
  }, []);
  return (
    <p ref={ref} className={`wr-name ${className}`} style={style}>
      <span>{children}</span>
    </p>
  );
}

/** A photo of the notebook's, as close as the document asks, or a coil of strand where one is gone. */
export function Picture({
  photo,
  size = "large",
  className = "",
  style,
}: {
  photo: WrappedPhoto | null;
  size?: "large" | "thumb";
  className?: string;
  style?: React.CSSProperties;
}) {
  const url = use(PhotoUrl);
  const [gone, setGone] = useState(!photo);
  const view = photo && {
    objectPosition: `${photo.x ?? 50}% ${photo.y ?? 50}%`,
    transformOrigin: `${photo.x ?? 50}% ${photo.y ?? 50}%`,
    scale: String(photo.zoom ?? 1),
  };
  return (
    <div className={`wr-picture ${className}`} data-gone={gone || undefined} style={style}>
      {view && !gone ? (
        <img
          src={url(photo.id, size)}
          alt=""
          draggable={false}
          decoding="async"
          style={view}
          onError={() => setGone(true)}
        />
      ) : (
        <Coil />
      )}
    </div>
  );
}

/** What stands in for a picture that isn't there any more. */
function Coil() {
  const turns = Array.from({ length: 121 }, (_, i) => {
    const angle = (i / 120) * Math.PI * 9;
    const r = 5 + (i / 120) * 39;
    return `${i ? "L" : "M"}${(50 + Math.cos(angle) * r).toFixed(1)} ${(50 + Math.sin(angle) * r).toFixed(1)}`;
  }).join("");
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
      <path d={turns} fill="none" stroke="#c99a00" strokeWidth="8" strokeLinecap="round" />
      <path d={turns} fill="none" stroke="#f6cf2f" strokeWidth="6.4" strokeLinecap="round" />
      <path
        d={turns}
        fill="none"
        stroke="#fff0b3"
        strokeWidth="1.6"
        strokeLinecap="round"
        transform="translate(-1.2 -1.4)"
      />
    </svg>
  );
}

/** Where something is on the page, in the page's own pixels, and when it comes in (ms after the slide begins). */
export const at = (left: number, top: number, width?: number, height?: number): React.CSSProperties => ({
  left,
  top,
  width,
  height,
});
export const from = (ms: number) => ({ "--from": `${ms}ms` }) as React.CSSProperties;

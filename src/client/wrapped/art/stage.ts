import type { Print } from "./strand.ts";

/** Every slide is drawn on a page this wide; the page is scaled to the phone. */
export const PAGE = 390;

export interface Stage {
  /** Under the words, and over them: a strand can pass behind one letter and in front of the next. */
  back: CanvasRenderingContext2D;
  front: CanvasRenderingContext2D;
  /** The page's height: 640 to 860, by the phone. */
  height: number;
  /** Where the phone's own things end (the notch, the home bar), and the story's controls. */
  top: number;
  bottom: number;
}

/** Draws the slide as it is `ms` after it began. Always called with a later time than before. */
export type Painter = (ms: number) => void;

export type Art = (stage: Stage) => Painter;

const clamp = (value: number) => Math.min(1, Math.max(0, value));

export const ease = {
  linear: (t: number) => t,
  /** A nozzle: off at once, slowing as it arrives. */
  out: (t: number) => 1 - (1 - t) ** 3,
  inOut: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
};

interface Cue {
  ctx: CanvasRenderingContext2D;
  print: Print;
  from: number;
  to: number;
  ease?: (t: number) => number;
}

/** Lays prints down on their cues, in the order given: what comes later lies on top. */
export function reel(cues: Cue[]): Painter {
  const left = [...cues];
  return (ms) => {
    for (let i = 0; i < left.length; ) {
      const { ctx, print, from, to, ease: curve = ease.inOut } = left[i] as Cue;
      const t = to > from ? clamp((ms - from) / (to - from)) : ms >= from ? 1 : 0;
      if (t > 0) print.to(ctx, print.length * curve(t));
      if (t >= 1) left.splice(i, 1);
      else i++;
    }
  };
}

/** The same row of "random" numbers every time, so a tangle is the same tangle on both phones. */
export function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

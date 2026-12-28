import type { Print } from "./strand.ts";

/** Every slide is drawn on a page this wide; the page is scaled to the phone. */
export const PAGE = 390;

export interface Stage {
  /** Under the words, and over them: a strand can pass behind one letter and in front of the next. */
  back: CanvasRenderingContext2D;
  front: CanvasRenderingContext2D;
  /** The page's height: 640 to 860, by the phone. */
  height: number;
  /** Where the story's controls and the phone's own things end: the notch, the home bar. */
  top: number;
  bottom: number;
  /**
   * The picture of the slide before, as it is now, when the story comes straight from it: a slide may grow out of it.
   * Asked for as the slide starts, not as it is got ready.
   */
  before: () => ((ctx: CanvasRenderingContext2D) => void) | null;
  /** Writes into the slide's words, for a figure that counts with the drawing (`data-says` names the place). */
  say: (place: string, text: string) => void;
}

/** A drawing that is under way. */
export interface Play {
  /** Draws it as it is `ms` after the slide began. Always called with a later time than before. */
  paint: (ms: number) => void;
  /** Out of sight, while the slide before is on show: `ms` since this one was got ready. */
  ahead?: (ms: number) => void;
  /** What goes on moving at rest, for the time since the last frame. */
  live?: (ms: number) => void;
  /** A finger drags across the page: from its first touch (`begins`) on. */
  drag?: (x: number, y: number, begins: boolean) => void;
}

export type Art = (stage: Stage) => Play;

const clamp = (value: number) => Math.min(1, Math.max(0, value));

export const ease = {
  linear: (t: number) => t,
  /** A nozzle: off at once, slowing as it arrives. */
  out: (t: number) => 1 - (1 - t) ** 3,
  inOut: (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2),
  /** The other way round: when `inOut` has come so far. */
  when: (share: number) => (share < 0.5 ? Math.sqrt(share / 2) : 1 - Math.sqrt((1 - share) / 2)),
};

export interface Cue {
  ctx: CanvasRenderingContext2D;
  /** Made as its turn comes, so that a slide of a hundred strands doesn't make them all in one frame. */
  print: () => Print;
  from: number;
  to: number;
  ease?: (t: number) => number;
}

/** Lays prints down on their cues, in the order given: what comes later lies on top. */
export function reel(cues: Cue[]): Play["paint"] {
  const left = cues.map((cue) => ({ ...cue, made: undefined as Print | undefined }));
  return (ms) => {
    for (let i = 0; i < left.length; ) {
      const cue = left[i] as (typeof left)[number];
      const t = cue.to > cue.from ? clamp((ms - cue.from) / (cue.to - cue.from)) : ms >= cue.from ? 1 : 0;
      if (t > 0) {
        cue.made ??= cue.print();
        cue.made.to(cue.ctx, cue.made.length * (cue.ease ?? ease.inOut)(t));
      }
      if (t >= 1) left.splice(i, 1);
      else i++;
    }
  };
}

/** Several strokes one after the other, each for as long as it is. */
export function strokes(
  ctx: CanvasRenderingContext2D,
  prints: (() => Print)[],
  lengths: number[],
  from: number,
  to: number,
): Cue[] {
  const all = lengths.reduce((sum, length) => sum + length, 0);
  let done = 0;
  return prints.map((print, i) => {
    const start = from + ((to - from) * done) / all;
    done += lengths[i] ?? 0;
    return {
      ctx,
      print,
      from: start,
      to: from + ((to - from) * done) / all,
      ease: prints.length > 1 ? ease.linear : ease.inOut,
    };
  });
}

/** The same row of "random" numbers every time, so a tangle is the same tangle on both phones. */
export function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

import { blend } from "../art/color.ts";
import { INK } from "../art/palette.ts";
import { figure, type Point, through } from "../art/path.ts";
import { dice, reel } from "../art/stage.ts";
import { Strand } from "../art/strand.ts";
import { at, from, type Page, Picture, type SlideMaker } from "../slide.tsx";

type Box = [left: number, top: number, right: number, bottom: number];

const SHADOW = "#4a0600";
const THIN = 17;
const THICK = 42;

/** A strand with no plan: it wanders in loops and turns back at the edges of its box, and never comes above `roof`. */
function wander(roll: () => number, start: readonly Point[], box: Box, roof: number, steps: number): Point[] {
  const out: Point[] = [...start];
  let [x, y] = start.at(-1) as Point;
  // It goes on the way it came.
  const [px, py] = start.at(-2) ?? [x, y - 1];
  let turn = Math.atan2(y - py, x - px);
  let bend = 0.5;
  for (let i = 0; i < steps; i++) {
    if (roll() < 0.24) bend = (roll() - 0.5) * 2.2;
    turn += bend * 0.72;
    if (y + Math.sin(turn) * 34 < roof) turn = -turn * 0.6;
    x += Math.cos(turn) * 34;
    y += Math.sin(turn) * 34;
    const [left, top, right, bottom] = box;
    if (x < left || x > right || y < top || y > bottom) {
      const home = Math.atan2((top + bottom) / 2 - y, (left + right) / 2 - x);
      turn += Math.atan2(Math.sin(home - turn), Math.cos(home - turn)) * 0.55;
    }
    out.push([x, y]);
  }
  return through(out);
}

const plan = ({ height, top, bottom }: Pick<Page, "height" | "top" | "bottom">) => {
  const tall = Math.max(126, Math.min(204, 136 + (height - top - bottom - 595) * 0.62));
  const word = top + tall + 12;
  const pile = Math.max(word + 222, height * 0.67);
  return { tall, word, pile, photo: { x: 96, y: Math.min(height - bottom - 74, pile + 96), r: 68 } };
};

/** What the app is named after. The number prints cleanly, loses its grip, and goes. */
export const failures: SlideMaker = (doc) => ({
  id: "failures",
  name: `${doc.failures.count} failures`,
  seconds: 10,
  ground: INK.sauce,
  ink: INK.white,
  holds: 110,
  photos: [{ photo: doc.failures.quotePhoto, size: "large" }],
  art: ({ back, front, height, top, bottom }) => {
    const roll = dice(77);
    const { tall, pile } = plan({ height, top, bottom });
    const [pale, deep] = [blend(INK.yellow, INK.white, 0.35), blend(INK.yellow, INK.orange, 0.45)];
    const look = (color: string) => ({ width: THIN, color, shadow: 0.6, shadowColor: SHADOW });
    const box: Box = [16, pile + Math.min(66, (height - pile) * 0.3), 374, height + 24];
    // The words end above the heap, however low a phone puts them.
    const roof = pile + 12;
    const digits = [...String(doc.failures.count)];
    const room = 366 / digits.length;
    const drawn = digits.flatMap((digit, i) =>
      figure(digit, 12 + THICK / 2 + i * room, top + THICK / 2, room - THICK - 8, tall - THICK),
    );
    const last = drawn.pop() ?? [];
    const end = last.at(-1) ?? [370, top + tall];
    // The last stroke never stops: it thins to spaghetti, slides down the side and lands in a heap.
    const slip: Point[] = [
      [end[0] + 18, end[1] + 4],
      [382, end[1] + 40],
      [360, end[1] + 104],
      [384, end[1] + 168],
      [352, pile - 8],
    ];
    const lost = [...last, ...wander(roll, [end, ...slip], box, roof, 96)];
    const clean = last.length;
    const share = (along: number) => {
      const at = along * lost.length;
      const loose = Math.min(1, Math.max(0, (at - clean * 0.96) / 14));
      return 1 - loose * (1 - THIN / THICK);
    };
    const thick = { width: THICK, color: INK.yellow, shadow: 0.5, shadowColor: SHADOW };
    const strokes = drawn.map((line, i) => ({
      ctx: back,
      print: () => new Strand(line, thick),
      from: i * 330,
      to: i * 330 + 330,
    }));
    const goes = drawn.length * 330;
    const paint = reel([
      ...strokes,
      {
        ctx: back,
        print: () => new Strand(wander(roll, [[90, pile + 80]], box, roof, 118), look(deep)),
        from: goes + 1300,
        to: goes + 3300,
      },
      {
        ctx: back,
        print: () => new Strand(wander(roll, [[290, pile + 90]], box, roof, 112), look(pale)),
        from: goes + 1700,
        to: goes + 3700,
      },
      {
        ctx: back,
        print: () => new Strand(lost, { ...thick, swell: share }),
        from: goes,
        to: goes + 4000,
        ease: (t) => t ** 0.9,
      },
    ]);
    // A finger is a nozzle too: whatever it does comes out as more of the same, coiling where it slows down.
    let more: { points: Point[]; turn: number } | null = null;
    let color = 0;
    return {
      paint,
      drag: (x, y, begins) => {
        if (begins || !more) {
          more = { points: [[x, y]], turn: 0 };
          color++;
          return;
        }
        const [px, py] = more.points.at(-1) as Point;
        if (Math.hypot(x - px, y - py) < 7) return;
        const tone = [INK.yellow, pale, deep][color % 3] as string;
        const curls: Point[] = [];
        const steps = Math.max(2, Math.round(Math.hypot(x - px, y - py) / 4));
        for (let i = 1; i <= steps; i++) {
          more.turn += 0.36;
          curls.push([
            px + ((x - px) * i) / steps + Math.cos(more.turn) * 20,
            py + ((y - py) * i) / steps + Math.sin(more.turn) * 20,
          ]);
        }
        const before = more.points.slice(-5, -1);
        new Strand(through([...before, ...curls]), look(tone)).all(front);
        more.points = [...before, ...curls, [x, y]];
      },
    };
  },
  words: (page) => {
    const { word, photo } = plan(page);
    const { x, y, r } = photo;
    return (
      <>
        <p className="wr-word wr-rise" style={{ ...at(17, word), ...from(1500) }}>
          {doc.failures.headline}
        </p>
        <p className="wr-small wr-rise" style={{ ...at(19, word + 60, 316), ...from(2000) }}>
          {doc.failures.line}
        </p>
        <div className="wr-stack wr-rise" style={{ ...at(19, word + 122, 312), ...from(4200) }}>
          <p className="wr-say">“{doc.failures.quote}”</p>
          <p className="wr-small">{doc.failures.quoteLine}</p>
        </div>
        <Picture
          photo={doc.failures.quotePhoto}
          className="wr-round wr-pop wr-on"
          style={{ ...at(x - r, y - r, r * 2, r * 2), ...from(4400) }}
        />
      </>
    );
  },
});

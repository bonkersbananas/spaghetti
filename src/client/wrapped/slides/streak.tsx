import { blend } from "../art/color.ts";
import { INK } from "../art/palette.ts";
import { arc, type Point, relax, through } from "../art/path.ts";
import { type Cue, ease, type Play, reel } from "../art/stage.ts";
import { Strand } from "../art/strand.ts";
import { at, Fit, from, type SlideMaker } from "../slide.tsx";

const TONES = [INK.yellow, blend(INK.yellow, INK.white, 0.42), blend(INK.yellow, INK.orange, 0.5)];
const CORNER = 404;
/** The thickness of the one that comes after them. */
const LOOSE = 13;
/** One line every so many ms. */
const EACH = 27;

/** The heap of the slide before, combed: one line for every print of the run, and not one out of place. */
export const streak: SlideMaker = (doc) => ({
  id: "streak",
  name: `${doc.streak.count} in a row`,
  seconds: 8,
  over: true,
  ground: INK.cream,
  ink: INK.black,
  art: ({ back, height, top, before, say }) => {
    const { count } = doc.streak;
    const wide = (height - top - 206) / count;
    const [cx, cy] = [CORNER, height + 14];
    const outer = count * wide;
    // Straight from the failures, it starts as their picture; on its own, on plain ground.
    let from: ReturnType<typeof before> | undefined;
    let ground = 1100;
    let paint: Play["paint"] = () => {};
    const start = () => {
      from = before();
      from?.(back);
      // The first line waits for the new ground to be down, or it would be painted over.
      const wait = from ? 640 : 100;
      const cues: Cue[] = Array.from({ length: count }, (_, i) => {
        const lane = count - 1 - i;
        return {
          ctx: back,
          print: () =>
            new Strand(arc(cx, cy, (lane + 0.5) * wide, -Math.PI / 2 + 0.05, -Math.PI - 0.12), {
              width: wide * 1.07,
              // Every tenth is red, for anyone who wants to count.
              color: lane % 10 === 9 ? INK.red : (TONES[lane % TONES.length] as string),
              cut: true,
            }),
          from: wait + i * EACH,
          to: wait + i * EACH + 460,
        };
      });
      // And then the next one: neat along the edge for a while, until it isn't.
      const edge = arc(cx, cy, outer + LOOSE / 2, -Math.PI / 2 + 0.05, -Math.PI * 0.635);
      const [ex, ey] = edge.at(-1) as Point;
      const fall: Point[] = [
        [-30, 24],
        [-44, 62],
        [-20, 96],
        [26, 92],
        [36, 52],
        [0, 40],
        [-42, 84],
        [-58, 144],
        [-26, 190],
        [30, 186],
        [48, 140],
        [8, 124],
        [-30, 172],
        [-36, 236],
        [4, 276],
        [62, 262],
      ];
      cues.push({
        ctx: back,
        print: () =>
          new Strand(
            relax(
              [...edge, ...through([[ex, ey] as Point, ...fall.map(([x, y]) => [ex + x, ey + y] as Point)]).slice(1)],
              LOOSE * 2,
            ),
            {
              width: LOOSE,
              color: INK.orange,
              shadow: 0.55,
            },
          ),
        from: wait + count * EACH + 900,
        to: wait + count * EACH + 2900,
        ease: ease.inOut,
      });
      paint = reel(cues);
    };
    let shown = -1;
    return {
      paint: (ms) => {
        if (from === undefined) start();
        // The new ground comes in from the far corner, up to where the first line will lie.
        const reach = outer - wide + (1100 - outer) * Math.max(0, 1 - ms / 620) ** 2;
        if (from && ground > outer - wide) {
          back.fillStyle = INK.cream;
          back.beginPath();
          back.rect(0, 0, 390, height);
          back.arc(cx, cy, reach, 0, Math.PI * 2, true);
          back.fill("evenodd");
          ground = reach;
        }
        paint(ms);
        const lines = Math.max(1, Math.min(count, Math.floor((ms - (from ? 840 : 300)) / EACH)));
        if (lines === shown) return;
        shown = lines;
        say("run", String(lines));
      },
    };
  },
  words: (page) => (
    <>
      <div className="wr-grow" style={{ ...at(9, page.top - 6), ...from(380) }}>
        <Fit width={doc.streak.count > 99 ? 356 : 300} className="wr-wide" says="run">
          {doc.streak.count}
        </Fit>
      </div>
      <p className="wr-say wr-say-large wr-rise" style={{ ...at(18, page.top + 142, 320), ...from(700) }}>
        {doc.streak.headline}
      </p>
      <p className="wr-small wr-rise" style={{ ...at(18, page.top + 218, 138), ...from(1500) }}>
        {doc.streak.line}
      </p>
    </>
  ),
});

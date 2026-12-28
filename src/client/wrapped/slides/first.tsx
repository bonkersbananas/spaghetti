import { INK } from "../art/palette.ts";
import { type Point, relax, through } from "../art/path.ts";
import { ease, reel } from "../art/stage.ts";
import { Strand } from "../art/strand.ts";
import { at, Fit, from, type Page, Picture, type SlideMaker } from "../slide.tsx";
import { coverRows } from "./cover.tsx";

const WIDE = 14.4;
const TURNS = 3;

const plan = (page: Pick<Page, "height" | "top" | "bottom">) => {
  const { height, top, bottom } = page;
  const under = height - bottom - 224;
  const words = top + 178;
  const r = Math.min(88, (under - words) / 2 - WIDE * (TURNS + 0.4));
  return {
    floor: under + 2,
    r,
    x: 254,
    y: words + (under - words) / 2 - 4,
    knot: { x: 292, y: height - bottom - 104, r: 74 },
  };
};

/** One strand tells both halves: it goes neatly round the first print, and then it doesn't. */
export const first: SlideMaker = (doc) => ({
  id: "first",
  name: "The first print",
  seconds: 9,
  ground: INK.pink,
  ink: INK.black,
  photos: [
    { photo: doc.first.photo, size: "large" },
    { photo: doc.first.failurePhoto, size: "large" },
  ],
  art: ({ back, height, top, bottom }) => {
    const { floor, r, x, y, knot } = plan({ height, top, bottom });
    /** The half that went wrong comes up from the foot of the page. */
    const rise = (_: CanvasRenderingContext2D, up: number) => {
      const y = height + 30 - up;
      back.fillStyle = INK.sauce;
      back.beginPath();
      back.moveTo(0, y + 6);
      back.bezierCurveTo(90, y - 26, 170, y + 34, 390, y - 6);
      back.lineTo(390, height);
      back.lineTo(0, height);
      back.fill();
    };
    const neat: Point[] = [];
    const steps = TURNS * 26;
    for (let i = 0; i <= steps; i++) {
      const turn = -0.25 + (i / steps) * (Math.PI * 2 * TURNS + 0.95);
      const far = r + WIDE * 0.5 + 3 + (i / steps) * WIDE * TURNS;
      neat.push([x + Math.cos(turn) * far, y + Math.sin(turn) * far]);
    }
    const mess: Point[] = [];
    // Loops on loops, never quite closing: a knot anyone who prints has pulled off a plate.
    for (let i = 0; i <= 150; i++) {
      const t = i * 0.2;
      const far = knot.r + 14 + 13 * Math.sin(t * 2.31) + 7 * Math.sin(t * 5.1);
      mess.push([
        knot.x + Math.cos(t - 0.9) * far + Math.cos(t * 3.17) * 13,
        knot.y + Math.sin(t - 0.9) * far + Math.sin(t * 2.7) * 11,
      ]);
    }
    // It comes in where the year's ribbon left the page.
    const { exit } = coverRows({ height, top, bottom });
    const whole = through([
      [470, exit - 10],
      [408, exit - 4],
      ...neat,
      [x + 76, floor + 4],
      ...mess,
      [470, height - bottom - 6],
    ]);
    const line = relax(whole, WIDE * 0.75);
    return {
      paint: reel([
        { ctx: back, print: () => ({ length: height + 30 - floor, to: rise }), from: 0, to: 520, ease: ease.out },
        {
          ctx: back,
          print: () => new Strand(line, { width: WIDE, color: INK.white, shadow: 0.42 }),
          from: 0,
          to: 4600,
        },
      ]),
    };
  },
  words: (page) => {
    const { floor, r, x, y, knot } = plan(page);
    return (
      <>
        <p className="wr-small wr-rise" style={{ ...at(20, page.top - 2), ...from(100) }}>
          {doc.first.when}
        </p>
        <div className="wr-grow" style={{ ...at(16, page.top + 26), ...from(250) }}>
          <Fit width={252} className="wr-wide">
            {doc.first.figure}
          </Fit>
        </div>
        <p className="wr-say wr-rise" style={{ ...at(20, page.top + 116, 350), ...from(700) }}>
          {doc.first.line}
        </p>
        <Picture
          photo={doc.first.photo}
          className="wr-round wr-pop"
          style={{ ...at(x - r, y - r, r * 2, r * 2), ...from(900) }}
        />
        <div style={{ ...at(20, floor + 44, 152), color: INK.white }}>
          <p className="wr-say wr-rise" style={from(2700)}>
            {doc.first.after}
          </p>
          <p className="wr-small wr-rise" style={{ marginTop: 8, ...from(3300) }}>
            {doc.first.failure}
          </p>
        </div>
        <Picture
          photo={doc.first.failurePhoto}
          className="wr-round wr-pop"
          style={{ ...at(knot.x - knot.r, knot.y - knot.r, knot.r * 2, knot.r * 2), ...from(2900) }}
        />
      </>
    );
  },
});

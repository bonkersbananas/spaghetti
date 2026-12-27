import { INK } from "../art/palette.ts";
import { type Point, through } from "../art/path.ts";
import { reel } from "../art/stage.ts";
import { Strand } from "../art/strand.ts";
import { at, Fit, type Page, Picture, type SlideMaker } from "../slide.tsx";

const plan = ({ height, top }: Pick<Page, "height" | "top">) => {
  const floor = height * 0.735;
  // Room for the coil's five turns between the words and the red.
  const r = Math.min(94, (floor - top - 306) / 2);
  return { floor, r, x: 236, y: floor - r - 58 };
};

/** One strand tells both halves: it goes neatly round the first print, and then it doesn't. */
export const first: SlideMaker = (doc) => ({
  id: "first",
  name: "The first print",
  seconds: 8,
  ground: INK.pink,
  ink: INK.black,
  art: ({ back, height, top }) => {
    const { floor, r, x, y } = plan({ height, top });
    back.fillStyle = INK.red;
    back.beginPath();
    back.moveTo(0, floor - 6);
    back.bezierCurveTo(110, floor - 40, 250, floor + 46, 390, floor - 4);
    back.lineTo(390, height);
    back.lineTo(0, height);
    back.fill();
    const neat: Point[] = [];
    const turns = Math.PI * 8 + 0.72;
    for (let i = 0; i <= 84; i++) {
      const turn = -0.55 + (i / 84) * turns;
      const far = r + 14 + (i / 84) * 50;
      neat.push([x + Math.cos(turn) * far, y + Math.sin(turn) * far]);
    }
    const mess: Point[] = [];
    const [mx, my] = [304, floor + (height - floor) * 0.55];
    // Loops on loops, never quite closing: a knot anyone who prints has pulled off a plate.
    for (let i = 0; i <= 150; i++) {
      const t = i * 0.19;
      const far = 60 + 17 * Math.sin(t * 2.31) + 9 * Math.sin(t * 5.1);
      mess.push([
        mx + Math.cos(t - 0.9) * far + Math.cos(t * 3.17) * 15,
        my + Math.sin(t - 0.9) * far * 0.8 + Math.sin(t * 2.7) * 14,
      ]);
    }
    const line = through([
      [430, top - 30],
      [384, y - 130],
      ...neat,
      [x + 92, floor - 12],
      [x + 84, floor + 26],
      ...mess,
      [460, height - 30],
    ]);
    return reel([
      { ctx: back, print: new Strand(line, { width: 14.4, color: INK.white, shadow: 0.42 }), from: 0, to: 3600 },
    ]);
  },
  words: (page) => {
    const { floor, r, x, y } = plan(page);
    const mess = floor + (page.height - floor) * 0.55;
    return (
      <>
        <p className="wr-small" style={at(20, page.top)}>
          {doc.first.when}
        </p>
        <div style={at(15, page.top + 28)}>
          <Fit width={330} className="wr-wide">
            {doc.first.figure}
          </Fit>
        </div>
        <p className="wr-say" style={at(20, page.top + 134, 340)}>
          {doc.first.line}
        </p>
        <Picture id={doc.first.photo} className="wr-round" style={at(x - r - 8, y - r - 8, r * 2 + 16, r * 2 + 16)} />
        <div style={{ ...at(20, floor + 36, 180), color: INK.white }}>
          <p className="wr-say">{doc.first.after}</p>
          <p className="wr-small" style={{ marginTop: 6 }}>
            {doc.first.failure}
          </p>
        </div>
        <Picture id={doc.first.failurePhoto} className="wr-round" style={at(304 - 46, mess - 46, 92, 92)} />
      </>
    );
  },
});

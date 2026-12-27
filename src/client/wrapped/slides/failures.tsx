import { blend } from "../art/color.ts";
import { INK } from "../art/palette.ts";
import { type Point, through } from "../art/path.ts";
import { dice, reel } from "../art/stage.ts";
import { Strand } from "../art/strand.ts";
import { at, Fit, Picture, type SlideMaker } from "../slide.tsx";

type Box = [left: number, top: number, right: number, bottom: number];

/** A strand with no plan: it wanders in loops and turns back at the edges of its box. */
function wander(roll: () => number, from: Point, box: Box, steps: number): Point[] {
  const out: Point[] = [from];
  let [x, y] = from;
  let turn = Math.PI / 2;
  let bend = 0.5;
  for (let i = 0; i < steps; i++) {
    if (roll() < 0.24) bend = (roll() - 0.5) * 2.2;
    turn += bend * 0.72;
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

/** What the app is named after: more of it than fits. */
export const failures: SlideMaker = (doc) => ({
  id: "failures",
  name: `${doc.failures.count} failures`,
  seconds: 9,
  ground: INK.red,
  ink: INK.white,
  art: ({ back, front, height, top }) => {
    const roll = dice(77);
    const look = (color: string) => ({ width: 18, color, shadow: 0.6, shadowColor: "#4a0600" });
    const [pale, deep] = [blend(INK.yellow, INK.white, 0.35), blend(INK.yellow, INK.orange, 0.45)];
    const all: Box = [20, top + 40, 370, height - 10];
    return reel([
      { ctx: back, print: new Strand(wander(roll, [70, -40], all, 230), look(deep)), from: 0, to: 2600 },
      { ctx: back, print: new Strand(wander(roll, [320, -40], all, 230), look(INK.yellow)), from: 300, to: 3200 },
      { ctx: back, print: new Strand(wander(roll, [195, -40], all, 190), look(pale)), from: 700, to: 3600 },
      {
        ctx: front,
        print: new Strand(
          through([
            [-30, top + 176],
            [50, top + 150],
            [120, top + 78],
            [186, top + 34],
            [226, top + 86],
            [186, top + 142],
            [148, top + 92],
            [210, top + 26],
            [310, top + 70],
            [430, top + 168],
          ]),
          look(INK.yellow),
        ),
        from: 1700,
        to: 3900,
      },
    ]);
  },
  words: (page) => (
    <>
      <div style={{ ...at(4, page.top + 26), color: INK.black }}>
        <Fit width={384} className="wr-wide">
          {doc.failures.count}
        </Fit>
      </div>
      <div className="wr-note" style={at(14, page.height * 0.575, 362)}>
        <p className="wr-say wr-say-large">{doc.failures.headline}</p>
        <p className="wr-small">{doc.failures.line}</p>
      </div>
      <div className="wr-note wr-note-photo" style={at(14, page.height * 0.755, 362)}>
        <Picture id={doc.failures.quotePhoto} style={{ width: 104, height: 128 }} />
        <div>
          <p className="wr-say">“{doc.failures.quote}”</p>
          <p className="wr-small">{doc.failures.quoteLine}</p>
        </div>
      </div>
    </>
  ),
});

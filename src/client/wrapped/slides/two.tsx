import { INK } from "../art/palette.ts";
import { type Point, through } from "../art/path.ts";
import { reel } from "../art/stage.ts";
import { Bundle } from "../art/strand.ts";
import { at, Fit, type Page, type SlideMaker } from "../slide.tsx";

const ONE = [INK.yellow, INK.white, INK.yellow];
const OTHER = [INK.blue, INK.neon, INK.blue];

/** Where the first half ends: the second has more to say. */
const middle = ({ height, top }: Pick<Page, "height" | "top">) => top + (height - top) * (height < 760 ? 0.41 : 0.445);

/** Two ribbons that wind round each other all the way across. */
export const two: SlideMaker = (doc) => ({
  id: "two",
  name: "The two of you",
  seconds: 8,
  ground: INK.green,
  ink: INK.white,
  art: ({ back, height, top }) => {
    const mid = middle({ height, top });
    back.fillStyle = INK.magenta;
    back.fillRect(0, 0, 390, mid);
    const [turn, tall] = [0.036, 50];
    const wave = (x: number, phase: number) => [x, mid + Math.sin(x * turn + phase) * tall] as const;
    const half = Math.PI / turn;
    const cues = [];
    // Over and under by turns: the ribbon on top at a crossing is laid there last.
    for (let k = -1; k * half < 440; k++) {
      const stretch = (phase: number): Point[] =>
        through(Array.from({ length: 15 }, (_, i) => wave((k - 0.56 + (i / 14) * 1.12) * half, phase)));
      const [under, over] = k % 2 ? [0, Math.PI] : [Math.PI, 0];
      for (const phase of [under, over]) {
        cues.push({
          ctx: back,
          print: new Bundle(stretch(phase), {
            width: 16,
            colors: phase ? OTHER : ONE,
            shadow: phase === over ? 0.5 : 0,
            cut: true,
          }),
          from: (k + 1) * 190,
          to: (k + 1) * 190 + 300,
        });
      }
    }
    return reel(cues);
  },
  words: (page) => {
    const mid = middle(page);
    const [one, other] = doc.two.people;
    return (
      <>
        {[one, other].map((person, i) => (
          <div key={person.name} style={at(16, i ? mid + 78 : page.top - 2)}>
            <p className="wr-say">{person.name}</p>
            <div className="wr-pair">
              <Fit width={i ? 190 : 262} max={page.height < 760 ? 104 : 150} className="wr-wide">
                {person.figure}
              </Fit>
              <p className="wr-say">{person.what}</p>
            </div>
            <p className="wr-small" style={{ width: 340 }}>
              {person.line}
            </p>
          </div>
        ))}
        <p className="wr-say" style={at(16, page.height - page.bottom - 52, 358)}>
          {doc.two.together}
        </p>
      </>
    );
  },
});

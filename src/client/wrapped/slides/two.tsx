import { knot, ONE, OTHER } from "../art/figures.ts";
import { INK } from "../art/palette.ts";
import { type Point, through } from "../art/path.ts";
import { type Cue, reel } from "../art/stage.ts";
import { Strand } from "../art/strand.ts";
import { at, from, type Page, SHORT, type SlideMaker } from "../slide.tsx";

const WIDE = 14;

/** An idea in one line: the filament, the glass around it, the thread under it. */
const BULB: Point[] = [
  [-8, 38],
  [-15, 6],
  [-8, -10],
  [0, 6],
  [8, -10],
  [15, 6],
  [10, 36],
  [22, 42],
  [44, 22],
  [52, -8],
  [34, -42],
  [0, -56],
  [-34, -42],
  [-52, -8],
  [-44, 22],
  [-22, 44],
  [-18, 60],
  [16, 62],
  [16, 72],
  [-14, 74],
  [-8, 86],
];

const plan = ({ height, top, bottom }: Pick<Page, "height" | "top" | "bottom">) => {
  const short = height < SHORT;
  const middle = top + (height - top - bottom) * 0.485;
  return {
    middle,
    /** From the knot to the strands' long runs, and to the sentences between. */
    run: short ? 126 : 142,
    said: short ? 101 : 114,
    /** From the knot to where the spool's strand comes up, between the sentence and the name under it. */
    slack: short ? 113 : 128,
    bulb: { x: 318, y: top + (short ? 64 : 78), size: short ? 0.8 : 0.98 },
    spool: { x: 88, y: height - bottom - (short ? 74 : 82) },
  };
};

/** One of them draws, the other winds, and what they do is the same two strands: they tie a knot where they meet. */
export const two: SlideMaker = (doc) => ({
  id: "two",
  name: "The two of you",
  seconds: 9,
  cut: { lines: 2 },
  ground: INK.orange,
  ink: INK.black,
  art: ({ back, height, top, bottom }) => {
    const { middle, run, slack, bulb, spool } = plan({ height, top, bottom });
    const look = { width: WIDE, shadow: 0.45 };
    const idea = through(BULB.map(([x, y]) => [bulb.x + x * bulb.size, bulb.y + y * bulb.size]));
    const tied = knot(
      195,
      middle,
      1.12,
      [
        [bulb.x - 8, bulb.y + 86 * bulb.size],
        [bulb.x + 34, bulb.y + 108 * bulb.size],
        [330, middle - run],
        [130, middle - run + 6],
        [20, middle - run + 36],
        [16, middle - 30],
      ],
      [
        [spool.x + 46, spool.y - 40],
        [spool.x + 50, spool.y - 66],
        [spool.x + 78, spool.y - 92],
        [250, middle + slack],
        [352, middle + slack - 22],
        [376, middle + 52],
      ],
    );
    const cues: Cue[] = [{ ctx: back, print: () => new Strand(idea, { ...look, color: ONE }), from: 300, to: 1900 }];
    // The spool: its far side, a layer of turns, its near side.
    const flange =
      (x: number): Cue["print"] =>
      () =>
        new Strand(
          [
            [x, spool.y - 58],
            [x, spool.y + 58],
          ],
          { width: 15, color: INK.black, shadow: 0.3 },
        );
    cues.push({ ctx: back, print: flange(spool.x - 66), from: 300, to: 700 });
    for (let i = 0; i < 8; i++) {
      const x = spool.x - 50 + i * WIDE;
      cues.push({
        ctx: back,
        print: () =>
          new Strand(
            [
              [x + 3, spool.y + 44],
              [x - 3, spool.y - 44],
            ],
            { ...look, shadow: 0, color: OTHER },
          ),
        from: 600 + i * 150,
        to: 800 + i * 150,
      });
    }
    cues.push({ ctx: back, print: flange(spool.x + 66), from: 1700, to: 2000 });
    cues.push({ ctx: back, print: () => new Strand(tied.other, { ...look, color: OTHER }), from: 1900, to: 3300 });
    cues.push({ ctx: back, print: () => new Strand(tied.one, { ...look, color: ONE }), from: 1950, to: 3500 });
    cues.push({
      ctx: back,
      print: () => new Strand(tied.over, { ...look, color: OTHER, cut: true }),
      from: 3500,
      to: 3500,
    });
    return { paint: reel(cues) };
  },
  words: (page) => {
    const { middle, said } = plan(page);
    const [one, other] = doc.two.people;
    return (
      <>
        {[one, other].map((person, i) => (
          <div
            key={person.name}
            className={`wr-person wr-rise ${i ? "wr-person-right" : ""}`}
            style={{ ...(i ? { right: 18, bottom: page.bottom + 14 } : at(18, page.top - 4)), ...from(i ? 900 : 200) }}
          >
            <p className="wr-say">{person.name}</p>
            <b>{person.figure}</b>
            <p className="wr-say">{person.what}</p>
            <p className="wr-small">{person.line}</p>
          </div>
        ))}
        {doc.two.together.map((line, i) => (
          <p
            key={line}
            className="wr-say wr-joke wr-rise"
            style={{ ...at(i ? 18 : 62, i ? middle + 52 : middle - said, 310), ...from(3700 + i * 700) }}
          >
            {line}
          </p>
        ))}
      </>
    );
  },
});

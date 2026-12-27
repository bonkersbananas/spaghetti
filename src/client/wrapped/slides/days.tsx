import { INK } from "../art/palette.ts";
import { arc, type Point } from "../art/path.ts";
import { type Cue, reel } from "../art/stage.ts";
import { Strand } from "../art/strand.ts";
import { at, Fit, from, type Page, type SlideMaker } from "../slide.tsx";

const HUB = 92;
const BEAT = 62;
const START = 300;

/** A dial with a spoke for every day, as long as the prints that started on it. A day off is an empty peg. */
export const days: SlideMaker = (doc) => {
  const { prints, marks } = doc.days;
  // Three slots stay free between the last day and the first: the dial has a beginning, and room to name it.
  const slot = (Math.PI * 2) / (prints.length + 3);
  const middle = marks.length ? marks.reduce((sum, { day }) => sum + day, 0) / marks.length : prints.length;
  /** The days to name stand at the top of the dial, either side of twelve. */
  const turn = (day: number) => -Math.PI / 2 + (day - middle) * slot;
  const named = new Set(marks.map(({ day }) => day));
  const plan = ({ height, top, bottom }: Pick<Page, "height" | "top" | "bottom">) => {
    const high = top + 128;
    const low = height - bottom - 70;
    const inner = HUB + 12;
    /** How long a print may be, for every spoke to stay on the page and off the words. */
    const each = (y: number) =>
      Math.min(
        ...prints.map((count, day) => {
          if (!count) return 99;
          const [across, down] = [Math.cos(turn(day)), Math.sin(turn(day))];
          const label = named.has(day) ? 34 : 0;
          const room = Math.min(
            184 / Math.max(0.01, Math.abs(across)),
            (down < 0 ? y - high - label : low - y) / Math.max(0.01, Math.abs(down)),
          );
          return (room - inner - 12) / count;
        }),
      );
    // The dial sits where its spokes can be the longest.
    let best = { y: (high + low) / 2, each: 0 };
    for (let y = high + inner; y < low - inner; y += 6) if (each(y) > best.each) best = { y, each: each(y) };
    return { y: best.y, inner, each: Math.max(3, Math.min(17, best.each)) };
  };
  const spot = (day: number, r: number, y: number): Point => [
    195 + Math.cos(turn(day)) * r,
    y + Math.sin(turn(day)) * r,
  ];
  return {
    id: "days",
    name: `${doc.days.total} prints`,
    seconds: 8,
    ground: INK.yellow,
    ink: INK.black,
    art: ({ back, height, top, bottom, say }) => {
      const { y, inner, each } = plan({ height, top, bottom });
      const wide = slot * inner * 0.68;
      const cues: Cue[] = prints.map((count, day) => {
        const color = named.has(day) ? INK.red : INK.black;
        return {
          ctx: back,
          print: () => {
            if (count)
              return new Strand([spot(day, inner + wide / 2, y), spot(day, inner + wide / 2 + count * each, y)], {
                width: wide,
                color,
                shadow: 0.3,
              });
            const [px, py] = spot(day, inner + wide / 2, y);
            back.strokeStyle = INK.black;
            back.lineWidth = 2;
            back.beginPath();
            back.arc(px, py, wide / 2 - 1, 0, Math.PI * 2);
            back.stroke();
            return { length: 1, to: () => {} };
          },
          from: START + day * BEAT,
          to: START + day * BEAT + (count ? 180 + count * 40 : 0),
        };
      });
      // Which way the days go: a strand round the hub, from the first day on, with an arrow's head.
      const [a, b] = [turn(0), turn(0) + 1.15];
      const tip: Point = [195 + Math.cos(b) * (HUB - 3), y + Math.sin(b) * (HUB - 3)];
      const barb = (lean: number): Point => [
        tip[0] + Math.cos(b - Math.PI / 2 + lean) * 13,
        tip[1] + Math.sin(b - Math.PI / 2 + lean) * 13,
      ];
      const look = { width: 6, color: INK.red };
      cues.push({
        ctx: back,
        print: () => new Strand(arc(195, y, HUB - 3, a, b), look),
        from: START,
        to: START + 1200,
      });
      cues.push({
        ctx: back,
        print: () => new Strand([barb(0.6), tip, barb(-0.6)], look),
        from: START + 1200,
        to: START + 1350,
      });
      const paint = reel(cues);
      let shown = -1;
      return {
        paint: (ms) => {
          paint(ms);
          const until = Math.max(0, Math.min(prints.length, Math.floor((ms - START) / BEAT) + 1));
          if (until === shown) return;
          shown = until;
          say("prints", String(prints.slice(0, until).reduce((sum, count) => sum + count, 0)));
        },
      };
    },
    words: (page) => {
      const { y, inner, each } = plan(page);
      const lean = turn(-1.55);
      const flip = Math.cos(lean) < 0;
      return (
        <>
          <p
            className="wr-say wr-say-large wr-rise"
            style={{ ...at(18, page.top, 356), ...from(START + prints.length * BEAT) }}
          >
            {doc.days.headline}
          </p>
          <div className="wr-hub" style={at(195, y)}>
            <Fit width={142}>
              <span data-says="prints">{doc.days.total}</span>
            </Fit>
            <p className="wr-say">prints</p>
          </div>
          {marks.map(({ day, label }) => {
            const [x, top] = spot(day, inner + (prints[day] ?? 0) * each + 30, y);
            return (
              <p key={day} className="wr-mark wr-rise" style={{ ...at(x, top), ...from(START + day * BEAT + 500) }}>
                {label}
              </p>
            );
          })}
          <p
            className="wr-mark wr-mark-first wr-rise"
            style={{
              ...at(...spot(-1.55, inner + 34, y)),
              rotate: `${lean + (flip ? Math.PI : 0)}rad`,
              ...from(START),
            }}
          >
            {doc.days.first}
          </p>
          <p
            className="wr-say wr-rise"
            style={{ ...at(18, page.height - page.bottom - 54, 354), ...from(START + 600) }}
          >
            {doc.days.line}
          </p>
        </>
      );
    },
  };
};

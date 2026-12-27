import { INK } from "../art/palette.ts";
import { arc, type Point } from "../art/path.ts";
import { dice, reel } from "../art/stage.ts";
import { Strand } from "../art/strand.ts";
import { at, Fit, Picture, type SlideMaker } from "../slide.tsx";

const R = 158;

/** The longest print, in its globe, on a base wound from its own colours. */
export const longest: SlideMaker = (doc) => {
  const centre = (page: { height: number; top: number }) => page.top + 190 + (page.height - page.top - 190 - 150) * 0.5;
  return {
    id: "longest",
    name: "The longest print",
    seconds: 9,
    ground: INK.teal,
    ink: INK.black,
    art: ({ back, front, height, top }) => {
      const cy = centre({ height, top });
      const { rings } = doc.longest;
      const step = (height + 30 - cy - R * 0.86) / rings.length;
      const cues = rings.map((color, i) => {
        const y = height + 14 - i * step;
        const rx = 176 - i * 7;
        return {
          ctx: back,
          print: new Strand(arc(195, y - 40, rx, Math.PI * 1.02, -Math.PI * 0.02, 44), {
            width: step * 1.5,
            color: color === "#000000" ? "#1b1b1f" : color,
            shadow: 0.35,
          }),
          from: i * 180,
          to: i * 180 + 700,
        };
      });
      const roll = dice(3);
      const flake = (x: number, y: number) => {
        const lean = roll() * Math.PI;
        const long = 4 + roll() * 9;
        const ends: Point[] = [
          [x, y],
          [x + Math.cos(lean) * long, y + Math.sin(lean) * long],
        ];
        return new Strand(ends, { width: 4 + roll() * 5, color: INK.white, shadow: 0.25 });
      };
      const inside = R - 13;
      const flakes = Array.from({ length: 76 }, () => {
        const turn = roll() * Math.PI * 2;
        const far = Math.sqrt(roll()) * inside;
        return flake(195 + Math.cos(turn) * far, cy + Math.sin(turn) * far);
      });
      // What has already come down lies in a drift along the bottom of the glass.
      for (let i = 0; i < 210; i++) {
        const x = (roll() * 2 - 1) * inside * 0.83;
        const floor = Math.sqrt(inside * inside - x * x);
        const drift = inside * (0.76 - 0.1 * Math.cos((x / inside) * 4));
        if (floor > drift) flakes.push(flake(195 + x, cy + drift + (floor - drift - 6) * Math.sqrt(i / 210) * roll()));
      }
      const base = reel(cues);
      return (ms) => {
        base(ms);
        if (ms > 900) for (const one of flakes.splice(0)) one.all(front);
      };
    },
    words: (page) => {
      const cy = centre(page);
      return (
        <>
          <div style={at(14, page.top + 2)}>
            <Fit width={362} className="wr-white">
              {doc.longest.figure.join(" ")}
            </Fit>
          </div>
          <div className="wr-stack" style={at(20, page.top + 72, 344)}>
            <p className="wr-say">{doc.longest.title}</p>
            <p className="wr-small">{doc.longest.line}</p>
          </div>
          <Picture id={doc.longest.photo} className="wr-globe" style={at(195 - R, cy - R, R * 2, R * 2)} />
        </>
      );
    },
  };
};

import { ring } from "../art/figures.ts";
import { INK } from "../art/palette.ts";
import type { Point } from "../art/path.ts";
import { type Cue, dice, reel } from "../art/stage.ts";
import { Strand } from "../art/strand.ts";
import { at, Fit, from, type Page, Picture, type SlideMaker } from "../slide.tsx";

const BLACK = "#1b1b1f";

interface Flake {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  /** How it is out of round, and where it lies once down. */
  lean: number;
  rest: number;
}

const BELLY = 15;

const plan = ({ height, top, bottom }: Pick<Page, "height" | "top" | "bottom">, rings: number) => {
  const words = height - bottom - 176;
  const r = Math.min(154, (words - top) * 0.33);
  const y = top + r;
  const base = y + r * 0.74;
  // The rings share what is left between the glass and the words; each covers the back of the one under it.
  const step = (words - 12 - BELLY - base) / (rings - 1 + 1.95);
  return { r, y, base, step, wide: Math.max(18, step * 1.3), words };
};

/** The longest print, in its globe, on a base wound from its own colours. A finger makes it snow. */
export const longest: SlideMaker = (doc) => {
  const { rings } = doc.longest;
  return {
    id: "longest",
    name: "The longest print",
    seconds: 10,
    ground: INK.teal,
    ink: INK.black,
    holds: 110,
    photos: [{ photo: doc.longest.photo, size: "large" }],
    art: ({ back, front, height, top, bottom }) => {
      const { r, y: cy, base, step, wide } = plan({ height, top, bottom }, rings.length);
      const cues: Cue[] = [...rings].reverse().map((color, i) => {
        const y = base + (rings.length - 1 - i) * step;
        const rx = r * 1.04 - i * 4;
        return {
          ctx: back,
          print: () =>
            new Strand(ring(195, y, rx, wide, BELLY), {
              width: wide,
              color: color === "#000000" ? BLACK : color,
              shadow: 0.4,
              cut: true,
            }),
          from: i * 230,
          to: i * 230 + 640,
        };
      });

      // The globe sits in the top ring: the near half of it is laid once more, over the glass.
      const seat = ring(195, base, r * 1.04 - (rings.length - 1) * 4, wide, BELLY);
      const near = seat.slice(38, 82);
      const [top_] = rings;
      const seated = (rings.length - 1) * 230 + 640;
      cues.push({
        ctx: front,
        print: () => {
          const half = new Strand(near, {
            width: wide,
            color: top_ === "#000000" ? BLACK : (top_ ?? BLACK),
            cut: true,
            onto: seat,
          });
          return { length: 1, to: () => half.all(front) };
        },
        from: seated,
        to: seated,
      });

      // The snow: a few hundred flakes that fall, pile up along the glass, and are thrown about by a finger.
      const roll = dice(3);
      const inside = r - 11;
      const flakes: Flake[] = Array.from({ length: 260 }, () => {
        const turn = roll() * Math.PI * 2;
        const far = Math.sqrt(roll()) * inside * 0.96;
        return {
          x: Math.cos(turn) * far,
          y: Math.sin(turn) * far,
          vx: 0,
          vy: 0,
          r: 1.1 + roll() ** 3 * 3,
          lean: roll() * Math.PI,
          rest: roll(),
        };
      });
      const drift = (x: number) => Math.sqrt(Math.max(0, inside * inside - x * x));
      const floor = (flake: Flake) =>
        drift(flake.x) - flake.rest * Math.max(4, inside * 0.2 * (1 - (flake.x / inside) ** 2)) - flake.r;
      const step_ = (seconds: number) => {
        for (const flake of flakes) {
          const air = 1 - Math.min(1, 1.5 * seconds);
          flake.vx = flake.vx * air + Math.sin(flake.y * 0.05 + flake.lean * 4) * 26 * seconds;
          flake.vy = flake.vy * air + (46 + flake.r * 14) * seconds;
          flake.x += flake.vx * seconds;
          flake.y += flake.vy * seconds;
          const out = Math.hypot(flake.x, flake.y) / (inside - flake.r);
          if (out > 1) {
            flake.x /= out;
            flake.y /= out;
            flake.vx *= -0.25;
            flake.vy *= flake.y < 0 ? -0.25 : 0.2;
          }
          const ground = floor(flake);
          if (flake.y > ground && flake.vy > -20) {
            flake.y = ground;
            flake.vx *= 0.1;
            flake.vy = 0;
          }
        }
      };
      // It falls behind that: nothing is wiped or drawn below the ring's upper edge.
      const above = new Path2D();
      above.moveTo(0, 0);
      above.lineTo(390, 0);
      for (const [x, y] of seat.slice(44, 75)) above.lineTo(x, y - wide / 2 - 1);
      const draw = () => {
        front.save();
        front.clip(above);
        front.clearRect(195 - r - 4, cy - r - 4, r * 2 + 8, r * 2 + 8);
        front.fillStyle = INK.white;
        front.beginPath();
        for (const { x, y, r: size, lean } of flakes) {
          front.moveTo(195 + x + size * Math.cos(lean), cy + y + size * Math.sin(lean));
          front.ellipse(195 + x, cy + y, size, size * (0.72 + 0.25 * Math.sin(lean * 3)), lean, 0, Math.PI * 2);
        }
        front.fill();
        front.restore();
      };
      // It has been shaken once as the slide opens.
      const shake = (x: number, y: number, dx: number, dy: number) => {
        for (const flake of flakes) {
          const near = Math.exp(-(((195 + flake.x - x) ** 2 + (cy + flake.y - y) ** 2) / 9000));
          const push = (0.35 + near) * (0.5 + flake.rest);
          flake.vx += dx * push * 9 + (flake.rest - 0.5) * Math.abs(dy) * 5;
          flake.vy += dy * push * 9 - Math.abs(dx) * flake.rest * 5;
        }
      };
      for (const flake of flakes) flake.vy = -60 - flake.rest * 160;
      const paint = reel(cues);
      let last: Point | null = null;
      return {
        paint: (ms) => {
          paint(ms);
          if (ms > 1e8) {
            // Reduced motion, and a still: the snow half down.
            for (let i = 0; i < 70; i++) step_(1 / 30);
            draw();
          }
        },
        live: (ms) => {
          step_(Math.min(0.04, ms / 1000));
          draw();
        },
        drag: (x, y, begins) => {
          if (!begins && last) shake(x, y, x - last[0], y - last[1]);
          last = [x, y];
        },
      };
    },
    words: (page) => {
      const { r, y, words } = plan(page, rings.length);
      return (
        <>
          <Picture photo={doc.longest.photo} className="wr-globe" style={at(195 - r, y - r, r * 2, r * 2)} />
          <div className="wr-grow" style={{ ...at(13, words + 18), ...from(1900) }}>
            <Fit width={364}>{doc.longest.figure}</Fit>
          </div>
          <div className="wr-stack wr-rise" style={{ ...at(18, words + 86, 354), ...from(2300) }}>
            <p className="wr-say">{doc.longest.title}</p>
            <p className="wr-small">{doc.longest.line}</p>
          </div>
        </>
      );
    },
  };
};

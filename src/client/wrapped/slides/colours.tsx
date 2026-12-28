import { INK } from "../art/palette.ts";
import { type Point, resample, through } from "../art/path.ts";
import { reel } from "../art/stage.ts";
import { Strand } from "../art/strand.ts";
import { at, Fit, from, type Page, type SlideMaker } from "../slide.tsx";

const PASTA = "#ffdf9a";
const SAUCE = "#c4200f";
const BLACK = "#1b1b1f";

/** A run of something melted: wide where it leaves the edge, then thin, then a drop. */
const drip = (t: number) => 0.78 + 0.75 * Math.max(0, 1 - t * 7) ** 2 + 0.22 * t ** 3;
const light = (hex: string) => Number.parseInt(hex.slice(3, 5), 16) > 150;

/** A lasagne: a sheet for every colour, as thick as the prints it went into, and the favourite melted on top. */
export const colours: SlideMaker = (doc) => {
  const { layers } = doc.colours;
  const most = Math.max(...layers.map(({ prints }) => prints));
  const plan = ({ height, top, bottom }: Pick<Page, "height" | "top" | "bottom">) => {
    let y = top + 166;
    const room = height - bottom + 4 - y;
    const share = layers.map(({ prints }) => 0.42 + prints / most);
    const all = share.reduce((sum, part) => sum + part, 0);
    return layers.map((layer, i) => {
      const thick = (room * (share[i] as number)) / all;
      y += thick;
      return { ...layer, y: y - thick, thick };
    });
  };
  const begins = (i: number) => (layers.length - 1 - i) * 420;
  return {
    id: "colours",
    name: `${doc.colours.figure} ${doc.colours.what}`,
    seconds: 8,
    cut: { lines: 11, up: true },
    ground: INK.purple,
    ink: INK.white,
    // The sheets lie behind their names; what hangs over a sheet's edge lies in front, whichever is printed first.
    art: ({ back, front, height, top, bottom }) => {
      const cues = [];
      const sheets = plan({ height, top, bottom });
      for (let i = sheets.length - 1; i >= 0; i--) {
        const { hex, y, thick } = sheets[i] as (typeof sheets)[number];
        const start = begins(i);
        const color = hex === "#000000" ? BLACK : hex;
        const strands = Math.max(2, Math.round(thick / 13));
        // Under what melted there is no ruffle to hide the seam: the sheet begins right there.
        const roof = i === 1 ? y - 6 : y + 8;
        const h = (y + thick - 5 - roof) / strands;
        // The bottom sheet goes on under the home bar.
        const extra = i === sheets.length - 1 ? Math.ceil((bottom + 12) / h) : 0;
        for (let s = strands + extra - 1; s >= 0; s--) {
          const line = roof + (s + 0.5) * h;
          const ends: Point[] =
            s % 2
              ? [
                  [-20, line],
                  [410, line],
                ]
              : [
                  [410, line],
                  [-20, line],
                ];
          const wait = start + (strands + extra - 1 - s) * 26;
          cues.push({
            ctx: back,
            print: () => new Strand(ends, { width: h * 1.06, color, matte: true, cut: true }),
            from: wait,
            to: wait + 420,
          });
        }
        // The ruffled sheet of pasta it lies under; on the top layer, the melted favourite.
        const melted = i === 0;
        const next = sheets[i + 1];
        const edge = y + thick - 6;
        /** What melted hangs over the edge all along it, and the drips come out from under it. */
        const lip = (shadow = 0) =>
          new Strand(
            [
              [-20, edge],
              [410, edge],
            ],
            { width: 19, color, shadow, cut: true },
          );
        if (melted) cues.push({ ctx: front, print: () => lip(0.4), from: start + 420, to: start + 860 });
        if (melted && next) {
          // The drips keep off the name under them, and off its number.
          front.font = '900 30px "Wrapped"';
          const free = Math.min(250, 36 + Math.max(next.name.length * 17, front.measureText(next.name).width));
          const gap = (286 - free) / 3;
          const runs = [
            [free, 0.44, 24],
            [free + gap, 1, 30],
            [free + gap * 2, 0.3, 22],
            [free + gap * 3, 0.62, 24],
            [2, 0.36, 28],
            [391, 0.56, 22],
          ] as const;
          for (const [k, [x, far, wide]] of runs.entries()) {
            const end = next.y + 6 + next.thick * far;
            cues.push({
              ctx: front,
              print: () => {
                const line: Point[] = [
                  [x, edge],
                  [x, end],
                ];
                const run = new Strand(resample(line, 1.5), {
                  width: wide,
                  color,
                  shadow: 0.4,
                  cut: "start",
                  swell: drip,
                });
                let out = 0;
                return {
                  length: run.length,
                  to: (_: CanvasRenderingContext2D, length: number) => {
                    run.to(front, length);
                    // The upper half of the lip goes over where it comes from; the lower half flows into it.
                    if (out < 40) {
                      front.save();
                      front.beginPath();
                      front.rect(0, 0, 390, edge + 3);
                      front.clip();
                      lip().all(front);
                      front.restore();
                    }
                    out = length;
                  },
                };
              },
              from: start + 880 + k * 130,
              to: start + 2480 + k * 130,
            });
          }
        }
        // Under what melted there is no pasta to be seen.
        if (i === 1) continue;
        const wave: Point[] = [];
        for (let k = -1; k <= 11; k++) wave.push([k * 40 + (i % 2) * 20 - 20, y + 4 + (k % 2 ? 9 : -9)]);
        cues.push({
          ctx: front,
          print: () => {
            const ruffle = new Strand(through(wave, 1.5), {
              width: 25,
              color: melted ? color : PASTA,
              shadow: 0.5,
              cut: true,
            });
            if (melted) return ruffle;
            return {
              length: ruffle.length,
              to: (_: CanvasRenderingContext2D, length: number) => {
                // Sauce shows in the ruffles, as far as they have come.
                back.save();
                back.globalCompositeOperation = "destination-over";
                back.fillStyle = SAUCE;
                back.fillRect(0, y - 12, ruffle.at(length)[0], 30);
                back.restore();
                ruffle.to(front, length);
              },
            };
          },
          from: start + 240,
          to: start + 900,
        });
      }
      return { paint: reel(cues) };
    },
    words: (page) => (
      <>
        <div className="wr-grow" style={{ ...at(13, page.top + 2), ...from(1700) }}>
          <Fit width={176} max={190} className="wr-wide">
            {doc.colours.figure}
          </Fit>
        </div>
        <p className="wr-say wr-rise" style={{ ...at(206, page.top + 8, 172), ...from(1900) }}>
          {doc.colours.what}
        </p>
        <p className="wr-small wr-rise" style={{ ...at(206, page.top + 66, 166), ...from(3000) }}>
          {doc.colours.line}
        </p>
        {plan(page).map(({ name, prints, hex, y, thick }, i) => (
          <div
            key={name}
            className={`wr-sheet wr-rise ${i ? "" : "wr-sheet-first"}`}
            style={{
              ...at(16, y + (i && i < layers.length - 1 ? 10 : 14), 358, thick - 8),
              color: light(hex) ? INK.black : INK.white,
              ...from(begins(i) + 500),
            }}
          >
            <span>{name}</span>
            <b>
              {prints}
              {!i && <span className="wr-unit"> prints</span>}
            </b>
          </div>
        ))}
      </>
    ),
  };
};

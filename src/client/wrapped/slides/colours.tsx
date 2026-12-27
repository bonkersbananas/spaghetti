import { INK } from "../art/palette.ts";
import { type Point, through } from "../art/path.ts";
import { reel } from "../art/stage.ts";
import { Strand } from "../art/strand.ts";
import { at, Fit, type Page, type SlideMaker } from "../slide.tsx";

const PASTA = "#ffdf9a";
const SAUCE = "#c4200f";

/** A run of something melted: wide where it leaves the edge, then thin, then a drop. */
const drip = (t: number) => 0.78 + 0.75 * Math.max(0, 1 - t * 7) ** 2 + 0.22 * t ** 3;
const light = (hex: string) => Number.parseInt(hex.slice(3, 5), 16) > 150;

/** A lasagne: a sheet for every colour, as thick as the prints it went into, and the favourite melted on top. */
export const colours: SlideMaker = (doc) => {
  const { layers } = doc.colours;
  const most = Math.max(...layers.map(({ prints }) => prints));
  const plan = ({ height, top }: Pick<Page, "height" | "top">) => {
    let y = top + 172;
    const room = height + 6 - y;
    const share = layers.map(({ prints }) => 0.42 + prints / most);
    const all = share.reduce((sum, part) => sum + part, 0);
    return layers.map((layer, i) => {
      const thick = (room * (share[i] as number)) / all;
      y += thick;
      return { ...layer, y: y - thick, thick };
    });
  };
  return {
    id: "colours",
    name: `${doc.colours.figure} ${doc.colours.what}`,
    seconds: 8,
    ground: INK.purple,
    ink: INK.white,
    art: ({ back, height, top }) => {
      const cues = [];
      const sheets = plan({ height, top });
      back.fillStyle = SAUCE;
      back.fillRect(0, (sheets[1]?.y ?? height) - 14, 390, height);
      for (let i = sheets.length - 1; i >= 0; i--) {
        const { hex, y, thick } = sheets[i] as (typeof sheets)[number];
        const from = (sheets.length - 1 - i) * 380;
        const color = hex === "#000000" ? "#1b1b1f" : hex;
        const strands = Math.max(2, Math.round(thick / 13));
        const h = (thick - 13) / strands;
        for (let s = strands - 1; s >= 0; s--) {
          const line = y + 8 + (s + 0.5) * h;
          const ends: Point[] = [
            [-20, line],
            [410, line],
          ];
          const wait = from + (strands - 1 - s) * 30;
          cues.push({
            ctx: back,
            print: new Strand(s % 2 ? ends : ends.reverse(), { width: h * 1.06, color, matte: true, cut: true }),
            from: wait,
            to: wait + 420,
          });
        }
        // The ruffled sheet of pasta it lies under; on the top layer, the melted favourite.
        const melted = i === 0;
        const wave: Point[] = [];
        for (let k = -1; k <= 11; k++) wave.push([k * 40 + (i % 2) * 20 - 20, y + 4 + (k % 2 ? 9 : -9)]);
        const next = sheets[i + 1];
        if (melted && next) {
          for (const [x, long, wide] of [
            [238, 0.44, 24],
            [265, 1, 30],
            [292, 0.3, 22],
            [4, 0.36, 28],
            [388, 0.56, 24],
          ] as const) {
            const end = next.y + 6 + next.thick * long;
            cues.push({
              ctx: back,
              print: new Strand(
                [
                  [x, y + thick - 7],
                  [x, end],
                ],
                { width: wide, color, shadow: 0.4, cut: "start", swell: drip },
              ),
              from: from + 700,
              to: from + 1500,
            });
          }
        }
        cues.push({
          ctx: back,
          print: new Strand(through(wave, 1.5), { width: 25, color: melted ? color : PASTA, shadow: 0.5, cut: true }),
          from: from + 240,
          to: from + 900,
        });
      }
      return reel(cues);
    },
    words: (page) => (
      <>
        <div style={at(12, page.top - 6)}>
          <Fit width={176} max={190} className="wr-wide">
            {doc.colours.figure}
          </Fit>
        </div>
        <p className="wr-say" style={at(206, page.top + 4, 172)}>
          {doc.colours.what}
        </p>
        <p className="wr-small" style={at(206, page.top + 62, 170)}>
          {doc.colours.line}
        </p>
        {plan(page).map(({ name, prints, hex, y, thick }) => (
          <div
            key={name}
            className="wr-sheet"
            style={{ ...at(16, y + 16, 358, thick - 8), color: light(hex) ? INK.black : INK.white }}
          >
            <span>{name}</span>
            <b>{prints}</b>
          </div>
        ))}
      </>
    ),
  };
};

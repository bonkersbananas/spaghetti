import { INK } from "../art/palette.ts";
import { trace } from "../art/path.ts";
import { reel } from "../art/stage.ts";
import { Bundle } from "../art/strand.ts";
import { at, Fit, type SlideMaker } from "../slide.tsx";

const RIBBON = [INK.yellow, INK.white, INK.pink, INK.red, INK.yellow];

/** The year in one ribbon: it comes in from the left, writes a figure, and runs on into the next. */
export const cover: SlideMaker = (doc) => ({
  id: "cover",
  name: "2026 Wrapped",
  seconds: 5,
  ground: INK.blue,
  ink: INK.white,
  art: ({ back, height, top, bottom }) => {
    const row = (height - bottom - 118 - 70 - (top - 2)) / 2 - 36;
    const two = (y: number) =>
      `M-70 ${y + 74}C-30 ${y - 6} 20 ${y} 68 ${y}C128 ${y} 158 ${y + row * 0.18} 158 ${y + row * 0.36}` +
      `C158 ${y + row * 0.62} 92 ${y + row * 0.68} 50 ${y + row * 0.84}C22 ${y + row * 0.95} 24 ${y + row} 58 ${y + row}`;
    const a = top + 22;
    const b = a + row + 70;
    const oh = `L270 ${a + row}C334 ${a + row} 352 ${a + row * 0.78} 352 ${a + row / 2}C352 ${a + row * 0.2} 332 ${a} 292 ${a}C250 ${a} 232 ${a + row * 0.2} 232 ${a + row / 2}C232 ${a + row * 0.8} 250 ${a + row} 300 ${a + row}L480 ${a + row}`;
    const six = `M470 ${b - 36}C400 ${b - 10} 300 ${b - 20} 258 ${b + row * 0.24}C238 ${b + row * 0.42} 232 ${b + row * 0.54} 232 ${b + row * 0.68}C232 ${b + row * 0.88} 254 ${b + row} 292 ${b + row}C330 ${b + row} 352 ${b + row * 0.88} 352 ${b + row * 0.68}C352 ${b + row * 0.48} 330 ${b + row * 0.38} 296 ${b + row * 0.38}C262 ${b + row * 0.38} 240 ${b + row * 0.52} 234 ${b + row * 0.66}`;
    const look = { width: 14.5, colors: RIBBON, shadow: 0.7, cut: true };
    return reel([
      { ctx: back, print: new Bundle(trace(two(a) + oh), look), from: 0, to: 1700 },
      { ctx: back, print: new Bundle(trace(`${two(b)}L480 ${b + row}`), look), from: 500, to: 1700 },
      { ctx: back, print: new Bundle(trace(six), { ...look, cut: false }), from: 1100, to: 2300 },
    ]);
  },
  words: (page) => (
    <>
      <div style={at(11, page.height - page.bottom - 106)}>
        <Fit width={368}>Wrapped</Fit>
      </div>
      <p className="wr-small" style={at(16, page.height - page.bottom - 24, 358)}>
        {doc.names.join(" & ")}. {doc.cover.dates}.
      </p>
    </>
  ),
});

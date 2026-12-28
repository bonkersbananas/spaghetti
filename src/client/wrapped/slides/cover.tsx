import { RIBBON } from "../art/figures.ts";
import { INK } from "../art/palette.ts";
import { trace } from "../art/path.ts";
import { reel } from "../art/stage.ts";
import { Bundle } from "../art/strand.ts";
import { at, Fit, from, type Page, type SlideMaker } from "../slide.tsx";

/** The two rows of the year, and where the ribbon leaves the page: the next slide's strand comes in there. */
export const coverRows = ({ height, top, bottom }: Pick<Page, "height" | "top" | "bottom">) => {
  const row = (height - bottom - 118 - 66 - (top + 14)) / 2 - 28;
  const first = top + 34;
  const second = first + row + 72;
  return { row, first, second, exit: second - 30 };
};

/** The year in one ribbon: it comes in from the left, writes a figure, turns off the page and runs on into the next. */
export const cover: SlideMaker = (doc) => ({
  id: "cover",
  name: "2026 Wrapped",
  seconds: 6,
  ground: INK.blue,
  ink: INK.white,
  art: ({ back, height, top, bottom }) => {
    const { row, first: a, second: b, exit } = coverRows({ height, top, bottom });
    // A 2 whose foot turns outside the page: nothing this wide turns that corner in sight.
    const two = (y: number) =>
      `M-90 ${y + 92}C-52 ${y + 10} 6 ${y} 62 ${y}C126 ${y} 158 ${y + row * 0.16} 158 ${y + row * 0.36}` +
      `C158 ${y + row * 0.6} 104 ${y + row * 0.66} 38 ${y + row * 0.8}C-10 ${y + row * 0.9} -58 ${y + row * 0.88} -84 ${y + row * 0.94}` +
      `L-84 ${y + row}`;
    const look = { width: 14.5, colors: RIBBON, shadow: 0.62, cut: true };
    const zero =
      `M-84 ${a + row}L286 ${a + row}C334 ${a + row} 352 ${a + row * 0.8} 352 ${a + row / 2}C352 ${a + row * 0.2} 334 ${a} 292 ${a}` +
      `C250 ${a} 232 ${a + row * 0.2} 232 ${a + row / 2}C232 ${a + row * 0.8} 250 ${a + row} 296 ${a + row}L490 ${a + row}`;
    // The 6 starts under its own stem, goes round its bowl, up the stem over that start and off the page.
    const six =
      `M238 ${b + row * 0.74}C238 ${b + row * 0.5} 262 ${b + row * 0.37} 294 ${b + row * 0.37}C332 ${b + row * 0.37} 352 ${b + row * 0.5} 352 ${b + row * 0.69}` +
      `C352 ${b + row * 0.88} 332 ${b + row} 292 ${b + row}C252 ${b + row} 232 ${b + row * 0.88} 232 ${b + row * 0.66}` +
      `C232 ${b + row * 0.34} 262 ${exit + 34} 324 ${exit + 6}C366 ${exit - 13} 420 ${exit - 8} 490 ${exit - 8}`;
    // The foot of the second 2 ends under the 6, and its shadow with it. The second row waits for the first to have passed over it: whatever crosses, the later lies on top.
    return {
      paint: reel([
        { ctx: back, print: () => new Bundle(trace(two(a)), look), from: 0, to: 900 },
        { ctx: back, print: () => new Bundle(trace(zero), look), from: 800, to: 2100 },
        { ctx: back, print: () => new Bundle(trace(two(b)), look), from: 1250, to: 2150 },
        {
          ctx: back,
          print: () => new Bundle(trace(`M-84 ${b + row}L300 ${b + row}`), { ...look, soft: -44 }),
          from: 2050,
          to: 2450,
        },
        { ctx: back, print: () => new Bundle(trace(six), look), from: 2250, to: 3500 },
      ]),
    };
  },
  words: (page) => (
    <>
      <div className="wr-grow" style={{ ...at(11, page.height - page.bottom - 104), ...from(1500) }}>
        <Fit width={368}>Wrapped</Fit>
      </div>
      <p className="wr-small wr-rise" style={{ ...at(16, page.height - page.bottom - 24, 358), ...from(2100) }}>
        {doc.names.join(" & ")}. {doc.cover.dates}.
      </p>
    </>
  ),
});

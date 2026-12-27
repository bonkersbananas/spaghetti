import { INK, SPOOLS } from "../art/palette.ts";
import { DIGITS, trace } from "../art/path.ts";
import { reel } from "../art/stage.ts";
import { Strand } from "../art/strand.ts";
import { at, Fit, type SlideMaker } from "../slide.tsx";

/** The number as a print: a layer for every day it took, the newest on top. */
export const hours: SlideMaker = (doc) => ({
  id: "hours",
  name: `${doc.hours.hours} hours of printing`,
  seconds: 7,
  ground: INK.black,
  ink: INK.white,
  art: ({ back, height, top }) => {
    const figures = [...String(doc.hours.hours)];
    const { layers } = doc.hours;
    const room = 372 / figures.length;
    const tall = Math.min(1.72, (height - top) * 0.0025);
    const face = top + 78;
    const step = (height - 128 - (face + 140 * tall)) / (layers - 1);
    const beat = 2600 / layers;
    return reel(
      Array.from({ length: layers }, (_, i) => {
        const last = i === layers - 1;
        const y = face + (layers - 1 - i) * step;
        return figures.map((figure, k) => ({
          ctx: back,
          print: new Strand(trace(DIGITS[figure] ?? "M0 0L0 1", 38 + k * room, y, (room - 54) / 100, tall), {
            width: 54,
            color: last ? INK.yellow : (SPOOLS[(i * 1 + 6) % SPOOLS.length] as string),
            shadow: i ? 0.34 : 0,
          }),
          from: i * beat,
          to: i * beat + beat * (last ? 5 : 2.6),
        }));
      }).flat(),
    );
  },
  words: (page) => (
    <>
      <p className="wr-say" style={at(20, page.top - 2, 350)}>
        {doc.hours.headline}
      </p>
      <div className="wr-plate" style={at(0, page.height - 158, 390, 158)}>
        <Fit width={354}>hours of printing</Fit>
        <p className="wr-small">{doc.hours.line}</p>
      </div>
    </>
  ),
});

import { write } from "../art/figures.ts";
import { INK, SPOOLS } from "../art/palette.ts";
import { figure, relax } from "../art/path.ts";
import { reel } from "../art/stage.ts";
import { at, Fit, from, type SlideMaker } from "../slide.tsx";

const WIDE = 52;
const BEAT = 190;
/** A number stays on the line of what it counts. */
const whole = (line: string) => line.replace(/(\d) /g, "$1\u00a0");

/** The number as a print: a layer for every day it took, the newest on top. */
export const hours: SlideMaker = (doc) => ({
  id: "hours",
  name: `${doc.hours.hours} hours of printing`,
  seconds: 8,
  cut: { lines: 5, upright: true },
  ground: INK.black,
  ink: INK.white,
  art: ({ back, height, top, bottom, say }) => {
    const figures = [...String(doc.hours.hours)];
    const { layers } = doc.hours;
    const headline = whole(doc.hours.headline);
    const room = 370 / figures.length;
    const face = top + 84;
    const plate = height - bottom - 150;
    const tall = Math.min(226, (plate - face) * 0.56);
    const step = (plate - face - tall - WIDE / 2) / (layers - 1);
    const cues = Array.from({ length: layers }, (_, i) => {
      const last = i === layers - 1;
      const look = {
        width: WIDE,
        color: last ? INK.yellow : (SPOOLS[(i + 6) % SPOOLS.length] as string),
        shadow: i ? 0.34 : 0,
      };
      const start = i * BEAT;
      return figures.flatMap((digit, k) =>
        write(
          back,
          figure(digit, 10 + WIDE / 2 + k * room, face + (layers - 1 - i) * step, room - WIDE - 6, tall).map((line) =>
            relax(line, WIDE / 2),
          ),
          look,
          start,
          // A layer is down before the next one starts, which would lie under the end of it here and there.
          start + BEAT * (last ? 5 : 0.96),
        ),
      );
    }).flat();
    const paint = reel(cues);
    let day = -1;
    return {
      paint: (ms) => {
        paint(ms);
        const now = Math.min(layers, Math.floor(ms / BEAT) + 1);
        if (now === day) return;
        day = now;
        say("days", day < layers ? `Day ${day}` : headline);
      },
    };
  },
  words: (page) => (
    <>
      <p className="wr-say" data-says="days" style={at(20, page.top - 2, 350)}>
        {whole(doc.hours.headline)}
      </p>
      <div className="wr-grow" style={{ ...at(17, page.height - page.bottom - 104), ...from(2600) }}>
        <Fit width={356}>hours of printing</Fit>
      </div>
      <p className="wr-small wr-rise" style={{ ...at(18, page.height - page.bottom - 48, 350), ...from(3400) }}>
        {doc.hours.line}
      </p>
    </>
  ),
});

import { blend } from "../art/color.ts";
import { INK } from "../art/palette.ts";
import { arc } from "../art/path.ts";
import { type Cue, reel } from "../art/stage.ts";
import { Strand } from "../art/strand.ts";
import { at, Fit, from, type SlideMaker } from "../slide.tsx";

const TONES = [INK.yellow, blend(INK.yellow, INK.white, 0.42), blend(INK.yellow, INK.orange, 0.5)];
const CORNER = 404;

/** The heap of the slide before, combed: one line for every print of the run, and not one out of place. */
export const streak: SlideMaker = (doc) => ({
  id: "streak",
  name: `${doc.streak.count} in a row`,
  seconds: 8,
  ground: INK.cream,
  ink: INK.black,
  art: ({ back, height, top, before, say }) => {
    const { count } = doc.streak;
    const wide = (height - top - 206) / count;
    const [cx, cy] = [CORNER, height + 14];
    const outer = count * wide;
    before?.(back);
    let ground = before ? 1100 : 0;
    const cues: Cue[] = Array.from({ length: count }, (_, i) => {
      const lane = count - 1 - i;
      const start = (before ? 500 : 100) + i * 27;
      return {
        ctx: back,
        print: () =>
          new Strand(arc(cx, cy, (lane + 0.5) * wide, -Math.PI / 2 + 0.05, -Math.PI - 0.12), {
            width: wide * 1.07,
            // Every tenth is red, for anyone who wants to count.
            color: lane % 10 === 9 ? INK.red : (TONES[lane % TONES.length] as string),
            cut: true,
          }),
        from: start,
        to: start + 460,
      };
    });
    const paint = reel(cues);
    let shown = -1;
    return {
      paint: (ms) => {
        // The new ground comes in from the far corner, up to where the first line will lie.
        const reach = outer - wide + (1100 - outer) * Math.max(0, 1 - ms / 620) ** 2;
        if (before && ground > outer - wide) {
          back.fillStyle = INK.cream;
          back.beginPath();
          back.rect(0, 0, 390, height);
          back.arc(cx, cy, reach, 0, Math.PI * 2, true);
          back.fill("evenodd");
          ground = reach;
        }
        paint(ms);
        const lines = Math.max(1, Math.min(count, Math.floor((ms - (before ? 700 : 300)) / 27)));
        if (lines === shown) return;
        shown = lines;
        say("run", String(lines));
      },
    };
  },
  words: (page) => (
    <>
      <div className="wr-run" style={at(9, page.top - 6)}>
        <Fit width={doc.streak.count > 99 ? 356 : 300} className="wr-wide">
          <span data-says="run">{doc.streak.count}</span>
        </Fit>
      </div>
      <p className="wr-say wr-say-large wr-rise" style={{ ...at(18, page.top + 142, 230), ...from(700) }}>
        {doc.streak.headline}
      </p>
      <p className="wr-small wr-rise" style={{ ...at(18, page.top + 218, 138), ...from(1500) }}>
        {doc.streak.line}
      </p>
    </>
  ),
});

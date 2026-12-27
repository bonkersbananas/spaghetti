import { INK, SPOOLS } from "../art/palette.ts";
import { arc } from "../art/path.ts";
import { reel } from "../art/stage.ts";
import { Strand } from "../art/strand.ts";
import { at, Fit, type SlideMaker } from "../slide.tsx";

/** One line for every print of the run, and not one out of place. */
export const streak: SlideMaker = (doc) => ({
  id: "streak",
  name: `${doc.streak.count} in a row`,
  seconds: 7,
  ground: INK.cream,
  ink: INK.black,
  art: ({ back, height, top }) => {
    const { count } = doc.streak;
    const wide = (height - top - 196) / count;
    return reel(
      Array.from({ length: count }, (_, i) => ({
        ctx: back,
        print: new Strand(arc(404, height + 14, (i + 0.5) * wide, -Math.PI / 2 + 0.06, -Math.PI - 0.12), {
          width: wide * 1.07,
          color: SPOOLS[Math.floor(i / 5.12) % SPOOLS.length] as string,
          cut: true,
        }),
        from: i * 22,
        to: i * 22 + 700,
      })),
    );
  },
  words: (page) => (
    <>
      <div style={at(9, page.top - 8)}>
        <Fit width={318} className="wr-wide">
          {doc.streak.count}
        </Fit>
      </div>
      <p className="wr-say" style={at(18, page.top + 182, 160)}>
        {doc.streak.headline}
      </p>
      <p
        className="wr-tag"
        style={{ ...at(16, page.height - page.bottom - 128, 268), background: INK.black, color: INK.white }}
      >
        {doc.streak.line} {doc.streak.second}
      </p>
    </>
  ),
});

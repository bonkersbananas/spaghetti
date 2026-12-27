import { INK } from "../art/palette.ts";
import { DIGITS, trace } from "../art/path.ts";
import { reel } from "../art/stage.ts";
import { Bundle, Strand } from "../art/strand.ts";
import { at, Fit, long, type Page, type SlideMaker } from "../slide.tsx";

const RIBBON = [INK.yellow, INK.white, INK.pink, INK.red, INK.yellow];

const plan = ({ height, top, bottom }: Page) => {
  const free = height - top - bottom;
  return {
    year: top - 6,
    tall: free * 0.155,
    figures: top + free * 0.285,
    five: top + free * (height < 760 ? 0.53 : 0.565),
    stripes: Math.min(top + free * 0.8, height - bottom - 146),
  };
};

/** Everything on one page, laid out to be kept as a screenshot. */
export const poster: SlideMaker = (doc) => ({
  id: "poster",
  name: "The year on one page",
  seconds: 20,
  ground: INK.blue,
  ink: INK.white,
  art: ({ back, height, top, bottom }) => {
    const { year, tall, stripes } = plan({ height, top, bottom });
    const colors = doc.colours.layers.map(({ hex }) => (hex === "#000000" ? "#1b1b1f" : hex));
    return reel([
      ...["2", "0", "2", "6"].map((figure, i) => ({
        ctx: back,
        print: new Bundle(trace(DIGITS[figure] as string, 32 + i * 90, year + 16, 0.56, tall / 140), {
          width: 6.4,
          colors: RIBBON,
          shadow: 0.5,
        }),
        from: i * 200,
        to: i * 200 + 900,
      })),
      ...colors.map((color, i) => ({
        ctx: back,
        print: new Strand(
          [
            [-20, stripes + i * 15],
            [410, stripes + i * 15],
          ],
          { width: 15.6, color, cut: true, shadow: i ? 0 : 0.4 },
        ),
        from: 900 + i * 90,
        to: 1600 + i * 90,
      })),
    ]);
  },
  words: (page) => {
    const { year, tall, figures, five, stripes } = plan(page);
    return (
      <>
        <div className="wr-title" style={at(16, year + tall + 42, 358)}>
          <Fit width={176}>Wrapped</Fit>
          <p className="wr-small">{doc.names.join(" & ")}</p>
        </div>
        <div className="wr-figures" data-short={page.height < 760 || undefined} style={at(16, figures, 358)}>
          {doc.poster.figures.map(({ figure, what }) => (
            <p key={what}>
              <b>{figure}</b>
              {what}
            </p>
          ))}
        </div>
        <ol className="wr-names" style={at(16, five, 358)}>
          {doc.top.map(({ title, prints }) => (
            <li key={title}>
              <span data-long={long(title)}>{title}</span>
              <span>{prints}</span>
            </li>
          ))}
        </ol>
        <div className="wr-foot" style={at(16, stripes + 78, 358)}>
          <div>
            <p className="wr-say">{doc.pasta.type}</p>
            <p className="wr-small">{doc.poster.next}</p>
          </div>
          <button type="button" className="wr-again">
            Again
          </button>
        </div>
      </>
    );
  },
});

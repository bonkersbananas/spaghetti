import { heads, type Portrait, RIBBON, ribbonFigure, write } from "../art/figures.ts";
import { INK } from "../art/palette.ts";
import { reel } from "../art/stage.ts";
import { at, Fit, from, type Page, type SlideMaker } from "../slide.tsx";
import { shared } from "./pasta.tsx";

const plan = ({ height, top, bottom }: Page) => {
  // The controls fade here, so the year may stand where they were.
  const year = top - 42;
  const tall = Math.min(164, (height - top) * 0.21);
  const roof = year + tall + 16;
  const low = height - bottom - 218;
  const portrait: Portrait = {
    left: 0,
    right: 390,
    top: roof,
    bottom: low,
    lips: roof + (low - roof) * 0.52,
    size: Math.min(0.68, (low - roof) / 370),
  };
  return { year, tall, portrait, words: low + 14 };
};

/** Everything on one page, laid out to be kept as a screenshot. */
export const poster: SlideMaker = (doc) => ({
  id: "poster",
  name: "The year on one page",
  seconds: 24,
  ground: INK.blue,
  ink: INK.white,
  art: ({ back, height, top, bottom }) => {
    const { year, tall, portrait } = plan({ height, top, bottom });
    return {
      paint: reel([
        ...heads(back, portrait, [INK.purple, INK.orange], 0),
        ...["2", "0", "2", "6"].flatMap((digit, i) =>
          write(
            back,
            ribbonFigure(digit, 6 + i * 95, year, 93, tall, 6.2),
            { width: 6.2, colors: RIBBON, shadow: 0.55 },
            100 + i * 260,
            900 + i * 260,
          ),
        ),
        ...shared(back, portrait, 1500),
      ]),
    };
  },
  words: (page) => {
    const { words } = plan(page);
    return (
      <>
        <div className="wr-grow" style={{ ...at(14, words), ...from(500) }}>
          <Fit width={360} max={92}>
            {doc.pasta.type}
          </Fit>
        </div>
        <div className="wr-figures wr-rise" style={{ ...at(16, words + 82, 358), ...from(900) }}>
          {doc.poster.figures.map(({ figure, what }) => (
            <p key={what}>
              <b>{figure}</b>
              {what}
            </p>
          ))}
        </div>
        <div className="wr-foot wr-rise" style={{ left: 16, bottom: page.bottom + 2, width: 358, ...from(1300) }}>
          <p className="wr-small">
            {doc.names.join(" & ")}
            <br />
            {doc.poster.winner}
          </p>
          <p className="wr-small">{doc.poster.next}</p>
        </div>
      </>
    );
  },
});

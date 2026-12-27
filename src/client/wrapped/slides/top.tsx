import { RIBBON, ribbonFigure, write } from "../art/figures.ts";
import { INK } from "../art/palette.ts";
import { reel } from "../art/stage.ts";
import { at, from, type Page, Picture, type SlideMaker } from "../slide.tsx";

/** How long each place has the page to itself; the winner keeps it. */
const EACH = 1750;
const GROUNDS = [INK.orange, INK.yellow, INK.teal, INK.pink, INK.neon];

const plan = ({ height, top, bottom }: Pick<Page, "height" | "top" | "bottom">) => {
  const head = top + 42;
  const row = 104;
  /** The other four stand along the foot of the page, down past the home bar. */
  const four = height - bottom - row;
  const names = four - 122;
  return { head, names, four, figure: Math.min(330, names - head - 26) };
};

/** The five they came back to most, counted down, each with the page to itself; the winner stays, with the others. */
export const top: SlideMaker = (doc) => {
  const begins = (place: number) => (doc.top.length - place) * EACH;
  const settled = begins(1) + 1900;
  return {
    id: "top",
    name: "Your most printed",
    seconds: 14,
    cut: { lines: 3 },
    ground: GROUNDS[doc.top.length - 1] ?? INK.orange,
    turns: doc.top.map((_, i) => ({ at: begins(i + 1), ground: GROUNDS[i] ?? INK.orange })).toReversed(),
    ink: INK.black,
    photos: doc.top.flatMap(({ photo }) => [
      { photo, size: "large" as const },
      { photo, size: "thumb" as const },
    ]),
    art: ({ front, height, top: edge, bottom }) => {
      const { head, figure } = plan({ height, top: edge, bottom });
      const cues = doc.top.flatMap((_, i) => {
        const place = doc.top.length - i;
        const lines = ribbonFigure(String(place), 14, head + 14, 212, figure, 11.6);
        const start = begins(place);
        const wipe = {
          ctx: front,
          print: () => ({ length: 1, to: () => front.clearRect(0, 0, 390, height) }),
          from: start,
          to: start,
        };
        return [
          wipe,
          ...write(
            front,
            lines,
            { width: 11.6, colors: RIBBON, shadow: 0.7 },
            start,
            start + (place === 1 ? 1200 : 1000),
          ),
        ];
      });
      return { paint: reel(cues) };
    },
    words: (page) => {
      const { head, names, four } = plan(page);
      return (
        <>
          {doc.top.toReversed().map(({ title, prints, photo }, i) => {
            const place = doc.top.length - i;
            return (
              <div key={place} className="wr-scene" style={{ background: GROUNDS[place - 1], ...from(begins(place)) }}>
                <Picture photo={photo} className="wr-edge" style={at(0, head, 390, names - head)} />
                <p className="wr-name" style={at(18, names + 14, 354)}>
                  {title}
                </p>
                <p className="wr-say wr-times" style={at(18, names + 84, 354)}>
                  {prints} times
                </p>
              </div>
            );
          })}
          <p className="wr-say wr-say-large" style={at(18, page.top - 2)}>
            Your most printed
          </p>
          {doc.top.slice(1).map(({ photo }, i) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: its place is what it is, and two may share a title.
              key={i}
              className="wr-other wr-pop"
              style={{ ...at(i * 97.5, four, 98, page.height - four), ...from(settled + i * 120) }}
            >
              <Picture photo={photo} size="thumb" className="wr-edge" style={{ height: "100%" }} />
              <b>{i + 2}</b>
            </div>
          ))}
        </>
      );
    },
  };
};

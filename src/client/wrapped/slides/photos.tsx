import { ONE, OTHER } from "../art/figures.ts";
import { INK } from "../art/palette.ts";
import { type Point, rounded } from "../art/path.ts";
import { dice, ease, reel } from "../art/stage.ts";
import { Bundle } from "../art/strand.ts";
import { at, Fit, from, type Page, Picture, type SlideMaker } from "../slide.tsx";

const EACH = 290;
const EDGE = 26;
const UNDER = 20;

const plan = ({ height, top, bottom }: Pick<Page, "height" | "top" | "bottom">) => ({
  roof: top - 4,
  floor: height - bottom - 154,
});

/** What they made, dealt onto the table one by one inside the two strands of the slide before; the first lands last. */
export const photos: SlideMaker = (doc) => ({
  id: "photos",
  name: `${doc.photos.figure} ${doc.photos.what}`,
  seconds: 10,
  cut: { lines: 8, up: true },
  ground: INK.black,
  ink: INK.white,
  photos: doc.photos.shots.map((photo, i) => ({ photo, size: i ? ("thumb" as const) : ("large" as const) })),
  art: ({ front, height, top, bottom }) => {
    const { roof, floor } = plan({ height, top, bottom });
    const [l, t, r, b] = [EDGE - 11, roof + 11, 390 - EDGE + 11, floor - 11];
    const line: Point[] = rounded(
      [
        [-40, b - 90],
        [l, b - 90],
        [l, t],
        [r, t],
        [r, b],
        [l + 30, b],
        [-40, b],
      ],
      34,
    );
    return {
      paint: reel([
        {
          ctx: front,
          print: () => new Bundle(line, { width: 11, colors: [ONE, OTHER], shadow: 0.8, cut: true }),
          from: 0,
          to: 2400,
          ease: ease.out,
        },
      ]),
    };
  },
  words: (page) => {
    const { roof, floor } = plan(page);
    const roll = dice(19);
    // To under the edge of the strands around it.
    const [w, h] = [390 - EDGE * 2 + 4, floor - roof - UNDER * 2];
    const [hero, ...rest] = doc.photos.shots;
    // Rows of three; where they don't come out even, those in the middle have two, and the first lies between those.
    const rows = Math.max(1, Math.ceil(rest.length / 3));
    const short = rows * 3 - rest.length;
    const twos = Math.floor((rows - short) / 2);
    const inRow = Array.from({ length: rows }, (_, row) => (row >= twos && row < twos + short ? 2 : 3));
    const places = inRow.flatMap((across, row) => Array.from({ length: across }, (_, col) => ({ row, col, across })));
    const wide = Math.max(w / 3, h / rows) * 1.16;
    return (
      <>
        <div className="wr-table" style={at(EDGE - 2, roof + UNDER, w, h)}>
          {rest.map((shot, i) => {
            const { row, col, across } = places[i] ?? { row: rows - 1, col: 0, across: 1 };
            const x = ((col + 0.5) * w) / across + (roll() - 0.5) * 16;
            const y = ((row + 0.5) * h) / rows + (roll() - 0.5) * 14;
            return (
              <Picture
                // biome-ignore lint/suspicious/noArrayIndexKey: one photo may lie there twice, and none ever moves.
                key={`${i} ${shot.id}`}
                photo={shot}
                size="thumb"
                className="wr-deal"
                style={{
                  ...at(x - wide / 2, y - wide / 2, wide, wide),
                  rotate: `${((roll() - 0.5) * 17).toFixed(1)}deg`,
                  ...from(250 + i * EACH),
                }}
              />
            );
          })}
          {hero && (
            <Picture
              photo={hero}
              className="wr-deal"
              style={{ ...at(w / 2 - 108, h / 2 - 108, 216, 216), rotate: "-4deg", ...from(450 + rest.length * EACH) }}
            />
          )}
        </div>
        <div className="wr-grow" style={{ ...at(16, floor + 16), ...from(500) }}>
          <Fit width={176} className="wr-wide">
            {doc.photos.figure}
          </Fit>
        </div>
        <p className="wr-say wr-rise" style={{ ...at(210, floor + 20, 168), ...from(800) }}>
          {doc.photos.what}
        </p>
        <p className="wr-small wr-rise" style={{ ...at(18, floor + 98, 350), ...from(2600) }}>
          {doc.photos.line}
        </p>
      </>
    );
  },
});

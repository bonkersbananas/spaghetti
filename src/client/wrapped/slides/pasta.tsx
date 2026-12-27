import { heads, knot, mouths, ONE, OTHER, type Portrait } from "../art/figures.ts";
import { INK } from "../art/palette.ts";
import { rounded } from "../art/path.ts";
import { reel } from "../art/stage.ts";
import { Bundle, Strand } from "../art/strand.ts";
import { at, Fit, from, type Page, type SlideMaker } from "../slide.tsx";

/** Where the portrait hangs; the poster takes it down from there. */
export const portraitOf = ({ height, top, bottom }: Pick<Page, "height" | "top" | "bottom">): Portrait => {
  const low = height - bottom - 226;
  return {
    left: 30,
    right: 360,
    top: top + 42,
    bottom: low,
    frame: 13,
    lips: top + 42 + (low - top - 42) * 0.52,
    size: Math.min(0.58, (low - top - 42) / 540),
  };
};

/** The knot two mouths have between them. */
export const shared = (ctx: CanvasRenderingContext2D, place: Portrait, start: number) => {
  const [a, b] = mouths(place);
  const { size } = place;
  const width = 19 * size;
  // It hangs from one mouth to the other, and is tied where it hangs lowest: under the chins, where there is room.
  const tied = knot(
    (a[0] + b[0]) / 2,
    place.lips + 118 * size,
    size * 0.78,
    [a, [a[0] + 9 * size, a[1] + 34 * size], [a[0] - 12 * size, a[1] + 84 * size]],
    [b, [b[0] - 9 * size, b[1] + 34 * size], [b[0] + 12 * size, b[1] + 84 * size]],
  );
  return [
    { ctx, print: () => new Strand(tied.other, { width, color: OTHER, shadow: 0.5 }), from: start, to: start + 700 },
    { ctx, print: () => new Strand(tied.one, { width, color: ONE, shadow: 0.5 }), from: start + 300, to: start + 1000 },
    {
      ctx,
      print: () => new Strand(tied.over, { width, color: OTHER, cut: true as const }),
      from: start + 1000,
      to: start + 1000,
    },
  ];
};

/** The portrait: two of a kind, sharing one strand. */
export const pasta: SlideMaker = (doc) => ({
  id: "pasta",
  name: `Your pasta type: ${doc.pasta.type}`,
  seconds: 10,
  cut: { lines: 2, upright: true },
  ground: INK.neon,
  ink: INK.black,
  art: ({ back, height, top, bottom }) => {
    const place = portraitOf({ height, top, bottom });
    const { left, right, top: roof, bottom: floor } = place;
    const frame = rounded(
      [
        [195, roof],
        [right, roof],
        [right, floor],
        [left, floor],
        [left, roof],
        [195, roof],
      ],
      30,
    );
    return {
      paint: reel([
        ...heads(back, place, [INK.purple, INK.orange], 150),
        {
          ctx: back,
          print: () =>
            new Bundle(frame, {
              width: 9.5,
              colors: [INK.yellow, INK.white, INK.yellow],
              shadow: 0.5,
              cut: true,
            }),
          from: 0,
          to: 1700,
        },
        ...shared(back, place, 1700),
      ]),
    };
  },
  words: (page) => {
    const { bottom } = portraitOf(page);
    return (
      <>
        <p className="wr-say wr-centre wr-rise" style={{ ...at(20, page.top - 2, 350), ...from(100) }}>
          Your pasta type
        </p>
        <div className="wr-grow" style={{ ...at(15, bottom + 28), ...from(2700) }}>
          <Fit width={360}>{doc.pasta.type}</Fit>
        </div>
        <div className="wr-lines" style={at(18, bottom + 112, 354)}>
          {doc.pasta.lines.map((line, i) => (
            <p key={line} className="wr-small wr-rise" style={from(3200 + i * 900)}>
              {line}
            </p>
          ))}
        </div>
      </>
    );
  },
});

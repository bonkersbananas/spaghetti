import { INK } from "../art/palette.ts";
import { type Point, through } from "../art/path.ts";
import { reel } from "../art/stage.ts";
import { Bundle } from "../art/strand.ts";
import { at, Fit, Picture, type SlideMaker } from "../slide.tsx";

/** The best of what they made, on a wall that leans, with a ribbon through it. */
export const photos: SlideMaker = (doc) => ({
  id: "photos",
  name: `${doc.photos.figure} photos`,
  seconds: 9,
  ground: INK.black,
  ink: INK.white,
  art: ({ front, height, top }) => {
    const from = top + 236;
    const y = (share: number) => from + (height - from) * share;
    const line: Point[] = [
      [-60, y(0.16)],
      [90, y(0.02)],
      [280, y(0.16)],
      [336, y(0.38)],
      [210, y(0.54)],
      [90, y(0.68)],
      [140, y(0.9)],
      [450, y(0.88)],
    ];
    return reel([
      {
        ctx: front,
        print: new Bundle(through(line), {
          width: 12,
          colors: [INK.red, INK.yellow, INK.white, INK.teal],
          shadow: 0.7,
          cut: true,
        }),
        from: 300,
        to: 2300,
      },
    ]);
  },
  words: (page) => (
    <>
      <div className="w-wall" style={at(-46, -58, 490)}>
        {doc.photos.ids.slice(0, 24).map((id, i) => (
          <Picture key={id} id={id} size={i < 9 ? "large" : "thumb"} className={i === 3 ? "w-after" : ""} />
        ))}
        <div className="w-slab" style={{ height: page.top + 92 }}>
          <Fit width={326} className="w-wide">
            {doc.photos.figure}
          </Fit>
          <p className="w-say">{doc.photos.line}</p>
        </div>
      </div>
    </>
  ),
});

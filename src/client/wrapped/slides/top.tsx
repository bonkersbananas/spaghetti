import { INK } from "../art/palette.ts";
import { reel } from "../art/stage.ts";
import { Bundle } from "../art/strand.ts";
import { at, Fit, long, Picture, type SlideMaker } from "../slide.tsx";

/** The five they came back to most, counted down; the winner stays. */
export const top: SlideMaker = (doc) => ({
  id: "top",
  name: "The top five",
  seconds: 13,
  ground: INK.orange,
  ink: INK.black,
  art: ({ front, height, top: edge }) => {
    const tall = height * 0.6 - edge;
    const look = { width: 16, colors: [INK.magenta, INK.white, INK.yellow, INK.white, INK.magenta], shadow: 0.55 };
    return reel([
      {
        ctx: front,
        print: new Bundle(
          [
            [-60, edge + 176],
            [84, edge + 22],
          ],
          look,
        ),
        from: 0,
        to: 420,
      },
      {
        ctx: front,
        print: new Bundle(
          [
            [78, edge - 8],
            [78, edge + tall],
          ],
          look,
        ),
        from: 380,
        to: 1300,
      },
    ]);
  },
  words: (page) => {
    const [first, ...rest] = doc.top;
    if (!first) return null;
    const under = page.height * 0.6;
    return (
      <>
        <Picture id={first.photo} className="wr-square" style={at(104, 0, 286, under - 14)} />
        <div style={at(16, under + 14)}>
          <Fit width={358} max={64}>
            {first.title}
          </Fit>
        </div>
        <p className="wr-say" style={at(17, under + 56, 350)}>
          {first.prints} prints{first.line && `, ${first.line}`}
        </p>
        <ol className="wr-rest" style={at(16, page.height - page.bottom - 27 * rest.length - 4, 358)}>
          {rest.map(({ title, prints }, i) => (
            <li key={title}>
              <span>{i + 2}</span>
              <span data-long={long(title)}>{title}</span>
              <span>{prints}</span>
            </li>
          ))}
        </ol>
      </>
    );
  },
});

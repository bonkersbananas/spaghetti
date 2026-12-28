import { heads, type Portrait, RIBBON, ribbonFigure, write } from "../art/figures.ts";
import { INK } from "../art/palette.ts";
import { ease, type Play, reel } from "../art/stage.ts";
import { at, Fit, from, type Page, type SlideMaker } from "../slide.tsx";
import { portraitOf, shared } from "./pasta.tsx";

/** How long the portrait takes to come down off its wall (ms). */
const GROWS = 820;

const plan = ({ height, top, bottom }: Page) => {
  // The controls fade here, so the year may stand where they were.
  const year = top - 42;
  const tall = Math.min(164, (height - top) * 0.21);
  const roof = year + tall + 16;
  const low = height - bottom - 240;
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
  carries: true,
  // Between the year and the two heads; on a short page over the tops of them.
  room: (page) => {
    const { top, lips, size } = plan(page).portrait;
    return top + Math.max(28, (lips - 275 * size - top) / 2);
  },
  art: ({ back, height, top, bottom, before }) => {
    const { year, tall, portrait } = plan({ height, top, bottom });
    const grounds: [string, string] = [INK.purple, INK.orange];
    const printed = (from: number) =>
      ["2", "0", "2", "6"].flatMap((digit, i) =>
        write(
          back,
          ribbonFigure(digit, 6 + i * 95, year, 93, tall, 6.2),
          { width: 6.2, colors: RIBBON, shadow: 0.55 },
          from + i * 220,
          from + 800 + i * 220,
        ),
      );
    const sheet = () => {
      const canvas = document.createElement("canvas");
      canvas.width = back.canvas.width;
      canvas.height = back.canvas.height;
      const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
      ctx.setTransform(back.getTransform());
      return { canvas, ctx };
    };
    /** The same heads as on the slide before, at the size they will have here: drawn in good time, as that one plays. */
    let now: (ReturnType<typeof sheet> & { draw: Play["paint"]; ms: number }) | undefined;
    const ahead = (ms: number) => {
      if (!now) {
        const made = sheet();
        const draw = reel([...heads(made.ctx, portrait, grounds, 0), ...shared(made.ctx, portrait, 1700)]);
        now = { ...made, draw, ms: 0 };
      }
      now.ms = ms;
      now.draw(ms);
    };
    let paint: Play["paint"] | undefined;
    const start = (): Play["paint"] => {
      const picture = before();
      if (!picture)
        return reel([...heads(back, portrait, grounds, 0), ...printed(100), ...shared(back, portrait, 1700)]);
      // Straight from the portrait: it comes down off its wall, grows to the poster's width and turns into the one here.
      const hung = portraitOf({ height, top, bottom });
      const was = sheet();
      picture(was.ctx);
      const done = now?.ms ?? 0;
      const year = reel(printed(GROWS));
      const between = (a: number, b: number, t: number) => a + (b - a) * t;
      let grown = false;
      return (ms) => {
        if (!grown) {
          grown = ms >= GROWS;
          const t = ease.inOut(Math.min(1, ms / GROWS));
          // Whoever tapped on in a hurry sees the rest of it drawn now.
          ahead(done + ms * 4.6);
          if (!now) return;
          const scale = between(1, portrait.size / hung.size, t);
          const lips = between(hung.lips, portrait.lips, t);
          const [left, roof, right, floor] = [
            between(hung.left - 14, portrait.left, t),
            between(hung.top - 14, portrait.top, t),
            between(hung.right + 14, portrait.right, t),
            between(hung.bottom + 14, portrait.bottom, t),
          ];
          back.clearRect(0, 0, 390, height);
          back.save();
          back.beginPath();
          back.roundRect(left, roof, right - left, floor - roof, 44 * (1 - t));
          back.clip();
          // Both at the size and the place they have come to, so that the one turns into the other unseen.
          // In the end only the one here, or the other's edge shows along its own.
          for (const [{ canvas }, at, size, alpha] of [
            [was, hung.lips, 1, grown ? 0 : 1],
            [now, portrait.lips, portrait.size / hung.size, t * 3 - 2],
          ] as const) {
            back.save();
            back.globalAlpha = Math.max(0, alpha);
            back.translate(195, lips);
            back.scale(scale / size, scale / size);
            back.translate(-195, -at);
            back.drawImage(canvas, 0, 0, 390, height);
            back.restore();
          }
          back.restore();
          if (grown) for (const { canvas } of [was, now]) canvas.width = 0;
        }
        year(ms);
      };
    };
    return {
      ahead,
      paint: (ms) => {
        paint ??= start();
        paint(ms);
      },
    };
  },
  words: (page) => {
    const { words } = plan(page);
    return (
      <>
        <div className="wr-grow" style={{ ...at(14, words), ...from(700) }}>
          <Fit width={360} max={92}>
            {doc.pasta.type}
          </Fit>
        </div>
        <div className="wr-figures wr-rise" style={{ ...at(16, words + 82, 358), ...from(1100) }}>
          {doc.poster.figures.map(({ figure, what }) => (
            <p key={what}>
              <b>{figure}</b>
              {what}
            </p>
          ))}
        </div>
        <div className="wr-foot wr-rise" style={{ left: 16, bottom: page.bottom + 2, width: 358, ...from(1500) }}>
          <p className="wr-say">{doc.names.join(" & ")}</p>
          <p className="wr-small">{doc.poster.winner}</p>
          <p className="wr-small">{doc.poster.next}</p>
        </div>
      </>
    );
  },
});

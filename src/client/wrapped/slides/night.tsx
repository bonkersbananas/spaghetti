import { blend } from "../art/color.ts";
import { INK } from "../art/palette.ts";
import { reel } from "../art/stage.ts";
import { Strand } from "../art/strand.ts";
import { at, Fit, from, type Page, type SlideMaker } from "../slide.tsx";

const WIDE = 390 / 24;
/** Where the busiest hour's strand stands; the next slide's base is wound from it. */
export const peakX = (byHour: number[]) => (byHour.indexOf(Math.max(...byHour)) + 0.5) * WIDE;

/** Twenty-four strands, one an hour, as tall as the prints that started in it: a skyline at night. */
export const night: SlideMaker = (doc) => {
  const { byHour, lone } = doc.night;
  const most = Math.max(...byHour);
  const floor = ({ height, bottom }: Pick<Page, "height" | "bottom">) => height - bottom - 28;
  const top = (hour: number, page: Pick<Page, "height" | "bottom" | "top">) => {
    const low = floor(page) - 40;
    return low - ((byHour[hour] ?? 0) / most) * (low - page.top - 212);
  };
  return {
    id: "night",
    name: "The busiest hour",
    seconds: 8,
    ground: INK.navy,
    ink: INK.white,
    art: ({ back, height, top: edge, bottom }) => ({
      paint: reel(
        byHour.map((prints, hour) => {
          const x = (hour + 0.5) * WIDE;
          const page = { height, top: edge, bottom };
          const peak = prints === most;
          const color =
            hour === lone.hour ? INK.pink : peak ? INK.yellow : blend(INK.blue, INK.white, prints / most / 3);
          const start = peak ? 1500 : hour * 45;
          return {
            ctx: back,
            print: () =>
              new Strand(
                [
                  [x, floor(page)],
                  [x, top(hour, page)],
                ],
                { width: WIDE * 0.96, color, shadow: 0.3, cut: "start" },
              ),
            from: start,
            to: start + (peak ? 1100 : 800),
          };
        }),
      ),
    }),
    words: (page) => {
      const x = (lone.hour + 0.5) * WIDE;
      const y = top(lone.hour, page);
      const near = Math.min(...byHour.slice(0, 8).map((_, hour) => top(hour, page)));
      return (
        <>
          <div className="wr-grow" style={{ ...at(14, page.top + 2), ...from(1300) }}>
            <Fit width={362} className="wr-tall wr-yellow">
              {doc.night.headline}
            </Fit>
          </div>
          <p className="wr-say wr-rise" style={{ ...at(20, page.top + 154, 262), ...from(2000) }}>
            {doc.night.line}
          </p>
          <svg
            className="wr-pop"
            viewBox="0 0 40 40"
            style={{ ...at(x - 20, y - 26, 40, 40), ...from(1000) }}
            aria-hidden="true"
          >
            <path
              d="M10 22L11 6L20 15L29 6L30 22Z"
              fill={INK.pink}
              stroke={INK.pink}
              strokeWidth="3"
              strokeLinejoin="round"
            />
            <circle cx="16.4" cy="22" r="1.7" fill={INK.black} />
            <circle cx="23.6" cy="22" r="1.7" fill={INK.black} />
          </svg>
          <p className="wr-small wr-rise" style={{ ...at(12, near - 88, 138), ...from(2800) }}>
            {lone.line}
          </p>
          {[0, 6, 12, 18].map((hour) => (
            <span key={hour} className="wr-hour" style={at(hour * WIDE + 2, floor(page) + 6)}>
              {String(hour).padStart(2, "0")}
            </span>
          ))}
        </>
      );
    },
  };
};

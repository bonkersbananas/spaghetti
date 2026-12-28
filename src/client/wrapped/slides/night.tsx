import { blend } from "../art/color.ts";
import { INK } from "../art/palette.ts";
import { reel } from "../art/stage.ts";
import { Strand } from "../art/strand.ts";
import { at, Fit, from, type Page, type SlideMaker } from "../slide.tsx";
import { HOUR, hourLabels } from "./hour-labels.ts";

/** Twenty-four strands, one an hour, as tall as the prints that started in it: a skyline at night. */
export const night: SlideMaker = (doc) => {
  const { byHour, lone } = doc.night;
  const most = Math.max(...byHour);
  const busiest = byHour.indexOf(most);
  const floor = ({ height, bottom }: Pick<Page, "height" | "bottom">) => height - bottom - 28;
  const top = (hour: number, page: Pick<Page, "height" | "bottom" | "top">) => {
    const low = floor(page) - 40;
    const prints = byHour[hour] ?? 0;
    // An hour without a print is no more than the round top of a strand.
    return prints ? low - (prints / most) * (low - page.top - 212) : floor(page) - 6;
  };
  return {
    id: "night",
    name: "The busiest hour",
    seconds: 8,
    cut: { lines: 12, upright: true, way: "one" },
    ground: INK.navy,
    ink: INK.white,
    art: ({ back, height, top: edge, bottom }) => ({
      paint: reel(
        byHour.map((prints, hour) => {
          const x = (hour + 0.5) * HOUR;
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
                { width: HOUR * 0.96, color, shadow: 0.3, cut: "start" },
              ),
            from: start,
            to: start + (peak ? 1100 : 800),
          };
        }),
      ),
    }),
    words: (page) => {
      const x = (lone.hour + 0.5) * HOUR;
      const y = top(lone.hour, page);
      const near = Math.min(...byHour.slice(0, 8).map((_, hour) => top(hour, page)));
      return (
        <>
          <div className="wr-grow" style={{ ...at(14, page.top + 2), ...from(1300) }}>
            <Fit width={362} className="wr-tall wr-yellow">
              {doc.night.headline}
            </Fit>
          </div>
          <p className="wr-say wr-rise" style={{ ...at(18, page.top + 154, 262), ...from(2000) }}>
            {doc.night.line}
          </p>
          {/* It sleeps through the evening's prints, until it is mentioned. */}
          <svg
            className="wr-cat wr-pop"
            viewBox="0 0 60 60"
            style={{ ...at(x - 30, y - 40, 60, 60), ...from(900) }}
            aria-hidden="true"
          >
            <path
              d="M12 33C10 24 10 14 12 8C13 5 15 5 17 7L25 15C28 14 32 14 35 15L43 7C45 5 47 5 48 8C50 14 50 24 48 33C46 46 40 51 30 51C20 51 14 46 12 33Z"
              fill={INK.pink}
            />
            <path d="M15 12L17 21L22 17Z M45 12L43 21L38 17Z" fill={INK.magenta} />
            <g className="wr-asleep" fill="none" stroke={INK.black} strokeWidth="2.4" strokeLinecap="round">
              <path d="M18 31C20 34 24 34 26 31M34 31C36 34 40 34 42 31" />
            </g>
            <g className="wr-awake" style={from(2800)}>
              <circle cx="22" cy="30" r="5.6" fill={INK.white} />
              <circle cx="38" cy="30" r="5.6" fill={INK.white} />
              <circle cx="24.6" cy="29" r="2.9" fill={INK.black} />
              <circle cx="40.6" cy="29" r="2.9" fill={INK.black} />
            </g>
            <path d="M28 39L32 39L30 41.4Z" fill={INK.black} />
          </svg>
          <p className="wr-small wr-rise" style={{ ...at(18, near - 104, 132), ...from(2700) }}>
            {lone.line}
          </p>
          {hourLabels(busiest).map(({ hour, left }) => (
            <span
              key={hour}
              className={`wr-hour ${hour === busiest ? "wr-yellow" : ""}`}
              style={at(left, floor(page) + 6)}
            >
              {String(hour).padStart(2, "0")}
            </span>
          ))}
        </>
      );
    },
  };
};

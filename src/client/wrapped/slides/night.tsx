import { blend } from "../art/color.ts";
import { INK } from "../art/palette.ts";
import { reel } from "../art/stage.ts";
import { Strand } from "../art/strand.ts";
import { at, Fit, type SlideMaker } from "../slide.tsx";

/** Twenty-four strands, one an hour, as tall as the prints that started in it: a skyline at night. */
export const night: SlideMaker = (doc) => {
  const { byHour, lone } = doc.night;
  const most = Math.max(...byHour);
  const wide = 390 / 24;
  const top = (hour: number, height: number) => height - 96 - ((byHour[hour] ?? 0) / most) * (height * 0.56 - 96);
  return {
    id: "night",
    name: "The busiest hour",
    seconds: 7,
    ground: INK.navy,
    ink: INK.white,
    art: ({ back, height }) =>
      reel(
        byHour.map((prints, hour) => {
          const peak = prints === most;
          const x = (hour + 0.5) * wide;
          const color =
            hour === lone.hour
              ? INK.pink
              : peak
                ? INK.yellow
                : blend(INK.purple, INK.magenta, Math.max(0, (hour - 6) / 17));
          return {
            ctx: back,
            print: new Strand(
              [
                [x, height + 30],
                [x, top(hour, height)],
              ],
              { width: wide * 1.02, color, shadow: 0.3 },
            ),
            from: hour * 50,
            to: hour * 50 + 900,
          };
        }),
      ),
    words: (page) => {
      const x = (lone.hour + 0.5) * wide;
      const y = top(lone.hour, page.height);
      return (
        <>
          <div style={at(14, page.top + 2)}>
            <Fit width={362} className="wr-tall wr-yellow">
              {doc.night.headline}
            </Fit>
          </div>
          <p className="wr-say" style={at(20, page.top + 158, 296)}>
            {doc.night.line}
          </p>
          <svg className="wr-ears" viewBox="0 0 40 40" style={at(x - 20, y - 27, 40, 40)} aria-hidden="true">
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
          <p
            className="wr-small"
            style={at(12, Math.min(...[0, 1, 2, 3, 4, 5, 6].map((hour) => top(hour, page.height))) - 84, 122)}
          >
            {lone.line}
          </p>
        </>
      );
    },
  };
};

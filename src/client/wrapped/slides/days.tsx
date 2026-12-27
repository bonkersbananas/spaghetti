import { INK, SPOOLS } from "../art/palette.ts";
import { arc } from "../art/path.ts";
import { reel } from "../art/stage.ts";
import { Strand } from "../art/strand.ts";
import { at, Fit, type Page, type SlideMaker } from "../slide.tsx";

const HUB = 5.5;

/** A dial with a slot for every day, wound with one ring for every print that started on it. */
export const days: SlideMaker = (doc) => {
  const { prints, marks } = doc.days;
  const slot = (Math.PI * 2) / (prints.length + 1);
  const middle = marks.length ? marks.reduce((sum, { day }) => sum + day, 0) / marks.length : 0;
  const turn = (day: number) => -Math.PI / 2 + (day - middle) * slot;
  const most = Math.max(...prints);
  /** The dial fills the room under the words, up to rings that run off both sides. */
  const dial = ({ height, top }: Pick<Page, "height" | "top">) => {
    const y = height * 0.725;
    const high = Math.max(...marks.map(({ day }) => Math.sin(-turn(day)) * (HUB + (prints[day] ?? 0) + 1.4)), 1);
    return { y, ring: Math.min(16.4, (y - top - 206) / high) };
  };
  return {
    id: "days",
    name: `${doc.days.total} prints`,
    seconds: 8,
    ground: INK.yellow,
    ink: INK.black,
    art: ({ back, height, top }) => {
      const { y: cy, ring: RING } = dial({ height, top });
      const cues = [];
      for (let ring = most; ring >= 1; ring--) {
        const r = (HUB + ring - 0.5) * RING;
        for (let day = 0; day < prints.length; day++) {
          if ((prints[day] ?? 0) < ring) continue;
          let end = day;
          while ((prints[end + 1] ?? 0) >= ring) end++;
          const color = SPOOLS[(ring + 1) % SPOOLS.length] as string;
          const pad = (slot * r - RING) / 2 / r;
          cues.push({
            ctx: back,
            print: new Strand(
              arc(195, cy, r, turn(day) - Math.max(0, pad) - 0.004, turn(end) + Math.max(0, pad) + 0.004),
              {
                width: RING * 1.02,
                color: color === INK.yellow ? INK.white : color,
                shadow: 0.35,
              },
            ),
            from: day * 45,
            to: day * 45 + (end - day + 1) * 45 + 300,
          });
          day = end;
        }
      }
      back.fillStyle = INK.black;
      back.beginPath();
      back.arc(195, cy, HUB * RING, 0, Math.PI * 2);
      back.fill();
      return reel(cues);
    },
    words: (page) => {
      const { y, ring } = dial(page);
      return (
        <>
          <div style={at(14, page.top - 6)}>
            <Fit width={362} className="wr-wide" max={190}>
              {doc.days.total}
            </Fit>
          </div>
          <p className="wr-say" style={at(20, page.top + 138, 350)}>
            prints {doc.days.line}
          </p>
          {marks.map(({ day, label }) => {
            const r = (HUB + (prints[day] ?? 0) + 1.2) * ring;
            return (
              <p
                key={day}
                className="wr-mark"
                style={at(Math.min(352, Math.max(38, 195 + Math.cos(turn(day)) * r)), y + Math.sin(turn(day)) * r)}
              >
                {label}
              </p>
            );
          })}
          <p className="wr-hub" style={{ ...at(195, y, HUB * ring * 1.4), color: INK.white }}>
            {doc.days.note}
          </p>
        </>
      );
    },
  };
};

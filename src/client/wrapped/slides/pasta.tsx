import { INK } from "../art/palette.ts";
import { type Point, resample, rounded, through, trace } from "../art/path.ts";
import { dice, reel } from "../art/stage.ts";
import { Strand } from "../art/strand.ts";
import { at, Fit, type Page, type SlideMaker } from "../slide.tsx";

/** A head from the side, looking right, its lips at 0,0. */
const HEAD =
  "M-96 -176C-56 -178 -27 -150 -21 -112C-18 -96 -21 -86 -24 -76C-26 -68 -23 -62 -16 -50L5 -23C10 -15 3 -11 -8 -11" +
  "C-11 -8 -7 -6 0 -4C6 -2 5 2 -5 3C4 4 6 9 0 13C-7 16 -9 19 -6 24C0 35 -4 48 -21 53C-40 58 -54 60 -60 74C-66 92 -62 130 -48 250" +
  "L-190 250C-168 150 -160 60 -178 -20C-190 -100 -160 -174 -96 -176";

const frame = ({ height, top }: Pick<Page, "height" | "top">) => ({
  left: 30,
  right: 360,
  top: top + 40,
  bottom: height * 0.655,
});

/** The portrait: two of a kind, sharing one strand. */
export const pasta: SlideMaker = (doc) => ({
  id: "pasta",
  name: `Your pasta type: ${doc.pasta.type}`,
  seconds: 9,
  ground: INK.neon,
  ink: INK.black,
  art: ({ back, height, top }) => {
    const { left, right, top: roof, bottom } = frame({ height, top });
    const lips = roof + (bottom - roof) * 0.52;
    const size = Math.min(0.8, (bottom - roof) / 500);
    const roll = dice(41);
    back.save();
    back.beginPath();
    back.rect(left, roof, right - left, bottom - roof);
    back.clip();
    back.fillStyle = INK.purple;
    back.fillRect(left, roof, 165, bottom - roof);
    back.fillStyle = INK.orange;
    back.fillRect(195, roof, 165, bottom - roof);
    const heads = [
      { way: 1, skin: [INK.red, INK.magenta, INK.pink, INK.white], hair: [INK.yellow, "#ffe680", "#f0a800"] },
      { way: -1, skin: [INK.navy, INK.blue, INK.teal, INK.white], hair: [INK.green, INK.neon, "#0a7a3a"] },
    ];
    for (const { way, skin, hair } of heads) {
      const x = 195 - way * 26;
      for (const [i, color] of skin.entries()) {
        back.fillStyle = color;
        back.beginPath();
        for (const [px, py] of trace(HEAD, x - way * i * 10, lips, way * size, size)) back.lineTo(px, py);
        back.fill();
      }
      const face = x - way * (skin.length - 1) * 10;
      new Strand(trace("M-62 -66C-55 -54 -42 -54 -35 -65", face, lips, way * size, size), {
        width: 6,
        color: INK.black,
      }).all(back);
      // A head of spaghetti, combed back: each strand starts a little further back along the hairline.
      for (let k = 0; k < 17; k++) {
        const along = k / 16;
        const start: Point = [
          face - way * (34 + along * 96) * size,
          lips - (142 + Math.sin(along * Math.PI) * 44) * size,
        ];
        const wild = (n: number) => (roll() - 0.5) * n;
        const drop = 1 - along * 0.2;
        const lock: Point[] = [
          start,
          [start[0] - way * (26 + wild(10)) * size, start[1] - (20 + wild(10)) * size],
          [start[0] - way * (72 + wild(18)) * size, start[1] + (18 + wild(20)) * size * drop],
          [start[0] - way * (82 + wild(26)) * size, start[1] + (104 + wild(30)) * size],
          [start[0] - way * (66 + wild(26)) * size, start[1] + (196 + wild(30)) * size],
          [start[0] - way * (84 + wild(26)) * size, start[1] + (300 + wild(30)) * size],
          [start[0] - way * (74 + wild(26)) * size, start[1] + 470 * size],
        ];
        new Strand(through(lock), { width: 13.5, color: hair[k % hair.length] as string, shadow: 0.5 }).all(back);
      }
    }
    back.restore();
    const shared = new Strand(
      trace(
        `M166 ${lips}C176 ${lips + 30} 214 ${lips + 62} 212 ${lips + 34}C210 ${lips + 14} 180 ${lips + 14} 178 ${lips + 34}C176 ${lips + 62} 214 ${lips + 30} 224 ${lips}`,
      ),
      { width: 8, color: INK.white, shadow: 0.5 },
    );
    // The frame is the year itself: so much of it came out right, so much partly, so much as spaghetti.
    const round = resample(
      rounded(
        [
          [195, roof],
          [right, roof],
          [right, bottom],
          [left, bottom],
          [left, roof],
          [195, roof],
        ],
        24,
      ),
      2,
    );
    const [worked, partly] = doc.pasta.shares;
    const place = (share: number) => Math.round((round.points.length - 1) * Math.min(1, share / 100));
    const side = (from: number, to: number, color: string) =>
      new Strand(round.points.slice(place(from), place(to) + 1), { width: 26, color, shadow: 0.55, cut: true });
    return reel([
      { ctx: back, print: side(0, worked, INK.yellow), from: 0, to: 1100 },
      { ctx: back, print: side(worked, worked + partly, INK.white), from: 1100, to: 1500 },
      { ctx: back, print: side(worked + partly, 100, INK.red), from: 1500, to: 1700 },
      { ctx: back, print: shared, from: 1700, to: 2600 },
    ]);
  },
  words: (page) => {
    const { bottom } = frame(page);
    return (
      <>
        <p className="wr-say wr-centre" style={at(20, page.top - 6, 350)}>
          Your pasta type
        </p>
        <div style={at(15, bottom + 30)}>
          <Fit width={360}>{doc.pasta.type}</Fit>
        </div>
        <div className="wr-lines" style={at(18, bottom + 118, 354)}>
          {doc.pasta.lines.map((line) => (
            <p key={line} className="wr-small">
              {line}
            </p>
          ))}
        </div>
      </>
    );
  },
});

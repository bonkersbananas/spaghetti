/** Lines the strand follows: curves flattened to points a fixed distance apart, so a length along one is an index. */

export type Point = readonly [x: number, y: number];

export interface Line {
  points: Point[];
  /** The distance between two points in a row, in the line's own units. */
  step: number;
  length: number;
}

const STEP = 3;

/** The same path with its points `step` apart (the last piece is stretched by less than a point's worth). */
export function resample(points: readonly Point[], step = STEP): Line {
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1] as Point;
    const [bx, by] = points[i] as Point;
    length += Math.hypot(bx - ax, by - ay);
  }
  const count = Math.max(1, Math.round(length / step));
  const even = length / count;
  const out: Point[] = [points[0] as Point];
  let left = even;
  for (let i = 1; i < points.length && out.length < count; i++) {
    let [ax, ay] = points[i - 1] as Point;
    const [bx, by] = points[i] as Point;
    let piece = Math.hypot(bx - ax, by - ay);
    while (piece >= left && out.length < count) {
      ax += ((bx - ax) * left) / piece;
      ay += ((by - ay) * left) / piece;
      out.push([ax, ay]);
      piece -= left;
      left = even;
    }
    left -= piece;
  }
  out.push(points.at(-1) as Point);
  return { points: out, step: even, length };
}

function cubic(out: Point[], a: Point, b: Point, c: Point, d: Point) {
  const rough =
    Math.hypot(b[0] - a[0], b[1] - a[1]) + Math.hypot(c[0] - b[0], c[1] - b[1]) + Math.hypot(d[0] - c[0], d[1] - c[1]);
  const n = Math.max(4, Math.ceil(rough / 4));
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    const [p, q, r, s] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    out.push([p * a[0] + q * b[0] + r * c[0] + s * d[0], p * a[1] + q * b[1] + r * c[1] + s * d[1]]);
  }
}

/** An SVG-like path of absolute M, L and C commands as points, moved and scaled into place. */
export function trace(path: string, x = 0, y = 0, scaleX = 1, scaleY = scaleX): Point[] {
  const out: Point[] = [];
  for (const [, command, rest] of path.matchAll(/([MLC])([^MLC]*)/g)) {
    const n = (rest ?? "")
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    const at = (i: number): Point => [x + (n[i] as number) * scaleX, y + (n[i + 1] as number) * scaleY];
    if (command === "C") {
      for (let i = 0; i + 5 < n.length; i += 6) cubic(out, out.at(-1) as Point, at(i), at(i + 2), at(i + 4));
    } else for (let i = 0; i + 1 < n.length; i += 2) out.push(at(i));
  }
  return out;
}

/** A smooth curve through every point given (Catmull-Rom), for lines made up as they go. */
export function through(points: readonly Point[], tension = 1): Point[] {
  const at = (i: number) => points[Math.min(points.length - 1, Math.max(0, i))] as Point;
  const out: Point[] = [at(0)];
  const k = tension / 6;
  for (let i = 0; i < points.length - 1; i++) {
    const [p, a, b, q] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    cubic(
      out,
      a,
      [a[0] + (b[0] - p[0]) * k, a[1] + (b[1] - p[1]) * k],
      [b[0] - (q[0] - a[0]) * k, b[1] - (q[1] - a[1]) * k],
      b,
    );
  }
  return out;
}

/**
 * The same line with its tightest bends opened up, so that none turns much closer than `r`: a strand as thick as that
 * can follow it without folding. Round each of them goes an arc, from as far back as it takes to be wide enough.
 */
export function relax(points: readonly Point[], r: number): Point[] {
  const { points: line, step } = resample(points);
  const last = line.length - 1;
  const heading = (i: number) => {
    const [[ax, ay], [bx, by]] = [line[Math.max(0, i - 1)] as Point, line[Math.min(last, i + 1)] as Point];
    return Math.atan2(by - ay, bx - ax);
  };
  const turned = (from: number, to: number) => {
    const by = to - from;
    return Math.abs(Math.atan2(Math.sin(by), Math.cos(by)));
  };
  // Twice: an arc may leave a bend where it meets the line.
  for (let sweep = 0; sweep < 2; sweep++) {
    for (let i = 1; i < last; i++) {
      if (turned(heading(i - 1), heading(i + 1)) * r <= step * 2) continue;
      let [from, to, bow] = [i, i, 0];
      for (let k = 2; k <= 24 && from > 0 && to < last; k++) {
        [from, to] = [Math.max(0, i - k), Math.min(last, i + k)];
        const [[ax, ay], [bx, by]] = [line[from] as Point, line[to] as Point];
        const turn = Math.max(0.01, turned(heading(from), heading(to)));
        const across = Math.hypot(bx - ax, by - ay);
        // How far an arc's handles reach, for the turn it makes between the two.
        bow = ((2 / 3) * Math.tan(turn / 4) * across) / Math.sin(turn / 2);
        if (across >= 2.1 * r * Math.sin(turn / 2)) break;
      }
      const [a, b] = [line[from] as Point, line[to] as Point];
      const [out, into] = [heading(from), heading(to)];
      for (let j = from + 1; j < to; j++) {
        const t = (j - from) / (to - from);
        const [p, q, s, u] = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3];
        const at = (k: 0 | 1, away: number, back: number) =>
          p * a[k] + q * (a[k] + away * bow) + s * (b[k] - back * bow) + u * b[k];
        line[j] = [at(0, Math.cos(out), Math.cos(into)), at(1, Math.sin(out), Math.sin(into))];
      }
      i = to;
    }
  }
  return line;
}

export type Box = [left: number, top: number, right: number, bottom: number];

/** A step of a strand with no plan, and the most it turns from one to the next: loops, but no folds. */
const PACE = 34;
const MOST = 1.1;

/** How far up it goes on from here, heading `up` (0 to a quarter turn), if it levels out as fast as it can. */
function climbs(up: number): number {
  let sum = 0;
  for (let left = up; left > 0; left -= MOST) sum += Math.sin(left) * PACE;
  return sum;
}

/**
 * A strand with no plan: from where it starts it wanders in loops of `steps` steps and turns back at the edges of its
 * box, going a little past them, but never above `roof`.
 */
export function wander(roll: () => number, start: readonly Point[], box: Box, roof: number, steps: number): Point[] {
  const [left, top, right, bottom] = box;
  const out: Point[] = [...start];
  let [x, y] = start.at(-1) as Point;
  // It goes on the way it came.
  const [px, py] = start.at(-2) ?? [x, y - 1];
  let turn = Math.atan2(y - py, x - px);
  let bend = 0.5;
  for (let i = 0; i < steps; i++) {
    if (roll() < 0.24) bend = (roll() - 0.5) * 2.2;
    let by = bend * 0.72;
    if (x < left || x > right || y < top || y > bottom) {
      const home = Math.atan2((top + bottom) / 2 - y, (left + right) / 2 - x) - turn - by;
      by += Math.atan2(Math.sin(home), Math.cos(home)) * 0.55;
    }
    // The nearest to where it would turn that it can, and still level out under the roof.
    const under = Math.max(0, y - roof);
    let [chosen, off] = [turn, Number.POSITIVE_INFINITY];
    for (let k = -16; k <= 16; k++) {
      const way = turn + (k / 16) * MOST;
      const miss = Math.abs(way - turn - by) + (climbs(Math.asin(Math.max(0, -Math.sin(way)))) > under ? 100 : 0);
      if (miss < off) [chosen, off] = [way, miss];
    }
    turn = chosen;
    // Held down by the roof, it curls away from it.
    if (off > 0.5 && y - roof < PACE * 2) bend = Math.abs(bend) * (Math.cos(turn) < 0 ? -1 : 1);
    x += Math.cos(turn) * PACE;
    y += Math.sin(turn) * PACE;
    out.push([x, y]);
  }
  return through(out);
}

export function arc(cx: number, cy: number, r: number, from: number, to: number, ry = r): Point[] {
  const n = Math.max(6, Math.ceil((Math.abs(to - from) * Math.max(r, ry)) / 4));
  return Array.from({ length: n + 1 }, (_, i) => {
    const angle = from + ((to - from) * i) / n;
    return [cx + r * Math.cos(angle), cy + ry * Math.sin(angle)] as const;
  });
}

/** Rounds a path's corners to radius `r`, as a nozzle does. */
export function rounded(points: readonly Point[], r: number): Point[] {
  const out: Point[] = [points[0] as Point];
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [points[i - 1] as Point, points[i] as Point, points[i + 1] as Point];
    const [la, lc] = [Math.hypot(a[0] - b[0], a[1] - b[1]), Math.hypot(c[0] - b[0], c[1] - b[1])];
    const cut = Math.min(r, la / 2, lc / 2);
    const p: Point = [b[0] + ((a[0] - b[0]) * cut) / la, b[1] + ((a[1] - b[1]) * cut) / la];
    const q: Point = [b[0] + ((c[0] - b[0]) * cut) / lc, b[1] + ((c[1] - b[1]) * cut) / lc];
    const k = 0.55;
    out.push(p);
    cubic(
      out,
      p,
      [p[0] + (b[0] - p[0]) * k, p[1] + (b[1] - p[1]) * k],
      [q[0] + (b[0] - q[0]) * k, q[1] + (b[1] - q[1]) * k],
      q,
    );
  }
  out.push(points.at(-1) as Point);
  return out;
}

/**
 * The figures as a nozzle would draw them, in a box 100 wide and 140 tall: stroke by stroke, so that nothing as thick as
 * a strand has to turn a sharp corner. A later stroke lies over the end of the one before.
 */
export const DIGITS: Record<string, string[]> = {
  "0": ["M50 0C18 0 0 28 0 70C0 112 18 140 50 140C82 140 100 112 100 70C100 28 82 0 50 0"],
  "1": ["M10 40C28 32 40 20 52 2", "M56 0L56 140", "M12 140L100 140"],
  "2": ["M3 42C5 14 24 0 50 0C78 0 97 16 97 42C97 78 34 98 8 138", "M4 140L100 140"],
  "3": [
    "M6 24C14 8 30 0 50 0C76 0 93 13 93 33C93 54 74 65 44 65",
    "M44 65C78 65 100 78 100 102C100 127 79 140 50 140C26 140 8 130 0 112",
  ],
  "4": ["M62 0L8 84C0 97 4 102 18 102L104 102", "M76 58L76 140"],
  "5": ["M20 0L12 62C24 53 36 49 51 49C81 49 99 67 99 94C99 122 79 140 48 140C26 140 10 131 1 116", "M20 0L92 0"],
  "6": [
    "M4 100C6 72 26 54 53 54C81 54 99 70 99 96C99 122 80 140 50 140C19 140 0 122 0 90C0 40 20 0 58 0C70 0 80 3 90 10",
  ],
  "7": ["M0 0L98 0", "M98 0C72 42 48 90 40 140"],
  "8": [
    "M50 65C22 65 8 52 8 33C8 13 24 0 50 0C76 0 92 13 92 33C92 52 78 65 50 65C20 65 0 80 0 103C0 127 20 140 50 140C80 140 100 127 100 103C100 80 80 65 50 65",
  ],
  "9": [
    "M96 40C94 68 74 86 47 86C19 86 1 70 1 44C1 18 20 0 50 0C81 0 100 18 100 50C100 100 80 140 42 140C30 140 20 137 10 130",
  ],
};

/** The strokes of a figure set down at a place, as wide and tall as asked. */
export const figure = (digit: string, x: number, y: number, width: number, height: number): Point[][] =>
  (DIGITS[digit] ?? []).map((stroke) => trace(stroke, x, y, width / 100, height / 140));

/** The same line run beside itself, `by` to its right: one strand of a bundle. */
export function beside(line: Line, by: number): Point[] {
  const { points } = line;
  const last = points.length - 1;
  const out: Point[] = [];
  for (let i = 0; i <= last; i++) {
    const [ax, ay] = points[Math.max(0, i - 2)] as Point;
    const [bx, by_] = points[Math.min(last, i + 2)] as Point;
    const [x, y] = points[i] as Point;
    const long = Math.hypot(bx - ax, by_ - ay) || 1;
    out.push([x - ((by_ - ay) / long) * by, y + ((bx - ax) / long) * by]);
  }
  return out;
}

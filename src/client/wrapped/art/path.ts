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

/** The centre lines of the figures a nozzle would follow, in a box 100 wide and 140 tall. */
export const DIGITS: Record<string, string> = {
  "0": "M50 0C18 0 0 28 0 70C0 112 18 140 50 140C82 140 100 112 100 70C100 28 82 0 50 0",
  "1": "M14 34C32 26 46 14 54 0L54 140",
  "2": "M4 40C6 14 24 0 50 0C78 0 97 16 97 42C97 78 42 92 4 140L100 140",
  "3": "M6 24C14 8 30 0 50 0C76 0 93 13 93 34C93 55 76 66 46 66C78 66 100 79 100 103C100 127 79 140 50 140C26 140 8 130 0 112",
  "4": "M74 140L74 0L0 98L104 98",
  "5": "M92 0L20 0L10 64C22 54 34 50 50 50C80 50 99 68 99 95C99 122 79 140 48 140C26 140 10 131 1 116",
  "6": "M88 10C78 3 68 0 58 0C20 0 0 40 0 90C0 122 19 140 50 140C80 140 99 122 99 95C99 69 81 53 53 53C27 53 6 68 1 92",
  "7": "M0 0L100 0C72 42 46 90 40 140",
  "8": "M50 65C22 65 8 52 8 33C8 13 24 0 50 0C76 0 92 13 92 33C92 52 78 65 50 65C20 65 0 80 0 103C0 127 20 140 50 140C80 140 100 127 100 103C100 80 80 65 50 65",
  "9": "M12 130C22 137 32 140 42 140C80 140 100 100 100 50C100 18 81 0 50 0C20 0 1 18 1 45C1 71 19 87 47 87C73 87 94 72 99 48",
};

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

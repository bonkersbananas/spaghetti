import { toneAt, tonesOf } from "./color.ts";
import { beside, type Line, type Point, resample } from "./path.ts";

/**
 * The one material the whole story is made of: a thick glossy strand, filament and spaghetti at once. The part of a tube
 * that faces the light by more than some angle is a band along it, so a strand is a nest of such bands, each narrower and
 * brighter than the one under it, filled as one shape per stretch. It is only ever drawn on from where it got to, so a
 * strand being printed costs a few fills a frame however long it is.
 */

/** Where the light comes from, across the picture: up and to the left. What is left of the unit comes from the front. */
const LIGHT_X = -0.44;
const LIGHT_Y = -0.6;

export interface StrandLook {
  width: number;
  color: string;
  /** How dark the shadow it throws on what lies under it is, 0 to 1. */
  shadow?: number;
  shadowColor?: string;
  /** A squashed layer line: no shine, only a lit top and a dark seam. */
  matte?: boolean;
  /** Its ends: round (the default), or cut flat, for a strand that runs off the picture or grows out of something. */
  cut?: boolean | "start";
  /**
   * For a piece of a strand laid down a second time, at once and whole, to come over another as wide as itself: the other
   * one's line. Its shadow falls on nothing else, and its ends don't show on the strand it is a piece of.
   */
  onto?: readonly Point[];
  /** Its line ends as it began, on a stretch laid over its beginning (`ahead`). */
  ring?: boolean;
  /** How far past its flat ends what it throws a shadow for reaches: the shadow is then as soft there as along its sides. */
  soft?: number;
  /** How thick it is along its length, as a share of `width` (0 to 1 along the line gives the share). */
  swell?: (along: number) => number;
}

interface Band {
  facing: number;
  color: string;
}

const paints = new Map<string, Band[]>();

function bandsOf(color: string, width: number, matte: boolean): Band[] {
  const count = matte ? 4 : width > 34 ? 18 : width > 14 ? 12 : 7;
  const key = `${color} ${count}`;
  let bands = paints.get(key);
  if (!bands) {
    const tones = tonesOf(color);
    const facings = matte
      ? [-1, 0.24, 0.42, 0.58]
      : Array.from({ length: count }, (_, i) => (i === 0 ? -1 : Math.sin(((i - 0.2) / (count - 0.6)) * (Math.PI / 2))));
    bands = facings.map((facing) => ({
      facing,
      color: toneAt(tones, matte ? 0.3 + Math.max(0, facing) * 0.45 : facing),
    }));
    paints.set(key, bands);
  }
  return bands;
}

/** One slice across the strand: where it is, which way is across, how thick it is there and how its end leans away. */
interface Slice {
  x: number;
  y: number;
  nx: number;
  ny: number;
  r: number;
  /** How far across it a shadow may reach on either side: no further than the middle of the bend it is in. */
  left: number;
  right: number;
  /** The light's lean across the strand, as the angle at which the surface faces it. */
  turn: number;
  /** For a rounded end: how much of the surface's facing is left, and what its lean along the strand adds. */
  keep: number;
  add: number;
}

const HALF = Math.PI / 2;

/** The end of a layer of shadow, `by` past a slice, with its corners rounded off: the fainter it is, the rounder. */
function corner(slice: Slice, by: number, grow: number): Slice[] {
  const { x, y, nx, ny, r } = slice;
  const round = Math.max(0, grow - 0.85) * r;
  return [0, 0.25, 0.5, 0.75, 1].map((k) => {
    const angle = k * HALF;
    const along = by - Math.sign(by) * round * (1 - Math.sin(angle));
    return {
      ...slice,
      x: x + ny * along,
      y: y - nx * along,
      r: r - (round * (1 - Math.cos(angle))) / grow,
    };
  });
}

/** A shadow is a few flat layers, each a share of the strand's thickness wide and so dark; a thick one takes more. */
const SHADOW = [
  [1.5, 0.1],
  [1.36, 0.12],
  [1.22, 0.14],
  [1.08, 0.17],
  [0.94, 0.2],
] as const;
/** How far it falls to the side and down, in shares of half the strand's thickness. */
const LEANS_X = 0.26;
const LEANS_Y = 0.42;
const WIDE_SHADOW = Array.from({ length: 11 }, (_, i) => [1.56 - i * 0.062, 0.05 + i * 0.0045] as const);

export class Strand implements Print {
  readonly line: Line;
  readonly length: number;
  readonly look: StrandLook;
  private readonly bands: Band[];
  private readonly slices: Slice[];
  /** For a ring, where it has come round: the last of it lies on its beginning, and throws no shadow there. */
  private readonly comesRound: number;
  private drawn = 0;
  private shaded = 0;
  /** Where its shadow has come to, if that isn't at one of its points. */
  private edge: Slice | undefined;

  constructor(line: Line | readonly Point[], look: StrandLook) {
    this.look = look;
    const shut = look.ring || (!("step" in line) && look.cut === true && closes(line));
    this.line =
      "step" in line
        ? line
        : resample(shut ? [...line, ...ahead(line, PAST)] : line, Math.max(1.5, Math.min(4, look.width / 6)));
    this.comesRound = shut ? this.line.length - PAST : 0;
    this.length = this.line.length;
    this.bands = bandsOf(look.color, look.width, look.matte ?? false);
    const { points } = this.line;
    const last = points.length - 1;
    const before = shut ? points.at(-2) : undefined;
    // Which way it bends at each point, and how tightly: positive towards the side `nx`, `ny` points to. Its ends are straight.
    const bends = points.map(([x, y], i) => {
      if (!i || i === last) return 0;
      const [[ax, ay], [bx, by]] = [points[i - 1] as Point, points[i + 1] as Point];
      const [tx, ty, ux, uy] = [x - ax, y - ay, bx - x, by - y];
      return Math.atan2(tx * uy - ty * ux, tx * ux + ty * uy) / ((Math.hypot(tx, ty) + Math.hypot(ux, uy)) / 2 || 1);
    });
    this.slices = points.map(([x, y], i) => {
      const [ax, ay] = (i ? points[i - 1] : (before ?? points[0])) as Point;
      const [bx, by] = points[Math.min(last, i + 1)] as Point;
      const long = Math.hypot(bx - ax, by - ay) || 1;
      const [nx, ny] = [-(by - ay) / long, (bx - ax) / long];
      const r = (look.width / 2) * (look.swell ? look.swell(last ? i / last : 0) : 1);
      // Over as far as it is thick, or the crease on the inside of a bend is as ragged as the line's points are few.
      const near = Math.max(1, Math.round(r / 3 / this.line.step));
      let bend = 0;
      for (let k = i - near; k <= i + near; k++)
        bend += (bends[Math.max(0, Math.min(last, k))] as number) / (near * 2 + 1);
      const inside = 0.96 / Math.max(1e-6, Math.abs(bend));
      return {
        x,
        y,
        nx,
        ny,
        r,
        right: bend > 0 ? inside : 1e6,
        left: bend < 0 ? inside : 1e6,
        turn: Math.asin(LIGHT_X * nx + LIGHT_Y * ny),
        keep: 1,
        add: 0,
      };
    });
  }

  /** The slices that round off an end at `at`: along the strand while there is any, then straight on. */
  private round(at: number, way: 1 | -1): Slice[] {
    const from = this.slices[at] as Slice;
    const steps = Math.max(4, Math.min(12, Math.round(from.r / 2)));
    const out: Slice[] = [];
    for (let k = 1; k <= steps; k++) {
      const angle = (k / steps) * HALF;
      const ahead = Math.sin(angle) * from.r;
      const along = ahead / this.line.step;
      const near = this.slices[at + way * Math.round(along)];
      const base = near ?? from;
      // Along the strand: the way across, turned a quarter.
      const [tx, ty] = [base.ny * way, -base.nx * way];
      const [x, y] = near ? [near.x, near.y] : [from.x + tx * ahead, from.y + ty * ahead];
      out.push({
        ...base,
        x,
        y,
        r: from.r * Math.cos(angle),
        keep: Math.cos(angle),
        add: Math.sin(angle) * (LIGHT_X * tx + LIGHT_Y * ty) * 0.8,
      });
    }
    return out;
  }

  /**
   * A stretch of the tube. Each band starts a hair further back than the one under it, on the same band of the stretch
   * before, so no soft edge of a darker one shows where two stretches meet.
   */
  private fill(ctx: CanvasRenderingContext2D, slices: Slice[], from: number, flat: boolean) {
    const behind = from > 0;
    const end = slices.at(-1) as Slice;
    for (const [i, band] of this.bands.entries()) {
      if (behind) slices[0] = this.between(from - (0.6 + i * 0.55) / this.line.step);
      // The same at an end cut flat, forwards: no dark line shows across it where something goes on from there.
      if (flat) slices[slices.length - 1] = { ...end, x: end.x + end.ny * i * 0.12, y: end.y - end.nx * i * 0.12 };
      this.band(ctx, band, slices);
    }
  }

  /** A piece that lies on more of the same: each band reaches further than the one under it at both ends, so neither shows. */
  private patch(ctx: CanvasRenderingContext2D, slices: Slice[]) {
    const last = slices.length - 1;
    for (const [i, band] of this.bands.entries()) {
      const inset = Math.min(last / 2, ((this.bands.length - 1 - i) * 0.4) / this.line.step);
      const whole = slices.slice(Math.ceil(inset), Math.floor(last - inset) + 1);
      this.band(ctx, band, [this.between(inset, slices), ...whole, this.between(last - inset, slices)]);
    }
  }

  private band(ctx: CanvasRenderingContext2D, { facing, color }: Band, slices: Slice[]) {
    ctx.fillStyle = color;
    ctx.beginPath();
    const back: number[] = [];
    let open = false;
    const close = () => {
      for (let i = back.length - 2; i >= 0; i -= 2) ctx.lineTo(back[i] as number, back[i + 1] as number);
      back.length = 0;
      ctx.closePath();
      open = false;
    };
    for (const s of slices) {
      const needs = s.keep > 0.001 ? (facing - s.add) / s.keep : facing > s.add ? 2 : -2;
      if (needs >= 1) {
        if (open) close();
        continue;
      }
      const reach = needs <= -1 ? Math.PI : Math.acos(needs);
      // In a bend tighter than it is thick, its inner side is a crease rather than folded over itself.
      const low = Math.max(-s.left, s.r * Math.sin(Math.max(-HALF, s.turn - reach)));
      const high = Math.min(s.right, s.r * Math.sin(Math.min(HALF, s.turn + reach)));
      if (open) ctx.lineTo(s.x + s.nx * high, s.y + s.ny * high);
      else ctx.moveTo(s.x + s.nx * high, s.y + s.ny * high);
      open = true;
      back.push(s.x + s.nx * low, s.y + s.ny * low);
    }
    if (open) close();
    ctx.fill();
  }

  /** The strand's slice at a place between two of its points: across it as well, or in a tight bend it folds over the next. */
  private between(place: number, slices = this.slices): Slice {
    const at = Math.max(0, place);
    const [a, b] = [slices[Math.floor(at)] as Slice, slices[Math.min(slices.length - 1, Math.floor(at) + 1)] as Slice];
    const t = at - Math.floor(at);
    const mix = (from: number, to: number) => from + (to - from) * t;
    const long = Math.hypot(mix(a.nx, b.nx), mix(a.ny, b.ny)) || 1;
    const [nx, ny] = [mix(a.nx, b.nx) / long, mix(a.ny, b.ny) / long];
    return {
      ...(t < 0.5 ? a : b),
      x: mix(a.x, b.x),
      y: mix(a.y, b.y),
      nx,
      ny,
      turn: Math.asin(LIGHT_X * nx + LIGHT_Y * ny),
    };
  }

  /**
   * The strand's slice at a point, moved along by less than a pixel where it runs straight across or down: its shadow
   * then ends on the edge of a pixel, and what it goes on with leaves no line between them.
   */
  private onPixel(ctx: CanvasRenderingContext2D, at: number): Slice {
    const { x, y, nx, ny, r } = this.slices[at] as Slice;
    const { a: sharp } = ctx.getTransform();
    const across = Math.abs(ny) > 0.999;
    if (!across && Math.abs(nx) < 0.999) return this.slices[at] as Slice;
    const place = (across ? x + r * LEANS_X : y + r * LEANS_Y) * sharp;
    const way = across ? ny : -nx;
    return this.between(at + (Math.round(place) - place) / sharp / way / this.line.step);
  }

  /** Throws its shadow on what is already there, up to slice `to`, and past the piece of itself that ends at `drawn`. */
  private shade(ctx: CanvasRenderingContext2D, upTo: number, drawn?: number) {
    const { shadow = 0, shadowColor = "#000000", soft } = this.look;
    const last = this.slices.length - 1;
    // Where it fades out short of its end, that part comes in one piece.
    const fades = soft && soft < 0 ? Math.ceil((-soft * 1.2) / this.line.step) : 0;
    const to = upTo < last ? Math.min(upTo, last - fades) : last;
    if (!shadow || to <= this.shaded) return;
    const [begins, ends] = [this.shaded === 0, to === last];
    const whole = this.slices.slice(this.shaded, to + 1);
    if (this.edge) whole[0] = this.edge;
    if (!ends) {
      this.edge = this.onPixel(ctx, to);
      whole[whole.length - 1] = this.edge;
    }
    if (this.look.cut !== true) {
      if (begins && !this.look.cut) whole.unshift(...this.round(0, -1).reverse());
      if (ends) whole.push(...this.round(to, 1));
    }
    const [first, end] = [whole[0] as Slice, whole.at(-1) as Slice];
    ctx.save();
    if (drawn) this.spare(ctx, drawn);
    if (this.look.onto) {
      const under = resample(this.look.onto);
      const r = this.look.width / 2;
      ctx.beginPath();
      for (const [x, y] of beside(under, r)) ctx.lineTo(x, y);
      for (const [x, y] of beside(under, -r).reverse()) ctx.lineTo(x, y);
      ctx.clip();
    }
    if (this.comesRound && to * this.line.step > this.length - this.look.width * 1.5) {
      this.spare(ctx, Math.ceil((this.look.width * 2.4) / this.line.step));
      if (ends) whole[whole.length - 1] = this.between(this.comesRound / this.line.step);
    }
    ctx.fillStyle = shadowColor;
    for (const [grow, strength] of this.look.width > 40 ? WIDE_SHADOW : SHADOW) {
      ctx.globalAlpha = shadow * strength;
      ctx.beginPath();
      // Each layer a little shorter than the fainter one under it.
      const by = soft === undefined ? 0 : (grow - 1) * first.r + soft;
      const gone = Math.max(0, Math.ceil(-by / this.line.step));
      const slices = whole.slice(begins ? gone : 0, whole.length - (ends ? gone : 0));
      if (by && begins) slices.splice(0, 1, ...corner(first, -by, grow).reverse());
      if (by && ends) slices.splice(-1, 1, ...corner(end, by, grow));
      slices.forEach(({ x, y, nx, ny, r, right }, i) => {
        const across = Math.min(r * grow, right);
        const [px, py] = [x + r * LEANS_X + nx * across, y + r * LEANS_Y + ny * across];
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      for (let i = slices.length - 1; i >= 0; i--) {
        const { x, y, nx, ny, r, left } = slices[i] as Slice;
        const across = Math.min(r * grow, left);
        ctx.lineTo(x + r * LEANS_X - nx * across, y + r * LEANS_Y - ny * across);
      }
      ctx.fill();
    }
    ctx.restore();
    this.shaded = to;
  }

  /** Keeps what is drawn next off the last stretch before `drawn`: in a tight bend a shadow would reach back onto it. */
  private spare(ctx: CanvasRenderingContext2D, drawn: number) {
    const back = Math.ceil((this.look.width * 2.4) / this.line.step);
    const slices = this.slices.slice(Math.max(0, drawn - back), drawn + 1);
    ctx.beginPath();
    ctx.rect(-500, -500, 2000, 2400);
    slices.forEach(({ x, y, nx, ny, r, right }, i) => {
      const across = Math.min(r, right);
      if (i === 0) ctx.moveTo(x + nx * across, y + ny * across);
      else ctx.lineTo(x + nx * across, y + ny * across);
    });
    for (const { x, y, nx, ny, r, left } of slices.reverse()) {
      const across = Math.min(r, left);
      ctx.lineTo(x - nx * across, y - ny * across);
    }
    ctx.closePath();
    ctx.clip("evenodd");
  }

  /** Draws on from where it got to, up to `length` of it. */
  to(ctx: CanvasRenderingContext2D, length: number) {
    const last = this.slices.length - 1;
    const upTo = Math.min(last, Math.round(length / this.line.step));
    if (upTo <= this.drawn) return;
    if (this.look.onto) {
      this.drawn = last;
      this.shade(ctx, last);
      return this.patch(ctx, this.slices);
    }
    // In pieces of about a strand's width, each with its shadow thrown a little ahead of it, as far as its round end and
    // the shadow's own lean reach: where the strand crosses itself the later pass lies on the earlier one, and never
    // darkens the piece it grows from.
    const reach = Math.ceil(this.look.width / this.line.step);
    for (let at = this.drawn; at < upTo; ) {
      const next = Math.min(upTo, at + reach);
      this.shade(ctx, Math.min(last, next + Math.ceil(reach * 0.8)));
      const slices = this.slices.slice(at, next + 1);
      if (at > 0) slices.unshift(slices[0] as Slice);
      if (this.look.cut !== true) {
        if (at === 0 && !this.look.cut) slices.unshift(...this.round(0, -1).reverse());
        if (next === upTo) slices.push(...this.round(next, 1));
      }
      this.fill(ctx, slices, at, this.look.cut === true && next === last);
      at = next;
    }
    this.drawn = upTo;
    // Where a ring has closed, a short piece of it goes over both its ends.
    if (this.comesRound && upTo === last) {
      const piece = Math.ceil(9 / this.line.step);
      this.patch(ctx, [...this.slices.slice(-piece), ...this.slices.slice(1, piece + 1)]);
    }
  }

  /** Only its shadow, up to `length`: a bundle throws one for all its strands, which have been drawn up to `drawn`. */
  cast(ctx: CanvasRenderingContext2D, length: number, drawn: number) {
    const last = this.slices.length - 1;
    this.shade(ctx, Math.min(last, Math.round(length / this.line.step)), Math.round(drawn / this.line.step));
  }

  all(ctx: CanvasRenderingContext2D) {
    this.to(ctx, this.length);
  }

  /** Where its end is at `length`, for what rides on it (the nozzle, a photo). */
  at(length: number): Point {
    return this.line.points[
      Math.max(0, Math.min(this.line.points.length - 1, Math.round(length / this.line.step)))
    ] as Point;
  }
}

/** What a nozzle can lay down a length of: a strand, a bundle of them, a photo's frame. */
export interface Print {
  readonly length: number;
  to(ctx: CanvasRenderingContext2D, length: number): void;
}

export interface BundleLook {
  /** The width of each strand; the bundle is as wide as all of them. */
  width: number;
  colors: readonly string[];
  shadow?: number;
  shadowColor?: string;
  cut?: boolean;
  /** How far past its ends its shadow fades out; short of them, for an end that lies under something. */
  soft?: number;
  matte?: boolean;
}

/** How far a line that ends as it began runs on over its beginning: a hair, so that no seam shows there. */
const PAST = 1.2;

function closes(points: readonly Point[]): boolean {
  const [first, last] = [points[0], points.at(-1)];
  return points.length > 2 && !!first && !!last && Math.hypot(first[0] - last[0], first[1] - last[1]) < 1;
}

/** The first `length` of a line: what a closed one runs on over. */
function ahead(points: readonly Point[], length: number): Point[] {
  const [first, next] = points;
  if (!first || !next) return [];
  const t = Math.min(1, length / (Math.hypot(next[0] - first[0], next[1] - first[1]) || 1));
  return [[first[0] + (next[0] - first[0]) * t, first[1] + (next[1] - first[1]) * t]];
}

/**
 * Strands laid side by side along one line, crossing over themselves as one ribbon. Where a line ends as it began, the
 * ribbon's end meets its beginning flat, and throws no shadow on it.
 */
export class Bundle implements Print {
  readonly length: number;
  private readonly strands: Strand[];
  private readonly body: Strand;
  private readonly piece: number;
  private drawn = 0;

  constructor(points: readonly Point[], look: BundleLook) {
    const { width, colors, shadow = 0.5, shadowColor, matte } = look;
    const closed = closes(points);
    const cut = look.cut ?? closed;
    const line = resample(closed ? [...points, ...ahead(points, PAST)] : points, 2.5);
    this.length = line.length;
    this.piece = width * colors.length * 0.5;
    this.body = new Strand(line, {
      width: width * colors.length,
      color: "#000000",
      shadow,
      shadowColor,
      cut: true,
      ring: closed,
      soft: look.soft ?? (cut ? undefined : width / 2),
    });
    this.strands = colors.map(
      (color, i) =>
        new Strand(
          { ...line, points: beside(line, (i - (colors.length - 1) / 2) * width) },
          { width, color, cut, matte, ring: closed },
        ),
    );
  }

  to(ctx: CanvasRenderingContext2D, length: number) {
    const end = Math.min(this.length, length);
    while (this.drawn < end) {
      const next = Math.min(end, this.drawn + this.piece);
      this.body.cast(ctx, Math.min(this.length, next + this.piece * 0.9), this.drawn);
      for (const strand of this.strands) strand.to(ctx, next);
      this.drawn = next;
    }
  }

  all(ctx: CanvasRenderingContext2D) {
    this.to(ctx, this.length);
  }
}

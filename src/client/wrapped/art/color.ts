/** Colour maths for the strand's shading, in OKLab so that a lit yellow stays yellow and a shaded one doesn't go green. */

type Lab = [l: number, a: number, b: number];

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

function toLab(hex: string): Lab {
  const n = Number.parseInt(hex.slice(1), 16);
  const r = toLinear(((n >> 16) & 255) / 255);
  const g = toLinear(((n >> 8) & 255) / 255);
  const b = toLinear((n & 255) / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function toCss([L, a, b]: Lab): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const channel = (v: number) => Math.round(255 * Math.min(1, Math.max(0, toGamma(Math.max(0, v)))));
  const red = channel(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const green = channel(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const blue = channel(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
  return `rgb(${red} ${green} ${blue})`;
}

const mix = (from: Lab, to: Lab, t: number): Lab => [
  from[0] + (to[0] - from[0]) * t,
  from[1] + (to[1] - from[1]) * t,
  from[2] + (to[2] - from[2]) * t,
];

/** A colour between two, as hex: the strand's own shading starts from it. */
export function blend(from: string, to: string, t: number): string {
  const channels = toCss(mix(toLab(from), toLab(to), t)).match(/\d+/g) as string[];
  return `#${channels.map((channel) => Number(channel).toString(16).padStart(2, "0")).join("")}`;
}

/** What a colour looks like in the strand's shade, on its lit side, and where the light glances off it. */
export interface Tones {
  deep: Lab;
  base: Lab;
  lit: Lab;
  shine: Lab;
}

export function tonesOf(hex: string): Tones {
  const [full, a, b] = toLab(hex);
  // White has nothing brighter than itself to shine with, so a white strand is a touch under white.
  const l = Math.min(full, 0.955);
  // A near-black strand shows its shape by its light alone, so its light is stronger and its shade is black.
  const dark = Math.max(0, 0.45 - l) / 0.45;
  return {
    deep: [l * (0.6 + 0.12 * Math.max(0, l - 0.8) * 5), a * 0.86, b * 0.86 - 0.02 * Math.max(0, l - 0.85)],
    base: [l + dark * 0.06, a, b],
    lit: [l + (1 - l) * (0.34 - dark * 0.12), a * 0.82, b * 0.82],
    shine: [Math.min(1, l + (1 - l) * (0.9 - dark * 0.3)), a * 0.22, b * 0.22],
  };
}

/** The colour of a strand's surface by how squarely it faces the light: 0 at the edge in shade, 1 facing it. */
export function toneAt(tones: Tones, facing: number): string {
  if (facing < 0.5) return toCss(mix(tones.deep, tones.base, facing / 0.5));
  if (facing < 0.78) return toCss(tones.base);
  if (facing < 0.955) return toCss(mix(tones.base, tones.lit, (facing - 0.78) / 0.175));
  return toCss(mix(tones.lit, tones.shine, Math.min(1, (facing - 0.955) / 0.03)));
}

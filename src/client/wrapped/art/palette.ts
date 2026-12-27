/** The spools the story is printed from: colours filament is sold in, as loud as they come. */
export const INK = {
  black: "#111111",
  white: "#ffffff",
  yellow: "#f6cf2f",
  neon: "#cdf000",
  orange: "#ff7a1a",
  red: "#ee2a1c",
  pink: "#ff83bd",
  magenta: "#f0148c",
  purple: "#8b3dff",
  blue: "#2a52f0",
  /** A red that small white words can be read on. */
  sauce: "#d9200f",
  navy: "#0b1f7a",
  teal: "#12bdb6",
  green: "#00ae42",
  cream: "#fff3d6",
} as const;

export const SPOOLS = [
  INK.red,
  INK.orange,
  INK.yellow,
  INK.neon,
  INK.green,
  INK.teal,
  INK.blue,
  INK.purple,
  INK.magenta,
];

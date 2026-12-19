import jpeg from "jpeg-js";

/**
 * The X2D's own camera frame (what the bridge uploads at the end of a print) is 1920x1080, wide, from a fixed spot
 * above the door: the plate fills the lower middle and a print sits in a small part of it. Claude shrinks anything
 * wider than about 1568 px, so a small print loses detail twice. This cuts a close-up of the plate's middle, which
 * goes to Claude next to the whole frame (never instead of it, and never stored: people keep the original).
 *
 * The rectangle is the smallest that keeps whole every print of the 26 frames the bridge had uploaded by Dec 19 that
 * Claude called unsure (by eye, with a margin): x 300-1520, y 350-940. It is 1220 px wide, shown at 1500, so a print
 * has 1.5x the pixels across that it has in the whole frame as Claude sees it (0.82x); a tighter one cut prints
 * (the penguin plate, the box at the left edge, the cubes at the front). Larger prints spill out and are seen whole in
 * the frame beside it.
 */
export const FRAME_WIDTH = 1920;
export const FRAME_HEIGHT = 1080;
export const CLOSE_UP = { x: 300, y: 350, width: 1220, height: 590 } as const;
/** The close-up is enlarged to this width (about 1.1 MP in all, under the 1.15 MP Claude keeps of an image). */
export const CLOSE_UP_WIDTH = 1500;
const JPEG_QUALITY = 88;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The close-up's rectangle for a photo of this size, or null: only the X2D's own frame size is cut. */
export function closeUpRect(width: number, height: number): Rect | null {
  return width === FRAME_WIDTH && height === FRAME_HEIGHT ? { ...CLOSE_UP } : null;
}

/** The size the close-up ends up at. */
export function closeUpSize(rect: Rect): { width: number; height: number } {
  const width = CLOSE_UP_WIDTH;
  return { width, height: Math.round((rect.height * width) / rect.width) };
}

/** Bilinear crop-and-scale of RGBA pixels: the rectangle of `src` drawn at `out` size. */
export function cropScale(
  src: { data: Uint8Array; width: number },
  rect: Rect,
  out: { width: number; height: number },
) {
  const data = new Uint8Array(out.width * out.height * 4);
  const sx = rect.width / out.width;
  const sy = rect.height / out.height;
  const lastX = rect.x + rect.width - 1;
  const lastY = rect.y + rect.height - 1;
  for (let y = 0; y < out.height; y++) {
    const fy = Math.min(rect.y + (y + 0.5) * sy - 0.5, lastY);
    const y0 = Math.max(Math.floor(fy), rect.y);
    const y1 = Math.min(y0 + 1, lastY);
    const wy = Math.max(fy - y0, 0);
    for (let x = 0; x < out.width; x++) {
      const fx = Math.min(rect.x + (x + 0.5) * sx - 0.5, lastX);
      const x0 = Math.max(Math.floor(fx), rect.x);
      const x1 = Math.min(x0 + 1, lastX);
      const wx = Math.max(fx - x0, 0);
      const o = (y * out.width + x) * 4;
      for (let c = 0; c < 4; c++) {
        const a = src.data[(y0 * src.width + x0) * 4 + c] as number;
        const b = src.data[(y0 * src.width + x1) * 4 + c] as number;
        const d = src.data[(y1 * src.width + x0) * 4 + c] as number;
        const e = src.data[(y1 * src.width + x1) * 4 + c] as number;
        data[o + c] = Math.round((a * (1 - wx) + b * wx) * (1 - wy) + (d * (1 - wx) + e * wx) * wy);
      }
    }
  }
  return data;
}

/**
 * A JPEG of the plate's middle from an X2D camera frame, or null when the photo isn't one (any other size or type) or
 * can't be decoded: then Claude gets the photo alone. Pure JavaScript (jpeg-js), about 0.2 s of CPU for a frame.
 */
export function closeUpOfFrame(bytes: Uint8Array, contentType: string): Uint8Array | null {
  if (contentType !== "image/jpeg") return null;
  try {
    const frame = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 128 });
    const rect = closeUpRect(frame.width, frame.height);
    if (!rect) return null;
    const size = closeUpSize(rect);
    const data = cropScale({ data: frame.data as Uint8Array, width: frame.width }, rect, size);
    return new Uint8Array(jpeg.encode({ data, width: size.width, height: size.height }, JPEG_QUALITY).data);
  } catch {
    return null;
  }
}

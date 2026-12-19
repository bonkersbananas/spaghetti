import jpeg from "jpeg-js";
import { describe, expect, it } from "vitest";
import {
  CLOSE_UP,
  CLOSE_UP_WIDTH,
  closeUpOfFrame,
  closeUpRect,
  closeUpSize,
  cropScale,
  FRAME_HEIGHT,
  FRAME_WIDTH,
} from "../../src/worker/photo-read/crop.ts";

/** A frame whose red channel is x/8 and green y/8, so a crop shows where it came from. */
function frame(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) data.set([x / 8, y / 8, 90, 255], (y * width + x) * 4);
  return new Uint8Array(jpeg.encode({ data, width, height }, 95).data);
}

describe("the close-up of a printer camera frame", () => {
  it("lies inside the frame and keeps the plate's middle", () => {
    expect(CLOSE_UP.x).toBeGreaterThanOrEqual(0);
    expect(CLOSE_UP.y).toBeGreaterThanOrEqual(0);
    expect(CLOSE_UP.x + CLOSE_UP.width).toBeLessThanOrEqual(FRAME_WIDTH);
    expect(CLOSE_UP.y + CLOSE_UP.height).toBeLessThanOrEqual(FRAME_HEIGHT);
    expect(CLOSE_UP.width / FRAME_WIDTH).toBeLessThan(0.8);
  });

  it("is cut only from the X2D's frame size", () => {
    expect(closeUpRect(1920, 1080)).toEqual(CLOSE_UP);
    for (const [w, h] of [
      [2048, 1536],
      [1536, 2048],
      [1920, 1440],
      [1280, 720],
      [1080, 1920],
    ] as const)
      expect(closeUpRect(w, h)).toBeNull();
  });

  it("is enlarged to the target width with the same shape", () => {
    const size = closeUpSize(CLOSE_UP);
    expect(size.width).toBe(CLOSE_UP_WIDTH);
    expect(size.height / size.width).toBeCloseTo(CLOSE_UP.height / CLOSE_UP.width, 2);
  });

  it("samples the rectangle and nothing outside it", () => {
    const width = 64;
    const src = new Uint8Array(width * 64 * 4);
    for (let i = 0; i < width * 64; i++) src.set([i % width < 16 || i % width >= 48 ? 255 : 10, 0, 0, 255], i * 4);
    const out = cropScale({ data: src, width }, { x: 16, y: 8, width: 32, height: 16 }, { width: 64, height: 32 });
    expect(Math.max(...Array.from({ length: 64 * 32 }, (_, i) => out[i * 4] as number))).toBe(10);
  });

  it("cuts a decodable JPEG from a 1920x1080 frame", () => {
    const cut = closeUpOfFrame(frame(1920, 1080), "image/jpeg");
    expect(cut).not.toBeNull();
    const decoded = jpeg.decode(cut as Uint8Array, { useTArray: true });
    expect(decoded.width).toBe(CLOSE_UP_WIDTH);
    // Top-left pixel comes from (x, y) of the rectangle: red x/8, green y/8.
    expect(decoded.data[0]).toBeCloseTo(CLOSE_UP.x / 8, -1);
    expect(decoded.data[1]).toBeCloseTo(CLOSE_UP.y / 8, -1);
  });

  it("leaves other sizes, other types and broken files whole", () => {
    expect(closeUpOfFrame(frame(1600, 900), "image/jpeg")).toBeNull();
    expect(closeUpOfFrame(frame(1920, 1080), "image/png")).toBeNull();
    expect(closeUpOfFrame(new Uint8Array([1, 2, 3]), "image/jpeg")).toBeNull();
  });
});

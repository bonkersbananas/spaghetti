import { describe, expect, it } from "vitest";
import {
  arrangeOnPlate,
  type Box,
  boundsOf,
  copiesFit,
  copyName,
  fitsAsPlaced,
  mostCopies,
  type PlateArea,
  plateArea,
  studioTower,
  TOWER_EDGE,
  TOWER_GAP,
  type TowerSizing,
  towerSpot,
  unionOf,
  withTowerRoom,
} from "../../../src/shared/slicing/arrange.ts";
import { box } from "./meshes.ts";

const X2D = plateArea(["0x0", "256x0", "256x256", "0x256"], "261");

describe("plateArea", () => {
  it("reads the machine's printable area, as a list or one string", () => {
    expect(X2D).toEqual({ minX: 0, minY: 0, maxX: 256, maxY: 256, height: 261 });
    expect(plateArea("0x0,180x0,180x180,0x180", undefined)).toEqual({
      minX: 0,
      minY: 0,
      maxX: 180,
      maxY: 180,
      height: 250,
    });
  });
});

describe("arrangeOnPlate", () => {
  it("stands one object on the bed in the middle of the plate", () => {
    const object = { positions: box([-500, 30, -12], [-480, 50, 8]) };
    expect(arrangeOnPlate([object], X2D)).toBeNull();
    const placed = boundsOf(object.positions);
    expect(placed.min[2]).toBeCloseTo(0);
    expect((placed.min[0] + placed.max[0]) / 2).toBeCloseTo(128);
    expect((placed.min[1] + placed.max[1]) / 2).toBeCloseTo(128);
  });

  it("lays several out in rows, apart, all on the plate", () => {
    const objects = Array.from({ length: 7 }, (_, index) => ({
      positions: box([0, 0, 0], [60 + index, 40, 10 + index]),
    }));
    expect(arrangeOnPlate(objects, X2D)).toBeNull();
    const boxes = objects.map((object) => boundsOf(object.positions));
    expect(fitsAsPlaced(boxes, X2D)).toBe(true);
    for (const [i, a] of boxes.entries()) {
      expect(a.min[2]).toBeCloseTo(0);
      for (const b of boxes.slice(i + 1)) {
        const apart =
          a.max[0] + 5.9 <= b.min[0] ||
          b.max[0] + 5.9 <= a.min[0] ||
          a.max[1] + 5.9 <= b.min[1] ||
          b.max[1] + 5.9 <= a.min[1];
        expect(apart).toBe(true);
      }
    }
    const all = unionOf(boxes);
    expect(((all?.min[0] ?? 0) + (all?.max[0] ?? 0)) / 2).toBeCloseTo(128, 0);
  });

  it("says why it can't: too big, too tall, or too many for one plate, and moves nothing", () => {
    const long = { positions: box([0, 0, 0], [300, 20, 5]) };
    const before = long.positions.slice();
    expect(arrangeOnPlate([long], X2D)).toBe("too-big");
    expect([...long.positions]).toEqual([...before]);
    expect(arrangeOnPlate([{ positions: box([0, 0, 0], [20, 20, 300]) }], X2D)).toBe("too-tall");
    const many = Array.from({ length: 9 }, () => ({ positions: box([0, 0, 0], [120, 120, 5]) }));
    expect(arrangeOnPlate(many, X2D)).toBe("too-many");
  });
});

describe("fitsAsPlaced", () => {
  it("keeps a project's layout only when every object is on the plate and not too tall", () => {
    expect(fitsAsPlaced([boundsOf(box([10, 10, 0], [50, 50, 20]))], X2D)).toBe(true);
    expect(fitsAsPlaced([boundsOf(box([240, 10, 0], [270, 50, 20]))], X2D)).toBe(false);
    expect(fitsAsPlaced([boundsOf(box([10, 10, 0], [50, 50, 270]))], X2D)).toBe(false);
  });
});

describe("copies", () => {
  const tag = boundsOf(box([0, 0, 0], [40, 20, 3]));

  it("counts how many copies of a 40 × 20 mm tag fit on the X2D's plate with 6 mm between", () => {
    // 5 across (6 × 40 + 5 × 6 = 270 > 256), 10 deep (10 × 20 + 9 × 6 = 254).
    expect(mostCopies([tag], X2D, 99)).toBe(5 * 10);
    expect(copiesFit([tag], 50, X2D)).toBe(true);
    expect(copiesFit([tag], 51, X2D)).toBe(false);
  });

  it("stops at the limit, and says 0 for an object bigger than the plate", () => {
    expect(mostCopies([boundsOf(box([0, 0, 0], [5, 5, 5]))], X2D, 12)).toBe(12);
    expect(mostCopies([boundsOf(box([0, 0, 0], [300, 5, 5]))], X2D, 12)).toBe(0);
  });

  it("keeps room at the right for the prime tower", () => {
    const room = withTowerRoom(X2D, 35);
    expect(room.maxX).toBe(256 - 35 - 16);
    expect(mostCopies([tag], room, 99)).toBeLessThan(50);
    const copies = Array.from({ length: 12 }, () => ({ positions: box([0, 0, 0], [40, 20, 3]) }));
    expect(arrangeOnPlate(copies, room)).toBeNull();
    for (const copy of copies) expect(boundsOf(copy.positions).max[0]).toBeLessThanOrEqual(room.maxX);
  });

  it("names the copies after the first", () => {
    expect(copyName("Key tag", 1)).toBe("Key tag");
    expect(copyName("Key tag", 3)).toBe("Key tag (3)");
  });
});

describe("the prime tower's spot, with room for Bambu Studio's own tower", () => {
  const X2D: PlateArea = { minX: 0, minY: 0, maxX: 256, maxY: 256, height: 261 };
  /** The engine's X2D presets' tower settings (as xixa's files carry them), for `filaments` and a model this tall. */
  const sizing = (filaments: number, height = 30): TowerSizing => ({
    filaments,
    extruders: 2,
    height,
    layerHeight: 0.2,
    primeVolume: 45,
    changeLength: 10,
    diameter: 1.75,
    infillGap: 1.5,
    ribWidth: 8,
    extraRib: 0,
    brimWidth: -1,
  });

  it("is the size Bambu Studio 2.09.02.62 drew for xixa's three- and four-filament files", () => {
    // Studio's command line: 40.1952 mm, the box with brim 45.08 mm (30.6 mm tall); 51.53 mm with brim (28.2 mm tall).
    const three = studioTower(sizing(3, 30.6));
    expect(three.side).toBeCloseTo(40.195, 2);
    expect(three.side + 2 * three.brim).toBeCloseTo(45.08, 1);
    const four = studioTower(sizing(4, 28.2));
    expect(four.side + 2 * four.brim).toBeCloseTo(51.53, 1);
  });

  it("keeps Studio's tower and its brim 10 mm from every edge and clear of the model, for 2 to 8 filaments", () => {
    const model: Box = { min: [100, 110, 0], max: [150, 140, 30] };
    for (const filaments of [2, 3, 4, 5, 6, 8]) {
      const { side, brim } = studioTower(sizing(filaments));
      const spot = towerSpot([model], X2D, 35, undefined, sizing(filaments));
      expect(spot.x - brim).toBeGreaterThanOrEqual(TOWER_EDGE);
      expect(spot.y - brim).toBeGreaterThanOrEqual(TOWER_EDGE);
      expect(spot.x + side + brim).toBeLessThanOrEqual(256 - TOWER_EDGE + 1e-9);
      expect(spot.y + side + brim).toBeLessThanOrEqual(256 - TOWER_EDGE + 1e-9);
      // The back right corner, clear of the model in the middle.
      expect(spot.x).toBeGreaterThan(model.max[0] + TOWER_GAP);
    }
  });

  it("moves to a free corner when a model is in the back right, and keeps the engine's wider tower on the plate", () => {
    const backRight: Box = { min: [190, 190, 0], max: [240, 240, 20] };
    const spot = towerSpot([backRight], X2D, 35, undefined, sizing(4));
    const { side, brim } = studioTower(sizing(4));
    expect(spot.x).toBeCloseTo(TOWER_EDGE + brim);
    expect(spot.y + side + brim).toBeCloseTo(256 - TOWER_EDGE);
    // The engine's retry with a 90 mm wide tower: the wider of the two is kept on the plate.
    const wide = towerSpot([], X2D, 90, undefined, sizing(4));
    expect(wide.x + 90 + brim).toBeCloseTo(256 - TOWER_EDGE);
    // The project's own place is kept as it is.
    expect(towerSpot([], X2D, 35, { x: 30, y: 40 }, sizing(4))).toEqual({ x: 30, y: 40 });
  });
});

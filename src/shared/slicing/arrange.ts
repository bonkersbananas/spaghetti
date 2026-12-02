/**
 * Puts a model's objects on the plate: each resting on the bed, laid out in rows around the plate's centre with a
 * gap between them (a simple shelf packing; nothing is turned). Orca's own arrangement lives in its GUI, which the
 * engine doesn't have, so this is ours.
 */

export interface PlateArea {
  /** The printable area's corners, in mm (the machine's `printable_area`). */
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Most printable height, in mm. */
  height: number;
}

export interface Box {
  min: [number, number, number];
  max: [number, number, number];
}

/** How far apart objects are put, in mm. */
export const ARRANGE_GAP = 6;

/** "0x0,256x0,256x256,0x256" or ["0x0", "256x0", …] and a height → the plate's area. */
export function plateArea(
  printableArea: string | string[] | undefined,
  printableHeight: string | undefined,
): PlateArea {
  const points = [printableArea ?? "0x0,256x0,256x256,0x256"]
    .flat()
    .join(",")
    .split(",")
    .map((point) => point.trim().split("x").map(Number))
    .filter((point) => point.length === 2 && point.every(Number.isFinite)) as [number, number][];
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
    height: Number(printableHeight) || 250,
  };
}

export function boundsOf(positions: Float32Array): Box {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = positions[i] as number;
    const y = positions[i + 1] as number;
    const z = positions[i + 2] as number;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

export function unionOf(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  return {
    min: [
      Math.min(...boxes.map((box) => box.min[0])),
      Math.min(...boxes.map((box) => box.min[1])),
      Math.min(...boxes.map((box) => box.min[2])),
    ],
    max: [
      Math.max(...boxes.map((box) => box.max[0])),
      Math.max(...boxes.map((box) => box.max[1])),
      Math.max(...boxes.map((box) => box.max[2])),
    ],
  };
}

export function translate(positions: Float32Array, dx: number, dy: number, dz: number): void {
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = (positions[i] as number) + dx;
    positions[i + 1] = (positions[i + 1] as number) + dy;
    positions[i + 2] = (positions[i + 2] as number) + dz;
  }
}

export type ArrangeProblem = "too-big" | "too-tall" | "too-many";

/** Whether every object already sits inside the plate's area (a project laid out by its slicer). */
export function fitsAsPlaced(boxes: Box[], plate: PlateArea): boolean {
  return boxes.every(
    (box) =>
      box.min[0] >= plate.minX - 0.01 &&
      box.max[0] <= plate.maxX + 0.01 &&
      box.min[1] >= plate.minY - 0.01 &&
      box.max[1] <= plate.maxY + 0.01 &&
      box.max[2] - box.min[2] <= plate.height,
  );
}

/**
 * Moves each object (its positions, in place) onto the plate: on the bed, in rows from the back, centred. Returns
 * why it can't when an object is too big for the plate, too tall, or they don't all fit together.
 */
export function arrangeOnPlate(objects: { positions: Float32Array }[], plate: PlateArea): ArrangeProblem | null {
  const width = plate.maxX - plate.minX;
  const depth = plate.maxY - plate.minY;
  const items = objects.map((object) => ({ object, box: boundsOf(object.positions) }));
  for (const { box } of items) {
    const w = box.max[0] - box.min[0];
    const d = box.max[1] - box.min[1];
    if (w > width || d > depth) return "too-big";
    if (box.max[2] - box.min[2] > plate.height) return "too-tall";
  }
  // Deepest first, so each row is as shallow as it can be.
  const sorted = [...items].sort((a, b) => b.box.max[1] - b.box.min[1] - (a.box.max[1] - a.box.min[1]));
  const rows: { items: typeof items; width: number; depth: number }[] = [];
  let row: (typeof rows)[number] = { items: [], width: 0, depth: 0 };
  for (const item of sorted) {
    const w = item.box.max[0] - item.box.min[0];
    const d = item.box.max[1] - item.box.min[1];
    const grown = row.width + (row.items.length ? ARRANGE_GAP : 0) + w;
    if (row.items.length && grown > width) {
      rows.push(row);
      row = { items: [], width: 0, depth: 0 };
    }
    row.width += (row.items.length ? ARRANGE_GAP : 0) + w;
    row.depth = Math.max(row.depth, d);
    row.items.push(item);
  }
  rows.push(row);
  const total = rows.reduce((sum, r) => sum + r.depth, 0) + ARRANGE_GAP * (rows.length - 1);
  if (total > depth) return "too-many";
  const centreX = (plate.minX + plate.maxX) / 2;
  const centreY = (plate.minY + plate.maxY) / 2;
  // Rows go from the back of the plate (high y) to the front, each centred across.
  let top = centreY + total / 2;
  for (const r of rows) {
    let x = centreX - r.width / 2;
    for (const { object, box } of r.items) {
      const w = box.max[0] - box.min[0];
      const d = box.max[1] - box.min[1];
      translate(object.positions, x - box.min[0], top - (r.depth + d) / 2 - box.min[1], -box.min[2]);
      x += w + ARRANGE_GAP;
    }
    top -= r.depth + ARRANGE_GAP;
  }
  return null;
}

/** A box as the two corner points of a mesh: enough for the arrangement to measure. */
function boxPositions(box: Box): Float32Array {
  return new Float32Array([...box.min, ...box.max]);
}

/** Whether `count` copies of objects with these boxes fit on the plate together. */
export function copiesFit(boxes: Box[], count: number, plate: PlateArea): boolean {
  const all = Array.from({ length: count }, () => boxes.map((box) => ({ positions: boxPositions(box) }))).flat();
  return !arrangeOnPlate(all, plate);
}

/** The most copies of these objects that fit on the plate together, at most `limit`; 0 when even one doesn't. */
export function mostCopies(boxes: Box[], plate: PlateArea, limit: number): number {
  let best = 0;
  while (best < limit && copiesFit(boxes, best + 1, plate)) best++;
  return best;
}

/**
 * The plate with room kept at its right for the prime tower (its width and a margin each side), so copies never
 * stand where the tower does.
 */
export function withTowerRoom(plate: PlateArea, towerWidth: number): PlateArea {
  return { ...plate, maxX: plate.maxX - towerWidth - TOWER_ROOM };
}

/** Space between the tower and the copies beside it, and the tower and the plate's edge, in mm. */
export const TOWER_ROOM = 16;

/**
 * What Bambu Studio sizes a plate's prime tower by, from the settings the file carries (`PartPlate::
 * estimate_wipe_tower_size`, a rib-wall tower): how many filaments the plate prints, its tallest object, and the
 * purge and tower settings.
 */
export interface TowerSizing {
  filaments: number;
  /** The printer's extruders: the X2D's two each purge a whole filament change. */
  extruders: number;
  /** The tallest object, mm. */
  height: number;
  layerHeight: number;
  /** mm³ purged into the tower at each change (`filament_prime_volume`, the process's `prime_volume` read over it). */
  primeVolume: number;
  /** mm of filament cut and pushed out at a change on a two-extruder printer (`filament_change_length`). */
  changeLength: number;
  diameter: number;
  /** `prime_tower_infill_gap`, as a fraction (150% → 1.5). */
  infillGap: number;
  /** `wipe_tower_rib_width` and `wipe_tower_extra_rib_length`, mm. */
  ribWidth: number;
  extraRib: number;
  /** `prime_tower_brim_width`, mm; below 0, Studio's own by height. */
  brimWidth: number;
}

/** The least depth Studio gives a tower as tall as its tallest object (`WipeTower::min_depth_per_height`). */
function leastTowerDepth(height: number): number {
  for (const [upTo, depth] of [
    [5, 5],
    [100, 20],
    [250, 40],
    [350, 60],
  ] as const) {
    if (upTo >= height) return depth;
  }
  return 60;
}

/**
 * Bambu Studio's own size of the tower it draws for a sliced file, and keeps when the plate is sliced again: a square
 * `side` mm across from the volume purged into it, and its `brim` around it. It is bigger than the tower the engine
 * prints (Studio 2.09.02.62 drew xixa's four-filament file's 47.0 mm with a 2.3 mm brim, the G-code's is 31 mm), and
 * it must fit on the plate where the file says the tower is.
 */
export function studioTower(sizing: TowerSizing): { side: number; brim: number } {
  const { filaments, extruders, height } = sizing;
  const changeVolume = (sizing.changeLength * Math.PI * sizing.diameter * sizing.diameter) / 4;
  const changes = extruders === 2 ? filaments : filaments - 1;
  const volume = sizing.primeVolume * changes + (extruders === 2 ? changeVolume * Math.floor(filaments / 2) : 0);
  const fromVolume = Math.sqrt((volume / sizing.layerHeight) * sizing.infillGap);
  const depth = Math.max(leastTowerDepth(height), fromVolume);
  const rib = Math.min(sizing.ribWidth, depth / 2);
  const side = rib / Math.SQRT2 + Math.max(depth + sizing.extraRib, fromVolume);
  const brim = sizing.brimWidth >= 0 ? sizing.brimWidth : height < 100 ? (height / 100) * 8 : 8;
  return { side, brim };
}

/** Space kept between the tower's brim (as Studio sizes it) and the plate's edges, in mm. */
export const TOWER_EDGE = 10;
/** Space kept between the tower's brim and the objects, in mm. */
export const TOWER_GAP = 5;

/**
 * Where the prime tower goes once two filaments print (its front left corner, `wipe_tower_x`/`_y`, in mm): where the
 * project put it, else the first corner of the plate that no object comes near (the back right first, where Bambu
 * Studio puts it). The tower there is the larger of the engine's (`width` wide, up to 50 mm deep without `sizing`)
 * and Bambu Studio's own (`studioTower`), with its brim kept `TOWER_EDGE` in from every edge and `TOWER_GAP` from
 * every object.
 */
export function towerSpot(
  boxes: Box[],
  plate: PlateArea,
  width: number,
  project?: { x: number; y: number },
  sizing?: TowerSizing,
): { x: number; y: number } {
  if (project) return project;
  const studio = sizing ? studioTower(sizing) : { side: 0, brim: 0 };
  const across = Math.max(width, studio.side);
  const deep = sizing ? studio.side : 50;
  const brim = studio.brim;
  const left = plate.minX + TOWER_EDGE + brim;
  const right = plate.maxX - TOWER_EDGE - brim - across;
  const front = plate.minY + TOWER_EDGE + brim;
  const back = plate.maxY - TOWER_EDGE - brim - deep;
  const corners = [
    { x: right, y: back },
    { x: left, y: back },
    { x: right, y: front },
    { x: left, y: front },
  ];
  const clear = (spot: { x: number; y: number }) =>
    boxes.every(
      (box) =>
        box.max[0] + TOWER_GAP + brim < spot.x ||
        box.min[0] - TOWER_GAP - brim > spot.x + across ||
        box.max[1] + TOWER_GAP + brim < spot.y ||
        box.min[1] - TOWER_GAP - brim > spot.y + deep,
    );
  return corners.find(clear) ?? (corners[0] as { x: number; y: number });
}

/** The name of copy number `n` (from 1, the first keeps the object's own): "Key tag (2)". */
export const copyName = (name: string, n: number) => (n <= 1 ? name : `${name} (${n})`);

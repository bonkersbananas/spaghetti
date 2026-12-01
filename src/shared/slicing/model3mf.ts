import { unzipSync } from "fflate";
import { boundsOf, plateArea, translate } from "./arrange.ts";
import type { Config } from "./gcode3mf.ts";
import { type ModelPaint, paintCodeStates } from "./paint.ts";
import { inflateEntry, inflateWhole, listZip } from "./zip-stream.ts";

/**
 * Reads the geometry of a `.3mf` that has no G-code: a Bambu Studio or Orca project, or a plain 3MF from anywhere
 * else (PrusaSlicer, Fusion, a model site). Every printable object becomes one triangle soup in plate coordinates
 * (millimetres, the build item's transform applied). For a Bambu or Orca project with plates, only the objects of
 * one plate are read (the first, unless asked for another), moved from the plate's spot in Bambu's grid onto the
 * bed, and its settings come along. Never throws: a file it can't read gives a reason.
 */

/** One plate of a Bambu or Orca project. */
export interface ModelPlate {
  /** The project's own number for it (1 is the first): what Bambu Studio shows as "01". */
  index: number;
  /** What the project calls it; empty when it doesn't (as most don't). */
  name: string;
  /** The names of the objects on it, in the file's order. */
  objects: string[];
  /** The top of its tallest object, in mm. */
  height: number;
  /** Where its picture is in the file (Metadata/plate_N.png), when it has one: see readModelPlatePicture. */
  picture?: string;
}

/** A colour a model brings: lowercase "#rrggbb" (alpha dropped) and the name the file gives it, when it does. */
export interface ModelColour {
  hex: string;
  name?: string;
}

/** The triangles `from` (the first) `to` (past the last) of an object's `positions` that print in one colour. */
export interface ModelColourRun {
  from: number;
  to: number;
  colour: ModelColour;
}

export interface ModelObject {
  name: string;
  /** Nine floats a triangle, in mm, where the file puts it. */
  positions: Float32Array;
  /** The filament the project gives it (1 is the first), when it says. */
  extruder?: number;
  /**
   * When a project's object is made of parts that print in different filaments: each part, in the object's order of
   * them, as the triangles of `positions` it is (its own and its sub-parts', one after another).
   */
  parts?: ModelPart[];
  /**
   * A project's painted colours on it (each painted triangle's `paint_color`, as Orca reads it), when it has any:
   * codes that aren't ones, or paint nothing, are left out, as Orca leaves them.
   */
  paint?: ModelPaint;
  /**
   * A project's supports painted on it (each painted triangle's `paint_supports`: state 1 enforces support there, 2
   * blocks it), when it has any; codes that aren't ones, or paint nothing or a state past 2, are left out.
   */
  supports?: ModelPaint;
  /**
   * A project's seams painted on it (each painted triangle's `paint_seam`: state 1 enforces the seam there, 2 blocks
   * it), when it has any; codes that aren't ones, or paint nothing or a state past 2, are left out.
   */
  seams?: ModelPaint;
  /**
   * The colours the model gives it, as runs of its triangles in order (one run covering all of them when it is one
   * colour; triangles in none have no colour of their own). From the 3MF core's `basematerials` an object (or the
   * component it comes through) points at, or, in a Bambu or Orca project, from the colour of the filament it prints
   * in. A colour on single triangles (`colorgroup`) and painted colours aren't read here.
   */
  colours?: ModelColourRun[];
}

/** A part of an object: its triangles `from` (the first) `to` (past the last), and its filament, when it says. */
export interface ModelPart {
  from: number;
  to: number;
  /** Its own filament (1 is the first), else its object's. */
  extruder?: number;
}

export interface Model3mf {
  objects: ModelObject[];
  /** A Bambu Studio or Orca project: its objects sit on its plate as laid out, and it may carry settings. */
  project: boolean;
  /** The project's settings (Metadata/project_settings.config), when it has them. */
  settings?: Config;
  /** True when the file has sliced G-code: then it isn't ours to slice. */
  sliced: boolean;
  /** Every plate of a project that lists them (one or more, in order); none for any other file. */
  plates: ModelPlate[];
  /** The plate `objects` are of: its `index`; 0 when the file has no plates. */
  plate: number;
}

export interface ReadOptions {
  /** The plate to read (a `ModelPlate.index`); the first when absent or not one of them. */
  plate?: number;
  /**
   * The most triangles the plate asked for may have (a phone's limit, shared/slicing/model-weight.ts): past it, the
   * read ends with "too-detailed". The other plates' meshes are read too, up to four times as many in all, past which
   * reading stops before it holds more.
   */
  most?: number;
}

/** "too-detailed": more triangles than `ReadOptions.most`. */
export type Model3mfProblem = "not-3mf" | "no-objects" | "too-detailed";

/** How many times `ReadOptions.most` the whole file's meshes may hold, all plates together. */
const READ_ALL_FACTOR = 4;

/** Thrown inside the reading when the whole file's triangles go past READ_ALL_FACTOR × `ReadOptions.most`. */
class TooDetailed extends Error {}

const UNITS: Record<string, number> = {
  micron: 0.001,
  millimeter: 1,
  centimeter: 10,
  inch: 25.4,
  foot: 304.8,
  meter: 1000,
};

type Matrix = [number, number, number, number, number, number, number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

/** "m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32" (3MF's row-vector 4×3). */
function matrix(text: string | undefined): Matrix {
  if (!text) return IDENTITY;
  const values = text.trim().split(/\s+/).map(Number);
  return values.length === 12 && values.every(Number.isFinite) ? (values as Matrix) : IDENTITY;
}

/** a then b: a point goes through a first. */
function multiply(a: Matrix, b: Matrix): Matrix {
  const at = (m: Matrix, index: number) => m[index] as number;
  const out = new Array<number>(12);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) {
      out[row * 3 + col] =
        at(a, row * 3) * at(b, col) +
        at(a, row * 3 + 1) * at(b, 3 + col) +
        at(a, row * 3 + 2) * at(b, 6 + col) +
        (row < 3 ? 0 : at(b, 9 + col));
    }
  }
  return out as Matrix;
}

function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of tag.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)) out[match[1] as string] = match[2] as string;
  return out;
}

/** "#D2281EFF", "#d2281e" or "D2281E" as "#d2281e" (alpha dropped); undefined for anything else. */
export function colourHex(text: string | undefined): string | undefined {
  const match = /^#?([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec((text ?? "").trim());
  return match ? `#${(match[1] as string).toLowerCase()}` : undefined;
}

/** The `basematerials` groups of one model file: id, then each base's colour in order (undefined: unreadable). */
function readMaterials(text: string): Map<string, (ModelColour | undefined)[]> {
  const groups = new Map<string, (ModelColour | undefined)[]>();
  for (const match of text.matchAll(/<(?:\w+:)?basematerials\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?basematerials>/g)) {
    const id = attributes(match[1] as string).id;
    if (id === undefined) continue;
    const bases: (ModelColour | undefined)[] = [];
    for (const base of (match[2] as string).matchAll(/<(?:\w+:)?base\b[^>]*>/g)) {
      const attrs = attributes(base[0]);
      const hex = colourHex(attrs.displaycolor);
      const name = attrs.name?.trim();
      bases.push(hex ? { hex, ...(name ? { name: decodeXml(name) } : {}) } : undefined);
    }
    groups.set(id, bases);
  }
  return groups;
}

function decodeXml(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

interface Mesh {
  vertices: Float64Array;
  /** Corner indices, three a triangle (-1 where a file wrote something else). */
  triangles: Int32Array;
  /** Painted triangles' codes (`paint_color`), by their index in the mesh. */
  paint?: Map<number, string>;
  /** Triangles' painted supports' codes (`paint_supports`), by their index in the mesh. */
  supports?: Map<number, string>;
  /** Triangles' painted seams' codes (`paint_seam`), by their index in the mesh. */
  seams?: Map<number, string>;
}

interface ObjectDef {
  id: string;
  name?: string;
  /** The colour its `pid` and `pindex` point at, in this file's `basematerials`. */
  colour?: ModelColour;
  type: string;
  mesh?: Mesh;
  components: { file: string; id: string; transform: Matrix }[];
}

/** The objects of one model file, by id. */
function readModelFile(text: string, file: string, scale: { value: number }, meshes: Mesh[]): Map<string, ObjectDef> {
  const objects = new Map<string, ObjectDef>();
  const materials = readMaterials(text);
  const unit = /<model\b[^>]*\bunit\s*=\s*"([^"]+)"/.exec(text)?.[1];
  if (unit && UNITS[unit] !== undefined && file === "3D/3dmodel.model") scale.value = UNITS[unit] as number;
  let at = 0;
  for (;;) {
    const start = text.indexOf("<object", at);
    if (start < 0) break;
    const headEnd = text.indexOf(">", start);
    if (headEnd < 0) break;
    const head = text.slice(start, headEnd + 1);
    const attrs = attributes(head);
    const selfClosing = head.endsWith("/>");
    const end = selfClosing ? headEnd + 1 : text.indexOf("</object>", headEnd);
    if (end < 0) break;
    const body = selfClosing ? "" : text.slice(headEnd + 1, end);
    at = end + 1;
    const def: ObjectDef = { id: attrs.id ?? "", type: attrs.type ?? "model", components: [] };
    if (attrs.name) def.name = attrs.name;
    const own = attrs.pid === undefined ? undefined : materials.get(attrs.pid)?.[Number(attrs.pindex ?? 0)];
    if (own) def.colour = own;
    // The mesh was read as the file streamed by (GeometryReader): its place says which.
    const ref = /<mesh ref="(\d+)"\/>/.exec(body);
    if (ref) def.mesh = meshes[Number(ref[1])];
    for (const match of body.matchAll(/<component\b[^>]*>/g)) {
      const c = attributes(match[0]);
      const path = (c["p:path"] ?? c.path ?? "").replace(/^\/+/, "");
      def.components.push({ file: path || file, id: c.objectid ?? "", transform: matrix(c.transform) });
    }
    objects.set(def.id, def);
  }
  return objects;
}

/** A list of numbers that grows as it is read, in a typed array (a JS array of numbers takes twice the room or more). */
class Grow<T extends Float64Array | Float32Array | Int32Array> {
  array: T;
  length = 0;
  private readonly make: (size: number) => T;
  /** `size`: how many it will hold, when that is known (a multiple of 3). */
  constructor(make: (size: number) => T, size = 1023) {
    this.make = make;
    this.array = make(Math.max(size, 3));
  }
  push3(a: number, b: number, c: number) {
    if (this.length + 3 > this.array.length) {
      const bigger = this.make(this.array.length * 2);
      bigger.set(this.array);
      this.array = bigger;
    }
    this.array[this.length] = a;
    this.array[this.length + 1] = b;
    this.array[this.length + 2] = c;
    this.length += 3;
  }
  /** What was read, in an array of its own size (the one it grew in goes). */
  done(): T {
    return (this.length === this.array.length ? this.array : this.array.slice(0, this.length)) as T;
  }
}

const isSpace = (char: string) => char === " " || char === "\t" || char === "\n" || char === "\r";

/**
 * Reads one model file's XML a piece at a time as it is unpacked: each `<mesh>`'s vertices and triangles go straight
 * into typed arrays, and what is left (objects, components, materials, build items: a few kB) is kept as text, each
 * mesh standing there as `<mesh ref="N"/>`. A 3MF's geometry is most of its XML, so the text is never held whole: a
 * 17 MB file's 150 MB of it took over a gigabyte to read as one string (December 2026, a phone's page died of it).
 */
class GeometryReader {
  readonly meshes: Mesh[] = [];
  /** Triangles still allowed, shared by the readers of one file's model files (Infinity: no limit). */
  private readonly left: { triangles: number };
  private readonly kept: string[] = [];
  private carry = "";
  private mesh: {
    vertices: Grow<Float64Array>;
    triangles: Grow<Int32Array>;
    paint: Map<number, string>;
    supports: Map<number, string>;
    seams: Map<number, string>;
  } | null = null;
  private readonly decoder = new TextDecoder();

  constructor(left: { triangles: number }) {
    this.left = left;
  }

  push(bytes: Uint8Array, final = false) {
    this.read(this.carry + this.decoder.decode(bytes, { stream: !final }), final);
  }

  /** The XML without its meshes' bodies. */
  text(): string {
    if (this.carry) this.read(this.carry, true);
    this.carry = "";
    return this.kept.join("");
  }

  private read(text: string, final: boolean) {
    let at = 0;
    for (;;) {
      if (!this.mesh) {
        const start = text.indexOf("<mesh", at);
        if (start < 0) {
          // "<mes" may end this piece: it is kept for the next.
          const keep = final ? text.length : Math.max(at, text.length - 5);
          this.kept.push(text.slice(at, keep));
          at = keep;
          break;
        }
        const end = text.indexOf(">", start);
        if (end < 0 || start + 5 >= text.length) {
          this.kept.push(text.slice(at, final ? text.length : start));
          at = final ? text.length : start;
          break;
        }
        const next = text.charAt(start + 5);
        if (!(isSpace(next) || next === ">" || next === "/")) {
          // <meshes…> or some other name that starts the same.
          this.kept.push(text.slice(at, start + 5));
          at = start + 5;
          continue;
        }
        this.kept.push(text.slice(at, start), `<mesh ref="${this.meshes.length}"/>`);
        at = end + 1;
        if (text.charAt(end - 1) === "/") {
          this.meshes.push({ vertices: new Float64Array(0), triangles: new Int32Array(0) });
          continue;
        }
        this.mesh = {
          vertices: new Grow((size) => new Float64Array(size)),
          triangles: new Grow((size) => new Int32Array(size)),
          paint: new Map(),
          supports: new Map(),
          seams: new Map(),
        };
        continue;
      }
      const start = text.indexOf("<", at);
      if (start < 0) {
        at = text.length;
        break;
      }
      const end = text.indexOf(">", start);
      if (end < 0) {
        at = final ? text.length : start;
        break;
      }
      at = end + 1;
      const tag = text.slice(start, end);
      if (tag.startsWith("</mesh")) {
        this.endMesh();
        continue;
      }
      if (tag.startsWith("<vertex")) {
        const next = tag.charAt(7);
        if (isSpace(next) || next === "/")
          this.mesh.vertices.push3(number(tag, "x"), number(tag, "y"), number(tag, "z"));
        continue;
      }
      if (tag.startsWith("<triangle")) {
        const next = tag.charAt(9);
        if (!(isSpace(next) || next === "/")) continue;
        if (--this.left.triangles < 0) throw new TooDetailed();
        const index = this.mesh.triangles.length / 3;
        // Bambu Studio and Orca write a painted triangle's colours in its `paint_color`, its supports in
        // `paint_supports`, its seam in `paint_seam`.
        const colour = code(tag, "paint_color");
        if (colour) this.mesh.paint.set(index, colour);
        const support = code(tag, "paint_supports");
        if (support) this.mesh.supports.set(index, support);
        const seam = code(tag, "paint_seam");
        if (seam) this.mesh.seams.set(index, seam);
        this.mesh.triangles.push3(corner(tag, "v1"), corner(tag, "v2"), corner(tag, "v3"));
      }
    }
    this.carry = text.slice(at);
    // A mesh the file never closed still counts, as a whole file read in one piece would have it.
    if (final && this.mesh) this.endMesh();
  }

  private endMesh() {
    const mesh = this.mesh;
    if (!mesh) return;
    this.mesh = null;
    this.meshes.push({
      vertices: mesh.vertices.done(),
      triangles: mesh.triangles.done(),
      ...(mesh.paint.size ? { paint: mesh.paint } : {}),
      ...(mesh.supports.size ? { supports: mesh.supports } : {}),
      ...(mesh.seams.size ? { seams: mesh.seams } : {}),
    });
  }
}

/** A number attribute of a tag (NaN when it has none). */
function number(tag: string, name: string) {
  const at = tag.indexOf(` ${name}="`);
  if (at < 0) return Number.NaN;
  const from = at + name.length + 3;
  return Number(tag.slice(from, tag.indexOf('"', from)));
}

/** A triangle's corner: a vertex's index, or -1 when the file wrote something else. */
function corner(tag: string, name: string) {
  const value = number(tag, name);
  return Number.isInteger(value) && value >= 0 && value <= 0x7fffffff ? value : -1;
}

/** The code a triangle's attribute holds, if it has one. */
function code(tag: string, name: string) {
  const at = tag.indexOf(` ${name}="`);
  if (at < 0) return "";
  const from = at + name.length + 3;
  return tag.slice(from, tag.indexOf('"', from));
}

/** The most a project's settings file may unpack to (the biggest real ones are a few MB). */
const SETTINGS_BYTES = 32 * 1024 * 1024;

export function readModel3mf(input: Uint8Array, options: ReadOptions = {}): Model3mf | Model3mfProblem {
  const entries = listZip(input);
  if (!entries) return "not-3mf";
  // Geometry as it unpacks, a piece at a time (GeometryReader), and the few settings files; never the G-code or
  // pictures, which only say it was sliced.
  const models = new Map<string, { text: string; meshes: Mesh[] }>();
  const files: Record<string, Uint8Array> = {};
  let sliced = false;
  // Every plate's meshes are read (the others for their heights), up to a few times the limit in all: past that, a
  // phone would hold more than it slices whatever the plate.
  const left = { triangles: options.most === undefined ? Number.POSITIVE_INFINITY : options.most * READ_ALL_FACTOR };
  try {
    for (const entry of entries) {
      if (/^Metadata\/plate_\d+\.gcode$/.test(entry.name)) sliced = true;
      if (/\.model$/i.test(entry.name)) {
        const reader = new GeometryReader(left);
        inflateEntry(input, entry, (piece) => reader.push(piece));
        reader.push(new Uint8Array(0), true);
        models.set(entry.name, { text: reader.text(), meshes: reader.meshes });
      } else if (/^Metadata\/(model|project)_settings\.config$/.test(entry.name)) {
        const bytes = inflateWhole(input, entry, SETTINGS_BYTES);
        if (bytes) files[entry.name] = bytes;
      }
    }
  } catch (error) {
    return error instanceof TooDetailed ? "too-detailed" : "not-3mf";
  }
  const names = [...models.keys()];
  const root = names.find((name) => name.toLowerCase() === "3d/3dmodel.model");
  if (!root) return "not-3mf";

  const scale = { value: 1 };
  const byFile = new Map<string, Map<string, ObjectDef>>();
  const modelFile = (name: string) => {
    let objects = byFile.get(name);
    if (!objects) {
      const model = models.get(name) ?? models.get(names.find((n) => n.toLowerCase() === name.toLowerCase()) ?? "");
      objects = model ? readModelFile(model.text, name, scale, model.meshes) : new Map();
      byFile.set(name, objects);
    }
    return objects;
  };
  const rootObjects = modelFile(root);
  const rootText = (models.get(root) as { text: string }).text;
  const items = [...rootText.matchAll(/<item\b[^>]*>/g)].map((match) => attributes(match[0]));

  // Bambu and Orca projects: names, extruders and part kinds in model_settings.config, plates in it too.
  const settingsText = files["Metadata/model_settings.config"];
  const project = settingsText !== undefined;
  const objectInfo = new Map<
    string,
    { name?: string; extruder?: number; skipParts: Set<string>; partExtruders: Map<string, number> }
  >();
  /** The plates a project lists, and which plate each object's instance (object id, then ":", then its number) is on. */
  const plateList: (ModelPlate & { name: string })[] = [];
  const plateOf = new Map<string, number>();
  if (settingsText) {
    const text = new TextDecoder().decode(settingsText);
    for (const match of text.matchAll(/<object\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/object>/g)) {
      const body = match[2] as string;
      const meta = (scope: string, key: string) =>
        new RegExp(`<metadata\\s+key="${key}"\\s+value="([^"]*)"`).exec(scope)?.[1];
      const head = body.split("<part")[0] ?? "";
      const skipParts = new Set<string>();
      const partExtruders = new Map<string, number>();
      // Each part, with its settings when it has any (`<part …/>` has none).
      for (const part of body.matchAll(/<part\s+id="([^"]+)"\s+subtype="([^"]+)"[^>]*?(?:\/>|>([\s\S]*?)<\/part>)/g)) {
        if (part[2] !== "normal_part") skipParts.add(part[1] as string);
        const own = Number(meta(part[3] ?? "", "extruder"));
        if (Number.isInteger(own) && own > 0) partExtruders.set(part[1] as string, own);
      }
      const extruder = Number(meta(head, "extruder"));
      objectInfo.set(match[1] as string, {
        name: meta(head, "name"),
        ...(Number.isInteger(extruder) && extruder > 0 ? { extruder } : {}),
        skipParts,
        partExtruders,
      });
    }
    for (const match of text.matchAll(/<plate>([\s\S]*?)<\/plate>/g)) {
      const body = match[1] as string;
      const meta = (scope: string, key: string) =>
        new RegExp(`<metadata\\s+key="${key}"\\s+value="([^"]*)"`).exec(scope)?.[1];
      const index = Number(meta(body.split("<model_instance")[0] ?? "", "plater_id"));
      if (!Number.isInteger(index) || index < 1 || plateList.some((plate) => plate.index === index)) continue;
      for (const instance of body.matchAll(/<model_instance>([\s\S]*?)<\/model_instance>/g)) {
        const object = meta(instance[1] as string, "object_id");
        if (object !== undefined) plateOf.set(`${object}:${meta(instance[1] as string, "instance_id") ?? 0}`, index);
      }
      const picture = meta(body, "thumbnail_file") ?? meta(body, "top_file");
      plateList.push({
        index,
        name: decodeXml(meta(body, "plater_name") ?? "").trim(),
        objects: [],
        height: 0,
        ...(picture ? { picture } : {}),
      });
    }
    plateList.sort((a, b) => a.index - b.index);
  }

  // The colours of the filaments a project lists, filament 1 first.
  let settings: Config | undefined;
  const projectSettings = files["Metadata/project_settings.config"];
  if (projectSettings) {
    try {
      const parsed: unknown = JSON.parse(new TextDecoder().decode(projectSettings));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && Object.keys(parsed).length > 0) {
        settings = parsed as Config;
      }
    } catch {
      // Settings we can't read: the defaults slice it.
    }
  }
  const filamentColours = [settings?.filament_colour ?? []].flat().map((hex) => colourHex(hex));

  // Bambu lays its plates out in a grid, columns left to right and rows going down (y falling), each 1.2 bed
  // sizes from the next: a plate's objects sit at its grid spot, and go back to the first plate's when sliced.
  let bed = plateArea(settings?.printable_area, undefined);
  // A printable area without a readable corner gives no bed size: the X2D's (and Bambu's default) 256 mm does.
  if (!(bed.maxX > bed.minX && bed.maxY > bed.minY)) bed = plateArea(undefined, undefined);
  const columns = gridColumns(plateList.length);
  const chosen = plateList.find((plate) => plate.index === options.plate) ?? plateList[0];
  const out: ModelObject[] = [];
  const instances = new Map<string, number>();
  // The triangles of the plate asked for so far, against `options.most`.
  let chosenTriangles = 0;
  for (const item of items) {
    const id = item.objectid ?? "";
    const instance = instances.get(id) ?? 0;
    instances.set(id, instance + 1);
    if (item.printable === "0") continue;
    const plateIndex = plateOf.get(`${id}:${instance}`);
    if (plateList.length > 0 && plateIndex === undefined) continue;
    const def = rootObjects.get(id);
    if (!def || (def.type !== "model" && def.type !== "")) continue;
    const info = objectInfo.get(id);
    // Which part each run of triangles is of: the object's own component it comes through (null: the object's own).
    const runs: { part: string | null; from: number; to: number; colour?: ModelColour }[] = [];
    const painted: Painted = { triangles: [], codes: [] };
    const supported: Painted = { triangles: [], codes: [] };
    const seamed: Painted = { triangles: [], codes: [] };
    const walk = (
      object: ObjectDef,
      transform: Matrix,
      depth: number,
      part: string | null,
      inherited: ModelColour | undefined,
      onMesh: (mesh: Mesh, transform: Matrix, part: string | null, colour: ModelColour | undefined) => void,
    ) => {
      if (depth > 8) return;
      // An object's own colour covers what is under it, unless that has one of its own.
      const colour = object.colour ?? inherited;
      if (object.mesh) onMesh(object.mesh, transform, part, colour);
      for (const component of object.components) {
        if (info?.skipParts.has(component.id)) continue;
        const child = modelFile(component.file).get(component.id);
        if (child && (child.type === "model" || child.type === "")) {
          walk(child, multiply(component.transform, transform), depth + 1, part ?? component.id, colour, onMesh);
        }
      }
    };
    // Counted first, so the object's positions are one array of their size, never grown (and copied) on the way.
    let most = 0;
    walk(def, matrix(item.transform), 0, null, undefined, (mesh) => {
      most += (mesh.triangles.length / 3) * 9;
    });
    // The limit is on what is read for: the plate asked for (the other plates' objects are only measured).
    const onPlate = plateList.length === 0 || plateList.find((candidate) => candidate.index === plateIndex) === chosen;
    if (onPlate && options.most !== undefined) {
      chosenTriangles += most / 9;
      if (chosenTriangles > options.most) return "too-detailed";
    }
    const triangles = new Grow((size) => new Float32Array(size), most);
    walk(def, matrix(item.transform), 0, null, undefined, (mesh, transform, part, colour) => {
      const from = triangles.length / 9;
      appendMesh(mesh, transform, scale.value, triangles, painted, supported, seamed);
      if (triangles.length / 9 > from)
        runs.push({ part, from, to: triangles.length / 9, ...(colour ? { colour } : {}) });
    });
    if (!triangles.length) continue;
    const parts = partsOf(runs, info);
    const paint = paintOf(painted);
    const supports = paintOf(supported, SUPPORT_STATES);
    const seams = paintOf(seamed, SUPPORT_STATES);
    const plate = plateList.find((candidate) => candidate.index === plateIndex);
    const positions = triangles.done();
    if (plate) {
      const spot = plateList.indexOf(plate);
      translate(
        positions,
        -(spot % columns) * 1.2 * (bed.maxX - bed.minX),
        Math.floor(spot / columns) * 1.2 * (bed.maxY - bed.minY),
        0,
      );
    }
    const name = info?.name || def.name || `Object ${out.length + 1}`;
    if (plate) {
      plate.objects.push(name);
      plate.height = Math.max(plate.height, boundsOf(positions).max[2]);
    }
    if (plate !== chosen) continue;
    const colours = coloursOf(runs, info, filamentColours, project);
    out.push({
      name,
      positions,
      ...(info?.extruder ? { extruder: info.extruder } : {}),
      ...(parts ? { parts } : {}),
      ...(paint ? { paint } : {}),
      ...(supports ? { supports } : {}),
      ...(seams ? { seams } : {}),
      ...(colours ? { colours } : {}),
    });
  }
  if (!out.length) return "no-objects";
  return {
    objects: out,
    project,
    ...(settings ? { settings } : {}),
    sliced,
    plates: plateList,
    plate: chosen?.index ?? 0,
  };
}

/** How many columns Bambu Studio's grid of `count` plates has: the square root, rounded, and one more if that fell short. */
function gridColumns(count: number): number {
  const root = Math.sqrt(count);
  const rounded = Math.round(root);
  return Math.max(1, root > rounded ? rounded + 1 : rounded);
}

/** A plate's picture out of a project (`ModelPlate.picture`'s path): the PNG's bytes, if the file has it. */
export function readModelPlatePicture(input: Uint8Array, picture: string): Uint8Array | undefined {
  try {
    const found = unzipSync(input, { filter: (entry) => entry.name === picture });
    return found[picture];
  } catch {
    return undefined;
  }
}

/**
 * The colours an object's triangles print in, as runs (neighbours of one colour joined). A Bambu or Orca project
 * prints each part in its filament, so there the filament's colour is the part's; any other file says its own, in the
 * materials its objects point at. Triangles that have none are left out of the runs.
 */
function coloursOf(
  runs: { part: string | null; from: number; to: number; colour?: ModelColour }[],
  info: { extruder?: number; partExtruders: Map<string, number> } | undefined,
  filamentColours: (string | undefined)[],
  project: boolean,
): ModelColourRun[] | undefined {
  const out: ModelColourRun[] = [];
  for (const run of runs) {
    const extruder = (run.part === null ? undefined : info?.partExtruders.get(run.part)) ?? info?.extruder ?? 1;
    const hex = project ? filamentColours[extruder - 1] : undefined;
    const colour = hex ? { hex } : run.colour;
    if (!colour) continue;
    const last = out[out.length - 1];
    if (last && last.to === run.from && last.colour.hex === colour.hex && last.colour.name === colour.name) {
      last.to = run.to;
    } else out.push({ from: run.from, to: run.to, colour });
  }
  return out.length ? out : undefined;
}

/**
 * An object's parts, when they print in different filaments (else undefined): each run of triangles of one part,
 * runs of the same part one after another joined, with the part's filament (its own, else the object's).
 */
function partsOf(
  runs: { part: string | null; from: number; to: number }[],
  info: { extruder?: number; partExtruders: Map<string, number> } | undefined,
): ModelPart[] | undefined {
  const extruderOf = (part: string | null) =>
    (part === null ? undefined : info?.partExtruders.get(part)) ?? info?.extruder;
  const parts: (ModelPart & { part: string | null })[] = [];
  for (const run of runs) {
    const last = parts[parts.length - 1];
    if (last && last.part === run.part && last.to === run.from) {
      last.to = run.to;
      continue;
    }
    const extruder = extruderOf(run.part);
    parts.push({ part: run.part, from: run.from, to: run.to, ...(extruder ? { extruder } : {}) });
  }
  const filaments = new Set(parts.map((part) => part.extruder ?? 1));
  if (filaments.size < 2) return undefined;
  return parts.map(({ from, to, extruder }) => ({ from, to, ...(extruder ? { extruder } : {}) }));
}

/** An object's painted triangles as they are read: each one's index in the object, and its code. */
interface Painted {
  triangles: number[];
  codes: string[];
}

/** The states painted supports and seams have: 1 enforces, 2 blocks. */
const SUPPORT_STATES = 2;

/** The paint of an object, its codes checked (none: undefined): states past `highest` aren't its kind's. */
function paintOf(painted: Painted, highest?: number): ModelPaint | undefined {
  const triangles: number[] = [];
  const ends: number[] = [];
  let codes = "";
  for (const [index, code] of painted.codes.entries()) {
    const states = paintCodeStates(code);
    // A code Orca can't read, or one that paints nothing (state 0 only): the triangle is the object's own.
    if (states === null || states <= 1) continue;
    if (highest !== undefined && states >= 2 ** (highest + 1)) continue;
    triangles.push(painted.triangles[index] as number);
    codes += code;
    ends.push(codes.length);
  }
  if (!triangles.length) return undefined;
  return { triangles: Uint32Array.from(triangles), codes, ends: Uint32Array.from(ends) };
}

function appendMesh(
  mesh: Mesh,
  m: Matrix,
  scale: number,
  out: Grow<Float32Array>,
  painted?: Painted,
  supported?: Painted,
  seamed?: Painted,
) {
  const v = mesh.vertices;
  const t = mesh.triangles;
  const count = v.length / 3;
  for (let i = 0; i + 2 < t.length; i += 3) {
    const a = t[i] as number;
    const b = t[i + 1] as number;
    const c = t[i + 2] as number;
    // A corner that isn't one of the mesh's vertices leaves the triangle out.
    if (a < 0 || b < 0 || c < 0 || a >= count || b >= count || c >= count) continue;
    const code = mesh.paint?.get(i / 3);
    if (code !== undefined && painted) {
      painted.triangles.push(out.length / 9);
      painted.codes.push(code);
    }
    const support = mesh.supports?.get(i / 3);
    if (support !== undefined && supported) {
      supported.triangles.push(out.length / 9);
      supported.codes.push(support);
    }
    const seam = mesh.seams?.get(i / 3);
    if (seam !== undefined && seamed) {
      seamed.triangles.push(out.length / 9);
      seamed.codes.push(seam);
    }
    for (const index of [a, b, c]) {
      const x = (v[index * 3] as number) * scale;
      const y = (v[index * 3 + 1] as number) * scale;
      const z = (v[index * 3 + 2] as number) * scale;
      out.push3(
        x * m[0] + y * m[3] + z * m[6] + m[9] * scale,
        x * m[1] + y * m[4] + z * m[7] + m[10] * scale,
        x * m[2] + y * m[5] + z * m[8] + m[11] * scale,
      );
    }
  }
}

/** The biggest own picture taken from a model (the server keeps plate pictures up to 4 MB). */
const OWN_PICTURE_BYTES = 4 * 1024 * 1024;

/**
 * The picture a 3MF carries of itself, without reading its meshes: a project's first plate (Metadata/plate_1.png),
 * else the package's thumbnail (named in _rels/.rels, as the 3MF core has it). Undefined when it has none, or it
 * isn't a PNG or JPEG. For a card whose model isn't sliced here (too detailed for a phone): photos first.
 */
export function readOwnPicture(input: Uint8Array): { bytes: Uint8Array; type: "image/png" | "image/jpeg" } | undefined {
  try {
    const entries = listZip(input);
    if (!entries) return undefined;
    const byName = new Map(entries.map((entry) => [entry.name.toLowerCase(), entry]));
    const names = ["metadata/plate_1.png"];
    const rels = byName.get("_rels/.rels");
    const relsBytes = rels && inflateWhole(input, rels, 256 * 1024);
    if (relsBytes) {
      for (const match of new TextDecoder().decode(relsBytes).matchAll(/<Relationship\b[^>]*>/g)) {
        const attrs = attributes(match[0]);
        if (/\/thumbnail$/i.test(attrs.Type ?? "") && attrs.Target)
          names.push(attrs.Target.replace(/^\/+/, "").toLowerCase());
      }
    }
    names.push("metadata/thumbnail.png");
    for (const name of names) {
      const entry = byName.get(name);
      const type = /\.png$/.test(name) ? "image/png" : /\.jpe?g$/.test(name) ? "image/jpeg" : undefined;
      if (!entry || !type) continue;
      const bytes = inflateWhole(input, entry, OWN_PICTURE_BYTES);
      if (bytes?.length) return { bytes, type };
    }
  } catch {
    // A picture it can't give: the card's blank tile.
  }
  return undefined;
}

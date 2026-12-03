import { Inflate, strFromU8, strToU8, zipSync } from "fflate";
import { PRESET_HEADER_KEYS, withStudioHeader } from "./gcode3mf.ts";
import { directoryPlace, TAIL_BYTES } from "./zip-stream.ts";

/**
 * A sliced file as Bambu Studio should get it, for those packed before its project settings were written to Studio's
 * reader (decision 0061, Dec 2): their `project_settings.config` carries a preset's own name and origin, with Orca's
 * per-filament `filament_id` as a list, at which Studio stops reading (and loses the presets' names and the prime
 * tower's place), and for those our own slicer packed before release 43, without `printable_height`,
 * `filament_is_support` and `enable_prime_tower` (Studio's command line crashes without the first). The fix replaces that one entry on the way out; the G-code and everything else are the stored
 * bytes, read as ranges, so a Worker never holds more than the zip's directory and the settings.
 */

export const SETTINGS_ENTRY = "Metadata/project_settings.config";

/**
 * The most a settings entry may be, packed or unpacked, to be read and rewritten (Orca's whole config is ~100 kB),
 * and the most a directory may be (a sliced file lists about a dozen entries): past them, a file made by hand to
 * look like one is sent as it is stored rather than held in a Worker's memory.
 */
export const MOST_SETTINGS_BYTES = 4 * 1024 * 1024;
export const MOST_DIRECTORY_BYTES = 1024 * 1024;

/** A piece of the file to send: a range of the stored bytes, or new bytes. */
export type Piece = { from: number; to: number } | Uint8Array;

export interface StudioFile {
  pieces: Piece[];
  /** Bytes in all. */
  length: number;
}

const u16 = (b: Uint8Array, at: number) => (b[at] as number) | ((b[at + 1] as number) << 8);
const u32 = (b: Uint8Array, at: number) => (u16(b, at) | (u16(b, at + 2) << 16)) >>> 0;
const put32 = (b: Uint8Array, at: number, value: number) =>
  new DataView(b.buffer, b.byteOffset).setUint32(at, value, true);

/**
 * The settings Studio's command line crashes or stops on without, or draws a tower by, that a file from our own slicer
 * before release 43 lacks (decision 0061, issue 795): the X2D's `printable_height` (261 on every nozzle), one
 * `filament_is_support` for each filament (1 for a support material by its preset's name, else 0) and
 * `enable_prime_tower` (on for a plate in two filaments or more, which is where ours printed a tower). Only for the
 * X2D's files that name their filaments; a key a file has is left as it is.
 */
export function studioMissingSettings(record: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const colours = record.filament_colour;
  if (record.printer_model !== "Bambu Lab X2D" || !Array.isArray(colours) || colours.length === 0) return out;
  if (!("printable_height" in record)) out.printable_height = "261";
  if (!("filament_is_support" in record)) {
    const names = [record.filament_settings_id ?? []].flat().map(String);
    out.filament_is_support = colours.map((_, index) => (/support|pva|bvoh/i.test(names[index] ?? "") ? "1" : "0"));
  }
  if (!("enable_prime_tower" in record)) out.enable_prime_tower = colours.length > 1 ? "1" : "0";
  return out;
}

/** Project settings with Studio's own header and the settings it needs, or null when they have them (or aren't JSON). */
export function studioSettingsText(text: string): string | null {
  let settings: unknown;
  try {
    settings = JSON.parse(text);
  } catch {
    return null;
  }
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return null;
  const record = settings as Record<string, unknown>;
  // A preset's header keys, or a list where Studio reads one string: what made it stop reading.
  const foreign = PRESET_HEADER_KEYS.some((key) => key in record && !["version", "name", "from"].includes(key));
  const own = record.name === "project_settings" && record.from === "project" && typeof record.version === "string";
  const headerFixed = foreign || !(own || !("name" in record || "from" in record));
  const missing = studioMissingSettings(record);
  if (!headerFixed && Object.keys(missing).length === 0) return null;
  return JSON.stringify({ ...(headerFixed ? withStudioHeader(record) : record), ...missing }, null, 4);
}

/**
 * How to send a stored sliced file so that Bambu Studio reads its settings whole: the pieces to send, or null when
 * it is fine as it is (ours, already fixed, or not a zip this can safely change: Zip64, or no settings).
 * `read(from, to)` gives the stored bytes in that range.
 */
export async function studioFile(
  size: number,
  read: (from: number, to: number) => Promise<Uint8Array>,
): Promise<StudioFile | null> {
  // Smaller than a zip's end record: nothing to read.
  if (size < 22) return null;
  const tailStart = Math.max(0, size - TAIL_BYTES);
  const tail = await read(tailStart, size);
  const place = directoryPlace(tail, tailStart);
  if (!place || place.offset + place.size > size || place.size === 0 || place.size > MOST_DIRECTORY_BYTES) return null;
  const directory =
    place.offset >= tailStart
      ? tail.slice(place.offset - tailStart, place.offset - tailStart + place.size)
      : await read(place.offset, place.offset + place.size);

  // The directory's records: where each is, and where its entry starts.
  const records: { at: number; end: number; name: string; header: number; method: number; compressed: number }[] = [];
  const decoder = new TextDecoder();
  let at = 0;
  while (at + 46 <= directory.length && u32(directory, at) === 0x02014b50) {
    const nameLength = u16(directory, at + 28);
    const end = at + 46 + nameLength + u16(directory, at + 30) + u16(directory, at + 32);
    const header = u32(directory, at + 42);
    const compressed = u32(directory, at + 20);
    // Zip64 numbers live in the extra field: not this file's case, left as it is.
    if (header === 0xffffffff || compressed === 0xffffffff || u32(directory, at + 24) === 0xffffffff) return null;
    records.push({
      at,
      end,
      name: decoder.decode(directory.subarray(at + 46, at + 46 + nameLength)),
      header,
      method: u16(directory, at + 10),
      compressed,
    });
    at = end;
  }
  if (at !== directory.length || records.length === 0) return null;
  const target = records.find((record) => record.name === SETTINGS_ENTRY);
  if (!target || (target.method !== 0 && target.method !== 8) || target.compressed > MOST_SETTINGS_BYTES) return null;
  if (u32(directory, target.at + 24) > MOST_SETTINGS_BYTES) return null;

  // The entry runs from its local header to the next entry (or the directory): a data descriptor goes with it.
  const start = target.header;
  const end = Math.min(place.offset, ...records.map((r) => r.header).filter((header) => header > start));
  // An entry said to start at or past the directory, or longer than its data and headers can be, is no sliced file's.
  if (start >= end || end - start > MOST_SETTINGS_BYTES + 30 + 2 * 0xffff + 16) return null;
  const local = await read(start, end);
  if (local.length < 30 || u32(local, 0) !== 0x04034b50) return null;
  const dataStart = 30 + u16(local, 26) + u16(local, 28);
  if (dataStart + target.compressed > local.length) return null;
  const packed = local.subarray(dataStart, dataStart + target.compressed);
  const unpacked = target.method === 8 ? inflateAtMost(packed, MOST_SETTINGS_BYTES) : packed;
  if (!unpacked) return null;
  let text: string;
  try {
    text = strFromU8(unpacked);
  } catch {
    return null;
  }
  const fixed = studioSettingsText(text);
  if (fixed === null) return null;

  // The new entry, from a zip of it alone: its local header and data, and its directory record.
  const alone = zipSync({ [SETTINGS_ENTRY]: [strToU8(fixed), { level: 6 }] });
  const alonePlace = directoryPlace(alone, 0);
  if (!alonePlace) return null;
  const newLocal = alone.slice(0, alonePlace.offset);
  const newRecord = alone.slice(alonePlace.offset, alonePlace.offset + alonePlace.size);
  put32(newRecord, 42, start);
  // The stored entry's own date and time, so the same stored file always comes out as the same bytes (its ETag).
  newLocal.set(local.subarray(10, 14), 10);
  newRecord.set(newLocal.subarray(10, 14), 12);
  const shift = newLocal.length - (end - start);

  const parts: Uint8Array[] = [];
  for (const record of records) {
    if (record === target) {
      parts.push(newRecord);
      continue;
    }
    const copy = directory.slice(record.at, record.end);
    if (record.header > start) {
      const moved = record.header + shift;
      if (moved < 0 || moved >= 0xffffffff) return null;
      put32(copy, 42, moved);
    }
    parts.push(copy);
  }
  const newDirectory = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    newDirectory.set(part, offset);
    offset += part.length;
  }
  const directoryAt = place.offset + shift;
  if (records.length > 0xffff || directoryAt >= 0xffffffff) return null;
  const endRecord = new Uint8Array(22);
  put32(endRecord, 0, 0x06054b50);
  new DataView(endRecord.buffer).setUint16(8, records.length, true);
  new DataView(endRecord.buffer).setUint16(10, records.length, true);
  put32(endRecord, 12, newDirectory.length);
  put32(endRecord, 16, directoryAt);

  const pieces: Piece[] = [{ from: 0, to: start }, newLocal, { from: end, to: place.offset }, newDirectory, endRecord];
  const length = pieces.reduce(
    (sum, piece) => sum + (piece instanceof Uint8Array ? piece.length : piece.to - piece.from),
    0,
  );
  return { pieces, length };
}

/** How much deflated input is unpacked at a time. */
const INFLATE_STEP = 1024;

/** Deflated bytes unpacked, or undefined when they are broken or unpack to more than `most` bytes. */
function inflateAtMost(packed: Uint8Array, most: number): Uint8Array | undefined {
  const pieces: Uint8Array[] = [];
  let total = 0;
  try {
    const inflate = new Inflate((piece) => {
      total += piece.length;
      if (total > most) throw new Error("larger than it may be");
      pieces.push(piece.slice());
    });
    // Fed a little at a time: Inflate unpacks all it is given before handing any of it over, and deflate unpacks at
    // most ~1032 times its size, so no piece passes ~1 MB before the limit is checked (a zip bomb is stopped early).
    for (let at = 0; at < packed.length || at === 0; at += INFLATE_STEP) {
      const stop = Math.min(packed.length, at + INFLATE_STEP);
      inflate.push(packed.subarray(at, stop), stop === packed.length);
    }
  } catch {
    return undefined;
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const piece of pieces) {
    out.set(piece, at);
    at += piece.length;
  }
  return out;
}

/** The pieces as one stream, each stored range read when its turn comes (`open` gives that range's stream). */
export function piecesStream(
  pieces: Piece[],
  open: (from: number, to: number) => Promise<ReadableStream<Uint8Array>>,
): ReadableStream<Uint8Array> {
  let index = 0;
  let current: ReadableStreamDefaultReader<Uint8Array> | null = null;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      for (;;) {
        if (current) {
          const { done, value } = await current.read();
          if (!done) {
            controller.enqueue(value);
            return;
          }
          current = null;
        }
        const piece = pieces[index++];
        if (!piece) {
          controller.close();
          return;
        }
        if (piece instanceof Uint8Array) {
          // A pull that enqueues nothing isn't called again: an empty piece is skipped.
          if (!piece.length) continue;
          controller.enqueue(piece);
          return;
        }
        if (piece.to > piece.from) current = (await open(piece.from, piece.to)).getReader();
      }
    },
    cancel() {
      current?.cancel().catch(() => {});
    },
  });
}

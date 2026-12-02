import { Inflate } from "fflate";

/**
 * A zip's entries from its central directory, and an entry's bytes inflated a piece at a time: what a model's reader
 * needs to go through a 3MF's geometry without ever holding its XML whole (a 17 MB file unpacks to 150 MB of it).
 * Works on the bytes, or on a Blob's tail and directory alone (`listZipBlob`), with no other bytes read. Zip64 too.
 */

export interface ZipEntry {
  name: string;
  /** 0 stored, 8 deflated; anything else is not read. */
  method: number;
  /** Bytes in the archive. */
  compressed: number;
  /** Bytes unpacked, as the directory says. */
  size: number;
  /** Where its local header starts. */
  header: number;
}

/** Entries listed at all: a zip of a million empty files is as unwelcome as a zip bomb. */
export const MAX_ZIP_ENTRIES = 20_000;
/** The end of the archive read for its directory's place: the end record and the longest comment a zip may have. */
export const TAIL_BYTES = 22 + 0xffff + 20 + 56;

const u16 = (b: Uint8Array, at: number) => (b[at] as number) | ((b[at + 1] as number) << 8);
const u32 = (b: Uint8Array, at: number) => (u16(b, at) | (u16(b, at + 2) << 16)) >>> 0;
const u64 = (b: Uint8Array, at: number) => u32(b, at) + u32(b, at + 4) * 2 ** 32;

/** Where the directory is and how long it is, from the archive's last `tail` bytes (which start at `tailStart`). */
export function directoryPlace(tail: Uint8Array, tailStart: number): { offset: number; size: number } | null {
  for (let at = tail.length - 22; at >= 0; at--) {
    if (u32(tail, at) !== 0x06054b50) continue;
    let size = u32(tail, at + 12);
    let offset = u32(tail, at + 16);
    // Zip64: the locator just before the end record says where its own end record is, with the real numbers.
    if ((size === 0xffffffff || offset === 0xffffffff || u16(tail, at + 10) === 0xffff) && at >= 20) {
      if (u32(tail, at - 20) === 0x07064b50) {
        const record = u64(tail, at - 20 + 8) - tailStart;
        if (record < 0 || record + 56 > tail.length || u32(tail, record) !== 0x06064b50) return null;
        size = u64(tail, record + 40);
        offset = u64(tail, record + 48);
      }
    }
    return { offset, size };
  }
  return null;
}

/** The entries a central directory lists. */
function readDirectory(directory: Uint8Array): ZipEntry[] {
  const entries: ZipEntry[] = [];
  const decoder = new TextDecoder();
  let at = 0;
  while (at + 46 <= directory.length && u32(directory, at) === 0x02014b50 && entries.length < MAX_ZIP_ENTRIES) {
    const nameLength = u16(directory, at + 28);
    const extraLength = u16(directory, at + 30);
    const commentLength = u16(directory, at + 32);
    let compressed = u32(directory, at + 20);
    let size = u32(directory, at + 24);
    let header = u32(directory, at + 42);
    const name = decoder.decode(directory.subarray(at + 46, at + 46 + nameLength));
    // Zip64's extra field holds, in this order, the numbers that didn't fit.
    let extra = at + 46 + nameLength;
    const extraEnd = extra + extraLength;
    while (extra + 4 <= extraEnd) {
      const id = u16(directory, extra);
      const length = u16(directory, extra + 2);
      if (id === 0x0001) {
        let field = extra + 4;
        if (size === 0xffffffff) {
          size = u64(directory, field);
          field += 8;
        }
        if (compressed === 0xffffffff) {
          compressed = u64(directory, field);
          field += 8;
        }
        if (header === 0xffffffff) header = u64(directory, field);
      }
      extra += 4 + length;
    }
    entries.push({
      name: name.replace(/\\/g, "/").replace(/^\/+/, ""),
      method: u16(directory, at + 10),
      compressed,
      size,
      header,
    });
    at = extraEnd + commentLength;
  }
  return entries;
}

/** The entries of a zip in memory; null when it isn't one. */
export function listZip(bytes: Uint8Array): ZipEntry[] | null {
  const tailStart = Math.max(0, bytes.length - TAIL_BYTES);
  const place = directoryPlace(bytes.subarray(tailStart), tailStart);
  if (!place || place.offset + place.size > bytes.length) return null;
  return readDirectory(bytes.subarray(place.offset, place.offset + place.size));
}

/** The entries of a zip in a Blob (a picked file), reading only its end and its directory; null when it isn't one. */
export async function listZipBlob(blob: Blob): Promise<ZipEntry[] | null> {
  const tailStart = Math.max(0, blob.size - TAIL_BYTES);
  const tail = new Uint8Array(await blob.slice(tailStart).arrayBuffer());
  const place = directoryPlace(tail, tailStart);
  if (!place || place.offset + place.size > blob.size) return null;
  // The directory is usually in the tail already.
  const directory =
    place.offset >= tailStart
      ? tail.subarray(place.offset - tailStart, place.offset - tailStart + place.size)
      : new Uint8Array(await blob.slice(place.offset, place.offset + place.size).arrayBuffer());
  return readDirectory(directory);
}

/** How much of an entry is read at a time: big enough to be quick, small enough that its text is a passing thing. */
const PIECE_BYTES = 256 * 1024;

/**
 * An entry's bytes, unpacked a piece at a time, each piece handed to `onPiece` and let go of. Throws on a broken
 * entry or one packed some other way.
 */
export function inflateEntry(bytes: Uint8Array, entry: ZipEntry, onPiece: (piece: Uint8Array) => void): void {
  const header = entry.header;
  if (header + 30 > bytes.length || u32(bytes, header) !== 0x04034b50) throw new Error(`${entry.name}: no header`);
  const start = header + 30 + u16(bytes, header + 26) + u16(bytes, header + 28);
  const end = start + entry.compressed;
  if (end > bytes.length) throw new Error(`${entry.name}: cut short`);
  if (entry.method === 0) {
    for (let at = start; at < end; at += PIECE_BYTES) onPiece(bytes.subarray(at, Math.min(end, at + PIECE_BYTES)));
    return;
  }
  if (entry.method !== 8) throw new Error(`${entry.name}: packed in a way that isn't read`);
  const inflate = new Inflate((piece) => onPiece(piece));
  for (let at = start; at < end; at += PIECE_BYTES) {
    const stop = Math.min(end, at + PIECE_BYTES);
    inflate.push(bytes.subarray(at, stop), stop === end);
  }
}

/** An entry's bytes whole: for the small ones (a project's settings). */
export function inflateWhole(bytes: Uint8Array, entry: ZipEntry, limit: number): Uint8Array | undefined {
  if (entry.size > limit) return undefined;
  const pieces: Uint8Array[] = [];
  let total = 0;
  inflateEntry(bytes, entry, (piece) => {
    total += piece.length;
    if (total > limit) throw new Error(`${entry.name}: larger than it said`);
    pieces.push(piece.slice());
  });
  const out = new Uint8Array(total);
  let at = 0;
  for (const piece of pieces) {
    out.set(piece, at);
    at += piece.length;
  }
  return out;
}

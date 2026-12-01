/**
 * How much of a model a phone takes on. Slicing in the browser holds the model several times over (its triangles as
 * read, the engine's own copy, what slicing builds from it), and an iPhone ends a page that takes more than it allows
 * with no warning to the page at all: on December 1, 2026 a 17 MB 3MF of about two million triangles took the idea
 * page down twice in a row, where one a little smaller had sliced. A phone doesn't try a model past this: the card
 * says so, and a laptop or desktop that opens the idea slices it (decisions 0048 and 0087).
 */
export const PHONE_MOST_TRIANGLES = 1_500_000;

/** A binary STL's header (80 bytes) and its count (4). */
const STL_HEAD = 84;
const STL_TRIANGLE = 50;
/** An ASCII STL's facet, about (its normal, three vertices and the words around them): guessed short, to be safe. */
const ASCII_FACET = 200;
/** Bytes a binary STL may carry past its last triangle and still be taken at its count. */
const BINARY_SLACK = 1024;

/**
 * How many triangles an STL of `size` bytes holds, from its first 84 bytes: a binary one says so (and its size agrees);
 * an ASCII one is guessed from its size.
 */
export function stlTriangles(head: Uint8Array, size: number): number {
  // Binary by its count first: some binary STLs' headers start "solid" too (SolidWorks writes that), and some
  // writers leave a few bytes after the last triangle.
  if (head.length >= STL_HEAD) {
    const count = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint32(80, true);
    const extra = size - (STL_HEAD + count * STL_TRIANGLE);
    if (count > 0 && extra >= 0 && extra <= BINARY_SLACK) return count;
  }
  // Not a binary STL: written out in words.
  if (/^\s*solid\b/.test(new TextDecoder().decode(head.subarray(0, 80)))) return Math.ceil(size / ASCII_FACET);
  return Math.max(0, Math.floor((size - STL_HEAD) / STL_TRIANGLE));
}

/** The limit a device's model reads and slices take: a phone's `most` triangles, none elsewhere. */
export const phoneLimit = (phone: boolean): { most?: number } => (phone ? { most: PHONE_MOST_TRIANGLES } : {});

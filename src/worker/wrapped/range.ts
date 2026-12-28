/**
 * The part of a file a Range header asks for: `null` for all of it (no header, one that isn't in bytes, or several
 * parts at once, which may be answered with the whole), "none" when the file has no such part.
 */
export function rangeOf(header: string | undefined, size: number): { offset: number; length: number } | null | "none" {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "") ?? [];
  if (from === undefined || to === undefined || (!from && !to)) return null;
  // "-500" is the last 500 bytes.
  const offset = from ? Number(from) : Math.max(0, size - Number(to));
  const end = from && to ? Math.min(size, Number(to) + 1) : size;
  if (from && to && Number(to) < Number(from)) return null;
  return offset < end ? { offset, length: end - offset } : "none";
}

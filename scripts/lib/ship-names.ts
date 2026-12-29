/**
 * The ship's guard for what browsers keep (public/_headers, docs/deploy.md): a file under /assets/ is kept for a year,
 * so a build must never give a live name to other content. A phone would go on using the old file, and nothing would
 * say so.
 */

export type NameCheck = {
  /** Names the live site has too. */
  shared: number;
  /** Shared names with other content that browsers keep: the ship stops on these. */
  clashes: string[];
  /** Shared names with other content that the live site serves to be asked about again, so nobody has a stale one. */
  unkept: string[];
  /** Names that couldn't be compared: no connection, or an answer that is neither the file nor a 404. */
  unchecked: string[];
};

/** After this many without an answer the site is down, and the rest aren't asked for. */
const GIVE_UP_AFTER = 16;
const AT_ONCE = 16;

/**
 * Compares each built file with the live one of the same name. `files` are paths under /assets/, `built` reads one,
 * `live` asks the site for one.
 */
export async function checkNames(
  files: string[],
  built: (file: string) => Uint8Array,
  live: (file: string) => Promise<Response>,
): Promise<NameCheck> {
  const found: NameCheck = { shared: 0, clashes: [], unkept: [], unchecked: [] };
  let failed = 0;
  const compare = async (file: string) => {
    if (failed >= GIVE_UP_AFTER) return void found.unchecked.push(file);
    try {
      const response = await live(file);
      if (response.status === 404) return;
      if (!response.ok) throw new Error(`${response.status}`);
      const same = Buffer.from(await response.arrayBuffer()).equals(built(file));
      found.shared++;
      if (same) return;
      const kept = response.headers.get("Cache-Control")?.includes("immutable");
      (kept ? found.clashes : found.unkept).push(file);
    } catch {
      failed++;
      found.unchecked.push(file);
    }
  };
  const queue = [...files];
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let file = queue.shift(); file !== undefined; file = queue.shift()) await compare(file);
    }),
  );
  found.clashes.sort();
  found.unkept.sort();
  return found;
}

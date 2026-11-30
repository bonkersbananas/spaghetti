/**
 * Where an idea went when "Tidy up later" moved it into a build (decision 0084). The phone that made the idea may still
 * have its create, photos, files and prints on their way: they follow the idea there.
 */
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "./db/index.ts";
import { ideaMoves, items } from "./db/schema.ts";
import { mergedTarget } from "./prints.ts";

/**
 * The live build a moved idea is in now, else null. A chain is followed with a seen set: the build it went into may
 * have been merged away by the printer, or turned back into an idea and moved again.
 */
export async function ideaHome(db: Db, ideaId: string): Promise<string | null> {
  const seen = new Set<string>([ideaId]);
  let id = ideaId;
  for (let hop = 0; hop < 6; hop++) {
    const move = await db
      .select({ targetId: ideaMoves.targetId })
      .from(ideaMoves)
      .where(eq(ideaMoves.ideaId, id))
      .orderBy(desc(ideaMoves.movedAt))
      .get();
    if (!move || seen.has(move.targetId)) return null;
    seen.add(move.targetId);
    const live = await db
      .select({ id: items.id })
      .from(items)
      .where(and(eq(items.id, move.targetId), isNull(items.deletedAt)))
      .get();
    if (live) return live.id;
    const merged = await mergedTarget(db, move.targetId);
    if (merged) return merged;
    id = move.targetId;
  }
  return null;
}

/** Notes that something came to the build after the move, so the undo takes it back with the idea. */
export function noteFollowed(db: Db, ideaId: string, kind: "photo" | "file", id: string) {
  return db
    .update(ideaMoves)
    .set({ followed: sql`json_insert(${ideaMoves.followed}, '$[#]', json(${JSON.stringify({ kind, id })}))` })
    .where(eq(ideaMoves.ideaId, ideaId));
}

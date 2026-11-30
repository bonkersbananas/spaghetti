/**
 * Where an idea went when "Tidy up later" moved it into a build (decision 0084). The phone that made the idea may still
 * have its create, photos, files and prints on their way: they follow the idea there.
 */
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "./db/index.ts";
import { ideaMoves, items } from "./db/schema.ts";
import { mergedTarget } from "./prints.ts";

/** The live build a moved idea is in now (its target, or where that went if the printer merged it), else null. */
export async function ideaHome(db: Db, ideaId: string): Promise<string | null> {
  const move = await db
    .select({ targetId: ideaMoves.targetId })
    .from(ideaMoves)
    .where(eq(ideaMoves.ideaId, ideaId))
    .orderBy(desc(ideaMoves.movedAt))
    .get();
  if (!move) return null;
  const live = await db
    .select({ id: items.id })
    .from(items)
    .where(and(eq(items.id, move.targetId), isNull(items.deletedAt)))
    .get();
  return live ? live.id : mergedTarget(db, move.targetId);
}

/** Notes that something came to the build after the move, so the undo takes it back with the idea. */
export function noteFollowed(db: Db, ideaId: string, kind: "photo" | "file", id: string) {
  return db
    .update(ideaMoves)
    .set({ followed: sql`json_insert(${ideaMoves.followed}, '$[#]', json(${JSON.stringify({ kind, id })}))` })
    .where(eq(ideaMoves.ideaId, ideaId));
}

import { and, isNull, sql } from "drizzle-orm";
import { photos } from "./db/schema.ts";

/**
 * Whether a row of `photos` is still there to show: not deleted, nor gone with its deleted attempt (whose photos keep
 * their own rows, so that a restore brings them back). For what points at one photo by its id, as a twist does.
 */
export const livePhoto = () =>
  and(
    isNull(photos.deletedAt),
    sql`NOT EXISTS (SELECT 1 FROM attempts AS gone WHERE gone.id = photos.attempt_id AND gone.deleted_at IS NOT NULL)`,
  );

import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { WrappedDocument } from "../../shared/wrapped/document.ts";
import { wrappedIsOn } from "../../shared/wrapped/gate.ts";
import { wrapped } from "../db/schema.ts";
import type { AppEnv } from "../env.ts";
import { apiError } from "../http.ts";

/**
 * The year's story: one document, made once and kept in one row. With no row there is no story, and after January 6
 * there isn't one either, whatever the table says. For signed-in people only (auth/scopes.ts).
 */
export const wrappedRoutes = new Hono<AppEnv>().get("/:year", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const [row] = wrappedIsOn(Date.now())
    ? await c.var.db
        .select({ data: wrapped.data })
        .from(wrapped)
        .where(eq(wrapped.year, Number(c.req.param("year"))))
    : [];
  if (!row) return apiError(c, 404, "not_found", "There is no story for that year.");
  return c.json<WrappedDocument>(row.data);
});

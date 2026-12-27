import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { bearerToken, internalAgent, readAgentToken } from "./auth/agent.ts";
import { needsFor, scopeList } from "./auth/scopes.ts";
import { readSession } from "./auth/session.ts";
import { actorOf } from "./changes.ts";
import { getDb } from "./db/index.ts";
import type { AppEnv } from "./env.ts";
import { apiError } from "./http.ts";
import { idempotent } from "./idempotency.ts";
import { buildOpenApi } from "./openapi/document.ts";
import { accountRoutes } from "./routes/account.ts";
import { agentRoutes } from "./routes/agents.ts";
import { attemptRoutes, itemAttemptRoutes } from "./routes/attempts.ts";
import { bridgePairRoutes, bridgeRoutes } from "./routes/bridge.ts";
import { captureRoutes } from "./routes/capture.ts";
import { changeRoutes } from "./routes/changes.ts";
import { commentRoutes, itemCommentRoutes } from "./routes/comments.ts";
import { deletedRoutes } from "./routes/deleted.ts";
import { draftRoutes } from "./routes/drafts.ts";
import { attemptFileRoutes, fileRoutes, itemFileRoutes, twistFileRoutes } from "./routes/files.ts";
import { insightRoutes } from "./routes/insights.ts";
import { itemTagRoutes } from "./routes/item-tags.ts";
import { itemRoutes } from "./routes/items.ts";
import { joinRoutes } from "./routes/join.ts";
import { journalRoutes } from "./routes/journal.ts";
import { linkRoutes } from "./routes/links.ts";
import { oauthRoutes } from "./routes/oauth.ts";
import { peopleRoutes } from "./routes/people.ts";
import { photoRoutes } from "./routes/photos.ts";
import { printerRoutes } from "./routes/printer.ts";
import { attemptPrintRoutes } from "./routes/prints.ts";
import { pushRoutes } from "./routes/push.ts";
import { commentReactionRoutes, itemReactionRoutes, reactionUseRoutes } from "./routes/reactions.ts";
import { recipeRoutes } from "./routes/recipes.ts";
import { scoutRoutes } from "./routes/scout.ts";
import { searchRoutes } from "./routes/search.ts";
import { sessionRoutes } from "./routes/session.ts";
import { shareRoutes } from "./routes/shares.ts";
import { shoppingItemsRoutes } from "./routes/shopping-items.ts";
import { signingInRoutes } from "./routes/signing-in.ts";
import { spoolRoutes } from "./routes/spools.ts";
import { storyRoutes } from "./routes/story.ts";
import { tagRoutes } from "./routes/tags.ts";
import { twistRoutes } from "./routes/twists.ts";
import { uploadRoutes } from "./routes/uploads.ts";
import { webhookRoutes } from "./routes/webhooks.ts";
import { weekRoutes } from "./routes/weeks.ts";
import { wishlistRoutes } from "./routes/wishlists.ts";
import { runWebhooks } from "./webhooks/deliver.ts";
import { wrappedRoutes } from "./wrapped/route.ts";

/**
 * Everything under /api except signing in needs a person's session or an
 * agent's bearer token. With an Authorization header only the token counts
 * (an invalid one is refused, never retried as the cookie).
 */
const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  // The Worker's own call for an upload link: the agent was checked when the link was used.
  const inside = internalAgent(c.req.raw);
  if (inside) {
    c.set("user", inside.user);
    c.set("actor", { kind: "agent", id: inside.agentId });
    c.set("via", inside.agentId);
    c.set("scopes", inside.scopes);
    return next();
  }
  const token = bearerToken(c);
  if (token !== undefined) {
    const agent = token ? await readAgentToken(c.var.db, token) : null;
    if (!agent) return apiError(c, 401, "invalid_token", "That token isn't valid, or it was revoked.");
    c.set("user", agent.user);
    c.set("actor", { kind: "agent", id: agent.agentId });
    c.set("via", agent.agentId);
    c.set("scopes", agent.scopes);
    return next();
  }
  const user = await readSession(c, c.var.db);
  if (!user) return apiError(c, 401, "signed_out", "Not signed in.");
  c.set("user", user);
  c.set("actor", actorOf(user));
  c.set("via", null);
  c.set("scopes", null);
  await next();
});

/** A token only goes where its scopes say (see auth/scopes.ts). */
const requireScope = createMiddleware<AppEnv>(async (c, next) => {
  const scopes = c.var.scopes;
  if (scopes) {
    const needs = needsFor(c.req.method, c.req.path.replace(/^\/api/, "") || "/");
    if (needs === "person") {
      return apiError(c, 403, "person_only", "Only a signed-in person can do that, not an agent.");
    }
    if (!needs.some((scope) => scopes.includes(scope))) {
      return apiError(c, 403, "missing_scope", `This token needs the ${scopeList(needs)} scope for that.`);
    }
  }
  await next();
});

/** A token isn't a cookie: nothing a browser sends on its own can carry one, so it needs no CSRF check. */
const csrfCheck = csrf();
const csrfUnlessToken = createMiddleware<AppEnv>(async (c, next) =>
  c.req.header("authorization") === undefined ? csrfCheck(c, next) : next(),
);

export const app = new Hono<AppEnv>()
  .basePath("/api")
  .use(secureHeaders())
  // Rejects cross-site form posts; the cookie is SameSite=Lax as well.
  .use(csrfUnlessToken)
  .use(async (c, next) => {
    c.set("db", getDb(c.env.DB));
    c.header("Cache-Control", "no-store");
    await next();
  })
  // A write that went through starts a delivery pass for webhooks that want it, so an agent isn't left waiting for
  // the cron (which stays the fallback). One indexed read when there are no webhooks.
  .use(async (c, next) => {
    await next();
    const write = c.req.method !== "GET" && c.req.method !== "HEAD";
    if (!write || c.res.status >= 400 || c.env.WEBHOOKS_ON_WRITE === "off" || c.req.path.startsWith("/api/webhooks"))
      return;
    try {
      c.executionCtx.waitUntil(runWebhooks(c.env).catch((error) => console.error("webhooks failed", error)));
    } catch {
      // No execution context (a test calling the app directly): the cron picks it up.
    }
  })
  .get("/health", (c) => c.json({ ok: true }))
  .route("/session", sessionRoutes)
  .route("/join", joinRoutes)
  // The bridge installer's exchange of a pairing code: no session yet, the code is the way in.
  .route("/bridge", bridgePairRoutes)
  .use(requireAuth)
  .use(requireScope)
  // A write sent again with the same Idempotency-Key gets its first answer, and isn't done twice.
  .use(idempotent)
  // What this caller may do, as OpenAPI 3.1 (made from the code: worker/openapi).
  .get("/openapi.json", (c) => c.json(buildOpenApi(c.var.scopes, new URL(c.req.url).origin)))
  .route("/account", accountRoutes)
  .route("/account", signingInRoutes)
  .route("/push", pushRoutes)
  .route("/people", peopleRoutes)
  .route("/wishlists", wishlistRoutes)
  .route("/wrapped", wrappedRoutes)
  .route("/scout", scoutRoutes)
  .route("/agents", agentRoutes)
  .route("/bridge", bridgeRoutes)
  .route("/oauth", oauthRoutes)
  .route("/changes", changeRoutes)
  .route("/webhooks", webhookRoutes)
  .route("/capture", captureRoutes)
  .route("/deleted", deletedRoutes)
  .route("/", draftRoutes)
  .route("/items", itemRoutes)
  .route("/items", itemAttemptRoutes)
  .route("/items", itemFileRoutes)
  .route("/items", itemCommentRoutes)
  .route("/comments", commentRoutes)
  .route("/items", itemReactionRoutes)
  .route("/items", itemTagRoutes)
  .route("/comments", commentReactionRoutes)
  .route("/reactions", reactionUseRoutes)
  .route("/attempts", attemptRoutes)
  .route("/attempts", attemptFileRoutes)
  .route("/attempts", attemptPrintRoutes)
  .route("/files", fileRoutes)
  .route("/uploads", uploadRoutes)
  .route("/spools", spoolRoutes)
  .route("/recipes", recipeRoutes)
  .route("/twists", twistRoutes)
  .route("/twists", twistFileRoutes)
  .route("/printer", printerRoutes)
  .route("/photos", photoRoutes)
  .route("/tags", tagRoutes)
  .route("/journal", journalRoutes)
  .route("/insights", insightRoutes)
  .route("/weeks", weekRoutes)
  .route("/links", linkRoutes)
  .route("/builds", storyRoutes)
  .route("/shopping-items", shoppingItemsRoutes)
  .route("/shares", shareRoutes)
  .route("/", searchRoutes)
  .notFound((c) => apiError(c, 404, "not_found", "No such endpoint."))
  .onError((err, c) => {
    if (err instanceof HTTPException) {
      // Expected refusals, such as the CSRF check: keep their status.
      return apiError(c, err.status, "refused", err.message || "Request refused.");
    }
    console.error(err);
    return apiError(c, 500, "server_error", "Something went wrong on our side.");
  });

export type App = typeof app;

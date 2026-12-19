import { bindings, defineConfig, triggers } from "cf/config";

/**
 * The deployed Worker, as the Vite plugin (2.x) and `cf deploy` read it. wrangler.jsonc stays beside it for the
 * Wrangler commands that read a config (D1 migrations and queries, the Worker tests, `wrangler types`): a change to
 * a binding, route, cron or var goes in both, and test/unit/config-match.test.ts fails when they differ.
 */
export default defineConfig({
  worker: {
    name: "spaghetti",
    entrypoint: "src/worker/index.ts",
    compatibilityDate: "2026-11-01",
    // The client is built by Vite and served as static assets. Client routes get index.html from the Worker
    // (src/worker/spa.ts), not from the assets' single-page fallback: that answers a missing /assets/*.js with
    // index.html too, and a stale tab then fails with a MIME error instead of a 404. /api/*, /mcp and the OAuth
    // endpoints (/oauth/*, /.well-known/*) always reach the Worker first, and so does / alone, which is the app when
    // signed in and the landing page (landing.html) otherwise (src/worker/home.ts).
    assets: {
      notFoundHandling: "none",
      runWorkerFirst: [
        "/",
        "/ideas/*",
        "/builds/*",
        "/twists/*",
        "/og/*",
        "/api/*",
        "/open/*",
        "/s/*",
        "/mcp",
        "/up",
        "/oauth/*",
        "/.well-known/*",
      ],
    },
    env: {
      ASSETS: bindings.assets(),
      // The deployed database (spaghetti.day, see docs/deploy.md).
      DB: bindings.d1({ name: "spaghetti", id: "d99aafba-1ebb-4a7c-bd39-345958ee888d" }),
      // Photos. Images are resized in the browser before upload.
      PHOTOS: bindings.r2({ name: "spaghetti-photos" }),
      // Web push (docs/deploy.md, "Push notifications"). The public key is not secret; its private half is the
      // VAPID_PRIVATE_KEY secret, set with `cf workers secrets update` and kept across deploys.
      VAPID_PUBLIC_KEY: bindings.text(
        "BH-5N3yXrnBw6sRw6FtNUKjoOmcZI8-Dj1JWPn3bJ64BYGEiznM1EUjzJWsUuKtErRaQ-OeOrH-mbE3Zdqoatng",
      ),
      VAPID_SUBJECT: bindings.text("https://spaghetti.day"),
      // Passkeys: the relying party (docs/decisions/0026). The dev server, the e2e tests and `pnpm start` override
      // these with localhost (vite.config.ts, scripts/lib/local-app.ts, scripts/start.ts).
      WEBAUTHN_RP_ID: bindings.text("spaghetti.day"),
      WEBAUTHN_ORIGINS: bindings.text("https://spaghetti.day"),
      // The secrets (VAPID_PRIVATE_KEY, ANTHROPIC_API_KEY, WEBHOOK_SECRET_KEY) are set on the Worker with
      // `wrangler secret put` (docs/deploy.md), not here: `cf deploy` keeps the ones it isn't told about, as
      // `wrangler deploy` did, and declaring one would make a deploy fail while it isn't set. The dev server needs
      // them declared to hand them over from .dev.vars (vite.config.ts).
    },
    // The domain is the only way in: no workers.dev URL, no preview URLs.
    domains: ["spaghetti.day"],
    workersDev: false,
    previewUrls: false,
    triggers: [
      // Every 5 minutes: the "how did it go?" nudges (src/worker/push/nudges.ts); a cheap query on open attempts.
      triggers.scheduled({ schedule: "*/5 * * * *" }),
      // Daily at 04:00 UTC: removes ideas and photos deleted more than 30 days ago, with their R2 objects
      // (src/worker/photos.ts, purgeDeleted).
      triggers.scheduled({ schedule: "0 4 * * *" }),
    ],
    observability: { enabled: true },
  },
});

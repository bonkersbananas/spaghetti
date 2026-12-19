/**
 * pnpm start — runs the built app (pnpm build) on workerd with wrangler, the
 * way the container does: applies D1 migrations to the local state, then
 * serves the Worker and its static assets. No Cloudflare account needed.
 *
 *   SPAGHETTI_STATE_DIR  local D1/R2 state (default .wrangler/state; /data in the container)
 *   PORT                 default 8787
 *   HOST                 default 127.0.0.1 (0.0.0.0 in the container)
 */
import { spawn } from "node:child_process";
import { join } from "node:path";
import { hasBuild, writeBuiltWranglerConfig } from "./lib/built-config.ts";
import { applyMigrations, root } from "./lib/wrangler.ts";

const stateDir = process.env.SPAGHETTI_STATE_DIR;
const port = process.env.PORT ?? "8787";
const host = process.env.HOST ?? "127.0.0.1";

// `vite build` writes the Worker and its assets to .cloudflare/output/v1; wrangler runs them with a config made from wrangler.jsonc.
if (!hasBuild()) {
  console.error("✗ No build found. Run pnpm build first.");
  process.exit(1);
}

console.log(`Applying migrations to ${stateDir ?? ".wrangler/state"}…`);
applyMigrations({ persistTo: stateDir });

const args = [
  "dev",
  "-c",
  writeBuiltWranglerConfig(),
  "--local",
  "--ip",
  host,
  "--port",
  port,
  "--show-interactive-dev-session=false",
  "--live-reload=false",
  // The Worker sees the address it was opened at, not spaghetti.day (the route in cloudflare.config.ts): otherwise wrangler
  // rewrites the Origin header to it, and a passkey made at localhost can't be verified.
  "--infer-origin-from-routes=false",
  // Passkeys here belong to localhost, not spaghetti.day (cloudflare.config.ts).
  ...["--var", "WEBAUTHN_RP_ID:localhost", "--var", "WEBAUTHN_ORIGINS:http://localhost:*"],
];
args.push("--persist-to", stateDir ?? join(root, ".wrangler/state"));

const child = spawn(join(root, "node_modules/.bin/wrangler"), args, {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (code) => process.exit(code ?? 0));

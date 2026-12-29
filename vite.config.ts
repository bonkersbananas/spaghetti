import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { bindings } from "cf/config";
import { defineConfig } from "vite";
import { bundleReport } from "./scripts/vite-bundle-report.ts";
import { guestPage } from "./scripts/vite-guest.ts";
import { landingPage } from "./scripts/vite-landing.ts";
import { phosphorWeights } from "./scripts/vite-phosphor-weights.ts";
import { preloadLists } from "./scripts/vite-preload.ts";
import { serviceWorker } from "./scripts/vite-service-worker.ts";
import { slicerEngine } from "./scripts/vite-slicer.ts";

// SPAGHETTI_STATE_DIR points local D1/R2 state elsewhere (the screenshot
// harness and e2e tests use a throwaway directory). Default: .wrangler/state,
// the same place `wrangler d1 ... --local` uses.
// framer-motion's own files (a dependency of `motion`, so not importable by name): lib/motion-features.ts picks the
// gestures the app uses from them rather than loading all of motion's `domAnimation`.
const require = createRequire(import.meta.url);
const framerMotionEs = `${dirname(createRequire(require.resolve("motion/package.json")).resolve("framer-motion/package.json"))}/dist/es`;

const stateDir = process.env.SPAGHETTI_STATE_DIR;
const fakeClaude = process.env.SPAGHETTI_FAKE_CLAUDE;

// The dev server's passkeys belong to localhost on any port; the deployed relying party (spaghetti.day) is in
// cloudflare.config.ts and must never reach a build, so this only applies to `vite` (serve), never `vite build`.
const localPasskeys = {
  WEBAUTHN_RP_ID: bindings.text("localhost"),
  WEBAUTHN_ORIGINS: bindings.text("http://localhost:*"),
};

// The dev server hands a secret to the Worker only when the Worker declares it (cloudflare.config.ts doesn't: a deploy
// keeps the secrets already on the Worker). So the ones .dev.vars or the environment set are declared here, for `vite`.
const SECRETS = ["VAPID_PRIVATE_KEY", "ANTHROPIC_API_KEY", "WEBHOOK_SECRET_KEY"];
function localSecrets() {
  let devVars = "";
  try {
    devVars = readFileSync(".dev.vars", "utf8");
  } catch {
    // No .dev.vars: only the environment can set them.
  }
  return Object.fromEntries(
    SECRETS.filter((name) => process.env[name] !== undefined || new RegExp(`^\\s*${name}\\s*=`, "m").test(devVars)).map(
      (name) => [name, bindings.secret()],
    ),
  );
}

// The dev server's local database has the id wrangler.jsonc's preview_database_id gives the migrations, the seeds and
// the container (Vite plugin 2 has no preview id of its own), so they all see one database and old state stays put.
const LOCAL_DB = bindings.d1({ name: "spaghetti", id: "00000000-0000-4000-8000-000000000000" });

const preload = preloadLists();

export default defineConfig(({ command }) => ({
  build: { modulePreload: { polyfill: false, resolveDependencies: preload.resolveDependencies } },
  plugins: [
    preload.plugin,
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
      routesDirectory: "./src/client/routes",
      generatedRouteTree: "./src/client/routeTree.gen.ts",
    }),
    phosphorWeights(),
    react(),
    tailwindcss(),
    serviceWorker(),
    landingPage(),
    // The shared page (guest.html) and its 3D view: built on its own, after the app (decision 0077).
    guestPage(),
    // The slicing engine's files at /slicer/<version>/ (docs/slicer.md): before the Worker's plugin, so `vite dev` serves them.
    slicerEngine(),
    ...(process.env.SPAGHETTI_BUNDLE_REPORT ? [bundleReport()] : []),
    cloudflare({
      // The types come from `wrangler types` (worker-configuration.d.ts). Generating these starts workerd, which the
      // container's build stage (no CA certificates) can't do.
      types: { generate: false },
      persistState: stateDir ? { path: stateDir } : true,
      // The e2e tests and screenshots point drafting at a stand-in for the Anthropic API (scripts/lib/fake-claude.ts).
      config: (config) => ({
        ...config,
        worker: {
          ...config.worker,
          env: {
            ...config.worker.env,
            ...(command === "serve" ? { DB: LOCAL_DB, ...localSecrets(), ...localPasskeys } : {}),
            ...(fakeClaude
              ? {
                  ANTHROPIC_API_KEY: bindings.text("sk-ant-fake"),
                  ANTHROPIC_BASE_URL: bindings.text(fakeClaude),
                  // The same stand-in receives webhooks (scripts/lib/fake-claude.ts), which may go to 127.0.0.1 only here.
                  WEBHOOKS_ALLOW_LOCAL: bindings.text("1"),
                  WEBHOOK_SECRET_KEY: bindings.text("throwaway-test-key"),
                }
              : {}),
          },
        },
      }),
    }),
  ],
  // Loaded on demand, so the dev server would only find them mid-session, re-bundle and reload the page under the
  // person (and under the e2e tests): list them up front.
  optimizeDeps: {
    include: ["@simplewebauthn/browser", "qrcode-generator", "three", "three/addons/controls/OrbitControls.js"],
  },
  resolve: {
    alias: {
      "@framer-motion-es": framerMotionEs,
      "@": fileURLToPath(new URL("./src/client", import.meta.url)),
      "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)),
      "@support-fins": fileURLToPath(new URL("./vendor/support-fins/v1.0.6", import.meta.url)),
    },
  },
}));

import { fileURLToPath } from "node:url";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    test: {
      projects: [
        {
          // API tests run inside workerd, with real (isolated) D1 and R2.
          plugins: [
            cloudflareTest({
              wrangler: { configPath: "./wrangler.jsonc" },
              miniflare: {
                bindings: {
                  TEST_MIGRATIONS: migrations,
                  // Opt-in clock shift to find tests that depend on when they run (test/support/shift-clock.ts).
                  ...(process.env.FAKE_NOW ? { FAKE_NOW: process.env.FAKE_NOW } : {}),
                  // A throwaway pair made only for the tests; the real one is never in the repository.
                  VAPID_PUBLIC_KEY:
                    "BBxnnFAUPlUsGEZ8Pa-IDPsQuQ8VmvkEfM-gNO8wCBupZWGUkdkkQGzwC1tHzQs7cQG8YM4S5epLdcSOutLISbo",
                  VAPID_PRIVATE_KEY: "JRWTuy9_i4-619ppiGZN_VeMcThGOk0QoCwJK-F1NAo",
                  WEBHOOK_SECRET_KEY: "throwaway-test-key-for-webhooks",
                  // Writes don't start a delivery pass in the tests (webhooks.test.ts runs them by hand and turns it on for its own case).
                  WEBHOOKS_ON_WRITE: "off",
                  // Drafting is on in the tests; the Anthropic API itself is stubbed (test/worker/drafts.test.ts).
                  ANTHROPIC_API_KEY: "sk-ant-test-key",
                  // Saves don't ask Claude to name untitled ideas (test/worker/titles.test.ts turns it on for its own cases).
                  TITLES_ON_SAVE: "off",
                  // The naming job waits 2.5 s for the rest of a capture; the tests wait a good deal less.
                  TITLES_SETTLE_MS: "1000",
                  // An idea's photo doesn't ask Claude for a tag (test/worker/tag-reads.test.ts turns it on).
                  TAG_READS_ON_SAVE: "off",
                  // A print the bridge files doesn't ask Claude which build it is (test/worker/print-match.test.ts turns it on).
                  PRINT_MATCH_ON_FILE: "off",
                  // The tests' own relying party: requests come from http://spaghetti.test (test/worker/helpers.ts).
                  WEBAUTHN_RP_ID: "spaghetti.test",
                  WEBAUTHN_ORIGINS: "http://spaghetti.test",
                },
              },
            }),
          ],
          test: {
            name: "worker",
            include: ["test/worker/**/*.test.ts"],
            setupFiles: ["./test/worker/setup.ts"],
          },
        },
        {
          // Plain Node: shared code and scripts.
          resolve: {
            alias: {
              "@": fileURLToPath(new URL("./src/client", import.meta.url)),
              "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)),
              "@support-fins": fileURLToPath(new URL("./vendor/support-fins/v1.0.6", import.meta.url)),
            },
          },
          test: {
            name: "unit",
            include: ["test/unit/**/*.test.ts", "test/bridge/**/*.test.ts", "test/openapi/**/*.test.ts"],
            setupFiles: ["./test/support/unit-setup.ts"],
            environment: "node",
          },
        },
      ],
    },
  };
});

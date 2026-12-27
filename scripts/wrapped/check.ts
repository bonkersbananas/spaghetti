/**
 * node scripts/wrapped/check.ts <document.json> — says whether a story can be told, and prints the SQL that would put it
 * in its row to a file beside it (`<document>.sql`, readable by its owner only). It writes to no database.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { wrappedSchema } from "./schema.ts";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node scripts/wrapped/check.ts <document.json>");
  process.exit(1);
}
const parsed = wrappedSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
if (!parsed.success) {
  for (const { path, message } of parsed.error.issues) console.error(`✗ ${path.join(".") || "document"}: ${message}`);
  process.exit(1);
}
const data = JSON.stringify(parsed.data).replaceAll("'", "''");
writeFileSync(
  `${file.replace(/\.json$/, "")}.sql`,
  `INSERT INTO wrapped (year, data, created_at) VALUES (2026, '${data}', unixepoch() * 1000)\nON CONFLICT (year) DO UPDATE SET data = excluded.data, created_at = excluded.created_at;\n`,
  { mode: 0o600 },
);
console.log("✓ The story holds together.");

/* Runs the database security tests (tests/db/*.sql) with psql and checks every result.
 * Each test file runs in one transaction and ends with RAISE 'TEST_RESULTS <json>', so nothing is kept.
 * Usage: SUPABASE_DB_URL=postgres://... node scripts/run-db-tests.js   (use a branch or staging database) */
"use strict";
const { spawnSync } = require("child_process");
const fs = require("fs"), path = require("path");
const url = process.env.SUPABASE_DB_URL;
if (!url) { console.log("SUPABASE_DB_URL is not set: database tests skipped."); process.exit(0); }
const dir = path.join(__dirname, "..", "tests", "db");
let failed = 0, passed = 0;
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
  const r = spawnSync("psql", [url, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", path.join(dir, f)], { encoding: "utf8" });
  const m = /TEST_RESULTS (\[.*\])/s.exec(r.stderr || "");
  if (!m) { console.error("✗ " + f + ": no results\n" + (r.stderr || r.stdout).slice(0, 2000)); failed++; continue; }
  const rows = JSON.parse(m[1].split("\n")[0]);
  for (const t of rows) { if (t.ok === true) passed++; else { failed++; console.error("✗ " + f + ": " + t.t + (t.err ? " (" + t.err + ")" : "")); } }
  console.log(f + ": " + rows.filter((t) => t.ok === true).length + "/" + rows.length + " passed");
}
console.log("Database tests: " + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);

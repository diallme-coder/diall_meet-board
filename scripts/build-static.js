/* Builds the static site for Vercel into dist/.
 * Copies only what browsers need (pages, sw.js, css, js, assets), so server code,
 * database migrations and docs are not published. No dependencies. */
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "dist");
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

let count = 0;
for (const f of fs.readdirSync(ROOT)) {
  if (/^[a-z]+\.html$/.test(f) || f === "sw.js") { fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f)); count++; }
}
for (const dir of ["css", "js", "assets"]) {
  fs.cpSync(path.join(ROOT, dir), path.join(OUT, dir), { recursive: true });
  count += fs.readdirSync(path.join(ROOT, dir), { recursive: true }).length;
}
console.log("Static site ready in dist/ (" + count + " files).");

"use strict";
// Starts server.js and checks the security behaviour of its HTTP API (no database secrets needed).
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("child_process");
const path = require("path");

const PORT = 18000 + Math.floor(Math.random() * 1000);
const BASE = "http://127.0.0.1:" + PORT;
let proc;

test.before(async () => {
  proc = spawn(process.execPath, [path.join(__dirname, "../../server.js")], {
    env: Object.assign({}, process.env, { PORT: String(PORT), ALLOWED_ORIGINS: "https://diallmeet-board.vercel.app,https://diallmeet-board-*.vercel.app",
      SUPABASE_URL: "http://127.0.0.1:9", SSC_SERVER_SECRET: "", SIEM_FEED_TOKEN: "", CLAMD_HOST: "" }),
    stdio: "ignore"
  });
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + "/healthz"); return; } catch (e) { await new Promise((r) => setTimeout(r, 100)); } }
});
test.after(() => proc && proc.kill());

const post = (p, body, headers) => fetch(BASE + p, { method: "POST", headers: Object.assign({ "Content-Type": "application/json" }, headers || {}), body: typeof body === "string" ? body : JSON.stringify(body) });

test("pages carry strict security headers", async () => {
  const r = await fetch(BASE + "/");
  const csp = r.headers.get("content-security-policy");
  assert.match(csp, /script-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /report-uri \/api\/security\/csp/);
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.match(r.headers.get("strict-transport-security"), /max-age=31536000/);
});

test("server files and dotfiles are never served", async () => {
  for (const p of ["/server.js", "/lib/security.js", "/.env", "/supabase/migrations/0012_security_core.sql", "/js/../server.js", "/%2e%2e/server.js"]) {
    assert.equal((await fetch(BASE + p)).status, 404, p);
  }
});

test("requests from other websites are blocked", async () => {
  const r = await post("/api/auth/sign-in", { email: "a@b.co", password: "x" }, { Origin: "https://evil.example" });
  assert.equal(r.status, 403);
  const pre = await fetch(BASE + "/api/files/upload", { method: "OPTIONS", headers: { Origin: "https://evil.example" } });
  assert.equal(pre.status, 403);
  assert.equal(pre.headers.get("access-control-allow-origin"), null);
  const ok = await fetch(BASE + "/api/files/upload", { method: "OPTIONS", headers: { Origin: "https://diallmeet-board.vercel.app" } });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get("access-control-allow-origin"), "https://diallmeet-board.vercel.app");
});

test("uploads need a signed-in user", async () => {
  const r = await fetch(BASE + "/api/files/upload?bucket=homework&path=x/a.pdf", { method: "POST", body: "%PDF-1.4" });
  assert.equal(r.status, 401);
  const f = await fetch(BASE + "/api/files/upload?bucket=homework&path=x/a.pdf", { method: "POST", headers: { Authorization: "Bearer forged.token.value-forged-token" }, body: "%PDF-1.4" });
  assert.equal(f.status, 401, "a token Supabase doesn't accept is refused");
});

test("passkey step-up needs a signed-in user with two-factor", async () => {
  const r = await post("/api/passkeys/stepup/options", {}, { Origin: "https://diallmeet-board.vercel.app" });
  assert.equal(r.status, 401);
});

test("the SIEM feed needs its token", async () => {
  assert.equal((await fetch(BASE + "/api/security/feed")).status, 401);
  assert.equal((await fetch(BASE + "/api/security/feed", { headers: { Authorization: "Bearer guess" } })).status, 401);
});

test("sign-in validates input before contacting Supabase", async () => {
  assert.equal((await post("/api/auth/sign-in", { email: "not-an-email", password: "x" })).status, 400);
  assert.equal((await post("/api/auth/sign-in", "{bad json")).status, 400);
});

test("CSP reports are accepted quietly", async () => {
  const r = await post("/api/security/csp", { "csp-report": { "violated-directive": "script-src", "blocked-uri": "https://evil.example/x.js?token=abc", "document-uri": "https://diallmeet-board.vercel.app/app.html" } }, { "Content-Type": "application/csp-report" });
  assert.equal(r.status, 204);
});

test("unknown API routes return 404", async () => {
  assert.equal((await fetch(BASE + "/api/admin/dump")).status, 404);
});

test("bursts of sign-in attempts are rate limited per account", async () => {
  let limited = 0;
  for (let i = 0; i < 9; i++) {
    const r = await post("/api/auth/sign-in", { email: "victim@example.com", password: "guess" + i }, { "CF-Connecting-IP": "198.51.100." + i });
    if (r.status === 429) { limited++; assert.ok(Number(r.headers.get("retry-after")) > 0); }
  }
  assert.ok(limited >= 3, "after 6 tries a minute on one account, more are refused even from other networks (got " + limited + ")");
});

test("the general API limit stops floods", async () => {
  let limited = 0;
  const rs = await Promise.all(Array.from({ length: 140 }, () => fetch(BASE + "/api/security/status", { headers: { "CF-Connecting-IP": "192.0.2.77" } })));
  rs.forEach((r) => { if (r.status === 429) limited++; });
  assert.ok(limited >= 15, "got " + limited);
});

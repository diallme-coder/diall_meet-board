"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
process.env.ALLOWED_ORIGINS = "https://diallmeet-board.vercel.app,https://diallmeet-board-*.vercel.app";
process.env.IP_HASH_SALT = "test-salt";
const sec = require("../../lib/security");

test("only listed site origins may call the API from a browser", () => {
  const req = (origin, host) => ({ headers: { origin, host: host || "smartshare-classroom.onrender.com" } });
  assert.ok(sec.originAllowed(req("https://diallmeet-board.vercel.app")));
  assert.ok(sec.originAllowed(req("https://diallmeet-board-git-security-ux-upgrade-team.vercel.app")));
  assert.ok(sec.originAllowed(req(undefined)), "server-to-server calls carry no Origin");
  assert.ok(sec.originAllowed(req("https://smartshare-classroom.onrender.com")), "same origin");
  assert.ok(!sec.originAllowed(req("https://evil.example")));
  assert.ok(!sec.originAllowed(req("https://diallmeet-board-x.vercel.app.evil.example")));
  assert.ok(!sec.originAllowed({ headers: { origin: "https://evil.example", host: "a.onrender.com", "x-forwarded-host": "evil.example" } }), "X-Forwarded-Host is not trusted");
});

test("rate limits stop bursts and refill over time", () => {
  let blocked = 0;
  for (let i = 0; i < 15; i++) if (sec.take("auth", "ip-test")) blocked++;
  assert.equal(blocked, 5, "10 sign-in attempts a minute per network, then wait");
  assert.ok(sec.take("auth", "ip-test") > 0);
  assert.equal(sec.take("auth", "other-network"), 0, "other networks are not affected");
});

test("IP addresses are hashed and shortened, never kept whole", () => {
  const c = sec.ctx({ headers: { "cf-connecting-ip": "203.0.113.45", "x-forwarded-for": "6.6.6.6", "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0" }, socket: {} });
  assert.equal(c.ip_prefix, "203.0.113.x");
  assert.match(c.ip_hash, /^[0-9a-f]{64}$/);
  assert.equal(c.user_agent, "Chrome on Windows");
  assert.ok(!JSON.stringify(c).includes("203.0.113.45"));
  assert.equal(sec.emailHash(" Kid@Example.com "), sec.emailHash("kid@example.com"));
});

test("a faked X-Forwarded-For header doesn't change who the client is", () => {
  const a = sec.ctx({ headers: { "x-forwarded-for": "1.1.1.1" }, socket: { remoteAddress: "203.0.113.9" } });
  const b = sec.ctx({ headers: { "x-forwarded-for": "2.2.2.2" }, socket: { remoteAddress: "203.0.113.9" } });
  assert.equal(a.ip_hash, b.ip_hash);
  const bad = sec.ctx({ headers: { "cf-connecting-ip": "not an ip<script>" }, socket: { remoteAddress: "203.0.113.9" } });
  assert.equal(bad.ip_hash, a.ip_hash);
});

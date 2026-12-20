/* Server-side security helpers: client network identity, rate limits, origin checks and security events.
 * Zero dependencies. Personal data is never logged in clear: IPs are kept as a salted hash plus a /24 prefix. */
"use strict";
const crypto = require("crypto");

const SALT = process.env.IP_HASH_SALT || "";
const SERVER_SECRET = process.env.SSC_SERVER_SECRET || "";

// ---------- client identity ----------
// Render sits behind Cloudflare, which sets CF-Connecting-IP itself (a client can't fake it there).
// X-Forwarded-For is NOT used: Render only appends to it, so its first entry is whatever the client sent.
// Calls that pass through the Vercel rewrite arrive from Vercel's addresses, so sign-in, passkey and upload
// calls go straight to this server (see apiOrigin in /api/config) and per-account limits apply everywhere.
const IP_HEADER = (process.env.CLIENT_IP_HEADER || "cf-connecting-ip").toLowerCase();
function clientIp(req) {
  const h = String(req.headers[IP_HEADER] || "").trim();
  const ip = /^[0-9a-fA-F:.]{3,45}$/.test(h) ? h : (req.socket && req.socket.remoteAddress) || "";
  return ip.replace(/^::ffff:/, "").slice(0, 64);
}
function ipPrefix(ip) {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return ip.replace(/\.\d+$/, ".x");
  if (ip.includes(":")) return ip.split(":").slice(0, 3).join(":") + ":…";
  return "";
}
function sha256(s) { return crypto.createHash("sha256").update(String(s)).digest("hex"); }
function ipHash(ip) { return ip ? crypto.createHmac("sha256", SALT || "ssc").update(ip).digest("hex") : null; }
function emailHash(email) { return sha256(String(email || "").trim().toLowerCase()); }
function uaShort(req) {
  const ua = String(req.headers["user-agent"] || "");
  const browser = (/(Edg|OPR|Firefox|Chrome|Safari)\/(\d+)/.exec(ua) || [])[1] || "Browser";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return ({ Edg: "Edge", OPR: "Opera" }[browser] || browser) + (os ? " on " + os : "");
}
function ctx(req) {
  const ip = clientIp(req);
  return { ip_hash: ipHash(ip), ip_prefix: ipPrefix(ip), user_agent: uaShort(req) }; // the raw IP is not kept
}

// ---------- rate limits (token buckets in memory; one server instance) ----------
const LIMITS = {
  api: { rate: 120, per: 60 },        // any /api request, per network
  auth: { rate: 10, per: 60 },        // sign-in, recovery and passkey checks, per network
  authAccount: { rate: 6, per: 60 },  // sign-in attempts per account
  meeting: { rate: 30, per: 60 },     // meeting tickets and tokens, per network
  upload: { rate: 20, per: 600 },     // file uploads per user
  report: { rate: 30, per: 60 }       // CSP reports per network
};
const buckets = new Map();
function take(kind, key) {
  const lim = LIMITS[kind];
  const k = kind + ":" + key;
  const now = Date.now();
  let b = buckets.get(k);
  if (!b) { b = { tokens: lim.rate, at: now }; buckets.set(k, b); }
  b.tokens = Math.min(lim.rate, b.tokens + (now - b.at) / 1000 * (lim.rate / lim.per));
  b.at = now;
  if (b.tokens < 1) return Math.ceil((1 - b.tokens) * (lim.per / lim.rate));
  b.tokens -= 1;
  return 0;
}
setInterval(() => {
  const now = Date.now();
  buckets.forEach((b, k) => { if (now - b.at > 15 * 60 * 1000) buckets.delete(k); });
}, 60 * 1000).unref();

// ---------- origin check (defence in depth; the API uses bearer tokens, not cookies) ----------
function allowedOrigins() {
  return String(process.env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);
}
// An entry may hold one "*" for a single DNS label, e.g. https://diallmeet-board-*.vercel.app for preview deployments.
function originMatches(origin) {
  return allowedOrigins().some((o) => {
    if (!o.includes("*")) return o === origin;
    const re = new RegExp("^" + o.split("*").map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[a-z0-9-]{1,63}") + "$");
    return re.test(origin);
  });
}
function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // same-origin navigations and server-to-server calls send none
  if (!allowedOrigins().length) return true;
  const host = req.headers.host || "";
  return originMatches(origin) || origin === "https://" + host || origin === "http://" + host;
}

// ---------- security events to the database ----------
let supa = null; // { url, key }
function configure(o) { supa = o; }
const reported = new Map(); // throttle: one event per kind+key per minute
function report(kind, severity, c, extra) {
  if (!SERVER_SECRET || !supa) return;
  const key = kind + ":" + ((extra && extra.throttleKey) || (c && c.ip_hash) || "");
  const now = Date.now();
  if ((reported.get(key) || 0) > now - 60 * 1000) return;
  reported.set(key, now);
  const event = Object.assign({ kind, severity, source: "server" }, c ? { ip_hash: c.ip_hash, ip_prefix: c.ip_prefix, user_agent: c.user_agent } : {},
    extra && extra.route ? { route: extra.route } : {}, extra && extra.actor_id ? { actor_id: extra.actor_id } : {},
    extra && extra.target_id ? { target_id: extra.target_id } : {}, { details: (extra && extra.details) || {} });
  fetch(supa.url + "/rest/v1/rpc/ingest_security_event", {
    method: "POST", headers: { apikey: supa.key, "Content-Type": "application/json" },
    body: JSON.stringify({ _secret: SERVER_SECRET, _event: event }), signal: AbortSignal.timeout(5000)
  }).then((r) => { if (!r.ok) console.warn("security event not stored:", r.status); }).catch((e) => console.warn("security event not stored:", e.message));
}
setInterval(() => { const cut = Date.now() - 120 * 1000; reported.forEach((t, k) => { if (t < cut) reported.delete(k); }); }, 60 * 1000).unref();

// Call a server-only database function (protected by the server secret).
async function serverRpc(fn, args) {
  if (!SERVER_SECRET || !supa) throw new Error("server secret not configured");
  const r = await fetch(supa.url + "/rest/v1/rpc/" + fn, {
    method: "POST", headers: { apikey: supa.key, "Content-Type": "application/json" },
    body: JSON.stringify(Object.assign({ _secret: SERVER_SECRET }, args)), signal: AbortSignal.timeout(8000)
  });
  const body = await r.json().catch(() => null);
  if (!r.ok) { const e = new Error((body && body.message) || ("HTTP " + r.status)); e.status = r.status; throw e; }
  return body;
}

// ---------- the signed-in user, from their Supabase access token ----------
const userCache = new Map(); // sha256(token) -> { user, claims, exp }
function decodeJwt(token) {
  try { return JSON.parse(Buffer.from(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")); } catch (e) { return null; }
}
async function currentUser(req) {
  const auth = String(req.headers.authorization || "");
  const m = /^Bearer ([A-Za-z0-9._-]{20,4096})$/.exec(auth);
  if (!m || !supa) return null;
  const key = sha256(m[1]);
  const hit = userCache.get(key);
  if (hit && hit.exp > Date.now()) return hit;
  // Supabase verifies the signature and that the session still exists.
  const r = await fetch(supa.url + "/auth/v1/user", { headers: { apikey: supa.key, Authorization: auth }, signal: AbortSignal.timeout(6000) }).catch(() => null);
  if (!r || !r.ok) return null;
  const user = await r.json().catch(() => null);
  const claims = decodeJwt(m[1]) || {};
  if (!user || user.id !== claims.sub) return null;
  const entry = { user, claims, token: m[1], exp: Date.now() + 30 * 1000 };
  userCache.set(key, entry);
  return entry;
}
setInterval(() => { const now = Date.now(); userCache.forEach((v, k) => { if (v.exp < now) userCache.delete(k); }); }, 60 * 1000).unref();

module.exports = { originMatches, ctx, clientIp, ipPrefix, ipHash, emailHash, sha256, uaShort, take, LIMITS, originAllowed, allowedOrigins, configure, report, serverRpc, currentUser, decodeJwt };

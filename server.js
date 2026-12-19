/* SmartShare Classroom — web server + meeting signaling server.
 *
 * Zero dependencies (Node 18+). Run:  node server.js   (PORT defaults to 8080)
 *
 * What it does
 *   - Serves the site with security headers.
 *   - Relays WebRTC signaling between everyone who opens the same meeting code,
 *     so people on different devices join the same room.
 *     Clients receive messages over Server-Sent Events and send with POST.
 *   - Audio, video, chat, whiteboard and files then flow peer to peer over WebRTC;
 *     the server never sees them.
 *
 * Environment variables (all optional)
 *   PORT              Port to listen on.
 *   STUN_URLS         Comma-separated STUN URLs. Default: stun:stun.l.google.com:19302
 *
 * Relay (TURN) servers: needed when a network blocks direct connections (phone data,
 * school and office Wi-Fi). Set ONE of these; credentials are generated on the server
 * and are short-lived, so no long-term secret ever reaches the browser.
 *   CF_TURN_KEY_ID + CF_TURN_API_TOKEN   Cloudflare Realtime TURN (generous free tier)
 *   METERED_DOMAIN + METERED_API_KEY     Metered TURN (e.g. yourapp.metered.live)
 *   TURN_URLS + TURN_USERNAME + TURN_CREDENTIAL   any other TURN server (static)
 *   MAX_PEERS         Max people per room. Default 12.
 *   SUPABASE_URL      Supabase project URL (defaults to the one in js/config.js).
 *   SUPABASE_KEY      Supabase publishable key (public; access is enforced by RLS).
 *
 * Private meetings
 *   Before opening a room, the browser asks POST /api/signal/ticket with the user's
 *   Supabase token. The server calls the database function join_meeting(code) as that
 *   user. Only "open" (unregistered quick rooms) and "allowed" (host or invited) get a
 *   one-time ticket, and the event stream refuses to open without one.
 */
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT) || 8080;
const ROOT = __dirname;
const MAX_PEERS = Number(process.env.MAX_PEERS) || 12;
const MAX_ROOMS = 2000;
const MAX_BODY = 64 * 1024;
const ROOM_RE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
const ID_RE = /^[0-9a-f]{16}$/;
const SIGNAL_TYPES = new Set(["hello", "welcome", "signal", "relay"]);
const SUPABASE_URL = (process.env.SUPABASE_URL || "https://jictreknoeqqfnzwzpvy.supabase.co").replace(/\/$/, "");
const SUPABASE_KEY = process.env.SUPABASE_KEY || "sb_publishable_ruoGdoQ-HRcgeyNdKzF2jw_2uXj8LCU";
const TICKET_TTL = 60 * 1000;
const tickets = new Map(); // ticket -> { room, exp }
setInterval(() => { const now = Date.now(); tickets.forEach((t, k) => { if (t.exp < now) tickets.delete(k); }); }, 30000).unref();

// ---------- ICE configuration ----------
let iceCache = { servers: null, exp: 0 };
function staticIce() {
  const list = [];
  const stun = (process.env.STUN_URLS === undefined ? "stun:stun.l.google.com:19302" : process.env.STUN_URLS)
    .split(",").map((s) => s.trim()).filter(Boolean);
  if (stun.length) list.push({ urls: stun });
  const turn = (process.env.TURN_URLS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (turn.length && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
    list.push({ urls: turn, username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL });
  }
  return list;
}
function cleanIce(list) {
  return (Array.isArray(list) ? list : [list]).filter((s) => s && s.urls).map((s) => {
    // Browsers block port 53, so drop those URLs.
    const urls = (Array.isArray(s.urls) ? s.urls : [s.urls]).filter((u) => typeof u === "string" && !/:53(\?|$)/.test(u));
    const out = { urls };
    if (s.username) out.username = s.username;
    if (s.credential) out.credential = s.credential;
    return out;
  }).filter((s) => s.urls.length);
}
async function iceServers() {
  if (iceCache.servers && iceCache.exp > Date.now()) return iceCache.servers;
  let servers = staticIce(), ttl = 60 * 60 * 1000;
  try {
    if (process.env.CF_TURN_KEY_ID && process.env.CF_TURN_API_TOKEN) {
      const r = await fetch("https://rtc.live.cloudflare.com/v1/turn/keys/" + encodeURIComponent(process.env.CF_TURN_KEY_ID) + "/credentials/generate-ice-servers", {
        method: "POST",
        headers: { Authorization: "Bearer " + process.env.CF_TURN_API_TOKEN, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: 86400 }),
        signal: AbortSignal.timeout(6000)
      });
      if (!r.ok) throw new Error("Cloudflare TURN HTTP " + r.status);
      const body = await r.json();
      servers = cleanIce(body.iceServers).concat(staticIce().filter((s) => !s.username));
      ttl = 12 * 60 * 60 * 1000; // credentials last 24 h; refresh at 12 h
    } else if (process.env.METERED_DOMAIN && process.env.METERED_API_KEY) {
      const r = await fetch("https://" + process.env.METERED_DOMAIN.replace(/^https?:\/\//, "").replace(/\/.*$/, "") +
        "/api/v1/turn/credentials?apiKey=" + encodeURIComponent(process.env.METERED_API_KEY), { signal: AbortSignal.timeout(6000) });
      if (!r.ok) throw new Error("Metered TURN HTTP " + r.status);
      servers = cleanIce(await r.json());
    }
  } catch (e) {
    console.warn("TURN credentials unavailable, using STUN only:", e.message);
    ttl = 60 * 1000;
  }
  iceCache = { servers, exp: Date.now() + ttl };
  return servers;
}
function hasRelay(list) { return list.some((s) => s.urls.some((u) => /^turns?:/.test(u))); }

// ---------- Static files ----------
const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".md": "text/plain; charset=utf-8",
  ".woff": "font/woff", ".woff2": "font/woff2"
};
const PUBLIC_DIRS = ["css", "js", "assets"];
const SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' " + SUPABASE_URL + "; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains"
};

function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath).replace(/^\/+/, "");
  if (rel === "") rel = "index.html";
  const top = rel.split("/")[0];
  const depth = rel.split("/").length;
  const allowed = (/^[a-z]+\.html$/.test(rel)) || rel === "sw.js" || (PUBLIC_DIRS.includes(top) && (depth === 2 || (rel.startsWith("assets/fonts/") && depth === 3)));
  const file = path.join(ROOT, rel);
  if (!allowed || !file.startsWith(ROOT + path.sep) || !TYPES[path.extname(file)]) return notFound(res);
  fs.readFile(file, (err, data) => {
    if (err) return notFound(res);
    res.writeHead(200, Object.assign({
      "Content-Type": TYPES[path.extname(file)],
      "Cache-Control": rel.endsWith(".html") || rel === "sw.js" ? "no-cache" : (rel.startsWith("assets/fonts/") ? "public, max-age=31536000, immutable" : "public, max-age=300")
    }, SECURITY_HEADERS));
    res.end(req.method === "HEAD" ? undefined : data);
  });
}
function notFound(res) {
  res.writeHead(404, Object.assign({ "Content-Type": "text/plain; charset=utf-8" }, SECURITY_HEADERS));
  res.end("Not found");
}
function json(res, code, obj) {
  res.writeHead(code, Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, SECURITY_HEADERS));
  res.end(JSON.stringify(obj));
}

// ---------- Rooms ----------
// rooms: code -> Map(peerId -> { res, secret, tokens, refill })
const rooms = new Map();

function sse(res, data, event) {
  res.write((event ? "event: " + event + "\n" : "") + "data: " + JSON.stringify(data) + "\n\n");
}
function deliver(room, from, msg) {
  const members = rooms.get(room);
  if (!members) return;
  if (msg.to) {
    const m = members.get(msg.to);
    if (m) sse(m.res, msg);
    return;
  }
  members.forEach((m, id) => { if (id !== from) sse(m.res, msg); });
}

// Ask the database (as this user) whether they may enter the room.
async function issueTicket(req, res) {
  readBody(req, async (err, body) => {
    const room = body && body.room;
    if (err || !ROOM_RE.test(room || "")) return json(res, 400, { error: "Invalid room" });
    const auth = req.headers.authorization || "";
    const headers = { apikey: SUPABASE_KEY, "Content-Type": "application/json" };
    if (/^Bearer [A-Za-z0-9._-]{20,4096}$/.test(auth)) headers.Authorization = auth;
    let result;
    try {
      const r = await fetch(SUPABASE_URL + "/rest/v1/rpc/join_meeting", {
        method: "POST", headers, body: JSON.stringify({ p_code: room }), signal: AbortSignal.timeout(6000)
      });
      if (r.status === 401 && headers.Authorization) return json(res, 401, { status: "signin", error: "Your session expired. Please sign in again." });
      if (!r.ok) throw new Error("HTTP " + r.status);
      result = await r.json();
    } catch (e) {
      console.warn("join_meeting check failed:", e.message);
      return json(res, 503, { error: "Couldn't check meeting access. Try again." });
    }
    const status = result && result.status;
    if (status !== "open" && status !== "allowed") return json(res, 403, { status: status || "denied", reason: (result && typeof result.reason === "string") ? result.reason.slice(0, 20) : undefined });
    const ticket = crypto.randomBytes(24).toString("hex");
    tickets.set(ticket, { room, exp: Date.now() + TICKET_TTL });
    const perms = result.perms && typeof result.perms === "object" ? result.perms : null; // parental limits for students under 18
    json(res, 200, { status, ticket, title: result.title || null, host: !!result.host, perms });
  });
}

function openStream(req, res, q) {
  const room = q.get("room") || "", id = q.get("id") || "";
  if (!ROOM_RE.test(room) || !ID_RE.test(id)) return json(res, 400, { error: "Invalid room or id" });
  const t = tickets.get(q.get("ticket") || "");
  if (!t || t.room !== room || t.exp < Date.now()) return json(res, 403, { error: "Ticket required" });
  tickets.delete(q.get("ticket")); // one use only
  let members = rooms.get(room);
  if (!members) {
    if (rooms.size >= MAX_ROOMS) return json(res, 503, { error: "Server busy" });
    members = new Map();
    rooms.set(room, members);
  }
  if (members.has(id)) return json(res, 409, { error: "Already connected" });
  if (members.size >= MAX_PEERS) return json(res, 403, { error: "Room is full" });

  const secret = crypto.randomBytes(24).toString("hex");
  res.writeHead(200, Object.assign({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no"
  }, SECURITY_HEADERS));
  res.write("retry: 3000\n\n");
  members.set(id, { res, secret, tokens: 200, refill: Date.now() });
  sse(res, { secret, peers: members.size - 1 }, "ready");

  const ping = setInterval(() => res.write(": ping\n\n"), 20000);
  req.on("close", () => {
    clearInterval(ping);
    const m = rooms.get(room);
    if (!m || !m.has(id) || m.get(id).res !== res) return;
    m.delete(id);
    if (m.size === 0) rooms.delete(room);
    else deliver(room, id, { type: "bye", from: id });
  });
}

function readBody(req, cb) {
  let size = 0;
  const chunks = [];
  req.on("data", (c) => {
    size += c.length;
    if (size > MAX_BODY) { req.destroy(); return; }
    chunks.push(c);
  });
  req.on("end", () => {
    try { cb(null, JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
    catch (e) { cb(e); }
  });
}

function relay(req, res) {
  const ct = req.headers["content-type"] || "";
  if (!ct.startsWith("application/json")) return json(res, 415, { error: "JSON only" });
  readBody(req, (err, body) => {
    if (err || !body || typeof body !== "object") return json(res, 400, { error: "Bad request" });
    const { room, id, secret, msg } = body;
    const members = rooms.get(room);
    const me = members && members.get(id);
    if (!me || typeof secret !== "string" || secret.length !== me.secret.length ||
        !crypto.timingSafeEqual(Buffer.from(secret), Buffer.from(me.secret))) {
      return json(res, 403, { error: "Not in this room" });
    }
    // Simple rate limit: 200 messages, refilling 40 per second.
    const now = Date.now();
    me.tokens = Math.min(200, me.tokens + ((now - me.refill) / 1000) * 40);
    me.refill = now;
    if (me.tokens < 1) return json(res, 429, { error: "Slow down" });
    me.tokens -= 1;

    if (!msg || typeof msg !== "object" || !SIGNAL_TYPES.has(msg.type)) return json(res, 400, { error: "Unknown message" });
    if (msg.to !== undefined && !ID_RE.test(msg.to)) return json(res, 400, { error: "Bad recipient" });
    if (msg.type === "relay" && (!msg.to || !msg.payload || typeof msg.payload !== "object")) return json(res, 400, { error: "Bad relay" });
    msg.from = id; // never trust the sender's own claim
    deliver(room, id, msg);
    json(res, 200, { ok: true });
  });
}

// ---------- HTTP ----------
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  const p = url.pathname;
  if (p === "/healthz") return json(res, 200, { ok: true, rooms: rooms.size });
  if (p === "/api/config" && req.method === "GET") {
    return iceServers().then((list) => json(res, 200, { signaling: true, iceServers: list, relay: hasRelay(list), maxPeers: MAX_PEERS }));
  }
  if (p === "/api/signal/ticket" && req.method === "POST") return issueTicket(req, res);
  if (p === "/api/signal/stream" && req.method === "GET") return openStream(req, res, url.searchParams);
  if (p === "/api/signal/send" && req.method === "POST") return relay(req, res);
  if (req.method === "GET" || req.method === "HEAD") return serveStatic(req, res, p);
  res.writeHead(405, SECURITY_HEADERS);
  res.end();
});
server.keepAliveTimeout = 65000;
server.requestTimeout = 0; // keep event streams open
server.listen(PORT, () => console.log("SmartShare Classroom on http://localhost:" + PORT));

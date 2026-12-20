/* Security routes: sign-in proxy, secure uploads, passkey step-up, CSP reports and the SIEM feed.
 * Each handler re-checks everything on the server; the browser is never trusted. */
"use strict";
const crypto = require("crypto");
const sec = require("./security");
const wa = require("./webauthn");
const up = require("./uploads");

module.exports = function routes({ SUPABASE_URL, SUPABASE_KEY, json, readBody, headers, aiState }) {
  sec.configure({ url: SUPABASE_URL, key: SUPABASE_KEY });
  const SERVER_SECRET = process.env.SSC_SERVER_SECRET || "";
  const SIEM_SECRET = process.env.SSC_SIEM_SECRET || "";
  const FEED_TOKEN = process.env.SIEM_FEED_TOKEN || "";
  // REQUIRE_FILE_SCAN=1: refuse uploads when no scanner is configured. A configured scanner that is down always refuses.
  const REQUIRE_SCAN = process.env.REQUIRE_FILE_SCAN === "1";
  // Log one-way fingerprints (SHA-256) so the database can be told which secrets to trust, without the
  // secrets ever being copied anywhere. A fingerprint can't be turned back into the secret.
  [["server", SERVER_SECRET], ["siem", SIEM_SECRET]].forEach(function (x) {
    if (x[1].length >= 32) console.log("security: " + x[0] + " secret fingerprint sha256=" + crypto.createHash("sha256").update(x[1]).digest("hex"));
    else if (x[1]) console.warn("security: " + x[0] + " secret is too short (use 32+ characters); ignored by the database check");
  });
  if (!process.env.IP_HASH_SALT) console.warn("security: IP_HASH_SALT is not set; network fingerprints use a default salt");
  const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;

  function readRaw(req, max, cb) {
    let size = 0, over = false;
    const chunks = [];
    req.on("data", (c) => { if (over) return; size += c.length; if (size > max) { over = true; return; } chunks.push(c); });
    req.on("end", () => cb(over ? "too_big" : null, Buffer.concat(chunks)));
    req.on("error", () => cb("error"));
  }

  // ---------------- sign-in proxy ----------------
  // Every password sign-in from our pages passes here, so lockouts, new-device alerts and suspicious-login
  // detection apply. Passwords are forwarded to Supabase and never logged or stored.
  function signIn(req, res) {
    const c = sec.ctx(req);
    readBody(req, async (err, body) => {
      const email = body && typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const password = body && typeof body.password === "string" ? body.password : "";
      if (err || !EMAIL_RE.test(email) || !password || password.length > 200) return json(res, 400, { error: "Enter your email and password." });
      const eh = sec.emailHash(email);
      const wait = sec.take("authAccount", eh);
      if (wait) { sec.report("rate_limited", "low", c, { route: "/api/auth/sign-in", details: { limit: "account" } }); return tooMany(res, wait); }
      const device = typeof body.device === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(body.device) ? body.device : "";
      const dh = device ? crypto.createHmac("sha256", process.env.IP_HASH_SALT || "ssc").update("dev:" + device).digest("hex") : null;
      if (SERVER_SECRET) {
        try {
          const chk = await sec.serverRpc("auth_login_check", { _email_hash: eh, _ip_hash: c.ip_hash });
          if (chk && chk.allowed === false) {
            sec.report("login_blocked", "low", c, { route: "/api/auth/sign-in", throttleKey: eh, details: { email_hash: eh, reason: chk.reason } });
            res.setHeader("Retry-After", String(chk.retry_after || 60));
            return json(res, 429, { error: chk.reason === "ip" ? "Too many failed sign-ins from this network. Try again in " + mins(chk.retry_after) + "." :
              "Sign-in is paused on this account after several wrong passwords. Try again in " + mins(chk.retry_after) + ", or reset your password.", reason: "locked", retryAfter: chk.retry_after });
          }
        } catch (e) { console.warn("sign-in check unavailable:", e.message); }
      }
      let r, out;
      try {
        r = await fetch(SUPABASE_URL + "/auth/v1/token?grant_type=password", {
          method: "POST", headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }), signal: AbortSignal.timeout(10000)
        });
        out = await r.json().catch(() => ({}));
      } catch (e) { return json(res, 503, { error: "Sign-in is unavailable right now. Try again." }); }
      const code = out && (out.error_code || out.code);
      if (r.ok && out.access_token && out.user) {
        if (SERVER_SECRET) sec.serverRpc("auth_login_result", { _r: { email_hash: eh, ip_hash: c.ip_hash, ip_prefix: c.ip_prefix, user_agent: c.user_agent, success: true, user_id: out.user.id, device_hash: dh } })
          .catch((e) => console.warn("sign-in record failed:", e.message));
        return json(res, 200, out);
      }
      if (code === "email_not_confirmed") return json(res, 400, { error: "Confirm your email first. Check your inbox for the link.", reason: "email_not_confirmed" });
      if (r.status === 429) { sec.report("rate_limited", "medium", c, { route: "/api/auth/sign-in", details: { limit: "supabase" } }); return tooMany(res, 60); }
      if (r.status >= 500) return json(res, 503, { error: "Sign-in is unavailable right now. Try again." });
      let locked = false;
      if (SERVER_SECRET) {
        try {
          const rr = await sec.serverRpc("auth_login_result", { _r: { email_hash: eh, ip_hash: c.ip_hash, ip_prefix: c.ip_prefix, user_agent: c.user_agent, success: false, reason: String(code || r.status).slice(0, 40) } });
          locked = !!(rr && rr.locked);
        } catch (e) { console.warn("sign-in record failed:", e.message); }
      }
      // Same message whether the account exists or not.
      return json(res, 400, { error: locked ? "Too many wrong passwords. Sign-in is paused on this account for a while; you can reset your password." : "That email and password don't match.", reason: locked ? "locked" : "invalid" });
    }, 4096);
  }
  function mins(s) { const m = Math.max(1, Math.ceil((s || 60) / 60)); return m + (m === 1 ? " minute" : " minutes"); }
  function tooMany(res, wait) { res.setHeader("Retry-After", String(wait)); return json(res, 429, { error: "Too many attempts. Wait " + wait + " seconds and try again.", reason: "rate_limited", retryAfter: wait }); }

  // ---------------- uploads ----------------
  // POST /api/files/upload?bucket=materials&path=<uid>/<file>  raw body. Checked, scanned, then stored with the user's own token,
  // so storage permissions still decide where they may write.
  const PATH_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}(\/[A-Za-z0-9][A-Za-z0-9._ ()-]{0,120}){1,3}$/;
  async function upload(req, res, q) {
    const c = sec.ctx(req);
    const u = await sec.currentUser(req);
    if (!u) return json(res, 401, { error: "Please sign in to upload.", reason: "signin" });
    const wait = sec.take("upload", u.user.id);
    if (wait) { sec.report("rate_limited", "low", c, { route: "/api/files/upload", actor_id: u.user.id, details: { limit: "upload" } }); return tooMany(res, wait); }
    const bucket = q.get("bucket") || "", p = q.get("path") || "";
    const rule = up.BUCKETS[bucket];
    if (!rule || !PATH_RE.test(p) || p.includes("..")) return json(res, 400, { error: "Invalid upload." });
    const first = p.split("/")[0];
    if (bucket !== "recordings" && first !== u.user.id) {
      sec.report("access_denied", "medium", c, { route: "/api/files/upload", actor_id: u.user.id, details: { what: "upload_path", bucket } });
      return json(res, 403, { error: "You can only upload to your own folder." });
    }
    const name = p.split("/").pop();
    readRaw(req, rule.max, async (err, buf) => {
      if (err === "too_big") return json(res, 413, { error: "The file is too large (limit " + Math.round(rule.max / 1048576) + " MB)." });
      if (err) return json(res, 400, { error: "Upload interrupted. Try again." });
      const sha = up.sha256(buf);
      const base = { bucket, name: p, owner_id: u.user.id, sha256: sha, size: String(buf.length), ip_hash: c.ip_hash, ip_prefix: c.ip_prefix, user_agent: c.user_agent };
      let kind;
      try { kind = up.check(bucket, name, buf); }
      catch (e) {
        if (e.code !== "rejected") return json(res, 400, { error: "That file couldn't be read." });
        if (SERVER_SECRET) sec.serverRpc("record_file_scan", { _r: Object.assign({ status: "rejected", reason: e.reason }, base) }).catch(() => {});
        return json(res, 422, { error: e.message, reason: "rejected" });
      }
      let scan = null;
      const st = await up.scannerStatus();
      if (st.state === "ready") {
        try { scan = await up.scan(buf); }
        catch (e) {
          console.warn("scan failed:", e.message);
          if (SERVER_SECRET) sec.serverRpc("record_file_scan", { _r: Object.assign({ status: "error", reason: "scanner" }, base) }).catch(() => {});
          return json(res, 503, { error: "The virus scanner isn't available right now, so the file wasn't uploaded. Try again in a minute.", reason: "scanner" });
        }
        if (!scan.clean) {
          if (SERVER_SECRET) sec.serverRpc("record_file_scan", { _r: Object.assign({ status: "infected", signature: scan.signature }, base) }).catch(() => {});
          return json(res, 422, { error: "This file contains malware and was blocked. It wasn't saved. Security staff have been told.", reason: "infected" });
        }
      } else if (st.state !== "disabled") {
        return json(res, 503, { error: "The virus scanner is starting. Try again in a minute.", reason: "scanner" });
      } else if (REQUIRE_SCAN) {
        return json(res, 503, { error: "File uploads are unavailable: the virus scanner isn't set up.", reason: "scanner" });
      }
      let r;
      try {
        r = await fetch(SUPABASE_URL + "/storage/v1/object/" + bucket + "/" + p.split("/").map(encodeURIComponent).join("/"), {
          method: "POST",
          headers: { apikey: SUPABASE_KEY, Authorization: "Bearer " + u.token, "Content-Type": kind.mime, "x-upsert": "false", "cache-control": "no-store" },
          body: buf, signal: AbortSignal.timeout(60000)
        });
      } catch (e) { return json(res, 502, { error: "Couldn't save the file. Try again." }); }
      if (!r.ok) {
        const t = await r.json().catch(() => ({}));
        if (r.status === 403 || /row-level security|Unauthorized/i.test(t.message || "")) {
          sec.report("access_denied", "medium", c, { route: "/api/files/upload", actor_id: u.user.id, details: { what: "storage_write", bucket } });
          return json(res, 403, { error: "You don't have permission to upload here." });
        }
        if (r.status === 409 || /exists/i.test(t.message || "")) return json(res, 409, { error: "A file with that name is already there." });
        return json(res, 502, { error: "Couldn't save the file. Try again." });
      }
      let status = "pending";
      if (scan && scan.clean && SERVER_SECRET) {
        try { await sec.serverRpc("record_file_scan", { _r: Object.assign({ status: "clean", engine: scan.engine }, base) }); status = "clean"; }
        catch (e) { console.warn("scan record failed:", e.message); }
      }
      json(res, 200, { path: p, bucket, status, type: kind.kind, size: buf.length });
    });
  }

  // ---------------- passkeys (WebAuthn) ----------------
  function rpFor(req) {
    const origin = String(req.headers.origin || "");
    let host;
    try { host = new URL(origin).hostname; } catch (e) { return null; }
    if (!sec.originAllowed(req)) return null;
    return { rpId: host, origins: [origin] };
  }
  async function passkeyUser(req, res) {
    const u = await sec.currentUser(req);
    if (!u) { json(res, 401, { error: "Please sign in again.", reason: "signin" }); return null; }
    if (u.claims.aal !== "aal2") { json(res, 403, { error: "Verify with your authenticator app first.", reason: "mfa" }); return null; }
    if (!SERVER_SECRET) { json(res, 503, { error: "Passkeys aren't set up on this server yet." }); return null; }
    const w = sec.take("auth", u.user.id);
    if (w) { tooMany(res, w); return null; }
    return u;
  }
  async function passkeyRegisterOptions(req, res) {
    const u = await passkeyUser(req, res); if (!u) return;
    const rp = rpFor(req); if (!rp) return json(res, 400, { error: "Open SmartShare from its own address to add a passkey." });
    const list = await sec.serverRpc("passkey_server", { _op: "list", _args: { user_id: u.user.id } }).catch(() => []);
    const challenge = wa.newChallenge("reg:" + u.user.id);
    json(res, 200, {
      challenge, rp: { id: rp.rpId, name: "SmartShare Classroom" },
      user: { id: wa.b64u.enc(Buffer.from(u.user.id)), name: u.user.email || u.user.id, displayName: (u.user.user_metadata && u.user.user_metadata.full_name) || u.user.email || "SmartShare user" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -8 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
      attestation: "none", timeout: 300000,
      excludeCredentials: (list || []).filter((k) => k.rp_id === rp.rpId).map((k) => ({ type: "public-key", id: k.credential_id }))
    });
  }
  function passkeyRegisterVerify(req, res) {
    readBody(req, async (err, body) => {
      const u = await passkeyUser(req, res); if (!u) return;
      const rp = rpFor(req); if (!rp) return json(res, 400, { error: "Open SmartShare from its own address to add a passkey." });
      const challenge = wa.useChallenge("reg:" + u.user.id);
      if (err || !challenge || !body || !body.response) return json(res, 400, { error: "The passkey request expired. Try again." });
      try {
        const v = wa.verifyRegistration(body.response, { challenge, origins: rp.origins, rpId: rp.rpId });
        await sec.serverRpc("passkey_server", { _op: "save", _args: { user_id: u.user.id, credential_id: v.credentialId, public_key: v.publicKey, alg: v.alg, sign_count: v.signCount, name: String(body.name || "").slice(0, 60), rp_id: rp.rpId } });
        json(res, 200, { ok: true });
      } catch (e) {
        sec.serverRpc("passkey_server", { _op: "failed", _args: { user_id: u.user.id, reason: "register: " + e.message } }).catch(() => {});
        json(res, 400, { error: "That passkey couldn't be added: " + e.message + "." });
      }
    }, 32 * 1024);
  }
  async function stepupOptions(req, res) {
    const u = await passkeyUser(req, res); if (!u) return;
    const rp = rpFor(req); if (!rp) return json(res, 400, { error: "Open SmartShare from its own address to use a passkey." });
    const list = (await sec.serverRpc("passkey_server", { _op: "list", _args: { user_id: u.user.id } }).catch(() => [])) || [];
    const mine = list.filter((k) => k.rp_id === rp.rpId);
    if (!mine.length) return json(res, 409, { error: "Add a passkey on this site first (Account → Security).", reason: "no_passkey" });
    json(res, 200, { challenge: wa.newChallenge("step:" + u.user.id), rpId: rp.rpId, userVerification: "required", timeout: 120000,
      allowCredentials: mine.map((k) => ({ type: "public-key", id: k.credential_id })) });
  }
  function stepupVerify(req, res) {
    readBody(req, async (err, body) => {
      const u = await passkeyUser(req, res); if (!u) return;
      const rp = rpFor(req); if (!rp) return json(res, 400, { error: "Open SmartShare from its own address to use a passkey." });
      const challenge = wa.useChallenge("step:" + u.user.id);
      if (err || !challenge || !body || !body.response || typeof body.id !== "string") return json(res, 400, { error: "The passkey request expired. Try again." });
      const fail = (msg) => {
        sec.serverRpc("passkey_server", { _op: "failed", _args: { user_id: u.user.id, reason: msg } }).catch(() => {});
        json(res, 400, { error: "Passkey check failed: " + msg + "." });
      };
      try {
        const list = (await sec.serverRpc("passkey_server", { _op: "list", _args: { user_id: u.user.id } })) || [];
        const k = list.find((x) => x.credential_id === body.id && x.rp_id === rp.rpId);
        if (!k) return fail("unknown passkey");
        const v = wa.verifyAssertion(body.response, { challenge, origins: rp.origins, rpId: rp.rpId, publicKey: k.public_key, alg: k.alg, storedCount: Number(k.sign_count) || 0 });
        await sec.serverRpc("passkey_server", { _op: "used", _args: { user_id: u.user.id, credential_id: k.credential_id, sign_count: v.signCount } });
        const g = await sec.serverRpc("passkey_server", { _op: "grant", _args: { user_id: u.user.id, session_id: u.claims.session_id, credential_id: k.credential_id } });
        json(res, 200, { ok: true, expiresAt: g && g.expires_at });
      } catch (e) { fail(e.message); }
    }, 32 * 1024);
  }

  // ---------------- CSP violation reports ----------------
  function cspReport(req, res) {
    const c = sec.ctx(req);
    if (sec.take("report", c.ip_hash || "x")) { res.writeHead(204); return res.end(); }
    readRaw(req, 16 * 1024, (err, buf) => {
      res.writeHead(204); res.end();
      if (err) return;
      let o; try { o = JSON.parse(buf.toString("utf8")); } catch (e) { return; }
      const r = Array.isArray(o) ? (o[0] && o[0].body) : (o["csp-report"] || o);
      if (!r || typeof r !== "object") return;
      const pathOnly = (u) => { try { const x = new URL(u); return x.origin + x.pathname; } catch (e) { return String(u || "").slice(0, 40); } };
      const directive = String(r["violated-directive"] || r.effectiveDirective || r["effective-directive"] || "").slice(0, 60);
      const blocked = pathOnly(r["blocked-uri"] || r.blockedURL || "");
      sec.report("csp_violation", "low", c, { route: "/api/security/csp", throttleKey: directive + blocked, details: { directive, blocked: blocked.slice(0, 160), page: pathOnly(r["document-uri"] || r.documentURL).slice(0, 160) } });
    });
  }

  // ---------------- SIEM feed (pull) ----------------
  // GET /api/security/feed?after=<id>&limit=500 with "Authorization: Bearer <SIEM_FEED_TOKEN>". Newline-delimited JSON.
  async function feed(req, res, q) {
    const c = sec.ctx(req);
    const auth = String(req.headers.authorization || "");
    const ok = FEED_TOKEN && SIEM_SECRET && auth.length === ("Bearer " + FEED_TOKEN).length &&
      crypto.timingSafeEqual(Buffer.from(auth), Buffer.from("Bearer " + FEED_TOKEN));
    if (!ok) { sec.report("unauthorized_api", "medium", c, { route: "/api/security/feed", details: { what: "siem_feed" } }); return json(res, 401, { error: "Not allowed." }); }
    const after = Math.max(0, parseInt(q.get("after") || "0", 10) || 0), limit = Math.min(2000, Math.max(1, parseInt(q.get("limit") || "500", 10) || 500));
    try {
      const r = await fetch(SUPABASE_URL + "/rest/v1/rpc/security_feed", {
        method: "POST", headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ _secret: SIEM_SECRET, _after: after, _limit: limit }), signal: AbortSignal.timeout(15000)
      });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const rows = await r.json();
      res.writeHead(200, Object.assign({ "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" }, headers));
      res.end((rows || []).map((x) => JSON.stringify(x)).join("\n") + (rows && rows.length ? "\n" : ""));
    } catch (e) { json(res, 502, { error: "Feed unavailable." }); }
  }

  async function status(req, res) {
    const s = await up.scannerStatus();
    json(res, 200, { scanner: s.state, events: !!SERVER_SECRET, feed: !!(FEED_TOKEN && SIEM_SECRET), ai: typeof aiState === "function" ? aiState() : "unknown" });
  }

  return { signIn, upload, passkeyRegisterOptions, passkeyRegisterVerify, stepupOptions, stepupVerify, cspReport, feed, status };
};

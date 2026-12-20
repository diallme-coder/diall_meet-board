/* SmartShare Classroom — small, dependency-free Supabase client.
 * Covers what the app needs: Auth (password, Google, email links, recovery, TOTP two-factor),
 * PostgREST queries and RPC calls, and private Storage uploads/downloads.
 * Every permission is enforced by Row Level Security on the server; this file only sends
 * the signed-in user's token.
 */
(function () {
  "use strict";
  const CFG = window.SSC_CONFIG;
  const URL_ = CFG.supabaseUrl.replace(/\/$/, "");
  const KEY = CFG.supabaseKey;
  const STORE = "ssc:auth";
  let session = load();
  let refreshing = null;
  const listeners = new Set();

  function load() {
    try { return JSON.parse(localStorage.getItem(STORE)) || null; } catch (e) { return null; }
  }
  function persist(s) {
    session = s;
    try { if (s) localStorage.setItem(STORE, JSON.stringify(s)); else localStorage.removeItem(STORE); } catch (e) {}
    listeners.forEach(function (fn) { try { fn(session); } catch (e) {} });
  }
  window.addEventListener("storage", function (e) { if (e.key === STORE) { session = load(); listeners.forEach(function (fn) { fn(session); }); } });

  function decodeJwt(token) {
    try {
      const p = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      return JSON.parse(decodeURIComponent(atob(p).split("").map(function (c) { return "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2); }).join("")));
    } catch (e) { return {}; }
  }
  function toSession(data) {
    if (!data || !data.access_token) return null;
    const exp = data.expires_at || Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600);
    return { access_token: data.access_token, refresh_token: data.refresh_token, expires_at: exp, user: data.user || null };
  }

  class ApiError extends Error {
    constructor(message, status, code, hint) { super(message); this.status = status; this.code = code; this.hint = hint; }
  }
  function friendly(body, status) {
    const raw = (body && (body.msg || body.message || body.error_description || body.error || body.hint)) || ("Request failed (" + status + ")");
    const code = body && (body.error_code || body.code);
    const map = {
      invalid_credentials: "Wrong email or password.",
      email_not_confirmed: "Please confirm your email first. Check your inbox for the link.",
      user_already_exists: "An account with this email already exists. Try signing in.",
      weak_password: "Choose a stronger password: at least 10 characters with letters and numbers.",
      over_email_send_rate_limit: "Too many emails were sent. Please wait a few minutes and try again.",
      over_request_rate_limit: "Too many attempts. Please wait a minute and try again.",
      mfa_verification_failed: "That code didn't work. Check your authenticator app and try again.",
      same_password: "Your new password must be different from the old one.",
      "42501": raw
    };
    return new ApiError(map[code] || raw, status, code, body && body.hint);
  }

  async function request(path, opts) {
    opts = opts || {};
    const headers = Object.assign({ apikey: KEY }, opts.headers || {});
    if (opts.json !== undefined) { headers["Content-Type"] = "application/json"; }
    if (opts.auth !== false) {
      const token = await accessToken();
      if (token) headers.Authorization = "Bearer " + token;
    }
    const res = await fetch(URL_ + path, {
      method: opts.method || (opts.json !== undefined || opts.body ? "POST" : "GET"),
      headers: headers,
      body: opts.json !== undefined ? JSON.stringify(opts.json) : opts.body
    });
    const text = await res.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch (e) { body = text; }
    if (!res.ok) throw friendly(body, res.status);
    return { body: body, headers: res.headers };
  }

  async function accessToken() {
    if (!session) return null;
    if (session.expires_at - 60 > Date.now() / 1000) return session.access_token;
    try { await refresh(); } catch (e) { persist(null); return null; }
    return session && session.access_token;
  }
  function refresh() {
    if (!refreshing) {
      refreshing = request("/auth/v1/token?grant_type=refresh_token", { auth: false, json: { refresh_token: session.refresh_token } })
        .then(function (r) { persist(toSession(r.body)); })
        .finally(function () { refreshing = null; });
    }
    return refreshing;
  }

  // Our own server (Render). Sign-in, passkeys and uploads go straight to it so its rate limits see the
  // real network and large files skip the Vercel rewrite. Same origin when the site is served by it.
  let cfgPromise = null;
  function serverConfig() {
    if (!cfgPromise) cfgPromise = fetch("api/config", { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; });
    return cfgPromise;
  }
  async function apiBase() {
    const c = await serverConfig();
    return c.apiOrigin && /^https:\/\/[a-z0-9.-]+$/i.test(c.apiOrigin) ? c.apiOrigin : location.origin;
  }
  async function serverCall(path, opts) {
    opts = opts || {};
    const headers = Object.assign({}, opts.headers || {});
    if (opts.json !== undefined) headers["Content-Type"] = "application/json";
    if (opts.auth !== false) { const t = await accessToken(); if (t) headers.Authorization = "Bearer " + t; }
    const res = await fetch((await apiBase()) + path, { method: opts.method || "POST", headers: headers, body: opts.json !== undefined ? JSON.stringify(opts.json) : opts.body, credentials: "omit" });
    let body = null; try { body = await res.json(); } catch (e) {}
    if (!res.ok) { const e = new ApiError((body && body.error) || ("Request failed (" + res.status + ")"), res.status, body && body.reason); e.body = body; throw e; }
    return body;
  }
  function deviceId() {
    let d = null;
    try { d = localStorage.getItem("ssc.device"); } catch (e) {}
    if (!d || !/^[A-Za-z0-9_-]{16,64}$/.test(d)) {
      const b = new Uint8Array(18); crypto.getRandomValues(b);
      d = btoa(String.fromCharCode.apply(null, b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      try { localStorage.setItem("ssc.device", d); } catch (e) {}
    }
    return d;
  }

  const here = function (page) { return new URL(page, location.href).href.split("#")[0]; };

  const auth = {
    get session() { return session; },
    get user() { return session && session.user; },
    claims: function () { return session ? decodeJwt(session.access_token) : {}; },
    aal: function () { return (session && decodeJwt(session.access_token).aal) || "aal1"; },
    onChange: function (fn) { listeners.add(fn); return function () { listeners.delete(fn); }; },

    signUp: async function (email, password, data, redirectPage) {
      const r = await request("/auth/v1/signup?redirect_to=" + encodeURIComponent(here(redirectPage || "auth.html")),
        { auth: false, json: { email: email, password: password, data: data || {} } });
      const s = toSession(r.body);
      if (s) persist(s);
      return { session: s, user: r.body && (r.body.user || r.body) };
    },
    // Through our server, which applies lockouts and new-device alerts. Only if no server answers at all
    // (a static preview without the API) does it fall back to Supabase directly.
    signIn: async function (email, password) {
      let body;
      try { body = await serverCall("/api/auth/sign-in", { auth: false, json: { email: email, password: password, device: deviceId() } }); }
      catch (e) {
        if (e.status !== 404 && e.status !== 405 && !(e instanceof TypeError)) throw e; // no sign-in proxy on this server
        body = (await request("/auth/v1/token?grant_type=password", { auth: false, json: { email: email, password: password } })).body;
      }
      persist(toSession(body));
      return session;
    },
    googleUrl: function (redirectPage) {
      return URL_ + "/auth/v1/authorize?provider=google&redirect_to=" + encodeURIComponent(here(redirectPage || "auth.html"));
    },
    resetPassword: function (email, redirectPage) {
      return request("/auth/v1/recover?redirect_to=" + encodeURIComponent(here(redirectPage || "auth.html")), { auth: false, json: { email: email } });
    },
    resendConfirmation: function (email, redirectPage) {
      return request("/auth/v1/resend?redirect_to=" + encodeURIComponent(here(redirectPage || "auth.html")), { auth: false, json: { type: "signup", email: email } });
    },
    /** Reads tokens or errors that Supabase puts in the URL after an email link or Google sign-in. */
    fromUrl: async function () {
      const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
      const query = new URLSearchParams(location.search);
      const err = hash.get("error_description") || query.get("error_description");
      if (err) { history.replaceState(null, "", location.pathname); return { error: err.replace(/\+/g, " ") }; }
      if (!hash.get("access_token")) return null;
      const s = toSession({ access_token: hash.get("access_token"), refresh_token: hash.get("refresh_token"), expires_in: hash.get("expires_in"), expires_at: Number(hash.get("expires_at")) || undefined });
      const type = hash.get("type") || "";
      history.replaceState(null, "", location.pathname + location.search);
      persist(s);
      await auth.getUser();
      return { type: type };
    },
    getUser: async function () {
      const r = await request("/auth/v1/user");
      if (session) { session.user = r.body; persist(session); }
      return r.body;
    },
    updateUser: async function (attrs, redirectPage) {
      const q = attrs.email ? "?redirect_to=" + encodeURIComponent(here(redirectPage || "app.html")) : "";
      const r = await request("/auth/v1/user" + q, { method: "PUT", json: attrs });
      if (session) { session.user = r.body; persist(session); }
      return r.body;
    },
    signOut: async function (scope) {
      try { await request("/auth/v1/logout?scope=" + (scope || "local"), { method: "POST", json: {} }); } catch (e) {}
      persist(null);
    },

    // ----- Two-factor (TOTP) -----
    factors: function () { return ((session && session.user && session.user.factors) || []).filter(function (f) { return f.factor_type === "totp"; }); },
    verifiedFactor: function () { return auth.factors().find(function (f) { return f.status === "verified"; }) || null; },
    enrollTotp: async function () {
      // Remove leftover unverified factors first.
      for (const f of auth.factors().filter(function (x) { return x.status !== "verified"; })) {
        try { await request("/auth/v1/factors/" + f.id, { method: "DELETE" }); } catch (e) {}
      }
      const r = await request("/auth/v1/factors", { json: { factor_type: "totp", friendly_name: "Authenticator " + new Date().toISOString().slice(0, 19), issuer: "SmartShare Classroom" } });
      const f = r.body; // { id, totp: { qr_code, secret, uri } }
      // Supabase returns the QR code as raw SVG markup; turn it into an image URL.
      const qr = f && f.totp && f.totp.qr_code;
      if (qr && !/^data:/i.test(qr)) f.totp.qr_code = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(qr);
      await auth.getUser().catch(function () {});
      return f;
    },
    verifyTotp: async function (factorId, code) {
      const ch = await request("/auth/v1/factors/" + factorId + "/challenge", { json: {} });
      const r = await request("/auth/v1/factors/" + factorId + "/verify", { json: { challenge_id: ch.body.id, code: String(code).replace(/\s/g, "") } });
      persist(toSession(r.body));
      await auth.getUser();
      return session;
    },
    unenroll: async function (factorId) {
      await request("/auth/v1/factors/" + factorId, { method: "DELETE" });
      await refresh();
      await auth.getUser();
    },
    /** True when the account has 2FA set up but this session hasn't verified it yet. */
    needsMfa: function () { return !!auth.verifiedFactor() && auth.aal() !== "aal2"; }
  };

  // ----- Database -----
  const db = {
    select: async function (table, query) {
      const r = await request("/rest/v1/" + table + "?" + (query || "select=*"));
      return r.body;
    },
    insert: async function (table, row) {
      const r = await request("/rest/v1/" + table, { json: row, headers: { Prefer: "return=representation" } });
      return r.body && r.body[0];
    },
    update: async function (table, match, values) {
      const r = await request("/rest/v1/" + table + "?" + match, { method: "PATCH", json: values, headers: { Prefer: "return=representation" } });
      return r.body;
    },
    upsert: async function (table, rows) {
      return request("/rest/v1/" + table, { json: rows, headers: { Prefer: "resolution=merge-duplicates,return=minimal" } });
    },
    remove: async function (table, match) {
      return request("/rest/v1/" + table + "?" + match, { method: "DELETE", json: undefined });
    },
    rpc: async function (fn, args, anon) {
      const r = await request("/rest/v1/rpc/" + fn, { json: args || {}, auth: !anon });
      return r.body;
    }
  };

  // ----- Storage (private buckets) -----
  const storage = {
    // Uploads pass through our server: real file type, active content and a virus scan are checked
    // before the file is stored. Returns { path, status: "clean" | "pending" }.
    upload: async function (bucket, path, file) {
      try {
        const r = await serverCall("/api/files/upload?bucket=" + encodeURIComponent(bucket) + "&path=" + encodeURIComponent(path), { body: file, headers: { "Content-Type": "application/octet-stream" } });
        return { path: r.path, status: r.status };
      } catch (e) {
        if (e.status !== 404 && e.status !== 405) throw e;
        // No upload server here (local static preview): store directly; the file stays unscanned ("pending").
        await request("/storage/v1/object/" + bucket + "/" + path.split("/").map(encodeURIComponent).join("/"),
          { method: "POST", body: file, headers: { "Content-Type": file.type || "application/octet-stream", "x-upsert": "false" } });
        return { path: path, status: "pending" };
      }
    },
    // Short-lived link (60 s by default). download=true makes the browser save the file instead of opening it.
    signedUrl: async function (bucket, path, seconds, download) {
      const r = await request("/storage/v1/object/sign/" + bucket + "/" + path.split("/").map(encodeURIComponent).join("/"), { json: { expiresIn: seconds || 60 } });
      return URL_ + "/storage/v1" + r.body.signedURL + (download ? "&download=" + encodeURIComponent(String(path).split("/").pop()) : "");
    },
    remove: function (bucket, path) {
      return request("/storage/v1/object/" + bucket, { method: "DELETE", json: { prefixes: [path] } });
    }
  };

  window.SSCAuth = auth;
  window.SSCDB = db;
  window.SSCStorage = storage;
  window.SSCApiError = ApiError;
  window.SSCServer = { call: serverCall, config: serverConfig, base: apiBase };
})();

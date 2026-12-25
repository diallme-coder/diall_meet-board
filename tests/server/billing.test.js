"use strict";
// Family billing: Stripe Checkout, plan changes (now vs at renewal), cancel/resume, portal, admin price sync,
// and the webhook (signature, replay window, idempotency). Stripe and Supabase are local fakes.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const crypto = require("crypto");
const { spawn } = require("child_process");
const path = require("path");
const B = require("../../lib/billing");

const PORT = 25000 + Math.floor(Math.random() * 800), SUPA = PORT + 1000, STRIPE = PORT + 2000;
const BASE = "http://127.0.0.1:" + PORT;
const SECRET = "test-server-secret-0123456789abcdef-0123456789";
const WHSEC = "whsec_testWebhookSecret123456";
const PARENT = "11111111-1111-4111-8111-111111111111", SUPER = "22222222-2222-4222-8222-222222222222", TUTOR = "33333333-3333-4333-8333-333333333333";
const NOW = () => Math.floor(Date.now() / 1000);
const tok = (sub, aal) => "Bearer eyJhbGciOiJIUzI1NiJ9." + Buffer.from(JSON.stringify({ sub, role: "authenticated", aal: aal || "aal1" })).toString("base64url") + ".signaturepart-signaturepart";

// ---------- fake Supabase ----------
const rpc = []; const db = { customers: {}, plans: null, events: new Set(), subs: {} };
function plans() {
  return db.plans || [
    { id: "free", name: "Free", monthly_cents: 0, annual_cents: 0, currency: "USD", active: true },
    { id: "family_basic", name: "Family Basic", monthly_cents: 999, annual_cents: 9999, currency: "USD", active: true, product: "prod_Basic00001", price_month: "price_BasicMonth1", price_year: "price_BasicYear01" },
    { id: "family_premium", name: "Family Premium", monthly_cents: 1999, annual_cents: 19999, currency: "USD", active: true, product: "prod_Prem000001", price_month: "price_PremMonth01", price_year: "price_PremYear001" }
  ];
}
// ---------- fake Stripe ----------
const calls = []; const stripeSubs = {};
function parseForm(s) {
  const out = {};
  new URLSearchParams(s).forEach((v, k) => { out[k] = v; });
  return out;
}
const sub = (id, price, extra) => Object.assign({ id, object: "subscription", customer: "cus_Parent000001", status: "active", cancel_at_period_end: false, schedule: null,
  items: { data: [{ id: "si_Item00000001", price: { id: price }, current_period_end: NOW() + 20 * 86400 }] }, metadata: { user_id: PARENT } }, extra || {});

let proc, servers = [];
test.before(async () => {
  servers.push(http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => b += c); req.on("end", () => {
      const auth = req.headers.authorization || "";
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/auth/v1/user") {
        const sub = (() => { try { return JSON.parse(Buffer.from(auth.split(".")[1], "base64url")).sub; } catch (e) { return null; } })();
        if (!sub) { res.writeHead(401); return res.end("{}"); }
        return res.end(JSON.stringify({ id: sub, email: sub.slice(0, 4) + "@test.local" }));
      }
      const fn = req.url.replace("/rest/v1/rpc/", "");
      const a = b ? JSON.parse(b) : {};
      rpc.push({ fn, a });
      if (fn.startsWith("billing_srv_") && a._secret !== SECRET) { res.writeHead(403); return res.end(JSON.stringify({ message: "Not allowed." })); }
      if (fn === "billing_srv_customer") {
        if (a._customer) db.customers[a._user] = a._customer;
        const s = db.subs[a._user] || {};
        return res.end(JSON.stringify({ customer: db.customers[a._user] || null, email: "p@test.local", name: "Pat", parent: a._user === PARENT, super_admin: a._user === SUPER,
          subscription: s.id || null, status: s.status || null, plan: s.plan || null, interval: s.interval || null, provider: s.id ? "stripe" : null }));
      }
      if (fn === "billing_srv_plans") return res.end(JSON.stringify(plans()));
      if (fn === "billing_srv_promotion") return res.end(JSON.stringify(a._code.toUpperCase() === "WELCOME10" && a._interval === "year" ? "promo_Welcome0001" : null));
      if (fn === "billing_srv_event") { if (a._mark) { db.events.add(a._id); return res.end("true"); } return res.end(JSON.stringify(!db.events.has(a._id))); }
      if (fn === "billing_srv_sync") {
        if (a._s.customer === "cus_NotOurs00001") { res.writeHead(400); return res.end(JSON.stringify({ message: "Unknown customer." })); }
        return res.end(JSON.stringify({ user: PARENT, status: a._s.status }));
      }
      if (fn === "billing_srv_promotions_to_sync") return res.end(JSON.stringify([{ id: "9b2c0a8e-0000-4000-8000-000000000001", code: "SPRING20", description: "Spring", percent_off: 20, duration: "once", plans: ["family_basic"] }]));
      res.end("null");
    });
  }).listen(SUPA, "127.0.0.1"));
  servers.push(http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => b += c); req.on("end", () => {
      const f = parseForm(b), u = req.url.split("?")[0];
      calls.push({ method: req.method, url: u, f, idem: req.headers["idempotency-key"], auth: req.headers.authorization, version: req.headers["stripe-version"] });
      res.setHeader("Content-Type", "application/json");
      if (u === "/v1/customers") return res.end(JSON.stringify({ id: "cus_Parent000001" }));
      if (u === "/v1/checkout/sessions") return res.end(JSON.stringify({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" }));
      if (u === "/v1/billing_portal/sessions") return res.end(JSON.stringify({ url: "https://billing.stripe.com/p/session/test" }));
      if (u === "/v1/invoices/create_preview") return res.end(JSON.stringify({ amount_due: 1033, currency: "usd", lines: { data: [{ amount: -666 }, { amount: 1699 }] } }));
      if (u === "/v1/subscription_schedules") return res.end(JSON.stringify({ id: "sub_sched_00001", current_phase: { start_date: NOW() - 10 * 86400, end_date: NOW() + 20 * 86400 } }));
      if (/^\/v1\/subscription_schedules\/[^/]+(\/release)?$/.test(u)) return res.end(JSON.stringify({ id: "sub_sched_00001" }));
      let m = /^\/v1\/subscriptions\/([^/]+)$/.exec(u);
      if (m) {
        const s = stripeSubs[m[1]];
        if (!s) { res.writeHead(404); return res.end(JSON.stringify({ error: { message: "No such subscription" } })); }
        if (req.method === "POST") {
          if (f["items[0][price]"]) s.items.data[0].price = { id: f["items[0][price]"] };
          if (f.cancel_at_period_end) s.cancel_at_period_end = f.cancel_at_period_end === "true";
          if (f["items[0][price]"] === "price_PremYear001" && s.declineNext) return res.end(JSON.stringify(Object.assign({}, s, { pending_update: { subscription_items: [{}] } })));
        }
        return res.end(JSON.stringify(s));
      }
      if (u === "/v1/products") return res.end(JSON.stringify({ id: "prod_New0000001" }));
      if (u === "/v1/prices") return res.end(JSON.stringify({ id: "price_New" + (f["recurring[interval]"] === "year" ? "Year" : "Month") + "0001" }));
      if (u === "/v1/coupons") return res.end(JSON.stringify({ id: "coupon_spring" }));
      if (u === "/v1/promotion_codes") return res.end(JSON.stringify({ id: "promo_Spring0001" }));
      res.statusCode = 404; res.end(JSON.stringify({ error: { message: "not faked: " + u } }));
    });
  }).listen(STRIPE, "127.0.0.1"));
  proc = spawn(process.execPath, [path.join(__dirname, "../../server.js")], { stdio: "ignore",
    env: Object.assign({}, process.env, { PORT: String(PORT), SUPABASE_URL: "http://127.0.0.1:" + SUPA, SSC_SERVER_SECRET: SECRET, STRIPE_SECRET_KEY: "sk_test_fakeKey1234567890",
      STRIPE_WEBHOOK_SECRET: WHSEC, STRIPE_API_BASE: "http://127.0.0.1:" + STRIPE, ALLOWED_ORIGINS: "https://classroom.example.org", CLAMD_HOST: "", LIVEKIT_URL: "", ANTHROPIC_API_KEY: "" }) });
  for (let i = 0; i < 60; i++) { try { await fetch(BASE + "/healthz"); break; } catch (e) { await new Promise((r) => setTimeout(r, 100)); } }
});
test.after(() => { proc.kill(); servers.forEach((s) => s.close()); });

const post = (p, body, auth, origin) => fetch(BASE + p, { method: "POST", headers: Object.assign({ "Content-Type": "application/json", Origin: origin || "https://classroom.example.org" }, auth ? { Authorization: auth } : {}), body: JSON.stringify(body || {}) });
const signed = (payload, t, secret) => { const ts = t || NOW(); return "t=" + ts + ",v1=" + crypto.createHmac("sha256", secret || WHSEC).update(ts + "." + payload).digest("hex"); };
const hook = (ev, sig) => { const raw = JSON.stringify(ev); return fetch(BASE + "/api/billing/webhook", { method: "POST", headers: { "Content-Type": "application/json", "Stripe-Signature": sig === undefined ? signed(raw) : sig }, body: raw }); };

test("unit: change rules, signature checks, form encoding", () => {
  assert.equal(B.classify("family_basic", "month", "family_premium", "month"), "now", "upgrade is immediate");
  assert.equal(B.classify("family_basic", "month", "family_basic", "year"), "now", "monthly to annual is immediate");
  assert.equal(B.classify("family_basic", "month", "family_premium", "year"), "now");
  assert.equal(B.classify("family_premium", "month", "family_basic", "month"), "renewal", "downgrade waits for renewal");
  assert.equal(B.classify("family_basic", "year", "family_basic", "month"), "renewal", "annual to monthly waits for renewal");
  assert.equal(B.classify("family_basic", "year", "family_premium", "month"), "renewal", "anything that lowers the frequency waits");
  assert.equal(B.classify("family_basic", "year", "family_basic", "year"), "same");
  const raw = Buffer.from('{"id":"evt_1"}');
  assert.ok(B.verifySignature(raw, signed(raw.toString()), WHSEC));
  assert.ok(!B.verifySignature(raw, signed(raw.toString(), null, "whsec_other"), WHSEC), "wrong secret");
  assert.ok(!B.verifySignature(raw, signed(raw.toString(), NOW() - 600), WHSEC), "too old (replay)");
  assert.ok(!B.verifySignature(Buffer.from('{"id":"evt_2"}'), signed(raw.toString()), WHSEC), "body changed");
  assert.ok(B.verifySignature(raw, "t=" + NOW() + ",v1=" + "0".repeat(64) + "," + signed(raw.toString()).split(",")[1], WHSEC), "any v1 may match (secret rotation)");
  assert.ok(!B.verifySignature(raw, "garbage", WHSEC));
  assert.equal(B.form({ a: [{ price: "p", quantity: 1 }], b: { c: "x y" }, d: undefined }), "a%5B0%5D%5Bprice%5D=p&a%5B0%5D%5Bquantity%5D=1&b%5Bc%5D=x%20y");
  const f = B.subFields({ id: "sub_1", customer: "cus_1", status: "active", items: { data: [{ price: { id: "price_1" }, current_period_end: 1800000000 }] } });
  assert.equal(f.period_end, 1800000000, "newer API: period end on the item");
  assert.equal(B.invoiceFields({ id: "in_1", parent: { subscription_details: { subscription: "sub_9" } }, status: "paid" }).subscription, "sub_9");
});

test("config reports that card payments are set up", async () => {
  const r = await fetch(BASE + "/api/billing/config");
  assert.deepEqual(await r.json(), { enabled: true });
});

test("checkout: parents only, valid plan, Stripe Checkout in subscription mode", async () => {
  assert.equal((await post("/api/billing/checkout", { plan: "family_basic", interval: "month" })).status, 401);
  assert.equal((await post("/api/billing/checkout", { plan: "family_basic", interval: "month" }, tok(TUTOR))).status, 403, "non-parents refused");
  assert.equal((await post("/api/billing/checkout", { plan: "free", interval: "month" }, tok(PARENT))).status, 400);
  assert.equal((await post("/api/billing/checkout", { plan: "family_basic", interval: "week" }, tok(PARENT))).status, 400);
  assert.equal((await post("/api/billing/checkout", { plan: "family_basic", interval: "month" }, tok(PARENT), "https://evil.example.com")).status, 403, "other sites blocked");
  assert.equal((await post("/api/billing/checkout", { plan: "family_basic", interval: "year", promo: "NOPE" }, tok(PARENT))).status, 400, "bad promotion code");
  const before = calls.length;
  const r = await post("/api/billing/checkout", { plan: "family_premium", interval: "year", promo: "welcome10" }, tok(PARENT));
  assert.equal(r.status, 200);
  assert.equal((await r.json()).url, "https://checkout.stripe.com/c/pay/cs_test_1");
  const made = calls.slice(before);
  assert.equal(made[0].url, "/v1/customers", "a Stripe customer is created once");
  assert.equal(made[0].f["metadata[user_id]"], PARENT);
  assert.equal(db.customers[PARENT], "cus_Parent000001", "and remembered");
  const cs = made.find((c) => c.url === "/v1/checkout/sessions");
  assert.equal(cs.f.mode, "subscription");
  assert.equal(cs.f["line_items[0][price]"], "price_PremYear001", "the annual price of the chosen plan");
  assert.equal(cs.f["discounts[0][promotion_code]"], "promo_Welcome0001");
  assert.equal(cs.f.client_reference_id, PARENT);
  assert.equal(cs.f.success_url, "https://classroom.example.org/app.html?billing=success#parent/payments");
  assert.ok(cs.idem, "idempotency key sent");
  assert.equal(cs.auth, "Bearer sk_test_fakeKey1234567890");
  assert.equal(cs.version, "2025-03-31.basil");
  assert.ok(!Object.keys(cs.f).some((k) => /card|number|cvc/i.test(k)), "no card data passes through SmartShare");
  // A second checkout reuses the customer.
  const b2 = calls.length;
  await post("/api/billing/checkout", { plan: "family_basic", interval: "month" }, tok(PARENT));
  assert.ok(!calls.slice(b2).some((c) => c.url === "/v1/customers"));
});

test("checkout is refused when the parent already has a plan", async () => {
  stripeSubs.sub_Parent000001 = sub("sub_Parent000001", "price_BasicMonth1");
  db.subs[PARENT] = { id: "sub_Parent000001", status: "active", plan: "family_basic", interval: "month" };
  const r = await post("/api/billing/checkout", { plan: "family_premium", interval: "month" }, tok(PARENT));
  assert.equal(r.status, 409);
  assert.equal((await r.json()).reason, "has_plan");
});

test("upgrade: preview shows the prorated amount, then applies it now", async () => {
  let r = await post("/api/billing/change", { plan: "family_premium", interval: "month" }, tok(PARENT));
  assert.equal(r.status, 200);
  const p = await r.json();
  assert.equal(p.when, "now");
  assert.equal(p.amount_due, 1033);
  assert.equal(p.credit, 666, "credit for the unused time");
  assert.equal(p.charge, 1699);
  const prev = calls.filter((c) => c.url === "/v1/invoices/create_preview").pop();
  assert.equal(prev.f["subscription_details[items][0][price]"], "price_PremMonth01");
  assert.equal(prev.f["subscription_details[proration_behavior]"], "always_invoice");
  assert.equal(stripeSubs.sub_Parent000001.items.data[0].price.id, "price_BasicMonth1", "a preview changes nothing");
  r = await post("/api/billing/change", { plan: "family_premium", interval: "month", confirm: true, proration_date: p.proration_date }, tok(PARENT));
  assert.equal(r.status, 200);
  const done = await r.json();
  assert.equal(done.when, "now");
  const upd = calls.filter((c) => c.url === "/v1/subscriptions/sub_Parent000001" && c.method === "POST").pop();
  assert.equal(upd.f["items[0][price]"], "price_PremMonth01");
  assert.equal(upd.f.proration_behavior, "always_invoice");
  assert.equal(upd.f.proration_date, String(p.proration_date), "charged exactly what was shown");
  assert.equal(upd.f.payment_behavior, "pending_if_incomplete", "plan only changes once paid");
  assert.ok(rpc.some((x) => x.fn === "billing_srv_sync" && x.a._s.price === "price_PremMonth01"), "the database is updated from Stripe's answer");
  db.subs[PARENT] = { id: "sub_Parent000001", status: "active", plan: "family_premium", interval: "month" };
});

test("downgrade and annual to monthly wait for the renewal date", async () => {
  let r = await post("/api/billing/change", { plan: "family_basic", interval: "month" }, tok(PARENT));
  const p = await r.json();
  assert.equal(p.when, "renewal");
  assert.equal(p.amount_due, 0, "nothing is charged now");
  assert.ok(p.at > NOW(), "the date is the next renewal");
  r = await post("/api/billing/change", { plan: "family_basic", interval: "month", confirm: true }, tok(PARENT));
  assert.equal((await r.json()).when, "renewal");
  const upd = calls.filter((c) => c.url === "/v1/subscription_schedules/sub_sched_00001").pop();
  assert.equal(upd.f["phases[0][items][0][price]"], "price_PremMonth01", "current plan until the period ends");
  assert.equal(upd.f["phases[1][items][0][price]"], "price_BasicMonth1", "then the lower plan");
  assert.equal(upd.f.end_behavior, "release");
  assert.equal(upd.f["phases[0][end_date]"], String(stripeSubs.sub_Parent000001.items.data[0].current_period_end));
  const pend = rpc.filter((x) => x.fn === "billing_srv_set_pending").pop();
  assert.equal(pend.a._plan, "family_basic");
  assert.equal(pend.a._interval, "month");
  // Cancelling the scheduled change releases the schedule.
  stripeSubs.sub_Parent000001.schedule = "sub_sched_00001";
  r = await post("/api/billing/change/cancel", {}, tok(PARENT));
  assert.equal(r.status, 200);
  assert.ok(calls.some((c) => c.url === "/v1/subscription_schedules/sub_sched_00001/release"));
  assert.equal(rpc.filter((x) => x.fn === "billing_srv_set_pending").pop().a._plan, null);
  stripeSubs.sub_Parent000001.schedule = null;
});

test("a payment that needs the bank's confirmation leaves the plan unchanged", async () => {
  stripeSubs.sub_Parent000001.declineNext = true;
  const n = rpc.filter((x) => x.fn === "billing_srv_sync").length;
  const r = await post("/api/billing/change", { plan: "family_premium", interval: "year", confirm: true }, tok(PARENT));
  const out = await r.json();
  assert.equal(out.payment_needed, true);
  assert.match(out.message, /hasn't changed/);
  assert.equal(rpc.filter((x) => x.fn === "billing_srv_sync").length, n, "no plan change written");
  stripeSubs.sub_Parent000001.declineNext = false;
  stripeSubs.sub_Parent000001.items.data[0].price = { id: "price_PremMonth01" };
});

test("cancel auto-renewal keeps access until the period end, and can be undone", async () => {
  let r = await post("/api/billing/cancel", {}, tok(PARENT));
  assert.equal(r.status, 200);
  assert.ok((await r.json()).period_end > NOW());
  let upd = calls.filter((c) => c.url === "/v1/subscriptions/sub_Parent000001" && c.method === "POST").pop();
  assert.equal(upd.f.cancel_at_period_end, "true", "not cancelled immediately");
  assert.equal(rpc.filter((x) => x.fn === "billing_srv_sync").pop().a._s.cancel_at_period_end, true);
  r = await post("/api/billing/cancel", { resume: true }, tok(PARENT));
  upd = calls.filter((c) => c.url === "/v1/subscriptions/sub_Parent000001" && c.method === "POST").pop();
  assert.equal(upd.f.cancel_at_period_end, "false");
});

test("payment methods and receipts open in the Stripe customer portal", async () => {
  const r = await post("/api/billing/portal", {}, tok(PARENT));
  assert.equal((await r.json()).url, "https://billing.stripe.com/p/session/test");
  const c = calls.filter((x) => x.url === "/v1/billing_portal/sessions").pop();
  assert.equal(c.f.customer, "cus_Parent000001");
  assert.equal(c.f.return_url, "https://classroom.example.org/app.html#parent/payments");
});

test("admin sync: Super Admin with 2FA only", async () => {
  assert.equal((await post("/api/billing/admin/sync", {}, tok(PARENT, "aal2"))).status, 403);
  assert.equal((await post("/api/billing/admin/sync", {}, tok(SUPER, "aal1"))).status, 403, "2FA required");
  db.plans = plans().map((p) => p.id === "family_basic" ? Object.assign({}, p, { annual_cents: 8999, price_year: null }) : p);
  const r = await post("/api/billing/admin/sync", {}, tok(SUPER, "aal2"));
  assert.equal(r.status, 200);
  const out = await r.json();
  assert.deepEqual(out.prices, ["family_basic"]);
  assert.deepEqual(out.promotions, ["SPRING20"]);
  const price = calls.filter((c) => c.url === "/v1/prices").pop();
  assert.equal(price.f.unit_amount, "8999");
  assert.equal(price.f["recurring[interval]"], "year");
  assert.equal(price.f.product, "prod_Basic00001");
  const set = rpc.filter((x) => x.fn === "billing_srv_set_prices").pop();
  assert.equal(set.a._actor, SUPER);
  assert.equal(set.a._month, "price_BasicMonth1", "the unchanged monthly price is kept");
  const coupon = calls.filter((c) => c.url === "/v1/coupons").pop();
  assert.equal(coupon.f.percent_off, "20");
  assert.equal(coupon.f["applies_to[products][0]"], "prod_Basic00001");
  db.plans = null;
});

test("webhook: only signed, fresh events from Stripe are accepted", async () => {
  const ev = { id: "evt_Signed000001", type: "customer.subscription.updated", data: { object: { id: "sub_Parent000001" } } };
  assert.equal((await hook(ev, "")).status, 400, "no signature");
  assert.equal((await hook(ev, signed(JSON.stringify(ev), null, "whsec_wrongSecret0000"))).status, 400, "wrong secret");
  assert.equal((await hook(ev, signed(JSON.stringify(ev), NOW() - 3600))).status, 400, "replayed old event");
  const n = rpc.filter((x) => x.fn === "billing_srv_sync").length;
  const r = await hook(ev);
  assert.equal(r.status, 200);
  assert.equal(rpc.filter((x) => x.fn === "billing_srv_sync").length, n + 1, "synced from Stripe's current copy");
  assert.ok(calls.filter((c) => c.url === "/v1/subscriptions/sub_Parent000001" && c.method === "GET").length > 0, "state is read back from Stripe, not trusted from the event");
  const again = await hook(ev);
  assert.equal((await again.json()).duplicate, true, "the same event is processed once");
  assert.equal(rpc.filter((x) => x.fn === "billing_srv_sync").length, n + 1);
});

test("webhook: checkout, invoices and failed payments", async () => {
  let r = await hook({ id: "evt_Checkout00001", type: "checkout.session.completed", data: { object: { mode: "subscription", subscription: "sub_Parent000001", client_reference_id: PARENT } } });
  assert.equal(r.status, 200);
  assert.equal(rpc.filter((x) => x.fn === "billing_srv_sync").pop().a._s.user_hint, PARENT);
  r = await hook({ id: "evt_Invoice000001", type: "invoice.payment_failed", data: { object: { id: "in_Failed000001", customer: "cus_Parent000001", status: "open", amount_due: 1999,
    amount_paid: 0, currency: "usd", hosted_invoice_url: "https://invoice.stripe.com/i/x", parent: { subscription_details: { subscription: "sub_Parent000001" } } } } });
  assert.equal(r.status, 200);
  const inv = rpc.filter((x) => x.fn === "billing_srv_invoice").pop().a._i;
  assert.equal(inv.id, "in_Failed000001");
  assert.equal(inv.status, "open");
  assert.equal(inv.subscription, "sub_Parent000001");
  assert.equal(rpc.filter((x) => x.fn === "billing_srv_sync").pop().a._s.id, "sub_Parent000001", "a failed payment re-syncs the subscription (grace period)");
  r = await hook({ id: "evt_NotOurs000001", type: "customer.subscription.updated", data: { object: { id: "sub_NotOurs00001" } } });
  assert.equal(r.status, 200, "an unknown subscription is acknowledged");
  stripeSubs.sub_Other0000001 = sub("sub_Other0000001", "price_BasicMonth1", { customer: "cus_NotOurs00001" });
  r = await hook({ id: "evt_Foreign00001", type: "customer.subscription.updated", data: { object: { id: "sub_Other0000001" } } });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).ignored, true, "another account's customer is ignored, not retried forever");
  r = await hook({ id: "evt_Unhandled0001", type: "charge.refunded", data: { object: { id: "ch_1" } } });
  assert.equal(r.status, 200, "other events are acknowledged");
});

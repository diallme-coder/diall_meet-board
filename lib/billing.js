/* Family billing with Stripe (monthly and annual parent plans).
 *
 *   GET  /api/billing/config                 { enabled } — whether card payments are set up on this server
 *   POST /api/billing/checkout               { plan, interval, promo? } -> { url }  (Stripe Checkout, subscription mode)
 *   POST /api/billing/change                 { plan, interval, confirm?, proration_date? } -> preview, or applies the change
 *   POST /api/billing/change/cancel          {} — drop a change scheduled for the next renewal
 *   POST /api/billing/cancel                 { resume? } — turn auto-renewal off (access until the period end) or back on
 *   POST /api/billing/portal                 {} -> { url }  (Stripe customer portal: payment methods, receipts)
 *   POST /api/billing/webhook                Stripe events, signature-verified (raw body)
 *   POST /api/billing/admin/sync             Super Admin with 2FA: create Stripe products, prices and promotion codes
 *
 * Card details never reach this server: Stripe Checkout and the customer portal collect them.
 * Subscription state is written to the database only from Stripe's own data (a verified webhook, or a
 * subscription this server just read back from Stripe), through server-secret database functions.
 * Plan-change rules: upgrades and monthly -> annual happen now, with proration (credit for unused time);
 * downgrades and annual -> monthly happen at the next renewal; cancelling keeps access until the period end.
 *
 * Environment: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET (and SSC_SERVER_SECRET). STRIPE_API_BASE for tests only.
 */
"use strict";
const crypto = require("crypto");
const sec = require("./security");

sec.LIMITS.billing = { rate: 30, per: 60 };
const STRIPE_VERSION = "2025-03-31.basil";
const PLAN_RANK = { family_basic: 1, family_premium: 2 };
const INTERVAL_RANK = { month: 1, year: 2 };
const MAX_WEBHOOK = 512 * 1024;
const TOLERANCE = 300; // seconds

function stripeBase() {
  const v = (process.env.STRIPE_API_BASE || "").replace(/\/$/, "");
  return /^http:\/\/127\.0\.0\.1:\d+$/.test(v) ? v : "https://api.stripe.com";
}

// application/x-www-form-urlencoded with Stripe's bracket notation for nested objects and arrays.
function form(obj, prefix, out) {
  out = out || [];
  Object.keys(obj).forEach((k) => {
    const v = obj[k], key = prefix ? prefix + "[" + k + "]" : k;
    if (v === undefined || v === null) return;
    if (Array.isArray(v)) v.forEach((x, i) => { if (x !== null && typeof x === "object") form(x, key + "[" + i + "]", out); else out.push(encodeURIComponent(key + "[" + i + "]") + "=" + encodeURIComponent(String(x))); });
    else if (typeof v === "object") form(v, key, out);
    else out.push(encodeURIComponent(key) + "=" + encodeURIComponent(String(v)));
  });
  return out.join("&");
}

// Verify a Stripe-Signature header: t=<unix>,v1=<hex hmac of "t.payload">[,v1=...]
function verifySignature(raw, header, secret, now) {
  if (!secret || typeof header !== "string" || header.length > 2000) return false;
  let t = null; const v1 = [];
  header.split(",").forEach((part) => {
    const i = part.indexOf("="); if (i < 0) return;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === "t" && /^\d{9,11}$/.test(v)) t = Number(v);
    if (k === "v1" && /^[0-9a-f]{64}$/.test(v)) v1.push(v);
  });
  if (!t || !v1.length) return false;
  if (Math.abs((now || Math.floor(Date.now() / 1000)) - t) > TOLERANCE) return false;
  const expected = crypto.createHmac("sha256", secret).update(t + "." + raw.toString("utf8")).digest();
  return v1.some((sig) => { const b = Buffer.from(sig, "hex"); return b.length === expected.length && crypto.timingSafeEqual(b, expected); });
}

// Standard rules: a change is immediate when nothing goes down (plan and billing frequency), else at renewal.
function classify(fromPlan, fromInterval, toPlan, toInterval) {
  const dp = (PLAN_RANK[toPlan] || 0) - (PLAN_RANK[fromPlan] || 0);
  const di = (INTERVAL_RANK[toInterval] || 0) - (INTERVAL_RANK[fromInterval] || 0);
  if (dp === 0 && di === 0) return "same";
  return dp >= 0 && di >= 0 ? "now" : "renewal";
}

// The fields SmartShare keeps from a Stripe subscription (works with older and newer API shapes).
function subFields(s, hint) {
  const item = s && s.items && s.items.data && s.items.data[0];
  return {
    id: s.id, customer: typeof s.customer === "string" ? s.customer : s.customer && s.customer.id, status: s.status,
    cancel_at_period_end: !!s.cancel_at_period_end,
    period_end: s.current_period_end || (item && item.current_period_end) || null,
    price: item && item.price && (typeof item.price === "string" ? item.price : item.price.id),
    user_hint: hint || (s.metadata && s.metadata.user_id) || undefined
  };
}
function invoiceFields(i) {
  const sub = i.subscription || (i.parent && i.parent.subscription_details && i.parent.subscription_details.subscription) || null;
  const line = i.lines && i.lines.data && i.lines.data[0];
  return {
    id: i.id, customer: typeof i.customer === "string" ? i.customer : i.customer && i.customer.id,
    subscription: typeof sub === "string" ? sub : sub && sub.id, number: i.number || null,
    description: String((line && line.description) || i.description || "").slice(0, 200),
    amount_due: i.amount_due || 0, amount_paid: i.amount_paid || 0, currency: i.currency || "usd", status: i.status,
    hosted_url: i.hosted_invoice_url || null, pdf_url: i.invoice_pdf || null,
    period_start: (line && line.period && line.period.start) || i.period_start || null,
    period_end: (line && line.period && line.period.end) || i.period_end || null, created: i.created || null
  };
}

module.exports = function (deps) {
  const { json, readBody } = deps;
  const KEY = process.env.STRIPE_SECRET_KEY || "", WHSEC = process.env.STRIPE_WEBHOOK_SECRET || "";
  const enabled = () => /^(sk|rk)_(test|live)_[A-Za-z0-9]{10,}$/.test(KEY) && /^whsec_[A-Za-z0-9]{10,}$/.test(WHSEC) && !!process.env.SSC_SERVER_SECRET;

  async function stripe(method, path, params, idem) {
    const headers = { Authorization: "Bearer " + KEY, "Stripe-Version": STRIPE_VERSION };
    let body;
    if (method === "POST") { headers["Content-Type"] = "application/x-www-form-urlencoded"; body = form(params || {}); if (idem) headers["Idempotency-Key"] = idem; }
    const url = stripeBase() + path + (method === "GET" && params ? "?" + form(params) : "");
    const r = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(15000) });
    const out = await r.json().catch(() => null);
    if (!r.ok) { const e = new Error((out && out.error && out.error.message) || ("Stripe HTTP " + r.status)); e.status = r.status; e.stripe = out && out.error; throw e; }
    return out;
  }

  function fail(res, e, what) {
    console.warn("billing:", what, e && e.message);
    if (e && e.status === 400 && e.stripe && e.stripe.type === "card_error") return json(res, 402, { error: e.stripe.message || "Your card was declined." });
    return json(res, 502, { error: "The payment service didn't answer. Nothing was changed. Try again in a minute." });
  }

  // Signed-in parent (or super admin for admin routes), with their billing record.
  async function who(req, res, opts) {
    if (!enabled()) { json(res, 503, { error: "Card payments aren't set up yet. You can still request a plan from the team.", reason: "not_configured" }); return null; }
    const u = await sec.currentUser(req).catch(() => null);
    if (!u) { json(res, 401, { error: "Please sign in again.", reason: "signin" }); return null; }
    const wait = sec.take("billing", u.user.id);
    if (wait) { res.setHeader("Retry-After", String(wait)); json(res, 429, { error: "Too many requests. Wait a moment and try again." }); return null; }
    let b;
    try { b = await sec.serverRpc("billing_srv_customer", { _user: u.user.id }); } catch (e) { fail(res, e, "customer"); return null; }
    if (opts && opts.admin) {
      if (!b.super_admin || u.claims.aal !== "aal2") { json(res, 403, { error: "Only a Super Admin using two-factor authentication can do this." }); return null; }
    } else if (!b.parent) { json(res, 403, { error: "Family plans are for parent accounts." }); return null; }
    return { id: u.user.id, b };
  }
  function body(req) { return new Promise((resolve) => readBody(req, (err, v) => resolve(err || !v || typeof v !== "object" ? null : v), 8 * 1024)); }
  function siteOrigin(req) {
    const o = String(req.headers.origin || "");
    if (/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(o) && (sec.originMatches(o) || !sec.allowedOrigins().length)) return o;
    const s = (process.env.PUBLIC_SITE_URL || "").replace(/\/$/, "");
    return /^https:\/\/[a-z0-9.-]+$/i.test(s) ? s : null;
  }
  async function plans() { return sec.serverRpc("billing_srv_plans", {}); }
  function priceFor(list, plan, interval) {
    const p = list.find((x) => x.id === plan && x.active && x.monthly_cents > 0);
    if (!p) return null;
    const price = interval === "year" ? p.price_year : p.price_month;
    return price ? { plan: p, price, amount: interval === "year" ? p.annual_cents : p.monthly_cents } : null;
  }
  async function sync(s, hint) { return sec.serverRpc("billing_srv_sync", { _s: subFields(s, hint) }); }
  const audit = (actor, action, details) => sec.serverRpc("billing_srv_audit", { _actor: actor, _action: action, _details: details || {} }).catch(() => {});
  const validPick = (b) => b && Object.prototype.hasOwnProperty.call(PLAN_RANK, b.plan) && (b.interval === "month" || b.interval === "year");

  async function ensureCustomer(me) {
    if (me.b.customer) return me.b.customer;
    const c = await stripe("POST", "/v1/customers", { email: me.b.email || undefined, name: me.b.name || undefined, metadata: { user_id: me.id } }, "ssc-customer-" + me.id);
    if (!/^cus_[A-Za-z0-9]{6,64}$/.test(c.id)) throw new Error("bad customer id");
    await sec.serverRpc("billing_srv_customer", { _user: me.id, _customer: c.id });
    return c.id;
  }
  async function currentSub(me) {
    if (!me.b.subscription || me.b.provider !== "stripe") return null;
    const s = await stripe("GET", "/v1/subscriptions/" + encodeURIComponent(me.b.subscription), { expand: ["schedule"] });
    return ["active", "trialing", "past_due"].includes(s.status) ? s : null;
  }

  async function config(req, res) { return json(res, 200, { enabled: enabled() }); }

  async function checkout(req, res) {
    const me = await who(req, res); if (!me) return;
    const b = await body(req);
    if (!validPick(b)) return json(res, 400, { error: "Choose Family Basic or Family Premium, billed monthly or annually." });
    const origin = siteOrigin(req);
    if (!origin) return json(res, 400, { error: "Open SmartShare Classroom from its usual address and try again." });
    try {
      if (await currentSub(me)) return json(res, 409, { error: "You already have a plan. Use Change plan instead.", reason: "has_plan" });
      const pick = priceFor(await plans(), b.plan, b.interval);
      if (!pick) return json(res, 409, { error: "This plan can't be bought online yet. You can request it from the team.", reason: "not_ready" });
      let promo = null;
      if (b.promo) {
        promo = await sec.serverRpc("billing_srv_promotion", { _code: String(b.promo).slice(0, 40), _plan: b.plan, _interval: b.interval });
        if (!promo) return json(res, 400, { error: "That promotion code isn't valid for this plan." });
      }
      const customer = await ensureCustomer(me);
      const s = await stripe("POST", "/v1/checkout/sessions", {
        mode: "subscription", customer, client_reference_id: me.id,
        line_items: [{ price: pick.price, quantity: 1 }],
        discounts: promo ? [{ promotion_code: promo }] : undefined,
        subscription_data: { metadata: { user_id: me.id, plan: b.plan } }, metadata: { user_id: me.id },
        success_url: origin + "/app.html?billing=success#parent/payments", cancel_url: origin + "/app.html?billing=cancelled#parent/payments"
      }, "ssc-checkout-" + me.id + "-" + b.plan + "-" + b.interval + "-" + Math.floor(Date.now() / 60000));
      if (!/^https:\/\/checkout\.stripe\.com\//.test(String(s.url || ""))) throw new Error("unexpected checkout url");
      audit(me.id, "billing.checkout_started", { plan: b.plan, interval: b.interval, promo: !!promo });
      return json(res, 200, { url: s.url });
    } catch (e) { return fail(res, e, "checkout"); }
  }

  async function change(req, res) {
    const me = await who(req, res); if (!me) return;
    const b = await body(req);
    if (!validPick(b)) return json(res, 400, { error: "Choose a plan and how often to pay." });
    try {
      const s = await currentSub(me);
      if (!s) return json(res, 409, { error: "You don't have an active card subscription to change.", reason: "no_plan" });
      if (s.status === "past_due") return json(res, 409, { error: "Update your payment method first, then change your plan.", reason: "past_due" });
      const cur = subFields(s);
      const list = await plans();
      const from = list.find((p) => p.price_month === cur.price || p.price_year === cur.price);
      const fromPlan = me.b.plan, fromInterval = me.b.interval;
      const pick = priceFor(list, b.plan, b.interval);
      if (!pick) return json(res, 409, { error: "That plan can't be bought online yet.", reason: "not_ready" });
      const kind = classify(fromPlan, fromInterval, b.plan, b.interval);
      if (kind === "same") return json(res, 400, { error: "That's your current plan." });
      const item = s.items.data[0];
      if (kind === "now") {
        const pd = b.confirm && Number.isInteger(b.proration_date) && Math.abs(Date.now() / 1000 - b.proration_date) < 1800 ? b.proration_date : Math.floor(Date.now() / 1000);
        if (!b.confirm) {
          const inv = await stripe("POST", "/v1/invoices/create_preview", {
            customer: cur.customer, subscription: s.id,
            subscription_details: { items: [{ id: item.id, price: pick.price }], proration_behavior: "always_invoice", proration_date: pd }
          });
          const lines = (inv.lines && inv.lines.data) || [];
          const credit = lines.filter((l) => l.amount < 0).reduce((a, l) => a + l.amount, 0);
          return json(res, 200, { preview: true, when: "now", proration_date: pd, amount_due: inv.amount_due || 0, credit: -credit,
            charge: lines.filter((l) => l.amount > 0).reduce((a, l) => a + l.amount, 0), currency: inv.currency || "usd",
            new_amount: pick.amount, interval: b.interval, plan: b.plan, from: from ? from.id : fromPlan });
        }
        if (s.schedule) await stripe("POST", "/v1/subscription_schedules/" + encodeURIComponent(typeof s.schedule === "string" ? s.schedule : s.schedule.id) + "/release", {});
        const up = await stripe("POST", "/v1/subscriptions/" + encodeURIComponent(s.id), {
          items: [{ id: item.id, price: pick.price }], proration_behavior: "always_invoice", proration_date: pd,
          payment_behavior: "pending_if_incomplete", cancel_at_period_end: false
        }, "ssc-change-" + s.id + "-" + pick.price + "-" + pd);
        await sec.serverRpc("billing_srv_set_pending", { _user: me.id, _plan: null, _interval: null, _at: null }).catch(() => {});
        const pending = up.pending_update && Object.keys(up.pending_update).length > 0;
        if (!pending) await sync(up);
        audit(me.id, "billing.change_now", { from: fromPlan + ":" + fromInterval, to: b.plan + ":" + b.interval, paid: !pending });
        return json(res, 200, { ok: true, when: "now", payment_needed: pending,
          message: pending ? "Your bank needs you to confirm the payment. Open Manage payment methods, then try again. Your plan hasn't changed yet." : "Your plan has changed." });
      }
      // At renewal: a subscription schedule with the current price until the period ends, then the new one.
      const at = cur.period_end;
      if (!b.confirm) return json(res, 200, { preview: true, when: "renewal", at, amount_due: 0, new_amount: pick.amount, currency: (from && from.currency || "USD").toLowerCase(), interval: b.interval, plan: b.plan });
      let sched = s.schedule && typeof s.schedule === "object" ? s.schedule : s.schedule ? await stripe("GET", "/v1/subscription_schedules/" + encodeURIComponent(s.schedule)) : null;
      if (!sched) sched = await stripe("POST", "/v1/subscription_schedules", { from_subscription: s.id }, "ssc-sched-" + s.id + "-" + at);
      const phase = (sched.current_phase && sched.current_phase) || {};
      await stripe("POST", "/v1/subscription_schedules/" + encodeURIComponent(sched.id), {
        end_behavior: "release", proration_behavior: "none",
        phases: [
          { items: [{ price: cur.price, quantity: 1 }], start_date: phase.start_date || (sched.phases && sched.phases[0] && sched.phases[0].start_date), end_date: at },
          { items: [{ price: pick.price, quantity: 1 }], iterations: 1 }
        ]
      }, "ssc-sched-upd-" + sched.id + "-" + pick.price + "-" + at);
      await sec.serverRpc("billing_srv_set_pending", { _user: me.id, _plan: b.plan, _interval: b.interval, _at: new Date(at * 1000).toISOString() });
      return json(res, 200, { ok: true, when: "renewal", at, message: "Your plan will change at your next renewal." });
    } catch (e) { return fail(res, e, "change"); }
  }

  async function cancelChange(req, res) {
    const me = await who(req, res); if (!me) return;
    try {
      const s = await currentSub(me);
      if (s && s.schedule) await stripe("POST", "/v1/subscription_schedules/" + encodeURIComponent(typeof s.schedule === "string" ? s.schedule : s.schedule.id) + "/release", {});
      await sec.serverRpc("billing_srv_set_pending", { _user: me.id, _plan: null, _interval: null, _at: null });
      return json(res, 200, { ok: true, message: "The scheduled change was cancelled. Your plan stays as it is." });
    } catch (e) { return fail(res, e, "change cancel"); }
  }

  async function cancel(req, res) {
    const me = await who(req, res); if (!me) return;
    const b = (await body(req)) || {};
    const resume = b.resume === true;
    try {
      const s = await currentSub(me);
      if (!s) return json(res, 409, { error: "You don't have an active card subscription.", reason: "no_plan" });
      let dropped = false;
      if (!resume && s.schedule) {
        await stripe("POST", "/v1/subscription_schedules/" + encodeURIComponent(typeof s.schedule === "string" ? s.schedule : s.schedule.id) + "/release", {});
        await sec.serverRpc("billing_srv_set_pending", { _user: me.id, _plan: null, _interval: null, _at: null }).catch(() => {});
        dropped = true;
      }
      const up = await stripe("POST", "/v1/subscriptions/" + encodeURIComponent(s.id), { cancel_at_period_end: !resume }, "ssc-cape-" + s.id + "-" + (!resume) + "-" + Math.floor(Date.now() / 60000));
      await sync(up);
      audit(me.id, resume ? "billing.resume_renewal" : "billing.cancel_renewal", { scheduled_change_dropped: dropped });
      return json(res, 200, { ok: true, period_end: subFields(up).period_end, dropped_change: dropped });
    } catch (e) { return fail(res, e, "cancel"); }
  }

  async function portal(req, res) {
    const me = await who(req, res); if (!me) return;
    const origin = siteOrigin(req);
    if (!origin) return json(res, 400, { error: "Open SmartShare Classroom from its usual address and try again." });
    if (!me.b.customer) return json(res, 409, { error: "You don't have card payments yet.", reason: "no_customer" });
    try {
      const s = await stripe("POST", "/v1/billing_portal/sessions", { customer: me.b.customer, return_url: origin + "/app.html#parent/payments" });
      if (!/^https:\/\/billing\.stripe\.com\//.test(String(s.url || ""))) throw new Error("unexpected portal url");
      audit(me.id, "billing.portal_opened", {});
      return json(res, 200, { url: s.url });
    } catch (e) { return fail(res, e, "portal"); }
  }

  // Super Admin: create Stripe products and prices for plans whose prices changed, and promotion codes.
  async function adminSync(req, res) {
    const me = await who(req, res, { admin: true }); if (!me) return;
    const done = { prices: [], promotions: [] };
    try {
      for (const p of await plans()) {
        if (!p.active || !(p.monthly_cents > 0) || (p.price_month && p.price_year)) continue;
        const cur = String(p.currency || "USD").toLowerCase();
        let prod = p.product;
        if (!prod) prod = (await stripe("POST", "/v1/products", { name: "SmartShare " + p.name, metadata: { plan: p.id } }, "ssc-prod-" + p.id)).id;
        const mk = (iv, amt) => stripe("POST", "/v1/prices", { product: prod, currency: cur, unit_amount: amt, recurring: { interval: iv }, metadata: { plan: p.id, interval: iv } }, "ssc-price-" + p.id + "-" + iv + "-" + amt + "-" + cur);
        const m = p.price_month || (await mk("month", p.monthly_cents)).id;
        const y = p.price_year || (await mk("year", p.annual_cents)).id;
        await sec.serverRpc("billing_srv_set_prices", { _actor: me.id, _plan: p.id, _product: prod, _month: m, _year: y });
        done.prices.push(p.id);
      }
      const list = await plans();
      for (const pr of await sec.serverRpc("billing_srv_promotions_to_sync", {})) {
        const products = (pr.plans || []).map((id) => (list.find((x) => x.id === id) || {}).product).filter(Boolean);
        const coupon = await stripe("POST", "/v1/coupons", {
          name: String(pr.description || pr.code).slice(0, 40), percent_off: pr.percent_off || undefined,
          amount_off: pr.amount_off_cents || undefined, currency: pr.amount_off_cents ? "usd" : undefined,
          duration: pr.duration, duration_in_months: pr.duration === "repeating" ? pr.duration_months : undefined,
          max_redemptions: pr.max_redemptions || undefined, redeem_by: pr.expires_at ? Math.floor(new Date(pr.expires_at).getTime() / 1000) : undefined,
          applies_to: products.length ? { products } : undefined, metadata: { promotion: pr.id }
        }, "ssc-coupon-" + pr.id);
        const code = await stripe("POST", "/v1/promotion_codes", { coupon: coupon.id, code: pr.code, metadata: { promotion: pr.id } }, "ssc-promo-" + pr.id);
        await sec.serverRpc("billing_srv_set_promotion_ids", { _actor: me.id, _id: pr.id, _coupon: coupon.id, _promo: code.id });
        done.promotions.push(pr.code);
      }
      return json(res, 200, Object.assign({ ok: true }, done));
    } catch (e) { return fail(res, e, "admin sync"); }
  }

  // Stripe webhooks: raw body, signature, idempotency.
  function webhook(req, res) {
    if (!enabled()) return json(res, 503, { error: "not configured" });
    const chunks = []; let size = 0, over = false;
    req.on("data", (c) => { size += c.length; if (size > MAX_WEBHOOK) { over = true; req.destroy(); } else chunks.push(c); });
    req.on("end", async () => {
      if (over) return;
      const raw = Buffer.concat(chunks);
      if (!verifySignature(raw, req.headers["stripe-signature"], WHSEC)) {
        sec.report("webhook_bad_signature", "high", sec.ctx(req), { route: "/api/billing/webhook", details: { provider: "stripe" } });
        return json(res, 400, { error: "bad signature" });
      }
      let ev; try { ev = JSON.parse(raw.toString("utf8")); } catch (e) { return json(res, 400, { error: "bad json" }); }
      if (!ev || typeof ev.id !== "string" || !/^evt_[A-Za-z0-9]{6,80}$/.test(ev.id) || !ev.data || !ev.data.object) return json(res, 400, { error: "bad event" });
      try {
        if (!(await sec.serverRpc("billing_srv_event", { _id: ev.id, _type: String(ev.type || "") }))) return json(res, 200, { received: true, duplicate: true });
        await handle(ev);
        await sec.serverRpc("billing_srv_event", { _id: ev.id, _type: String(ev.type || ""), _mark: true });
        return json(res, 200, { received: true });
      } catch (e) {
        if (/Unknown (customer|price)/.test(e.message || "")) {  // not one of ours: acknowledge so Stripe stops retrying
          await sec.serverRpc("billing_srv_event", { _id: ev.id, _type: String(ev.type || ""), _mark: true }).catch(() => {});
          return json(res, 200, { received: true, ignored: true });
        }
        console.warn("billing webhook:", ev.type, e.message);
        return json(res, 500, { error: "try again" });
      }
    });
  }
  async function handle(ev) {
    const o = ev.data.object, t = String(ev.type || "");
    if (t === "checkout.session.completed") {
      if (o.mode !== "subscription" || !o.subscription) return;
      const s = await stripe("GET", "/v1/subscriptions/" + encodeURIComponent(typeof o.subscription === "string" ? o.subscription : o.subscription.id));
      return sync(s, /^[0-9a-f-]{36}$/.test(String(o.client_reference_id || "")) ? o.client_reference_id : undefined);
    }
    if (t.startsWith("customer.subscription.")) {
      // Read the latest state back from Stripe, so events arriving out of order can't roll it back.
      const s = await stripe("GET", "/v1/subscriptions/" + encodeURIComponent(o.id)).catch((e) => { if (e.status === 404) return o; throw e; });
      return sync(s);
    }
    if (t.startsWith("invoice.")) {
      if (o.status === "draft") return;
      await sec.serverRpc("billing_srv_invoice", { _i: invoiceFields(o) });
      const sid = invoiceFields(o).subscription;
      if (sid && (t === "invoice.payment_failed" || t === "invoice.paid")) return sync(await stripe("GET", "/v1/subscriptions/" + encodeURIComponent(sid)));
    }
  }

  return { config, checkout, change, cancelChange, cancel, portal, adminSync, webhook, enabled };
};
module.exports.verifySignature = verifySignature;
module.exports.classify = classify;
module.exports.form = form;
module.exports.subFields = subFields;
module.exports.invoiceFields = invoiceFields;

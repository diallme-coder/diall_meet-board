/* Family plans: monthly or annual billing for parents (Stripe), pricing tools for the Super Admin,
 * and a limited subscription lookup for support staff.
 * Payments happen on Stripe's own pages (Checkout and the customer portal): no card details are typed into
 * SmartShare. Every price, limit and plan change is checked again by the server and the database. */
(function () {
  "use strict";
  const APP = window.SSCApp, DB = window.SSCDB, SV = window.SSCServer;
  if (!APP) return;
  const S = APP.sections, esc = SSC.esc, card = APP.card, head = APP.head, empty = APP.empty, stat = APP.stat, fmtDay = APP.fmtDay, st = APP.state;
  const FEATURE_LABELS = { create_circles: "Create Study Circles", tutor_invites: "Invite approved tutors", live_monitoring: "Watch Live (parent monitoring)",
    progress_tracking: "Progress tracking", advanced_reports: "Advanced reports", ai_tutor: "AI Tutor for children", multilingual: "Multilingual learning tools", auto_notifications: "Automatic parent notifications" };
  const UNGATED = { advanced_reports: 1, multilingual: 1, auto_notifications: 1 };
  let ov = null, cfg = { enabled: false }, pendingChange = null;

  function money(c, cur) {
    try { return new Intl.NumberFormat([], { style: "currency", currency: cur || "USD" }).format((c || 0) / 100); }
    catch (e) { return (cur || "") + " " + ((c || 0) / 100).toFixed(2); }
  }
  const day = function (v) { return v ? fmtDay(typeof v === "number" ? v * 1000 : v) : ""; };
  const per = function (iv) { return iv === "year" ? "year" : "month"; };
  const savePct = function (p) { return p.monthly_cents ? Math.round((1 - p.annual_cents / (p.monthly_cents * 12)) * 100) : 0; };
  function interval() {
    let v = null; try { v = sessionStorage.getItem("ssc.bill.interval"); } catch (e) {}
    if (v === "month" || v === "year") return v;
    return (ov && ov.subscription && ov.subscription.interval) || "month";
  }
  function setInterval_(v) { try { sessionStorage.setItem("ssc.bill.interval", v); } catch (e) {} }
  const plan = function (id) { return ((ov && ov.plans) || []).find(function (p) { return p.id === id; }); };
  const sub = function () { return ov && ov.subscription; };
  const viaStripe = function () { const s = sub(); return !!(s && s.provider === "stripe" && ["active", "trial", "past_due", "incomplete"].indexOf(s.status) >= 0); };
  const ent = function () { return (ov && ov.entitlement) || { plan: "free", state: "none" }; };

  // ---------------- parent: Payments → Family plan ----------------
  function statusPanel() {
    const e = ent(), s = sub(), p = plan(e.plan) || { name: "Free" }, u = ov.usage || {};
    const paid = e.plan !== "free";
    let state = "", pillCls = "ok";
    if (e.state === "grace") { state = "Payment failed"; pillCls = "bad"; }
    else if (e.state === "ending" || (s && s.cancel_at_period_end && paid)) { state = "Auto-renewal off"; pillCls = "warn"; }
    else if (paid) state = s && s.status === "trial" ? "Trial" : "Active";
    else if (e.state === "expired") { state = "Ended"; pillCls = "warn"; }
    const end = s && s.current_period_end;
    const lines = [];
    if (paid && s && s.interval) lines.push("Billed " + (s.interval === "year" ? "annually" : "monthly") + ": " + money(s.interval === "year" ? p.annual_cents : p.monthly_cents, p.currency) + " per " + per(s.interval) + ".");
    if (e.state === "grace") lines.push("We couldn't take your last payment. Update your payment method by " + day(e.grace_until) + " to keep your plan. Your Study Circles and records are safe.");
    else if (paid && end && (e.state === "ending" || (s && s.cancel_at_period_end))) lines.push("Your plan ends on " + day(end) + ". After that you move to Free; nothing is deleted.");
    else if (paid && end && s.provider === "stripe") lines.push("Next renewal: " + day(end) + ".");
    else if (paid && s && s.provider === "manual") lines.push("Your plan is managed by the SmartShare team" + (end ? " and renews on " + day(end) : "") + ". To change it, contact Help & support.");
    if (!paid && e.state === "expired") lines.push("Your previous plan has ended. Your Study Circles, your children's records and your invoices are kept. Choose a plan to use paid features again.");
    const circ = e.unlimited_circles ? u.circles + " Study Circles (fair use up to " + ov.config.fair_use_circles + ")" : u.circles + " of " + e.max_circles + " Study Circles used";
    const kids = u.children ? (e.all_children || u.children <= e.max_children ? "All " + u.children + " linked children are covered." : (u.covered || []).length + " of your " + u.children + " linked children are covered (the first ones you linked). Upgrade to Family Premium to cover everyone.") : "No linked children yet.";
    const pend = s && s.pending_plan && plan(s.pending_plan);
    return '<div class="bill-status" aria-live="polite"><div class="bill-status-head"><div><p class="hint mb-0">Your plan</p><p class="bill-plan-name">' + esc(p.name) +
      (state ? ' <span class="pill ' + pillCls + '">' + esc(state) + "</span>" : "") + "</p></div></div>" +
      lines.map(function (l) { return '<p class="mb-0">' + esc(l) + "</p>"; }).join("") +
      (paid ? '<p class="hint mb-0">' + esc(circ) + ". " + esc(kids) + "</p>" : "") +
      (pend ? '<div class="notice notice-info mt-8">🗓️ <span>Changes to <strong>' + esc(pend.name) + "</strong> (" + (s.pending_interval === "year" ? "annual" : "monthly") + ") on " + esc(day(s.pending_at)) +
        '. <button class="btn btn-link" type="button" data-action="bill-undo-change">Keep my current plan</button></span></div>' : "") +
      (viaStripe() ? '<div class="bill-actions"><button class="btn btn-outline btn-sm" type="button" data-action="bill-portal">Manage payment methods &amp; receipts</button>' +
        (s.cancel_at_period_end ? '<button class="btn btn-primary btn-sm" type="button" data-action="bill-resume">Turn auto-renewal back on</button>'
          : '<button class="btn btn-outline btn-sm" type="button" data-action="bill-cancel">Turn off auto-renewal</button>') + "</div>" : "") + "</div>";
  }
  function planCards() {
    const iv = interval(), e = ent(), s = sub();
    return (ov.plans || []).map(function (p) {
      const free = !p.monthly_cents;
      const isCur = free ? e.plan === "free" : e.plan === p.id && (!s || !s.interval || s.interval === iv);
      const price = free ? 0 : iv === "year" ? p.annual_cents : p.monthly_cents;
      const saving = p.monthly_cents * 12 - p.annual_cents;
      let btn = "";
      if (!free) {
        const label = isCur ? "Your plan" : viaStripe() ? "Switch to " + p.name + (iv === "year" ? " (annual)" : " (monthly)") : "Choose " + p.name;
        btn = '<button class="btn ' + (isCur ? "btn-outline" : "btn-primary") + ' btn-sm" type="button" data-action="bill-choose" data-plan="' + esc(p.id) + '"' + (isCur ? " disabled" : "") + ">" + esc(label) + "</button>";
      }
      return '<section class="plan-card' + (isCur ? " current" : "") + '" aria-label="' + esc(p.name) + '"><h3 class="h4">' + esc(p.name) + "</h3>" +
        (p.tagline ? '<p class="hint mb-0">' + esc(p.tagline) + "</p>" : "") +
        '<div class="plan-price">' + esc(free ? "Free" : money(price, p.currency)) + (free ? "" : '<span class="hint"> / ' + per(iv) + "</span>") + "</div>" +
        (!free && iv === "year" && saving > 0 ? '<p class="bill-save">You save ' + esc(money(saving, p.currency)) + " a year (about " + esc(money(Math.round(p.annual_cents / 12), p.currency)) + " a month)</p>" : "") +
        (!free && iv === "month" ? '<p class="hint mb-0">or ' + esc(money(p.annual_cents, p.currency)) + " a year, billed annually</p>" : "") +
        '<ul class="plain-list">' + (p.features || []).map(function (f) { return "<li>" + esc(f) + "</li>"; }).join("") + "</ul>" + btn + "</section>";
    }).join("");
  }
  function invoices() {
    const rows = ov.invoices || [];
    if (!rows.length) return empty("No family plan payments yet.");
    const label = { paid: ["Paid", "ok"], open: ["Not paid yet", "warn"], uncollectible: ["Couldn't be collected", "bad"], void: ["Cancelled", ""], draft: ["Draft", ""] };
    return '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Family plan invoices and payment history</caption><thead><tr><th scope="col">Date</th><th scope="col">Invoice</th><th scope="col">Amount</th><th scope="col">Status</th><th scope="col">Receipt</th></tr></thead><tbody>' +
      rows.map(function (i) {
        const l = label[i.status] || [i.status, ""];
        const link = function (u, t) { return u && /^https:\/\/([a-z0-9-]+\.)*stripe\.com\//.test(u) ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + t + '<span class="sr-only"> (opens Stripe in a new tab)</span></a>' : ""; };
        return "<tr><td>" + esc(day(i.paid_at || i.created_at)) + "</td><td>" + esc(i.number || "—") + (i.description ? '<br><span class="hint">' + esc(i.description) + "</span>" : "") + "</td><td>" +
          esc(money(i.status === "paid" ? i.amount_paid : i.amount_due, i.currency)) + '</td><td><span class="pill ' + l[1] + '">' + esc(l[0]) + "</span></td><td>" +
          [link(i.hosted_url, "View"), link(i.pdf_url, "PDF")].filter(Boolean).join(" · ") + "</td></tr>";
      }).join("") + "</tbody></table></div>";
  }
  async function load() {
    const r = await Promise.all([DB.rpc("billing_overview", {}), SV.call("/api/billing/config", { method: "GET", auth: false }).catch(function () { return { enabled: false }; })]);
    ov = r[0]; cfg = r[1] || { enabled: false };
  }
  async function parentSection() {
    await load();
    const pct = Math.max.apply(null, [0].concat((ov.plans || []).map(savePct)));
    const iv = interval();
    return card("Family plan",
      statusPanel() +
      '<fieldset class="bill-toggle"><legend>How often do you want to pay?</legend>' +
        '<label><input type="radio" name="bill-interval" value="month"' + (iv === "month" ? " checked" : "") + "> Monthly</label>" +
        '<label><input type="radio" name="bill-interval" value="year"' + (iv === "year" ? " checked" : "") + "> Annually" + (pct > 0 ? ' <span class="pill ok">Save ' + pct + "%</span>" : "") + "</label></fieldset>" +
      '<div class="plan-grid" id="bill-plans">' + planCards() + "</div>" +
      (viaStripe() ? "" : '<div class="field bill-promo"><label for="bill-promo">Promotion code (optional)</label><input class="input" id="bill-promo" maxlength="30" autocomplete="off" spellcheck="false"></div>') +
      (cfg.enabled ? "" : '<p class="notice notice-info mt-8">💳 <span>Card payments aren\'t switched on yet. When you choose a plan, the SmartShare team replies in Help &amp; support with how to pay, then turns it on.</span></p>') +
      '<details class="bill-rules mt-8"><summary>When changes take effect</summary><ul class="plain-list">' +
        "<li><strong>Upgrades</strong> and switching from monthly to <strong>annual</strong> billing happen right away. You pay the difference now: unused time on your current plan is credited, and the exact amount is shown before you confirm.</li>" +
        "<li><strong>Downgrades</strong> and switching from annual to <strong>monthly</strong> happen at your next renewal. Nothing is charged until then.</li>" +
        "<li><strong>Turning off auto-renewal</strong> keeps your plan until the end of the period you paid for. There are no refunds for the rest of a period.</li>" +
        "<li>If a payment fails, your plan keeps working for " + esc(ov.config.grace_days) + " days while you update your card.</li>" +
        "<li>When a plan ends, nothing is deleted: Study Circles, your children's records and invoices are kept. Linking children and approving invitations stay free.</li></ul></details>") +
      card("Invoices and payment history", invoices());
  }

  async function choose(planId) {
    const p = plan(planId), iv = interval();
    if (!p) return;
    const price = iv === "year" ? p.annual_cents : p.monthly_cents;
    const s = sub();
    if (s && s.provider === "manual" && ["active", "trial"].indexOf(s.status) >= 0 || !cfg.enabled || !p.ready) {
      if (!await APP.ask("Ask the SmartShare team for " + p.name + ", billed " + (iv === "year" ? "annually at " : "monthly at ") + money(price, p.currency) + " per " + per(iv) + "? They'll reply in Help & support with how to pay.", { title: "Request " + p.name, confirmLabel: "Send request" })) return;
      if (await APP.act(function () { return DB.rpc("billing_request", { _plan: p.id, _interval: iv }); }, "Request sent. The team will reply in Help & support.")) location.hash = "#parent/support";
      return;
    }
    if (viaStripe()) return changeDialog(p, iv);
    const promoEl = document.getElementById("bill-promo"), promo = promoEl ? promoEl.value.trim() : "";
    let promoText = "";
    if (promo) {
      const c = await DB.rpc("billing_check_promotion", { _code: promo, _plan: p.id, _interval: iv }).catch(function () { return { valid: false }; });
      if (!c.valid) { APP.toast("That promotion code isn't valid for " + p.name + " billed " + (iv === "year" ? "annually" : "monthly") + "."); if (promoEl) promoEl.focus(); return; }
      promoText = " Promotion " + c.code + ": " + (c.percent_off ? c.percent_off + "% off" : money(c.amount_off_cents, p.currency) + " off") + (c.duration === "once" ? " the first payment" : c.duration === "repeating" ? " for " + c.duration_months + " months" : "") + ".";
    }
    if (!await APP.ask("You'll pay " + money(price, p.currency) + " per " + per(iv) + " on Stripe's secure checkout page." + promoText + " Your plan renews automatically every " + per(iv) + " until you turn off auto-renewal here. SmartShare never sees your card details.",
      { title: "Subscribe to " + p.name, confirmLabel: "Continue to secure checkout", danger: false })) return;
    try {
      const r = await SV.call("/api/billing/checkout", { json: { plan: p.id, interval: iv, promo: promo || undefined } });
      if (r && /^https:\/\/checkout\.stripe\.com\//.test(r.url)) location.assign(r.url); else throw new Error("The checkout page couldn't be opened.");
    } catch (e) { APP.toast(e.message); }
  }
  async function changeDialog(p, iv) {
    let pv;
    try { pv = await SV.call("/api/billing/change", { json: { plan: p.id, interval: iv } }); } catch (e) { APP.toast(e.message); return; }
    pendingChange = { plan: p.id, interval: iv, proration_date: pv.proration_date };
    const cur = (pv.currency || "usd").toUpperCase(), s = sub(), from = plan(s.plan) || { name: "your current plan" };
    const target = p.name + (iv === "year" ? " (annual)" : " (monthly)");
    const rows = pv.when === "now"
      ? "<dt>When</dt><dd>Right away</dd>" +
        (pv.credit ? "<dt>Credit for unused time on " + esc(from.name) + "</dt><dd>−" + esc(money(pv.credit, cur)) + "</dd>" : "") +
        "<dt>" + esc(target) + " for the rest of this period</dt><dd>" + esc(money(pv.charge, cur)) + "</dd>" +
        "<dt>You pay today</dt><dd><strong>" + esc(money(pv.amount_due, cur)) + "</strong></dd>" +
        "<dt>Then</dt><dd>" + esc(money(pv.new_amount, cur)) + " every " + per(iv) + ", renewing automatically</dd>"
      : "<dt>When</dt><dd>At your next renewal, " + esc(day(pv.at)) + "</dd><dt>You pay today</dt><dd><strong>Nothing</strong></dd>" +
        "<dt>From " + esc(day(pv.at)) + "</dt><dd>" + esc(money(pv.new_amount, cur)) + " every " + per(iv) + "</dd>" +
        "<dt>Until then</dt><dd>You keep " + esc(from.name) + " and its features.</dd>";
    const lower = (p.max_circles != null && (ov.usage.circles > p.max_circles));
    APP.openModal('<h2 id="modal-title">Switch to ' + esc(target) + '</h2><dl class="bill-summary">' + rows + "</dl>" +
      (lower ? '<p class="notice notice-warn">⚠️ <span>You have ' + ov.usage.circles + " Study Circles and " + esc(p.name) + " includes " + p.max_circles + ". Your circles are kept, but you can't create new ones until you're under the limit.</span></p>" : "") +
      '<div class="dialog-actions"><button class="btn btn-outline" type="button" data-action="bill-close">Go back</button><button class="btn btn-primary" type="button" data-action="bill-change-confirm">' +
      esc(pv.when === "now" ? (pv.amount_due > 0 ? "Confirm and pay " + money(pv.amount_due, cur) : "Confirm change") : "Schedule the change") + "</button></div>");
  }
  async function refreshSoon(times) {
    for (let i = 0; i < (times || 1); i++) {
      await new Promise(function (r) { setTimeout(r, 2500); });
      if (location.hash.indexOf("parent/payments") < 0) return;
      APP.rerender();
    }
  }

  Object.assign(APP.hooks.actions, {
    "bill-choose": function (b, d) { choose(d.plan); },
    "bill-close": function () { APP.closeModal(); },
    "bill-change-confirm": async function (b) {
      if (!pendingChange) return;
      b.disabled = true;
      try {
        const r = await SV.call("/api/billing/change", { json: Object.assign({ confirm: true }, pendingChange) });
        APP.closeModal(); pendingChange = null;
        APP.toast(r.message || "Done."); APP.rerender(); refreshSoon(1);
      } catch (e) { b.disabled = false; APP.toast(e.message); }
    },
    "bill-undo-change": async function () {
      if (!await APP.ask("Keep your current plan and cancel the change scheduled for your renewal?", { title: "Keep current plan", confirmLabel: "Keep my plan", danger: false })) return;
      if (await APP.act(function () { return SV.call("/api/billing/change/cancel", { json: {} }); }, "Your plan stays as it is.")) APP.rerender();
    },
    "bill-cancel": async function () {
      const e = ent(), s = sub(), p = plan(e.plan) || { name: "your plan" };
      if (!await APP.ask("Turn off auto-renewal? You keep " + p.name + " until " + day(s.current_period_end) + ". After that your account moves to Free: Study Circles, your children's records and invoices are kept, but you can't create new circles or use Watch Live." +
        (s.pending_plan ? " The change scheduled for your renewal will be cancelled too." : ""), { title: "Turn off auto-renewal", confirmLabel: "Turn off auto-renewal", danger: true })) return;
      if (await APP.act(function () { return SV.call("/api/billing/cancel", { json: {} }); }, "Auto-renewal is off. You keep your plan until " + day(s.current_period_end) + ".")) APP.rerender();
    },
    "bill-resume": async function () {
      if (await APP.act(function () { return SV.call("/api/billing/cancel", { json: { resume: true } }); }, "Auto-renewal is back on.")) APP.rerender();
    },
    "bill-portal": async function (b) {
      b.disabled = true;
      try {
        const r = await SV.call("/api/billing/portal", { json: {} });
        if (r && /^https:\/\/billing\.stripe\.com\//.test(r.url)) location.assign(r.url); else throw new Error("The payment settings page couldn't be opened.");
      } catch (e) { b.disabled = false; APP.toast(e.message); }
    }
  });
  APP.hooks.afterRender.push(function (view, s) {
    if (s.role !== "parent" || s.section !== "payments") return;
    view.querySelectorAll('input[name="bill-interval"]').forEach(function (r) {
      r.addEventListener("change", function () {
        setInterval_(r.value);
        const g = document.getElementById("bill-plans"); if (g) g.innerHTML = planCards();
      });
    });
    const q = new URLSearchParams(location.search), back = q.get("billing");
    if (back) {
      history.replaceState(null, "", location.pathname + location.hash);
      if (back === "success") { APP.toast("Thank you! Your plan shows here as soon as Stripe confirms the payment (usually a few seconds)."); refreshSoon(3); }
      else if (back === "cancelled") APP.toast("Checkout was cancelled. Nothing was charged.");
    }
  });
  window.SSCBilling = { parentSection: parentSection };

  // ---------------- Super Admin: Billing & pricing ----------------
  function planForm(p) {
    const ents = p.entitlements || {};
    const id = "bp-" + p.id;
    return '<form data-form="bill-plan" class="form-grid bill-plan-form" aria-label="' + esc(p.name) + ' settings"><input type="hidden" name="plan" value="' + esc(p.id) + '">' +
      '<div class="field"><label for="' + id + '-name">Name</label><input class="input" id="' + id + '-name" name="name" maxlength="40" required value="' + esc(p.name) + '"></div>' +
      '<div class="field"><label for="' + id + '-tag">Short description</label><input class="input" id="' + id + '-tag" name="tagline" maxlength="160" value="' + esc(p.tagline || "") + '"></div>' +
      (p.monthly_cents || p.id !== "free" ? '<div class="field"><label for="' + id + '-m">Monthly price (' + esc(p.currency) + ')</label><input class="input" id="' + id + '-m" name="monthly" inputmode="decimal" required value="' + (p.monthly_cents / 100).toFixed(2) + '"></div>' +
        '<div class="field"><label for="' + id + '-y">Annual price (' + esc(p.currency) + ')</label><input class="input" id="' + id + '-y" name="annual" inputmode="decimal" required value="' + (p.annual_cents / 100).toFixed(2) + '"><span class="hint">' +
        (p.monthly_cents ? "Saves " + savePct(p) + "% against 12 monthly payments." : "") + "</span></div>" : "") +
      '<div class="field"><label for="' + id + '-c">Study Circles included</label><input class="input" id="' + id + '-c" name="max_circles" type="number" min="0" max="1000" value="' + (p.max_circles == null ? "" : p.max_circles) + '" placeholder="Unlimited (fair use)"></div>' +
      '<div class="field"><label for="' + id + '-k">Children covered</label><input class="input" id="' + id + '-k" name="max_children" type="number" min="0" max="50" value="' + (p.max_children == null ? "" : p.max_children) + '" placeholder="All (fair use)"></div>' +
      '<div class="field full"><label for="' + id + '-f">Features shown to parents (one per line)</label><textarea class="input" id="' + id + '-f" name="features" rows="4">' + esc((p.features || []).join("\n")) + "</textarea></div>" +
      '<fieldset class="field full bill-switches"><legend>What the plan unlocks</legend>' + Object.keys(FEATURE_LABELS).map(function (k) {
        return '<label><input type="checkbox" name="ent_' + k + '"' + (ents[k] ? " checked" : "") + (p.id === "free" ? " disabled" : "") + "> " + esc(FEATURE_LABELS[k]) + (UNGATED[k] ? ' <span class="hint">(shown on the plan; not locked for others yet)</span>' : "") + "</label>";
      }).join("") + "</fieldset>" +
      (p.id !== "free" ? '<label class="full"><input type="checkbox" name="active"' + (p.active ? " checked" : "") + "> Offered to parents</label>" : "") +
      '<div class="full"><button class="btn btn-primary" type="submit">Save ' + esc(p.name) + "</button> " +
      (p.monthly_cents ? (p.ready ? '<span class="pill ok">Stripe prices ready</span>' : '<span class="pill warn">Needs Stripe sync</span>') : "") + "</div></form>";
  }
  const cents = function (v, label) {
    const n = Number(String(v || "").replace(/[^0-9.]/g, ""));
    if (!isFinite(n) || n <= 0) throw new Error("Enter a " + label + " greater than zero.");
    return Math.round(n * 100);
  };
  function promoRows(list, plans) {
    if (!list.length) return empty("No promotions yet.");
    const nm = {}; plans.forEach(function (p) { nm[p.id] = p.name; });
    return '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Promotions</caption><thead><tr><th scope="col">Code</th><th scope="col">Discount</th><th scope="col">For</th><th scope="col">Ends</th><th scope="col">Stripe</th><th scope="col">Status</th></tr></thead><tbody>' +
      list.map(function (r) {
        return "<tr><td><strong>" + esc(r.code) + "</strong>" + (r.description ? '<br><span class="hint">' + esc(r.description) + "</span>" : "") + "</td><td>" +
          esc(r.percent_off ? r.percent_off + "% off" : money(r.amount_off_cents) + " off") + ", " + esc(r.duration === "repeating" ? r.duration_months + " months" : r.duration === "once" ? "first payment" : "every payment") + "</td><td>" +
          esc((r.plans || []).length ? r.plans.map(function (x) { return nm[x] || x; }).join(", ") : "All plans") + " · " + esc((r.intervals || []).length ? r.intervals.map(function (x) { return x === "year" ? "annual" : "monthly"; }).join(", ") : "any billing") + "</td><td>" +
          esc(r.expires_at ? day(r.expires_at) : "—") + "</td><td>" + (r.stripe_promotion_code_id ? '<span class="pill ok">Ready</span>' : '<span class="pill warn">Needs sync</span>') + "</td><td>" +
          '<button class="btn btn-outline btn-sm" type="button" data-action="bill-promo-toggle" data-id="' + esc(r.id) + '" data-on="' + (r.active ? "0" : "1") + '">' + (r.active ? "Turn off" : "Turn on") + "</button></td></tr>";
      }).join("") + "</tbody></table></div>";
  }
  function lookupCard() {
    return card("Look up a family's subscription",
      '<p class="hint">For support: plan, status, renewal and payment totals. Card details and receipts stay in Stripe and are never shown here. Every lookup is written to the audit log.</p>' +
      '<form data-form="bill-lookup" class="form-grid"><div class="field"><label for="bl-email">Parent\'s email</label><input class="input" id="bl-email" name="email" type="email" required></div>' +
      '<div class="full"><button class="btn btn-primary" type="submit">Look up</button></div></form><div id="bill-lookup-out" aria-live="polite"></div>');
  }
  S["super_admin.billing"] = APP.staffGuard(async function () {
    const r = await Promise.all([DB.rpc("billing_analytics", {}), DB.select("billing_plans", "select=*&order=sort"), DB.select("billing_promotions", "select=*&order=created_at.desc"),
      DB.select("billing_config", "select=*"), SV.call("/api/billing/config", { method: "GET", auth: false }).catch(function () { return { enabled: false }; })]);
    const a = r[0], plans = r[1].map(function (p) { p.ready = !p.monthly_cents || !!(p.stripe_price_monthly && p.stripe_price_annual); return p; }), promos = r[2], c = r[3][0] || {}, conf = r[4];
    const by = a.by_plan || {};
    const needSync = plans.some(function (p) { return !p.ready && p.active; }) || promos.some(function (x) { return x.active && !x.stripe_promotion_code_id; });
    return head("Billing & pricing", "Family plan prices, limits and promotions. Payments are taken by Stripe; changes here are audited.") +
      '<div class="grid grid-3 mb-20">' + stat(a.paying, "Paying families") + stat(money(a.mrr_cents, a.currency), "Monthly recurring revenue") + stat(money(a.mrr_cents * 12, a.currency), "Annual run rate") + "</div>" +
      '<div class="grid grid-3 mb-20">' + stat((a.annual_share || 0) + "%", "Pay annually") + stat(a.past_due, "Failed payments (in grace)") + stat(a.renewals_off, "Auto-renewal off") + "</div>" +
      '<div class="stack">' +
      card("By plan", Object.keys(by).length ? '<ul class="plain-list">' + Object.keys(by).sort().map(function (k) {
        const parts = k.split(":"), p = plans.find(function (x) { return x.id === parts[0]; });
        return "<li>" + esc((p ? p.name : parts[0]) + (parts[1] === "year" ? ", annual" : ", monthly")) + ": <strong>" + esc(by[k]) + "</strong></li>";
      }).join("") + "</ul><p class=\"hint mb-0\">Last 30 days: " + esc(a.new_30d) + " new, " + esc(a.ended_30d) + " ended.</p>" : empty("No paying families yet.")) +
      card("Stripe", (conf.enabled ? '<p class="notice notice-ok">✅ <span>Card payments are switched on for this server.</span></p>'
          : '<p class="notice notice-warn">⚠️ <span>Card payments are off. Add <code>STRIPE_SECRET_KEY</code>, <code>STRIPE_WEBHOOK_SECRET</code> and <code>SSC_SERVER_SECRET</code> in the server\'s environment (Render), then point a Stripe webhook at <code>/api/billing/webhook</code>. Until then parents can request plans from the team.</span></p>') +
        '<p class="hint">After changing a price or adding a promotion, create its Stripe price or code here. Stripe prices can\'t be edited, so a new price is made; families already subscribed keep the price they signed up at until you move them.</p>' +
        '<button class="btn ' + (needSync ? "btn-primary" : "btn-outline") + '" type="button" data-action="bill-sync"' + (conf.enabled ? "" : " disabled") + ">Create Stripe prices and promotion codes</button>") +
      plans.map(function (p) { return card(p.name, planForm(p)); }).join("") +
      card("Grace period and fair use", '<form data-form="bill-config" class="form-grid">' +
        '<div class="field"><label for="bc-g">Days of grace after a failed payment</label><input class="input" id="bc-g" name="grace_days" type="number" min="0" max="60" required value="' + esc(c.grace_days) + '"></div>' +
        '<div class="field"><label for="bc-c">Fair-use Study Circles (unlimited plans)</label><input class="input" id="bc-c" name="fair_use_circles" type="number" min="1" max="1000" required value="' + esc(c.fair_use_circles) + '"></div>' +
        '<div class="field"><label for="bc-k">Fair-use children (unlimited plans)</label><input class="input" id="bc-k" name="fair_use_children" type="number" min="1" max="50" required value="' + esc(c.fair_use_children) + '"></div>' +
        '<div class="full"><button class="btn btn-primary" type="submit">Save</button></div></form>') +
      card("Promotions", promoRows(promos, plans) +
        '<h3 class="h4 mt-8">New promotion</h3><form data-form="bill-promo" class="form-grid">' +
        '<div class="field"><label for="pr-code">Code</label><input class="input" id="pr-code" name="code" required maxlength="30" pattern="[A-Za-z0-9_-]{3,30}" placeholder="WELCOME10"></div>' +
        '<div class="field"><label for="pr-desc">Description</label><input class="input" id="pr-desc" name="description" maxlength="120" placeholder="10% off the first year"></div>' +
        '<div class="field"><label for="pr-kind">Discount type</label><select class="input" id="pr-kind" name="kind"><option value="percent">Percent off</option><option value="amount">Amount off (USD)</option></select></div>' +
        '<div class="field"><label for="pr-val">Discount</label><input class="input" id="pr-val" name="value" required inputmode="decimal" placeholder="10"></div>' +
        '<div class="field"><label for="pr-dur">Applies to</label><select class="input" id="pr-dur" name="duration"><option value="once">The first payment</option><option value="repeating">Several months</option><option value="forever">Every payment</option></select></div>' +
        '<div class="field"><label for="pr-mo">Months (for several months)</label><input class="input" id="pr-mo" name="months" type="number" min="1" max="36"></div>' +
        '<fieldset class="field"><legend>Plans</legend>' + plans.filter(function (p) { return p.monthly_cents; }).map(function (p) { return '<label><input type="checkbox" name="plan_' + esc(p.id) + '"> ' + esc(p.name) + "</label>"; }).join("") + '<span class="hint">None ticked: all plans.</span></fieldset>' +
        '<fieldset class="field"><legend>Billing</legend><label><input type="checkbox" name="iv_month"> Monthly</label><label><input type="checkbox" name="iv_year"> Annual</label><span class="hint">None ticked: both.</span></fieldset>' +
        '<div class="field"><label for="pr-max">Maximum uses (optional)</label><input class="input" id="pr-max" name="max" type="number" min="1" max="100000"></div>' +
        '<div class="field"><label for="pr-exp">Ends on (optional)</label><input class="input" id="pr-exp" name="expires" type="date"></div>' +
        '<div class="full"><button class="btn btn-primary" type="submit">Create promotion</button></div></form>') +
      lookupCard() + "</div>";
  });
  S["admin.billing"] = APP.staffGuard(async function () {
    return head("Billing support", "Help families with their plan. You can see plan and payment status and give extra time after a failed payment. Prices, plans and payments can't be changed here.") +
      '<div class="stack">' + lookupCard() + "</div>";
  });

  function lookupResult(r) {
    if (!r) return empty("No account with that email.");
    const e = r.entitlement || {}, s = r.subscription;
    const inv = (r.invoices || []).map(function (i) { return "<li>" + esc(day(i.created_at)) + " · " + esc(i.number || "—") + " · " + esc(money(i.status === "paid" ? i.amount_paid : i.amount_due, i.currency)) + " · " + esc(i.status) + "</li>"; }).join("");
    return '<div class="card mt-8"><h3 class="h4">' + esc(r.name || "Parent") + "</h3><dl class=\"bill-summary\"><dt>Plan in effect</dt><dd>" + esc(e.name) + " (" + esc(e.state) + ")</dd>" +
      (s ? "<dt>Subscription</dt><dd>" + esc(s.plan) + (s.interval ? ", " + (s.interval === "year" ? "annual" : "monthly") : "") + " · " + esc(s.status) + " · " + esc(s.provider === "stripe" ? "card (Stripe)" : "managed by the team") + "</dd>" +
        "<dt>Renews or ends</dt><dd>" + esc(day(s.current_period_end) || "—") + (s.cancel_at_period_end ? " (auto-renewal off)" : "") + "</dd>" +
        (s.pending_plan ? "<dt>Scheduled change</dt><dd>" + esc(s.pending_plan) + " on " + esc(day(s.pending_at)) + "</dd>" : "") +
        (s.status === "past_due" ? "<dt>Grace until</dt><dd>" + esc(day(s.grace_until)) + "</dd>" : "") : "<dt>Subscription</dt><dd>None (Free)</dd>") + "</dl>" +
      (inv ? '<p class="hint mb-0">Recent invoices</p><ul class="plain-list">' + inv + "</ul>" : "") +
      (s && s.status === "past_due" ? '<form data-form="bill-grace" class="form-grid mt-8"><input type="hidden" name="user" value="' + esc(r.user_id) + '">' +
        '<div class="field"><label for="bg-d">Extra days</label><input class="input" id="bg-d" name="days" type="number" min="1" max="14" required value="7"></div>' +
        '<div class="field"><label for="bg-r">Reason (for the audit log)</label><input class="input" id="bg-r" name="reason" minlength="5" maxlength="200" required placeholder="e.g. Waiting for a new card from the bank"></div>' +
        '<div class="full"><button class="btn btn-primary" type="submit">Give more time</button></div></form>' : "") + "</div>";
  }

  Object.assign(APP.FORMS, {
    "bill-plan": async function (f, form) {
      const patch = { name: f.name.trim(), tagline: (f.tagline || "").trim(), max_circles: f.max_circles === "" ? "" : Number(f.max_circles), max_children: f.max_children === "" ? "" : Number(f.max_children),
        features: String(f.features || "").split("\n").map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 12) };
      if (f.plan !== "free") {
        patch.monthly_cents = cents(f.monthly, "monthly price"); patch.annual_cents = cents(f.annual, "annual price");
        if (patch.annual_cents >= patch.monthly_cents * 12 && !await APP.ask("The annual price isn't lower than 12 monthly payments, so parents save nothing by paying annually. Save anyway?", { confirmLabel: "Save anyway", danger: false })) return;
        patch.active = !!f.active;
        patch.entitlements = {}; Object.keys(FEATURE_LABELS).forEach(function (k) { patch.entitlements[k] = !!f["ent_" + k]; });
      }
      const old = (await DB.select("billing_plans", "select=monthly_cents,annual_cents&id=eq." + encodeURIComponent(f.plan)))[0] || {};
      const priceChange = f.plan !== "free" && (old.monthly_cents !== patch.monthly_cents || old.annual_cents !== patch.annual_cents);
      if (priceChange && !await APP.ask("Change the price of " + patch.name + " to " + money(patch.monthly_cents) + " a month and " + money(patch.annual_cents) + " a year? New subscribers pay the new price after you create the Stripe prices. Families already subscribed keep their current price.", { title: "Change price", confirmLabel: "Change price", danger: false })) return;
      if (await APP.act(function () { return DB.rpc("billing_update_plan", { _plan: f.plan, _patch: patch }); }, patch.name + " saved" + (priceChange ? ". Now create the Stripe prices." : "."))) APP.rerender();
    },
    "bill-config": async function (f) {
      if (await APP.act(function () { return DB.rpc("billing_update_config", { _patch: { grace_days: Number(f.grace_days), fair_use_circles: Number(f.fair_use_circles), fair_use_children: Number(f.fair_use_children) } }); }, "Saved")) APP.rerender();
    },
    "bill-promo": async function (f) {
      const v = Number(String(f.value || "").replace(/[^0-9.]/g, ""));
      if (!isFinite(v) || v <= 0) throw new Error("Enter a discount greater than zero.");
      if (f.kind === "percent" && v > 100) throw new Error("A percent discount can be at most 100.");
      if (f.duration === "repeating" && !f.months) throw new Error("Enter how many months the discount lasts.");
      const p = { code: f.code.trim().toUpperCase(), description: (f.description || "").trim(), duration: f.duration,
        percent_off: f.kind === "percent" ? Math.round(v) : null, amount_off_cents: f.kind === "amount" ? Math.round(v * 100) : null,
        duration_months: f.duration === "repeating" ? Number(f.months) : null,
        plans: Object.keys(f).filter(function (k) { return k.indexOf("plan_") === 0; }).map(function (k) { return k.slice(5); }),
        intervals: ["month", "year"].filter(function (k) { return f["iv_" + k]; }),
        max_redemptions: f.max ? Number(f.max) : null, expires_at: f.expires ? f.expires + "T23:59:59Z" : null };
      if (await APP.act(function () { return DB.rpc("billing_save_promotion", { _p: p }); }, "Promotion created. Now create its Stripe code.")) APP.rerender();
    },
    "bill-lookup": async function (f) {
      const out = document.getElementById("bill-lookup-out");
      const r = await DB.rpc("billing_support_lookup", { _email: f.email.trim() });
      out.innerHTML = lookupResult(r);
    },
    "bill-grace": async function (f) {
      const until = await DB.rpc("billing_support_extend_grace", { _user: f.user, _days: Number(f.days), _reason: f.reason.trim() });
      APP.toast("Done. Paid features stay on until " + day(until) + ". The parent was told.");
      const email = document.getElementById("bl-email");
      if (email && email.value) document.getElementById("bill-lookup-out").innerHTML = lookupResult(await DB.rpc("billing_support_lookup", { _email: email.value.trim() }));
    }
  });
  Object.assign(APP.hooks.actions, {
    "bill-sync": async function (b) {
      if (!await APP.ask("Create the Stripe products, prices and promotion codes that are missing? This doesn't charge anyone or change existing subscriptions.", { title: "Sync with Stripe", confirmLabel: "Create in Stripe", danger: false })) return;
      b.disabled = true;
      try {
        const r = await SV.call("/api/billing/admin/sync", { json: {} });
        APP.toast("Stripe is up to date" + (r.prices.length ? ": new prices for " + r.prices.length + " plan" + (r.prices.length > 1 ? "s" : "") : "") + (r.promotions.length ? ", " + r.promotions.length + " promotion code" + (r.promotions.length > 1 ? "s" : "") : "") + ".");
        APP.rerender();
      } catch (e) { b.disabled = false; APP.toast(e.message); }
    },
    "bill-promo-toggle": async function (b, d) {
      if (await APP.act(function () { return DB.rpc("billing_set_promotion_active", { _id: d.id, _active: d.on === "1" }); }, d.on === "1" ? "Promotion turned on" : "Promotion turned off")) APP.rerender();
    }
  });
})();

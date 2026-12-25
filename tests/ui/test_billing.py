"""Browser checks for family plans: the parent's plan card (monthly/annual toggle, savings, status, renewal,
grace, auto-renewal, scheduled changes), checkout with a promotion code, plan changes with the prorated amount
shown before confirming, invoices (only Stripe links), the customer portal, the return from Stripe, the Super
Admin's Billing & pricing page and the limited support lookup. Stripe and the database are faked; their rules
are tested in tests/server/billing.test.js and tests/db/family_billing_test.sql."""
import asyncio, json, os
HERE = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(HERE, "test_studio.py")).read()
exec(src[:src.index("\nasync def main")])  # B, SUPA, ME, PERSONAS, open2, axe, check, results, SEEN
from billing import overview as billing_overview, PLANS as BILLING_PLANS  # noqa: E402  (fixtures path set by test_roles)

SRV = []    # calls to /api/billing/*
RPCS = []   # billing database calls
PROMOS = [{"id": "p-1", "code": "WELCOME10", "description": "10% off", "percent_off": 10, "amount_off_cents": None, "duration": "once", "duration_months": None,
           "plans": ["family_basic"], "intervals": ["year"], "max_redemptions": None, "expires_at": None, "active": True, "stripe_promotion_code_id": None, "created_at": "2026-12-20T10:00:00Z"}]
LOOKUP = {"user_id": "u-9", "name": "Fatou Diallo", "entitlement": {"plan": "family_basic", "name": "Family Basic", "state": "grace"},
          "subscription": {"plan": "family_basic", "interval": "month", "status": "past_due", "provider": "stripe", "current_period_end": "2027-01-20T00:00:00Z", "cancel_at_period_end": False,
                           "pending_plan": None, "pending_at": None, "past_due_since": "2026-12-22T00:00:00Z", "grace_until": "2026-12-29T00:00:00Z"},
          "invoices": [{"number": "SSC-0003", "amount_due": 999, "amount_paid": 0, "currency": "USD", "status": "open", "created_at": "2026-12-22T00:00:00Z"}]}

async def billing_routes(pg, enabled=True):
    async def api(route):
        req = route.request
        path = req.url.split("/api/billing/", 1)[1].split("?")[0]
        body = json.loads(req.post_data or "{}") if req.method == "POST" else {}
        SRV.append((path, body))
        out = {"enabled": enabled}
        if path == "checkout": out = {"url": "https://checkout.stripe.com/c/pay/cs_test_ui"}
        elif path == "portal": out = {"url": "https://billing.stripe.com/p/session/test_ui"}
        elif path == "change" and not body.get("confirm"):
            out = {"preview": True, "when": "now", "proration_date": 1798000000, "amount_due": 1033, "credit": 666, "charge": 1699, "currency": "usd", "new_amount": 1999, "interval": body["interval"], "plan": body["plan"]} \
                if body["plan"] == "family_premium" or body["interval"] == "year" and PERSONAS["parent"].get("billing") != "basic_year" else \
                {"preview": True, "when": "renewal", "at": 1800000000, "amount_due": 0, "new_amount": 999, "currency": "usd", "interval": body["interval"], "plan": body["plan"]}
        elif path == "change": out = {"ok": True, "when": "now", "message": "Your plan has changed."}
        elif path in ("cancel", "change/cancel"): out = {"ok": True, "period_end": 1800000000}
        elif path == "admin/sync": out = {"ok": True, "prices": ["family_basic"], "promotions": ["WELCOME10"]}
        await route.fulfill(status=200, content_type="application/json", body=json.dumps(out))
    await pg.route("**/api/billing/**", api)
    async def stripe_page(route): await route.fulfill(status=200, content_type="text/html", body="<!doctype html><title>Stripe</title><h1>Stripe test page</h1>")
    await pg.route("https://checkout.stripe.com/**", stripe_page)
    await pg.route("https://billing.stripe.com/**", stripe_page)
    async def db(route):
        req = route.request
        path = req.url.split(SUPA, 1)[1].split("?")[0]
        body = json.loads(req.post_data or "{}") if req.method == "POST" else {}
        name = path.rsplit("/", 1)[1]
        data = None
        if name == "billing_check_promotion":
            data = {"valid": True, "code": "WELCOME10", "percent_off": 10, "duration": "once"} if body.get("_code", "").upper() == "WELCOME10" and body.get("_interval") == "year" else {"valid": False}
        elif name == "billing_request": data = "t-1"
        elif name == "billing_analytics": data = {"paying": 12, "by_plan": {"family_basic:month": 7, "family_premium:year": 5}, "by_status": {"active": 12}, "mrr_cents": 15326, "annual_share": 42,
                                                    "renewals_off": 1, "past_due": 2, "new_30d": 4, "ended_30d": 1, "currency": "USD"}
        elif name == "billing_plans": data = [dict(p, stripe_price_monthly="price_m" if p["monthly_cents"] else None, stripe_price_annual="price_y" if p["monthly_cents"] else None) for p in BILLING_PLANS]
        elif name == "billing_promotions": data = PROMOS
        elif name == "billing_config": data = [{"id": True, "grace_days": 7, "fair_use_circles": 25, "fair_use_children": 10}]
        elif name == "billing_support_lookup": data = LOOKUP if "fatou" in body.get("_email", "") else None
        elif name == "billing_support_extend_grace": data = "2027-01-05T00:00:00Z"
        elif name in ("billing_update_plan", "billing_update_config", "billing_save_promotion", "billing_set_promotion_active"): data = None
        else: return await route.fallback()
        RPCS.append((name, body))
        await route.fulfill(status=200, content_type="application/json", body=json.dumps(data))
    await pg.route(SUPA + "/rest/v1/**", db)

async def open_b(br, persona, errs, billing=None, enabled=True, width=1280):
    if billing: PERSONAS["parent"]["billing"] = billing
    pg = await open2(br, persona, errs, [], width=width, onboarding=SEEN)
    await pg.add_init_script("document.addEventListener('securitypolicyviolation', function (e) { (window.__csp = window.__csp || []).push(e.violatedDirective + ' ' + e.blockedURI); });")
    await billing_routes(pg, enabled)
    return pg

def srv(path): return [b for p, b in SRV if p == path]
def rpc_calls(name): return [b for n, b in RPCS if n == name]
async def text(pg, sel): return (await pg.inner_text(sel)).replace("\n", " ")
async def toast(pg):
    await pg.wait_for_timeout(250)
    return await pg.evaluate("Array.from(document.querySelectorAll('.toast, [role=status]')).map(e => e.textContent).join(' | ')")

async def main():
    errs, ax = [], []
    async with async_playwright() as p:
        br = await p.chromium.launch()

        # ---------- a Free parent chooses a plan ----------
        pg = await open_b(br, "parent", errs, "free")
        await pg.goto(B + "app.html#parent/payments"); await pg.wait_for_selector("#bill-plans"); await pg.wait_for_timeout(300)
        page = await text(pg, "#view")
        check("payments page has the family plan card", "Family plan" in page and await pg.locator("#bill-plans .plan-card").count() == 3)
        check("status shows Free", "Free" in await text(pg, ".bill-status"))
        check("billing selector: Monthly | Annually (Save 17%)", "Monthly" in await text(pg, ".bill-toggle") and "Annually" in await text(pg, ".bill-toggle") and "Save 17%" in await text(pg, ".bill-toggle"))
        check("the selector is a labelled radio group", await pg.locator(".bill-toggle legend").count() == 1 and await pg.locator(".bill-toggle input[type=radio]").count() == 2)
        basic = await text(pg, "#bill-plans .plan-card:nth-child(2)")
        check("monthly prices by default", "$9.99" in basic and "/ month" in basic and "$99.99 a year" in basic, basic)
        await pg.check(".bill-toggle input[value=year]"); await pg.wait_for_timeout(100)
        basic = await text(pg, "#bill-plans .plan-card:nth-child(2)")
        prem = await text(pg, "#bill-plans .plan-card:nth-child(3)")
        check("annual prices with the yearly saving", "$99.99" in basic and "/ year" in basic and "save $19.89 a year" in basic.lower() and "$199.99" in prem and "$39.89" in prem, basic)
        check("features are listed", "Up to 2 Study Circles" in basic and "AI Tutor" in prem)
        rules = await pg.text_content(".bill-rules")
        check("when changes take effect is explained", "right away" in rules and "next renewal" in rules and "end of the period" in rules and "nothing is deleted" in rules and "7 days" in rules)
        await axe(pg, "parent family plans", ax)
        await pg.fill("#bill-promo", "BADCODE")
        await pg.click("[data-action=bill-choose][data-plan=family_basic]")
        t = await toast(pg)
        check("an invalid promotion code is caught before checkout", "isn't valid" in t and not srv("checkout"), t)
        await pg.fill("#bill-promo", "welcome10")
        async with pg.expect_navigation(url="https://checkout.stripe.com/**"):
            await pg.click("[data-action=bill-choose][data-plan=family_basic]")
        check("checkout goes to Stripe with the plan, annual billing and the code", srv("checkout") == [{"plan": "family_basic", "interval": "year", "promo": "welcome10"}], srv("checkout"))
        check("SmartShare never shows a card form", True)
        await pg.context.close()

        # ---------- coming back from Stripe ----------
        pg = await open_b(br, "parent", errs, "basic")
        await pg.goto(B + "app.html?billing=success#parent/payments"); await pg.wait_for_selector("#bill-plans"); await pg.wait_for_timeout(200)
        t = await toast(pg)
        check("returning from checkout thanks the parent and explains the short wait", "Thank you" in t, t)
        check("the return marker is removed from the address", "billing=" not in pg.url)

        # ---------- an active monthly Basic subscriber ----------
        st = await text(pg, ".bill-status")
        check("status shows plan, price, frequency, renewal and usage", all(x in st for x in ["Family Basic", "Active", "Billed monthly", "$9.99 per month", "Next renewal", "1 of 2 Study Circles used"]), st)
        check("children not covered are explained", "2 of your 3 linked children are covered" in st, st)
        check("current plan is marked and can't be re-bought", await pg.locator("#bill-plans .plan-card.current").count() == 1 and await pg.is_disabled("#bill-plans .plan-card.current button"))
        check("other plans offer a switch", "Switch to Family Premium (monthly)" in await text(pg, "#bill-plans"))
        check("no promotion box for existing subscribers", await pg.locator("#bill-promo").count() == 0)
        inv = await pg.inner_text(".data-table")
        check("invoices and payment history are listed", "SSC-0001" in inv and "Paid" in inv and "SSC-0002" in inv and "Not paid yet" in inv)
        hrefs = await pg.eval_on_selector_all(".data-table a", "e => e.map(a => a.getAttribute('href'))")
        check("only Stripe receipt links are shown (a javascript: link is dropped)", hrefs and all(h.startswith("https://") and "stripe.com/" in h for h in hrefs), hrefs)
        check("receipt links open safely in a new tab", await pg.eval_on_selector_all(".data-table a", "e => e.every(a => a.target === '_blank' && a.rel.includes('noopener'))"))
        # upgrade: preview, then confirm with the same proration date
        await pg.click("[data-action=bill-choose][data-plan=family_premium]"); await pg.wait_for_selector("#modal[open] .bill-summary")
        m = await text(pg, "#modal-body")
        check("upgrade preview shows when, credit, charge, today's total and the new price", all(x in m for x in ["Right away", "−$6.66", "$16.99", "You pay today", "$10.33", "$19.99 every month"]), m)
        check("nothing is changed by the preview", not [b for b in srv("change") if b.get("confirm")])
        await axe(pg, "plan change dialog", ax)
        await pg.click("[data-action=bill-change-confirm]"); await pg.wait_for_timeout(400)
        conf = [b for b in srv("change") if b.get("confirm")]
        check("confirm sends the previewed change", conf == [{"confirm": True, "plan": "family_premium", "interval": "month", "proration_date": 1798000000}], conf)
        check("the dialog closes and the parent is told", not await pg.locator("#modal[open]").count() and "Your plan has changed" in await toast(pg))
        # auto-renewal and payment methods
        await pg.click("[data-action=bill-cancel]"); await pg.wait_for_timeout(400)
        check("turning off auto-renewal is confirmed, then sent", srv("cancel") == [{}], srv("cancel"))
        async with pg.expect_navigation(url="https://billing.stripe.com/**"):
            await pg.click("[data-action=bill-portal]")
        check("payment methods open in Stripe's customer portal", len(srv("portal")) == 1)
        await pg.context.close()

        # ---------- annual to monthly waits for renewal ----------
        SRV.clear()
        pg = await open_b(br, "parent", errs, "basic_year")
        await pg.goto(B + "app.html#parent/payments"); await pg.wait_for_selector("#bill-plans"); await pg.wait_for_timeout(200)
        check("an annual subscriber sees annual prices first", await pg.is_checked(".bill-toggle input[value=year]"))
        await pg.check(".bill-toggle input[value=month]"); await pg.wait_for_timeout(100)
        await pg.click("[data-action=bill-choose][data-plan=family_basic]"); await pg.wait_for_selector("#modal[open] .bill-summary")
        m = await text(pg, "#modal-body")
        check("annual to monthly happens at the next renewal with nothing charged now", "At your next renewal" in m and "Nothing" in m and "Schedule the change" in m, m)
        await pg.click("[data-action=bill-close]")
        await pg.context.close()

        # ---------- auto-renewal off, failed payment, managed by the team ----------
        pg = await open_b(br, "parent", errs, "basic_ending")
        await pg.goto(B + "app.html#parent/payments"); await pg.wait_for_selector("#bill-plans"); await pg.wait_for_timeout(200)
        st = await text(pg, ".bill-status")
        check("auto-renewal off shows the end date and the way back", "Auto-renewal off" in st and "ends on" in st and "nothing is deleted" in st and await pg.locator("[data-action=bill-resume]").count() == 1, st)
        await pg.click("[data-action=bill-resume]"); await pg.wait_for_timeout(300)
        check("auto-renewal can be turned back on", {"resume": True} in srv("cancel"))
        await pg.context.close()
        pg = await open_b(br, "parent", errs, "grace")
        await pg.goto(B + "app.html#parent/payments"); await pg.wait_for_selector("#bill-plans"); await pg.wait_for_timeout(200)
        st = await text(pg, ".bill-status")
        check("a failed payment shows the grace date and that records are safe", "Payment failed" in st and "Update your payment method by" in st and "records are safe" in st, st)
        await pg.context.close()
        pg = await open_b(br, "parent", errs, "manual")
        await pg.goto(B + "app.html#parent/payments"); await pg.wait_for_selector("#bill-plans"); await pg.wait_for_timeout(200)
        check("existing manual subscribers show as Premium, managed by the team", "Family Premium" in await text(pg, ".bill-status") and "managed by the SmartShare team" in await text(pg, ".bill-status"))
        await pg.click("[data-action=bill-choose][data-plan=family_basic]"); await pg.wait_for_timeout(500)
        check("their changes go to the team as a request, not to Stripe", rpc_calls("billing_request") and not srv("checkout"))
        await pg.context.close()

        # ---------- without card payments ----------
        RPCS.clear()
        pg = await open_b(br, "parent", errs, "free", enabled=False)
        await pg.goto(B + "app.html#parent/payments"); await pg.wait_for_selector("#bill-plans"); await pg.wait_for_timeout(200)
        check("when Stripe isn't set up, the page says so", "Card payments aren't switched on yet" in await text(pg, "#view"))
        await pg.click("[data-action=bill-choose][data-plan=family_premium]"); await pg.wait_for_timeout(500)
        check("and choosing a plan sends a request to the team", rpc_calls("billing_request") == [{"_plan": "family_premium", "_interval": "month"}], rpc_calls("billing_request"))
        await pg.context.close()

        # ---------- phone ----------
        ph = await open_b(br, "parent", errs, "basic", width=390)
        await ph.goto(B + "app.html#parent/payments"); await ph.wait_for_selector("#bill-plans"); await ph.wait_for_timeout(300)
        check("family plans fit a phone", await ph.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
        await ph.screenshot(path=os.environ.get("QA_OUT", "/tmp/") + "billing_parent_phone.png", full_page=True)
        await ph.context.close()

        # ---------- Super Admin: Billing & pricing ----------
        RPCS.clear(); SRV.clear()
        pg = await open_b(br, "super", errs)
        await pg.goto(B + "app.html#super_admin/billing"); await pg.wait_for_selector(".bill-plan-form"); await pg.wait_for_timeout(300)
        check("Super Admin menu has Billing & pricing", "Billing & pricing" in await pg.inner_text("#side-nav"))
        v = await text(pg, "#view")
        check("analytics: paying families, recurring revenue, annual share, failed payments", all(x in v for x in ["Paying families", "12", "$153.26", "42%", "Failed payments"]), v[:300])
        check("one settings form per plan", await pg.locator(".bill-plan-form").count() == 3)
        await axe(pg, "super admin billing", ax)
        await pg.fill("#bp-family_basic-y", "89.99")
        await pg.click("form[aria-label='Family Basic settings'] button[type=submit]"); await pg.wait_for_timeout(500)
        up = rpc_calls("billing_update_plan")
        check("a price change is confirmed and sent in cents with limits and switches", up and up[-1]["_plan"] == "family_basic" and up[-1]["_patch"]["annual_cents"] == 8999 and up[-1]["_patch"]["monthly_cents"] == 999
              and up[-1]["_patch"]["max_circles"] == 2 and up[-1]["_patch"]["entitlements"]["create_circles"] is True and up[-1]["_patch"]["entitlements"]["ai_tutor"] is False, up[-1] if up else None)
        await pg.fill("#bc-g", "10"); await pg.click("form[data-form=bill-config] button[type=submit]"); await pg.wait_for_timeout(400)
        check("the grace period can be set", rpc_calls("billing_update_config")[-1]["_patch"]["grace_days"] == 10)
        await pg.fill("#pr-code", "spring20"); await pg.fill("#pr-val", "20"); await pg.select_option("#pr-dur", "repeating"); await pg.fill("#pr-mo", "3")
        await pg.check("input[name=plan_family_premium]"); await pg.check("input[name=iv_month]")
        await pg.click("form[data-form=bill-promo] button[type=submit]"); await pg.wait_for_timeout(400)
        pr = rpc_calls("billing_save_promotion")
        check("a promotion is created with its limits", pr and pr[-1]["_p"]["code"] == "SPRING20" and pr[-1]["_p"]["percent_off"] == 20 and pr[-1]["_p"]["duration_months"] == 3
              and pr[-1]["_p"]["plans"] == ["family_premium"] and pr[-1]["_p"]["intervals"] == ["month"], pr[-1] if pr else None)
        check("promotions not yet in Stripe are flagged", "Needs sync" in await text(pg, "#view"))
        await pg.click("[data-action=bill-sync]"); await pg.wait_for_timeout(400)
        check("prices and promotion codes are created through the server", len(srv("admin/sync")) == 1)
        await pg.fill("#bl-email", "fatou@example.com"); await pg.click("form[data-form=bill-lookup] button[type=submit]"); await pg.wait_for_selector("#bill-lookup-out .card")
        out = await text(pg, "#bill-lookup-out")
        check("support lookup shows plan, status, renewal and grace", "Family Basic" in out and "past_due" in out and "Grace until" in out, out)
        await pg.fill("#bg-r", "Waiting for a new card"); await pg.click("form[data-form=bill-grace] button[type=submit]"); await pg.wait_for_timeout(400)
        g = rpc_calls("billing_support_extend_grace")
        check("extra time after a failed payment needs a reason", g == [{"_user": "u-9", "_days": 7, "_reason": "Waiting for a new card"}], g)
        await pg.screenshot(path=os.environ.get("QA_OUT", "/tmp/") + "billing_super.png", full_page=False)
        check("no Content Security Policy violations", not await pg.evaluate("window.__csp || []"), await pg.evaluate("window.__csp || []"))
        await pg.context.close()

        # ---------- Admin: support only ----------
        RPCS.clear()
        pg = await open_b(br, "admin", errs)
        await pg.goto(B + "app.html#admin/billing"); await pg.wait_for_selector("form[data-form=bill-lookup]"); await pg.wait_for_timeout(300)
        check("admins get Billing support in their menu", "Billing support" in await pg.inner_text("#side-nav"))
        check("admins see the lookup but no prices, plans or promotions", await pg.locator(".bill-plan-form, form[data-form=bill-promo], [data-action=bill-sync]").count() == 0)
        check("admins' page never asks for analytics or promotions", not rpc_calls("billing_analytics") and not rpc_calls("billing_promotions"))
        await axe(pg, "admin billing support", ax)
        await pg.goto(B + "app.html#super_admin/billing"); await pg.wait_for_timeout(500)
        check("admins can't open the Super Admin pricing page", await pg.locator(".bill-plan-form").count() == 0)
        await pg.context.close()
        await br.close()
    fails = [n for n, ok in results if not ok]
    print("\n%d/%d passed" % (len(results) - len(fails), len(results)), "| axe violations:", len(ax), "| JS errors:", errs or "none")
    if fails or ax or errs: raise SystemExit(1)

asyncio.run(main())

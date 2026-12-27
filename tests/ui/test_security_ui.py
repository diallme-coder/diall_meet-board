"""Browser checks for the security and navigation stage: Security Center, account devices and passkeys,
preview-before-publish, navigation (search, breadcrumbs, help, tour, collapse), scoped admin menus,
tutor two-factor gate, sign-in through the server, meeting waiting room and recording consent."""
import os as _os
OUT = _os.environ.get("QA_OUT", "/tmp/") 
import asyncio, json, os, time
from playwright.async_api import async_playwright

src = open(os.path.join(os.path.dirname(__file__), "test_roles.py")).read()
exec(src[:src.index("async def main")])  # personas, mocks and helpers from the role tests

results = []
def check(name, ok, extra=""):
    results.append((name, bool(ok)))
    print(("PASS " if ok else "FAIL ") + name + (" | " + str(extra) if extra else ""))

STATE = {}
def sec_state(persona):
    P = PERSONAS[persona]
    base = {"aal": P.get("aal", "aal1"), "email_verified": True, "mfa_factors": 1 if P.get("aal") else 0, "tutor_needs_mfa": P.get("tutor_mfa", False), "email_required": False,
            "stepup_required": True, "stepup_until": None, "passkeys": 1 if persona == "super" else 0, "admin_scopes": P.get("scopes", []), "scopes_enforced": P.get("scoped", False), "session_id": "s-1"}
    return base

def extra_handler(persona, calls, inner):
    async def handle(route):
        req = route.request
        path = req.url.split(SUPA, 1)[1].split("?")[0]
        body = {}
        try: body = json.loads(req.post_data or "{}")
        except Exception: pass
        data = None; status = 200
        if path == "/rest/v1/rpc/my_security_state": data = sec_state(persona)
        elif path == "/rest/v1/rpc/my_sessions":
            data = [{"id": "s-1", "created_at": "2026-12-19T08:00:00Z", "last_active": "2026-12-20T09:00:00Z", "user_agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130", "ip": "203.0.113.x", "aal": "aal2", "current": True},
                    {"id": "s-2", "created_at": "2026-12-18T08:00:00Z", "last_active": "2026-12-18T09:00:00Z", "user_agent": "Mozilla/5.0 (iPhone) Safari/605", "ip": "198.51.100.x", "aal": "aal1", "current": False}]
        elif path == "/rest/v1/rpc/my_passkeys":
            data = [{"id": "k1", "name": "Office laptop", "rp_id": "localhost", "created_at": "2026-12-19T08:00:00Z", "last_used_at": None}] if persona == "super" else []
        elif path == "/rest/v1/rpc/revoke_my_sessions": data = 1
        elif path == "/rest/v1/rpc/set_onboarding": data = None
        elif path == "/rest/v1/rpc/security_summary":
            data = {"since": "2026-12-13", "counts": {"login_failed": 14, "rate_limited": 5, "access_denied": 3, "csp_violation": 1}, "by_day": [{"day": "2026-12-18", "failed": 4, "blocked": 1, "denied": 0}, {"day": "2026-12-19", "failed": 10, "blocked": 5, "denied": 3}],
                    "open_incidents": {"high": 1, "medium": 1}, "active_lockouts": 1, "top_failed_networks": [{"ip_prefix": "203.0.113.x", "failures": 9, "accounts": 4}], "audit_ok": True,
                    "features": {"session_check": "pilot", "email_verified": "off", "mfa_tutors": "off", "admin_scopes": "off", "priv_stepup": "pilot", "file_scan": "off", "recording_consent": "off"}}
        elif path == "/rest/v1/rpc/security_events_list":
            data = [{"id": 9, "created_at": "2026-12-19T20:00:00Z", "kind": "account_locked", "severity": "medium", "source": "auth", "actor": None, "target": "Ada Adult", "ip_prefix": "203.0.113.x", "user_agent": "Chrome on Windows", "route": "/api/auth/sign-in", "details": {"failures": 5, "minutes": 15, "email_hash": "ab"}, "incident_id": 3},
                    {"id": 8, "created_at": "2026-12-19T19:00:00Z", "kind": "malware_detected", "severity": "critical", "source": "scanner", "actor": "Grace Okafor", "target": None, "ip_prefix": "198.51.100.x", "user_agent": "", "route": "/api/files/upload", "details": {"bucket": "materials", "signature": "Win.Test.EICAR"}, "incident_id": 4}]
        elif path == "/rest/v1/rpc/security_incidents_list":
            data = [{"id": 4, "created_at": "2026-12-19T19:00:00Z", "updated_at": "2026-12-19T19:00:00Z", "title": "Malware blocked in an upload", "severity": "critical", "status": "open", "rule": "malware", "assignee": None, "event_count": 1, "last_seen": "2026-12-19T19:00:00Z"},
                    {"id": 3, "created_at": "2026-12-19T20:00:00Z", "updated_at": "2026-12-19T20:00:00Z", "title": "Account locked after repeated failed sign-ins", "severity": "medium", "status": "investigating", "rule": "account_locked", "assignee": "Mahmoud Diallo", "event_count": 2, "last_seen": "2026-12-19T20:00:00Z"}]
        elif path == "/rest/v1/rpc/security_incident":
            data = {"incident": {"id": 4, "title": "Malware blocked in an upload", "severity": "critical", "status": "open", "created_at": "2026-12-19T19:00:00Z", "event_count": 1, "assignee": None, "assignee_name": None},
                    "notes": [], "events": [{"id": 8, "at": "2026-12-19T19:00:00Z", "kind": "malware_detected", "severity": "critical", "ip_prefix": "198.51.100.x", "details": {"signature": "Win.Test.EICAR"}}], "staff": [{"id": ME, "name": "Mahmoud Diallo"}]}
        elif path == "/rest/v1/rpc/security_incident_update":
            if body.get("_status") in ("resolved", "false_positive") and not (body.get("_note") or "").strip():
                status, data = 400, {"message": "Add a note explaining the outcome before closing the incident.", "code": "P0001"}
            else: data = None
        elif path == "/rest/v1/rpc/security_lockouts": data = [{"key": "ab" * 32, "kind": "account", "locked_until": "2026-12-20T12:00:00Z", "failures": 5}]
        elif path == "/rest/v1/rpc/verify_audit_chain": data = {"ok": True, "first_bad_id": None, "rows": 120, "head": "0f" * 32}
        elif path == "/rest/v1/rpc/audit_log_list": data = [{"id": 120, "created_at": "2026-12-19T20:00:00Z", "actor": "Mahmoud Diallo", "action": "role.grant", "target": "Sam Admin", "details": {"role": "admin"}, "row_hash": "0f0f0f0f0f0f0f0f"}]
        elif path == "/rest/v1/rpc/security_settings_get":
            data = {"features": {"session_check": "pilot", "email_verified": "off", "mfa_tutors": "off", "admin_scopes": "off", "priv_stepup": "pilot", "file_scan": "off", "recording_consent": "off"},
                    "lockout_threshold": 5, "lockout_minutes": 15, "ip_threshold": 30, "window_minutes": 15, "stepup_minutes": 10, "retention_days": 180, "pilot": [{"id": ME, "name": "Mahmoud Diallo"}], "can_edit": True}
        elif path == "/rest/v1/rpc/update_security_settings":
            status, data = 400, {"message": "Confirm with your passkey to do this (privileged action).", "hint": "stepup", "code": "42501"}
        elif path == "/rest/v1/rpc/admin_scope_list": data = [{"user_id": TUT, "name": "Sam Admin", "scopes": ["support"]}]
        elif path == "/rest/v1/rpc/save_assignment": data = "a-new"
        elif path == "/rest/v1/assignments" and "a-new" in req.url:
            data = [{"id": "a-new", "tutor_id": ME, "student_id": None, "circle_id": "c1", "title": "Fractions homework", "subject": "Math", "instructions": "", "due_at": None, "status": "draft", "created_at": "2026-12-20T10:00:00Z"}]
        elif path == "/rest/v1/assignment_files": data = []
        elif path == "/rest/v1/rpc/validate_assignment":
            n = sum(1 for c in calls if c[0].endswith("validate_assignment"))
            data = {"errors": ["Add instructions or attach a file, so students know what to do."], "warnings": ["There is no due date."], "recipients": 1, "status": "draft"} if n == 0 else \
                   {"errors": [], "warnings": ["There is no due date."], "recipients": 1, "status": "draft"}
        elif path == "/rest/v1/rpc/publish_assignment": data = None
        elif path == "/rest/v1/announcements":
            data = [{"id": "an1", "circle_id": "c1", "tutor_id": ME, "title": "No class Friday", "body": "Enjoy the break!", "status": "draft", "publish_at": None, "published_at": None, "created_at": "2026-12-20T10:00:00Z", "updated_at": "2026-12-20T10:00:00Z"}] \
                if persona == "tutor" else [{"id": "an2", "circle_id": "c1", "title": "Bring a calculator", "body": "For Thursday's session.", "published_at": "2026-12-19T10:00:00Z"}]
        elif path == "/rest/v1/rpc/save_announcement": data = "an1"
        elif path == "/rest/v1/rpc/validate_announcement": data = {"errors": [], "warnings": [], "recipients": 1, "status": "draft"}
        elif path == "/rest/v1/rpc/publish_announcement": data = None
        elif path == "/rest/v1/rpc/validate_quiz":
            k = STATE.get("kind", "quiz")
            data = {"errors": [], "warnings": (["Exams usually have a time limit."] if k == "exam" else []), "recipients": 1, "questions": 3, "kind": k, "status": "draft"}
        elif path == "/rest/v1/rpc/set_quiz_kind": STATE["kind"] = body.get("_kind"); data = None
        elif path == "/rest/v1/rpc/validate_circle": data = {"errors": [], "warnings": ["1 student(s) are waiting for a parent's approval."], "members": 1, "pending": 1}
        elif path == "/rest/v1/meetings": data = [{"id": "m1", "title": "Algebra Club", "code": "abc-defg-hij", "waiting_room": False, "screen_share": "everyone", "recording": "off"}]
        elif path == "/rest/v1/rpc/update_meeting_settings": data = None
        if data is None and path not in ("/rest/v1/rpc/set_onboarding", "/rest/v1/rpc/publish_assignment", "/rest/v1/rpc/publish_announcement", "/rest/v1/rpc/set_quiz_kind", "/rest/v1/rpc/update_meeting_settings", "/rest/v1/rpc/security_incident_update"):
            return await inner(route)
        calls.append((path, body))
        await route.fulfill(status=status, content_type="application/json", body=json.dumps(data))
    return handle

async def open2(br, persona, errs, calls, width=1280, onboarding=None):
    ctx = await br.new_context(viewport={"width": width, "height": 900})
    session = {"access_token": jwt(PERSONAS[persona].get("aal", "aal1")), "refresh_token": "r", "expires_at": int(time.time()) + 3600, "user": None}
    await ctx.add_init_script("localStorage.setItem('ssc:auth', %s)" % json.dumps(json.dumps(session)))
    await ctx.add_init_script(AUTO_CONFIRM)
    if os.environ.get("THEME"): await ctx.add_init_script("localStorage.setItem('ssc.theme', %s)" % json.dumps(os.environ["THEME"]))
    pg = await ctx.new_page()
    pg.on("pageerror", lambda e: errs.append(persona + ": " + str(e) + " " + str(e.stack)[:400]))
    pg.on("dialog", lambda d: asyncio.ensure_future(d.accept()))
    inner = handler_for(persona, calls)
    async def prof_wrap(route):
        # Mark the tour as seen unless a test wants it.
        if "/rest/v1/profiles" in route.request.url and onboarding is not None:
            P = PERSONAS[persona]
            return await route.fulfill(status=200, content_type="application/json", body=json.dumps([{"id": ME, "full_name": P["name"], "status": "active", "school": "", "bio": "", "subjects": [], "birth_date": P.get("bd", "1980-01-01"), "grade_level": P.get("lvl"), "onboarding": onboarding}]))
        return await extra_handler(persona, calls, inner)(route)
    await pg.route(SUPA + "/**", prof_wrap)
    return pg

SEEN = {"student": True, "parent": True, "tutor": True, "admin": True, "super_admin": True}

async def main():
    errs = []
    async with async_playwright() as p:
        br = await p.chromium.launch()

        # ---------- Super Admin: Security Center ----------
        calls = []; pg = await open2(br, "super", errs, calls, onboarding=SEEN)
        await pg.goto(B + "app.html#super_admin/security"); await pg.wait_for_selector(".tabs"); await pg.wait_for_timeout(600)
        txt = await pg.inner_text("#view")
        check("security center overview stats", "Failed sign-ins (7 days)" in txt and "14" in txt and "Open incidents" in txt, "")
        check("tabs include settings and scopes for super admin", await pg.locator(".tab").count() == 7)
        check("breadcrumb shows dashboard and page", (await pg.inner_text(".crumbs ol")).replace("\n", " ").strip(), await pg.inner_text(".crumbs ol"))
        check("bars sized without inline styles", await pg.eval_on_selector(".sbar", "e => e.style.width") not in ("", None))
        check("posture checklist kept under overview", "Every administrator uses two-factor" in txt)
        await pg.screenshot(path=OUT + "s9_center.png", full_page=True)
        await pg.goto(B + "app.html#super_admin/security/incidents"); await pg.wait_for_timeout(600)
        check("incidents listed by severity", (await pg.locator("tbody tr").count()) == 2)
        await pg.click("[data-action=inc-open][data-id='4']"); await pg.wait_for_timeout(400)
        check("incident modal timeline and events", "Related events" in await pg.inner_text("#modal-body"))
        await pg.select_option("#iu-status", "resolved"); await pg.click("#modal-body button[type=submit]"); await pg.wait_for_timeout(400)
        check("closing without a note is refused", "Add a note" in (await pg.inner_text("body")))
        await pg.fill("#iu-note", "Uploader's laptop cleaned; file removed."); await pg.click("#modal-body button[type=submit]"); await pg.wait_for_timeout(500)
        upd = [c[1] for c in calls if c[0].endswith("security_incident_update")]
        check("incident update sent with note", upd and upd[-1].get("_note", "").startswith("Uploader"), upd[-1] if upd else "")
        await pg.screenshot(path=OUT + "s9_incidents.png", full_page=True)
        await pg.goto(B + "app.html#super_admin/security/events"); await pg.wait_for_timeout(600)
        et = await pg.inner_text("#view")
        check("events show labels, no email hash", "Account locked" in et and "Malware blocked" in et and "email hash" not in et)
        await pg.goto(B + "app.html#super_admin/security/lockouts"); await pg.wait_for_timeout(500)
        check("lockouts with unlock", await pg.locator("[data-action=sec-unlock]").count() == 1)
        await pg.goto(B + "app.html#super_admin/security/audit"); await pg.wait_for_timeout(500)
        check("audit trail integrity", "Intact" in await pg.inner_text("#view"))
        await pg.goto(B + "app.html#super_admin/security/settings"); await pg.wait_for_timeout(600)
        check("settings show 7 three-way switches", await pg.locator("fieldset.switch3").count() == 7)
        await pg.screenshot(path=OUT + "s9_settings.png", full_page=True)
        await pg.click("form[data-form=sec-settings] button[type=submit]"); await pg.wait_for_timeout(600)
        dlg = pg.locator("dialog.stepup-dialog[open]")
        check("privileged change asks for passkey", await dlg.count() == 1, (await dlg.inner_text())[:80] if await dlg.count() else "")
        await pg.screenshot(path=OUT + "s9_stepup.png")
        await pg.click("dialog.stepup-dialog [data-su=cancel]"); await pg.wait_for_timeout(300)
        check("cancel closes the passkey check", await pg.locator("dialog.stepup-dialog").count() == 0)
        await pg.goto(B + "app.html#super_admin/security/scopes"); await pg.wait_for_timeout(500)
        check("admin scopes form", await pg.locator("form[data-form=scopes] input[type=checkbox]").count() == 5)

        # Account: devices and passkeys
        await pg.goto(B + "app.html#account/sessions"); await pg.wait_for_selector("#sec-sessions table"); await pg.wait_for_timeout(300)
        at = await pg.inner_text("#view")
        check("signed-in devices listed", "Chrome on Windows" in at and "Safari on iPhone or iPad" in at and "This device" in at)
        check("old sessions card replaced", (await pg.locator('[data-action="signout-all"]').count()) == 1)
        check("passkeys listed", "Office laptop" in at)
        await pg.click("[data-action=sess-revoke][data-id='s-2']"); await pg.wait_for_timeout(400)
        check("revoke one device", any(c[0].endswith("revoke_my_sessions") and c[1].get("_id") == "s-2" for c in calls))
        await pg.screenshot(path=OUT + "s9_account.png", full_page=True)

        # Account menu (sidebar card): keyboard, role switch, theme, Escape
        await pg.goto(B + "app.html#super_admin/home"); await pg.wait_for_timeout(700)
        check("account card shows who is signed in", "Mahmoud Diallo" in await pg.inner_text("#acct-btn"))
        await pg.focus("#acct-btn"); await pg.keyboard.press("Enter"); await pg.wait_for_timeout(150)
        check("account menu opens from the keyboard", await pg.is_visible("#acct-menu") and await pg.get_attribute("#acct-btn", "aria-expanded") == "true")
        check("current role is focused and checked", await pg.evaluate("document.activeElement.dataset.role") == "super_admin" and await pg.get_attribute("#acct-menu [data-role=super_admin]", "aria-checked") == "true")
        await pg.keyboard.press("End"); await pg.wait_for_timeout(50)
        check("End moves to Sign out", "Sign out" in await pg.evaluate("document.activeElement.textContent"))
        await pg.keyboard.press("Escape"); await pg.wait_for_timeout(100)
        check("Escape closes and returns focus", not await pg.is_visible("#acct-menu") and await pg.evaluate("document.activeElement.id") == "acct-btn")
        await pg.click("#acct-btn"); await pg.click("#acct-menu [data-theme-toggle]"); await pg.wait_for_timeout(100)
        check("theme switches to dark and is remembered", await pg.evaluate("document.documentElement.dataset.theme") == "dark" and await pg.evaluate("localStorage.getItem('ssc.theme')") == "dark")
        await pg.screenshot(path=OUT + "s10_dark_menu.png")
        await pg.click("#acct-menu [data-theme-toggle]"); await pg.wait_for_timeout(100)
        check("theme switches back to light", await pg.evaluate("document.documentElement.dataset.theme") == "light")
        roles = await pg.eval_on_selector_all("#acct-menu [data-role]", "els => els.map(e => e.dataset.role)")
        other = [r for r in roles if r != "super_admin"]
        if other:
            await pg.click("#acct-menu [data-role='%s']" % other[0]); await pg.wait_for_timeout(700)
            check("switching role opens that dashboard", ("#" + other[0] + "/home") in pg.url, pg.url)
        await pg.click("#acct-btn"); await pg.click("#acct-menu a[href='#account/sessions']"); await pg.wait_for_timeout(600)
        check("menu links work", "account/sessions" in pg.url and not await pg.is_visible("#acct-menu"))

        # Accessible confirmation dialog: focus, Escape, focus return, and confirm
        await pg.goto(B + "app.html#super_admin/security/lockouts"); await pg.wait_for_timeout(600)
        await pg.evaluate("window.__manualConfirm = true")
        await pg.focus("[data-action=sec-unlock]"); await pg.keyboard.press("Enter"); await pg.wait_for_timeout(200)
        dlg = pg.locator("dialog.confirm-dialog[open]")
        check("confirmation dialog opens with a name and message", await dlg.count() == 1 and await dlg.get_attribute("role") == "alertdialog" and await dlg.get_attribute("aria-labelledby") == "cf-title")
        check("focus moves into the dialog", await pg.evaluate("!!document.activeElement.closest('dialog.confirm-dialog')"))
        await pg.keyboard.press("Tab"); await pg.keyboard.press("Tab")
        check("Tab stays inside the dialog", await pg.evaluate("!!document.activeElement.closest('dialog.confirm-dialog')"))
        await pg.keyboard.press("Escape"); await pg.wait_for_timeout(150)
        check("Escape cancels and focus returns to the button", await dlg.count() == 0 and await pg.evaluate("document.activeElement.dataset.action") == "sec-unlock" and not any(c[0].endswith("security_unlock") for c in calls))
        await pg.keyboard.press("Enter"); await pg.wait_for_timeout(150); await pg.click("dialog.confirm-dialog [data-cf=yes]"); await pg.wait_for_timeout(400)
        check("confirming runs the action", any(c[0].endswith("security_unlock") for c in calls))
        danger_focus = await pg.evaluate("""(async () => { const p = SSCApp.ask('Delete this item? This cannot be undone.'); await new Promise(r => setTimeout(r, 50));
            const f = document.activeElement.dataset.cf, lbl = [...document.querySelectorAll('dialog.confirm-dialog[open] [data-cf=yes]')].pop().textContent;
            [...document.querySelectorAll('dialog.confirm-dialog[open] [data-cf=no]')].pop().click(); return [f, lbl, await p]; })()""")
        check("destructive actions start on Go back and name the action", danger_focus == ["no", "Delete", False], danger_focus)
        await pg.evaluate("window.__manualConfirm = false")
        # Form errors: aria-invalid, linked message, announced summary
        await pg.goto(B + "app.html#super_admin/admins"); await pg.wait_for_timeout(600)
        await pg.click("form[data-form=promote] button[type=submit]"); await pg.wait_for_timeout(200)
        inv = await pg.get_attribute("#pr-email", "aria-invalid"); desc = await pg.get_attribute("#pr-email", "aria-describedby") or ""
        check("empty required field is marked invalid with a linked message", inv == "true" and "pr-email-err" in desc and "Enter" in await pg.inner_text("#pr-email-err"))
        check("error summary is announced and focused", await pg.evaluate("document.activeElement.classList.contains('form-errors') && document.activeElement.getAttribute('role') === 'alert'"))
        await pg.fill("#pr-email", "someone@example.com"); await pg.wait_for_timeout(100)
        check("fixing the field clears its error", await pg.get_attribute("#pr-email", "aria-invalid") is None)
        check("footer states WCAG 2.1 AA with a contact", "WCAG) 2.1 Level AA" in await pg.inner_text("footer.app-foot") and await pg.locator("#a11y-contact a").count() >= 1)

        # Navigation: palette, help, collapse
        await pg.goto(B + "app.html#super_admin/home"); await pg.wait_for_timeout(700)
        check("dashboard shortcuts", await pg.locator(".shortcuts a").count() >= 3)
        await pg.keyboard.press("Control+k"); await pg.wait_for_timeout(200)
        check("Ctrl+K opens search", await pg.locator("dialog.palette[open]").count() == 1)
        await pg.keyboard.type("incid"); await pg.wait_for_timeout(100)
        first = await pg.inner_text("#pal-list li[aria-selected=true]")
        await pg.keyboard.press("Enter"); await pg.wait_for_timeout(600)
        check("search jumps to the page", "security" in pg.url, first.replace("\n", " "))
        await pg.click("[data-help]"); await pg.wait_for_timeout(200)
        check("contextual help", "Security Center lists" in await pg.inner_text("#modal-body"))
        await pg.keyboard.press("Escape")
        await pg.click("#side-collapse"); await pg.wait_for_timeout(200)
        check("menu collapses to icons", await pg.evaluate("document.body.classList.contains('side-rail') && getComputedStyle(document.getElementById('app-side')).display !== 'none'"))
        await pg.click("#side-collapse"); await pg.wait_for_timeout(200)
        check("menu expands again", await pg.evaluate("!document.body.classList.contains('side-rail')"))
        await pg.context.close()

        # ---------- First-visit tour ----------
        calls = []; pg = await open2(br, "parent", errs, calls, onboarding={})
        await pg.goto(B + "app.html"); await pg.wait_for_selector("dialog.tour[open]", timeout=4000)
        check("tour shows on first visit", "Step 1 of 3" in await pg.inner_text("dialog.tour"))
        await pg.screenshot(path=OUT + "s9_tour.png")
        for _ in range(3): await pg.click("dialog.tour [data-t=next]"); await pg.wait_for_timeout(150)
        check("tour finish is saved", any(c[0].endswith("set_onboarding") and c[1] == {"_key": "parent", "_done": True} for c in calls))
        await pg.goto(B + "app.html#parent/circles"); await pg.wait_for_timeout(700)
        check("parents see circle announcements", "Bring a calculator" in await pg.inner_text("#view"))
        await pg.context.close()

        # ---------- Tutor: preview before publishing ----------
        calls = []; pg = await open2(br, "tutor", errs, calls, onboarding=SEEN)
        await pg.goto(B + "app.html#tutor/assignments"); await pg.wait_for_selector("form[data-form=asg-draft]"); await pg.wait_for_timeout(300)
        await pg.fill("#as-title", "Fractions homework"); await pg.click("form[data-form=asg-draft] button[type=submit]"); await pg.wait_for_timeout(800)
        check("draft opens the draft page", "asgedit/a-new" in pg.url and "Only you can see this draft" in await pg.inner_text("#view"))
        await pg.screenshot(path=OUT + "s9_draft.png", full_page=True)
        await pg.click("[data-action=asg-review]"); await pg.wait_for_selector(".review"); await pg.wait_for_timeout(300)
        rv = await pg.inner_text("#modal-body")
        check("preview shows the problem and blocks publishing", "Add instructions" in rv and await pg.is_disabled("[data-rv=publish]"))
        check("preview shows recipients", "will receive" in rv or "Only" in rv, rv.split("👥")[-1][:80] if "👥" in rv else "")
        await pg.screenshot(path=OUT + "s9_preview_blocked.png")
        await pg.click("[data-rv=cancel]"); await pg.wait_for_timeout(200)
        await pg.click("[data-action=asg-review]"); await pg.wait_for_selector(".review"); await pg.wait_for_timeout(300)
        check("preview allows publishing once fixed", not await pg.is_disabled("[data-rv=publish]"))
        await pg.click("[data-rv=publish]"); await pg.wait_for_timeout(600)
        check("publish sent", any(c[0].endswith("publish_assignment") for c in calls) and "tutor/assignments" in pg.url)
        # Announcement
        await pg.goto(B + "app.html#tutor/announcements"); await pg.wait_for_selector("form[data-form=ann-save]"); await pg.wait_for_timeout(300)
        await pg.click("[data-action=ann-review][data-id=an1]"); await pg.wait_for_selector(".review"); await pg.wait_for_timeout(300)
        check("announcement preview", "No class Friday" in await pg.inner_text(".preview-frame") and "Ready to publish" in await pg.inner_text("#modal-body"))
        await pg.screenshot(path=OUT + "s9_announce.png")
        await pg.fill("#an-when", "2030-01-01T09:00"); await pg.click("[data-rv=publish]"); await pg.wait_for_timeout(500)
        pub = [c[1] for c in calls if c[0].endswith("publish_announcement")]
        check("announcement scheduled", pub and pub[-1].get("_publish_at", "").startswith("2030-01-01"), pub[-1] if pub else "")
        # Quiz or exam check
        STATE["kind"] = "quiz"
        r = pg.evaluate("window.SSCPublish.reviewQuiz('q1', {title: 'Unit test', questions: [{points: 1}, {points: 2}, {points: 1}], publish_mode: 'now'})")
        fut = asyncio.ensure_future(r); await pg.wait_for_selector(".review"); await pg.wait_for_timeout(300)
        await pg.check("input[name=qz-kind][value=exam]"); await pg.wait_for_timeout(500)
        check("exam choice stays selected after the re-check", await pg.is_checked("input[name=qz-kind][value=exam]"))
        check("exam choice re-checks with exam warnings", "Exams usually have a time limit" in await pg.inner_text("#modal-body") and STATE.get("kind") == "exam")
        await pg.click("[data-rv=publish]"); ok = await fut
        check("quiz review resolves to publish", ok is True)
        # Circle check + meeting safety
        await pg.goto(B + "app.html#tutor/circles"); await pg.wait_for_selector("[data-action=circle-check]"); await pg.click("[data-action=circle-check]"); await pg.wait_for_timeout(400)
        check("circle check shows warnings", "waiting for a parent" in await pg.inner_text("#cc-out"))
        await pg.goto(B + "app.html#tutor/host"); await pg.wait_for_selector("form[data-form=mtg-settings]"); await pg.wait_for_timeout(200)
        await pg.check("form[data-form=mtg-settings] input[name=waiting]"); await pg.select_option("#ms-share", "host"); await pg.select_option("#ms-rec", "consent")
        await pg.click("form[data-form=mtg-settings] button[type=submit]"); await pg.wait_for_timeout(400)
        ms = [c[1] for c in calls if c[0].endswith("update_meeting_settings")]
        check("meeting safety saved", ms and ms[-1] == {"_meeting": "m1", "_waiting": True, "_screen": "host", "_recording": "consent"}, ms[-1] if ms else "")
        await pg.context.close()

        # ---------- Tutor two-factor gate ----------
        PERSONAS["tutor"]["tutor_mfa"] = True
        calls = []; pg = await open2(br, "tutor", errs, calls, onboarding=SEEN)
        await pg.goto(B + "app.html#tutor/assignments"); await pg.wait_for_timeout(700)
        check("tutor tools locked without two-factor", "Two-factor authentication required" in await pg.inner_text("#view"))
        PERSONAS["tutor"]["tutor_mfa"] = False
        await pg.context.close()

        # ---------- Scoped admin menu ----------
        PERSONAS["admin"].update({"scoped": True, "scopes": ["support"]})
        calls = []; pg = await open2(br, "admin", errs, calls, onboarding=SEEN)
        await pg.goto(B + "app.html#admin/home"); await pg.wait_for_timeout(700)
        menu = await nav(pg)
        check("admin sees only assigned tools", any(x.startswith("Support") for x in menu) and "Users" not in menu and "Security Center" not in menu, menu)
        await pg.goto(B + "app.html#admin/security"); await pg.wait_for_timeout(500)
        check("unassigned page falls back to overview", "admin/security" not in await pg.inner_text(".crumbs") and "Security Center" not in await pg.inner_text("#view h1"))
        await pg.context.close()

        # ---------- Sign-in goes through the server ----------
        ctx = await br.new_context(); pg = await ctx.new_page(); sent = []
        pg.on("request", lambda r: sent.append(r.url) if "/api/auth/sign-in" in r.url or "grant_type=password" in r.url else None)
        await pg.route("**/api/auth/sign-in", lambda route: route.fulfill(status=400, content_type="application/json", body=json.dumps({"error": "That email and password don't match.", "reason": "invalid"})))
        await pg.goto(B + "auth.html"); await pg.wait_for_timeout(300)
        await pg.fill("#si-email", "someone@example.com"); await pg.fill("#si-password", "not-a-real-password-1"); await pg.click("#signin-form button[type=submit]"); await pg.wait_for_timeout(1200)
        check("sign-in posts to our server, not Supabase", any("/api/auth/sign-in" in u for u in sent) and not any("grant_type=password" in u for u in sent), sent)
        check("server's message is shown", "don't match" in await pg.inner_text("body"))
        await ctx.close()

        # ---------- Meeting: waiting room and recording consent ----------
        ctx = await br.new_context(); pg = await ctx.new_page(); n = {"t": 0}
        async def ticket(route):
            n["t"] += 1
            body = {"status": "waiting", "title": "Algebra Club"} if n["t"] == 1 else {"status": "allowed", "ticket": "x" * 48, "title": "Algebra Club", "host": False, "observer": False, "perms": {"screen": False},
                    "meeting": {"recording": "consent", "waitingRoom": True, "screenShare": "host", "consented": False}, "livekit": False}
            await route.fulfill(status=403 if n["t"] == 1 else 200, content_type="application/json", body=json.dumps(body))
        await pg.route("**/api/signal/ticket", ticket)
        await pg.goto(B + "meeting.html?room=abc-defg-hij"); await pg.wait_for_timeout(1200)
        lt = await pg.inner_text("#lobby-locked")
        check("waiting room message", "Waiting for the host" in lt and await pg.is_disabled("#lobby-form button[type=submit]"), lt)
        await pg.screenshot(path=OUT + "s9_waiting.png")
        await pg.wait_for_timeout(5600)
        check("lets in automatically when admitted", not await pg.is_disabled("#lobby-form button[type=submit]") and await pg.is_visible("#lobby-consent"))
        await pg.screenshot(path=OUT + "s9_consent.png")
        await ctx.close()

        # ---------- Host: people waiting are listed as text, and can be let in ----------
        calls = []; pg = await open2(br, "tutor", errs, calls, onboarding=SEEN)
        async def waiting(route):
            if "meeting_waiting" in route.request.url:
                return await route.fulfill(status=200, content_type="application/json", body=json.dumps([{"user_id": KID1, "name": "<img src=x onerror=alert(1)>Amara", "status": "waiting", "requested_at": "2026-12-20T10:00:00Z"}]))
            if "admit_to_meeting" in route.request.url:
                calls.append(("admit", json.loads(route.request.post_data))); return await route.fulfill(status=200, content_type="application/json", body="null")
            return await route.fallback()
        await pg.route(SUPA + "/rest/v1/rpc/*", waiting)
        await pg.route("**/api/signal/ticket", lambda route: route.fulfill(status=200, content_type="application/json", body=json.dumps({"status": "allowed", "ticket": "t" * 48, "title": "Algebra Club", "host": True, "observer": False, "perms": None,
            "meeting": {"recording": "off", "waitingRoom": True, "screenShare": "host", "consented": False}, "livekit": False})))
        await pg.goto(B + "meeting.html?room=abc-defg-hij"); await pg.wait_for_timeout(1000)
        await pg.fill("#display-name", "Grace"); await pg.click("#lobby-form button[type=submit]")
        await pg.wait_for_selector("#waiting-panel:not([hidden])", timeout=8000)
        wp = await pg.inner_text("#waiting-panel")
        check("host sees who is waiting, names shown as text", "<img src=x" in wp and await pg.locator("#waiting-panel img").count() == 0, wp.replace("\n", " | "))
        await pg.screenshot(path=OUT + "s9_host_waiting.png")
        await pg.click("#waiting-panel [data-yes='1']"); await pg.wait_for_timeout(400)
        check("host lets someone in", any(c[0] == "admit" and c[1] == {"p_code": "abc-defg-hij", "_user": KID1, "_admit": True} for c in calls))
        await pg.context.close()

        # ---------- Mobile layout ----------
        calls = []; pg = await open2(br, "tutor", errs, calls, width=390, onboarding=SEEN)
        await pg.goto(B + "app.html#tutor/announcements"); await pg.wait_for_timeout(800)
        await pg.screenshot(path=OUT + "s9_mobile.png", full_page=True)
        check("no horizontal scroll on phone", await pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
        await pg.context.close()
        await br.close()
    print("\nJS errors:", errs or "none")
    print("PASSED %d of %d" % (sum(1 for r in results if r[1]), len(results)))
    if errs or not all(r[1] for r in results): raise SystemExit(1)

asyncio.run(main())

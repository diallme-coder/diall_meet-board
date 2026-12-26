"""Browser checks for the AI Tutor in the student dashboard (ask, follow-up, new question, language, Study Circle,
level from the profile for under-18s, help modes, errors, remaining questions, privacy notes, phone layout, axe)
and the staff "AI Tutor & costs" page (status, configuration messages, connection test, costs).
The server's /api/ai/* answers are faked here; the real endpoint is tested in tests/server/ai.test.js."""
import asyncio, json, os
HERE = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(HERE, "test_studio.py")).read()
exec(src[:src.index("\nasync def main")])  # B, PERSONAS, open2, axe, check, results, SEEN

SENT = []
ADMIN = {"mode": "ready"}

async def routes(pg, ai=True, fail=None):
    async def cfg(route):
        r = await route.fetch(); body = await r.json(); body["ai"] = ai
        await route.fulfill(status=200, content_type="application/json", body=json.dumps(body))
    await pg.route("**/api/config", cfg)
    async def tutor(route):
        body = json.loads(route.request.post_data or "{}"); SENT.append(body)
        if fail:
            return await route.fulfill(status=fail[0], content_type="application/json", body=json.dumps({"error": fail[1], "reason": "unavailable"}))
        n = len(SENT)
        out = {"steps": ["Step %d.1: subtract 5 from both sides." % n, "Step %d.2: divide by 3." % n], "hint": "What is 15 ÷ 3?", "followUp": "Try 2x + 1 = 9.", "remaining": 15 - n, "level": "Middle school"}
        await route.fulfill(status=200, content_type="application/json", body=json.dumps(out))
    await pg.route("**/api/ai/tutor", tutor)
    async def admin(route):
        st = ADMIN["mode"]
        server = {"configured": st != "not_configured", "sdk": True, "sdk_version": "1.25.0", "status": st, "model": "claude-haiku-5-5", "checked_at": "2026-12-25T23:00:00Z",
                  "message": None if st == "ready" else ("ANTHROPIC_API_KEY is not set on this server, so AI features are off. Add it in Render → Environment." if st == "not_configured" else "Anthropic rejected ANTHROPIC_API_KEY. Check it was copied whole."),
                  "last_error": None if st == "ready" else st, "last_error_at": "2026-12-25T23:01:00Z", "budget_usd": 5, "spent_today_usd": 0.0123,
                  "pricing": {"input_per_mtok": 0.1, "output_per_mtok": 0.5, "source": "table"},
                  "today": [{"feature": "tutor", "requests": 40, "errors": 1, "input_tokens": 48000, "output_tokens": 12000, "cost_usd": 0.0108}]}
        usage = {"days": 30, "totals": {"requests": 900, "errors": 4, "input_tokens": 1000000, "output_tokens": 250000, "cost_usd": 0.225},
                 "by_feature": [{"feature": "tutor", "requests": 800, "errors": 3, "input_tokens": 900000, "output_tokens": 220000, "cost_usd": 0.2}], "students_today": 12, "questions_today": 40}
        if route.request.method == "POST": SENT.append({"check": True}); ADMIN["mode"] = "ready"; server["status"] = "ready"; server["message"] = None
        await route.fulfill(status=200, content_type="application/json", body=json.dumps({"server": server, "usage": usage}))
    await pg.route("**/api/ai/admin", admin)
    await pg.route("**/api/ai/admin/check", admin)

async def open_s(br, persona, errs, width=1280, **kw):
    pg = await open2(br, persona, errs, [], width=width, onboarding=SEEN)
    await pg.add_init_script("document.addEventListener('securitypolicyviolation', function (e) { (window.__csp = window.__csp || []).push(e.violatedDirective + ' ' + e.blockedURI); });")
    await routes(pg, **kw)
    return pg

async def main():
    errs, ax = [], []
    async with async_playwright() as p:
        br = await p.chromium.launch()

        # ---------- an adult student ----------
        pg = await open_s(br, "adult", errs)
        await pg.goto(B + "app.html#student/ai"); await pg.wait_for_selector("#at-form"); await pg.wait_for_timeout(300)
        check("the AI tutor is built into the dashboard (no separate page)", await pg.locator("#at-form textarea").count() == 1 and await pg.locator("a[href='homework.html']").count() == 0)
        check("remaining questions are shown", "15 of 20 questions left today" in await pg.inner_text("#view"), (await pg.inner_text("#view"))[:500])
        check("adults choose their level", await pg.locator("select#at-level").count() == 1 and await pg.input_value("#at-level") == "College")
        langs = await pg.eval_on_selector_all("#at-lang option", "e => e.map(o => o.value)")
        check("answer language: auto plus 13 languages", langs[0] == "" and "fr" in langs and "ar" in langs and "wo" in langs and len(langs) == 14)
        check("help modes are a labelled radio group", await pg.locator(".at-modes legend").count() == 1 and await pg.locator(".at-modes input[type=radio]").count() == 3)
        check("privacy notes explain what is removed and not saved", "removed before your question is sent" in await pg.inner_text("#view") and "aren't saved" in await pg.inner_text("#view"))
        await axe(pg, "student AI tutor", ax)
        await pg.click("#at-send"); await pg.wait_for_timeout(200)
        check("an empty question is caught in the page", "at least 5 characters" in await pg.inner_text("#at-err") and not SENT)
        await pg.select_option("#at-subject", "Math"); await pg.select_option("#at-lang", "fr"); await pg.check(".at-modes input[value=check]")
        await pg.fill("#at-q", "Solve 3x + 5 = 20. I got x = 4.")
        await pg.click("#at-send"); await pg.wait_for_selector(".at-turn"); await pg.wait_for_timeout(300)
        check("the question is sent with subject, level, mode and language", SENT[-1] == {"subject": "Math", "level": "College", "mode": "check", "question": "Solve 3x + 5 = 20. I got x = 4.", "lang": "fr"}, SENT[-1])
        turn = await pg.inner_text(".at-turn")
        check("the answer shows steps, a hint and a check question", "Step 1.1" in turn and "Step 1.2" in turn and "Try next" in turn and "Check yourself" in turn)
        check("remaining questions update", "14 of 20" in await pg.inner_text("#view"))
        check("focus moves to the new answer", await pg.evaluate("document.activeElement.classList.contains('at-q')"), await pg.evaluate("document.activeElement.outerHTML.slice(0,120)"))
        check("choices are kept for the follow-up", await pg.input_value("#at-lang") == "fr" and await pg.input_value("#at-subject") == "Math")
        check("the box now asks for a follow-up", "Your follow-up" in await pg.inner_text("label[for=at-q]"))
        await pg.fill("#at-q", "Why do we subtract first?"); await pg.click("#at-send"); await pg.wait_for_timeout(500)
        check("a follow-up sends the earlier turn as history", SENT[-1].get("history") == [{"q": "Solve 3x + 5 = 20. I got x = 4.", "a": "Step 1.1: subtract 5 from both sides.\nStep 1.2: divide by 3."}], SENT[-1].get("history"))
        check("the conversation shows both turns", await pg.locator(".at-turn").count() == 2)
        await pg.click("[data-action=at-new]"); await pg.wait_for_timeout(300)
        check("New question clears the conversation", await pg.locator(".at-turn").count() == 0 and "Your question" in await pg.inner_text("label[for=at-q]"))
        await pg.fill("#at-q", "<img src=x onerror=alert(1)> what is 2+2?"); await pg.click("#at-send"); await pg.wait_for_timeout(400)
        check("questions are shown as text, never as HTML", await pg.locator(".at-turn img").count() == 0 and "<img" in await pg.inner_text(".at-q"))
        check("no Content Security Policy violations", not await pg.evaluate("window.__csp || []"), await pg.evaluate("window.__csp || []"))
        await pg.screenshot(path=os.environ.get("QA_OUT", "/tmp/") + "ai_tutor_student.png", full_page=False)
        await pg.context.close()

        # ---------- a teenager: level from the profile, Study Circle context ----------
        SENT.clear()
        pg = await open_s(br, "student", errs)
        await pg.goto(B + "app.html#student/ai"); await pg.wait_for_selector("#at-form"); await pg.wait_for_timeout(300)
        check("under-18s see their level from their profile (no level picker)", await pg.locator("select#at-level").count() == 0 and "from your profile" in await pg.inner_text(".at-level"))
        opts = await pg.eval_on_selector_all("#at-circle option", "e => e.map(o => o.textContent)")
        check("their active Study Circles can be used as context", opts == ["None", "Algebra Club · Math"], opts)
        check("the parental-control note is shown", "Your parent can turn the AI tutor on or off" in await pg.inner_text("#view"))
        await pg.select_option("#at-circle", "c1"); await pg.fill("#at-q", "How do I factor x^2 + 5x + 6?"); await pg.click("#at-send"); await pg.wait_for_timeout(400)
        check("the circle is sent so the server can check membership", SENT[-1].get("circle_id") == "c1" and SENT[-1].get("level") == "High school", SENT[-1])
        await pg.context.close()

        # ---------- a young child ----------
        pg = await open_s(br, "kid", errs)
        await pg.goto(B + "app.html#student/ai"); await pg.wait_for_selector("#at-form"); await pg.wait_for_timeout(300)
        check("young children see the friendlier Homework helper", "Homework helper" in await pg.inner_text("#view h1") and "Ask the helper" in await pg.inner_text("#at-send"))
        await axe(pg, "child homework helper", ax)
        await pg.context.close()

        # ---------- errors and setup states ----------
        pg = await open_s(br, "adult", errs, fail=(503, "The AI Tutor is very busy. Please try again in a minute."))
        await pg.goto(B + "app.html#student/ai"); await pg.wait_for_selector("#at-form"); await pg.wait_for_timeout(200)
        await pg.fill("#at-q", "What is photosynthesis?"); await pg.click("#at-send"); await pg.wait_for_timeout(400)
        err = await pg.inner_text("#at-err")
        check("server errors are shown in the page, and the question is kept", "very busy" in err and await pg.input_value("#at-q") == "What is photosynthesis?" and await pg.is_enabled("#at-send"))
        check("the error is announced", await pg.get_attribute("#at-err", "role") == "alert")
        await pg.context.close()
        pg = await open_s(br, "adult", errs, ai=False)
        await pg.goto(B + "app.html#student/ai"); await pg.wait_for_timeout(700)
        check("when the server has no AI key, students are told and offered the step solver", "isn't set up on this server yet" in await pg.inner_text("#view") and await pg.locator("#at-form").count() == 0)
        await pg.context.close()

        # ---------- phone ----------
        ph = await open_s(br, "adult", errs, width=390)
        await ph.goto(B + "app.html#student/ai"); await ph.wait_for_selector("#at-form"); await ph.wait_for_timeout(300)
        check("the AI tutor fits a phone", await ph.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
        await ph.context.close()

        # ---------- staff ----------
        SENT.clear(); ADMIN["mode"] = "not_configured"
        pg = await open_s(br, "super", errs)
        await pg.goto(B + "app.html#super_admin/ai"); await pg.wait_for_selector(".ai-status"); await pg.wait_for_timeout(300)
        v = await pg.inner_text("#view")
        check("Super Admin menu has AI Tutor & costs", "AI Tutor & costs" in await pg.inner_text("#side-nav"))
        check("a missing key is reported with what to do", "Not set up" in v and "ANTHROPIC_API_KEY is not set" in v and "Render → Environment" in v)
        check("the connection test is off until a key is set", await pg.is_disabled("[data-action=ai-check]"))
        await axe(pg, "staff AI page", ax)
        await pg.context.close()
        ADMIN["mode"] = "key_rejected"
        pg = await open_s(br, "admin", errs)
        await pg.goto(B + "app.html#admin/ai"); await pg.wait_for_selector(".ai-status"); await pg.wait_for_timeout(300)
        v = await pg.inner_text("#view")
        check("admins with reports access see it too", "AI Tutor & costs" in await pg.inner_text("#side-nav"))
        check("a rejected key is shown as a problem", "Key rejected" in v and "copied whole" in v)
        check("model, SDK, budget, pricing and costs are shown", all(x in v for x in ["claude-haiku-5-5", "@anthropic-ai/sdk 1.25.0", "$5.00", "$0.1 in / $0.5 out", "Homework tutor", "$0.0123", "$0.2250"]), [x for x in ["claude-haiku-5-5", "@anthropic-ai/sdk 1.25.0", "$5.00", "$0.1 in / $0.5 out", "Homework tutor", "$0.0123", "$0.2250"] if x not in v])
        check("the key itself never appears", "sk-ant" not in await pg.content())
        await pg.click("[data-action=ai-check]")
        for _ in range(50):  # up to 10 s on slow machines
            if await pg.locator(".ai-status:has-text('Connected')").count(): break
            await pg.wait_for_timeout(200)
        check("Test the connection asks the server to check again", {"check": True} in SENT and "Connected" in await pg.inner_text(".ai-status"), [SENT[-3:], await pg.inner_text(".ai-status")])
        await pg.context.close()
        pg = await open_s(br, "adult", errs)
        await pg.goto(B + "app.html#super_admin/ai"); await pg.wait_for_timeout(600)
        check("students can't open the staff AI page", await pg.locator(".ai-status").count() == 0)
        await pg.context.close()
        await br.close()
    fails = [n for n, ok in results if not ok]
    print("\n%d/%d passed" % (len(results) - len(fails), len(results)), "| axe violations:", len(ax), "| JS errors:", errs or "none")
    if fails or ax or errs: raise SystemExit(1)

asyncio.run(main())

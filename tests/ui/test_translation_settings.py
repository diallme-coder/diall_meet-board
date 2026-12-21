"""Live Translation settings in the dashboard: Super Admin platform settings and a parent's control of a child's speech."""
import asyncio, json, os
src = open(os.path.join(os.path.dirname(__file__), "test_roles.py")).read()
exec(src[:src.index("\nasync def main")])  # reuse the role personas and mocked Supabase

results = []
def check(name, ok, extra=""):
    results.append((name, bool(ok)))
    print(("PASS " if ok else "FAIL ") + name + (" | " + str(extra)[:300] if extra != "" else ""))

def extra_routes(calls, child_mode="on_device"):
    async def h(route):
        u = route.request.url
        if u.endswith("/rpc/translation_settings"):
            return await route.fulfill(status=200, content_type="application/json", body=json.dumps({"enabled": True, "languages": ["en", "fr", "es"], "daily_chars": 150000, "transcript_retention_days": 0}))
        if "/rpc/update_translation_settings" in u or "/rpc/set_child_translation" in u:
            calls.append((u.split("rpc/")[1], json.loads(route.request.post_data)))
            return await route.fulfill(status=200, content_type="application/json", body="null")
        if "/rest/v1/child_settings" in u and "speech_translation" in u:
            return await route.fulfill(status=200, content_type="application/json", body=json.dumps([{"speech_translation": child_mode}]))
        return await route.fallback()
    return h

async def main():
    errs = []
    async with async_playwright() as p:
        br = await p.chromium.launch()
        calls = []; pg = await open_as(br, "super", errs, calls)
        await pg.route(SUPA + "/**", extra_routes(calls))
        await pg.goto(B + "app.html#super_admin/settings"); await pg.wait_for_selector("form[data-form=translation-settings]", timeout=8000)
        card = await pg.inner_text("form[data-form=translation-settings]")
        check("Super Admin sees Live Translation settings", "Live translation in meetings" in card and "Keep saved transcripts" in card)
        check("current languages are ticked", await pg.is_checked("input[name=lang][value=fr]") and not await pg.is_checked("input[name=lang][value=ar]"))
        await pg.check("input[name=lang][value=ar]"); await pg.fill("#tr-daily", "80000"); await pg.fill("#tr-ret", "7")
        await pg.click("form[data-form=translation-settings] button[type=submit]"); await pg.wait_for_timeout(500)
        sent = [c[1] for c in calls if c[0] == "update_translation_settings"]
        check("saving sends the new settings", sent and sent[-1]["_s"] == {"enabled": True, "daily_chars": 80000, "transcript_retention_days": 7, "languages": ["en", "fr", "es", "ar"]}, sent)
        await pg.fill("#tr-ret", "200"); await pg.click("form[data-form=translation-settings] button[type=submit]"); await pg.wait_for_timeout(300)
        check("out-of-range retention is caught with an accessible error", await pg.get_attribute("#tr-ret", "aria-invalid") == "true")
        await pg.screenshot(path=OUT + "xl_settings.png", full_page=True)
        await pg.context.close()

        calls = []; pg = await open_as(br, "parent", errs, calls)
        await pg.route(SUPA + "/**", extra_routes(calls))
        await pg.goto(B + "app.html#parent/children"); await pg.wait_for_selector("input[name=speech_translation]", timeout=8000)
        check("parents see the speech translation choice, on-device selected by default", await pg.is_checked("input[name=speech_translation][value=on_device]"))
        await pg.check("input[name=speech_translation][value=off]")
        await pg.click("form[data-form=child-settings] button[type=submit]"); await pg.wait_for_timeout(600)
        sent = [c[1] for c in calls if c[0] == "set_child_translation"]
        check("saving sends the parent's choice for that child", sent and sent[-1] == {"_student": KID1, "_mode": "off"}, sent)
        await pg.screenshot(path=OUT + "xl_parent_settings.png", full_page=True)
        await pg.context.close()
        await br.close()
    print("\nJS errors:", errs or "none")
    print("PASSED %d of %d" % (sum(1 for r in results if r[1]), len(results)))
    if errs or not all(r[1] for r in results): raise SystemExit(1)

asyncio.run(main())

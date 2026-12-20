"""WCAG 2.2 AA scan (axe-core) of the new screens."""
import asyncio, json, os
src = open(os.path.join(os.path.dirname(__file__), "test_security_ui.py")).read()
exec(src[:src.index("\nasync def main")].replace('br.new_context(viewport={"width": width, "height": 900})', 'br.new_context(viewport={"width": width, "height": 900}, bypass_csp=True)'))
AXE = open(os.environ.get("AXE_PATH") or os.path.join(os.path.dirname(__file__), "node_modules/axe-core/axe.min.js")).read()
PAGES = [("super", "app.html#super_admin/security"), ("super", "app.html#super_admin/security/incidents"), ("super", "app.html#super_admin/security/settings"),
         ("super", "app.html#account/sessions"), ("tutor", "app.html#tutor/assignments"), ("tutor", "app.html#tutor/announcements"), ("tutor", "app.html#tutor/asgedit/a-new"), ("parent", "app.html#parent/home")]
async def scan(pg, label, total):
    await pg.add_script_tag(content=AXE)
    r = await pg.evaluate("axe.run(document, {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}}).then(r => r.violations.map(v => ({id: v.id, impact: v.impact, n: v.nodes.length, t: v.nodes.slice(0,2).map(x => x.target.join(' '))})))")
    total.extend((label, v) for v in r)
    print(label, "->", "clean" if not r else [(v["id"], v["impact"], v["n"], v["t"]) for v in r])
async def main():
    errs, total = [], []
    async with async_playwright() as p:
        br = await p.chromium.launch()
        for persona, path in PAGES:
            calls = []; pg = await open2(br, persona, errs, calls, onboarding=SEEN)
            await pg.goto(B + path); await pg.wait_for_timeout(1200)
            await scan(pg, path, total)
            if path.endswith("asgedit/a-new"):
                await pg.click("[data-action=asg-review]"); await pg.wait_for_selector(".review"); await pg.wait_for_timeout(300); await scan(pg, "preview dialog", total)
            if persona == "parent" and path.endswith("home"):
                await pg.keyboard.press("Control+k"); await pg.wait_for_timeout(200); await scan(pg, "search palette", total)
            await pg.context.close()
        ctx = await br.new_context(bypass_csp=True); pg = await ctx.new_page(); await pg.goto(B + "auth.html"); await pg.wait_for_timeout(500); await scan(pg, "auth.html", total); await ctx.close()
        await br.close()
    print("TOTAL violations:", len(total), "| JS errors:", errs or "none")
    if total or errs: raise SystemExit(1)
asyncio.run(main())

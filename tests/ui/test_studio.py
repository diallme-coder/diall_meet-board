"""Browser checks for the Teaching Studio: workspace, guided creation, editor (blocks, autosave, undo,
conflicts, versions), AI preparation, resource library, translations, Preview as Student, publishing,
presentations, whiteboards, student and parent lesson views, permissions, sanitising, mobile and axe.
The database is faked in memory; its own rules are tested separately (tests/db/teaching_studio_test.sql)."""
import asyncio, json, os, re, uuid, time
from urllib.parse import unquote
src = open(os.path.join(os.path.dirname(__file__), "test_security_ui.py")).read()
exec(src[:src.index("\nasync def main")])  # personas, open2, check, results
AXE = open(os.environ.get("AXE_PATH") or os.path.join(os.path.dirname(__file__), "node_modules/axe-core/axe.min.js")).read()

DB = {"studio_lessons": [], "studio_lesson_versions": [], "studio_resources": [], "studio_folders": [], "studio_publications": [], "studio_publication_resources": [],
      "studio_progress": [], "studio_presentations": [], "studio_boards": [], "quizzes": [], "assignments": []}
FLAGS = {"conflict": False, "errors": True}
CALLS = []
PUB = "66666666-6666-6666-6666-666666666666"
NOW = "2026-12-24T10:00:00Z"
PUB_CONTENT = {"sections": [{"id": "s1", "title": "Warm-up", "blocks": [
    {"id": "b1", "type": "text", "html": "<p>Solve <b>x</b> squared.</p><img src=x onerror=alert(1)>"},
    {"id": "b2", "type": "math", "tex": "x^2+5x+6=0"},
    {"id": "b3", "type": "question", "kind": "mcq", "prompt": "What are the roots?", "options": ["-2 and -3", "2 and 3"]},
    {"id": "f1", "type": "file", "resource_id": "r-pub", "title": "Worksheet"}]}]}

def seed_pub():
    DB["studio_publications"].append({"id": PUB, "lesson_id": "l-x", "tutor_id": ME, "circle_id": "c1", "status": "live", "audience": "all", "student_ids": [], "publish_at": "2026-12-20T10:00:00Z",
        "available_from": None, "available_until": None, "version": 1, "title": "Quadratics", "subject": "Math", "grade": "9", "language": "en", "objectives": ["Factor quadratics"], "summary": "Factor, then solve.",
        "content": PUB_CONTENT, "translations": {"fr": {"title": "Quadratiques", "summary": "Factoriser.", "objectives": ["Factoriser"], "content": {"sections": [{"id": "s1", "title": "Échauffement", "blocks": PUB_CONTENT["sections"][0]["blocks"]}]}}}})
    DB["studio_publication_resources"].append({"publication_id": PUB, "resource_id": "r-pub", "name": "worksheet.txt", "kind": "text", "path": TUT + "/studio/r/worksheet.txt", "url": None})
    DB["studio_progress"].append({"publication_id": PUB, "student_id": KID1, "opened_at": "2026-12-21T10:00:00Z", "completed_at": None, "answers": {"b3": {"choice": 0, "correct": True}}})

def match(rows, query):
    out = rows
    for part in query.split("&"):
        if "=" not in part: continue
        k, v = part.split("=", 1); v = unquote(v)
        if k in ("select", "order", "limit", "offset"): continue
        if v.startswith("eq."): out = [r for r in out if str(r.get(k)) == v[3:]]
        elif v == "not.is.null": out = [r for r in out if r.get(k) is not None]
        elif v.startswith("in.("): vals = v[4:-1].split(","); out = [r for r in out if str(r.get(k)) in vals]
    return out

def rpc(name, b):
    L = {r["id"]: r for r in DB["studio_lessons"]}
    if name == "studio_save_lesson":
        l = L.get(b["_id"])
        if FLAGS["conflict"]: FLAGS["conflict"] = False; return 400, {"message": "This lesson was changed in another window. Reload to get the latest version.", "code": "40001"}
        if b["_rev"] != l["rev"]: return 400, {"message": "This lesson was changed in another window. Reload to get the latest version.", "code": "40001"}
        if re.search(r"<script|onerror=", json.dumps(b["_patch"]), re.I): return 400, {"message": "Some content looks like code that could run in a browser.", "code": "P0001"}
        l.update(b["_patch"]); l["rev"] += 1; l["updated_at"] = NOW
        v = len([x for x in DB["studio_lesson_versions"] if x["lesson_id"] == l["id"]]) + 1
        DB["studio_lesson_versions"].append({"lesson_id": l["id"], "version": v, "kind": b.get("_kind", "auto"), "title": l["title"], "saved_at": NOW, "data": dict(l)})
        return 200, {"rev": l["rev"], "saved_at": NOW, "version": v}
    if name == "studio_validate":
        if FLAGS["errors"]: return 200, {"errors": ["Section 1, block 1 was written by AI and hasn't been reviewed. Check it and tick “Reviewed”."], "warnings": ["No grade level chosen."], "blocks": 3}
        return 200, {"errors": [], "warnings": ["“worksheet.txt” hasn't been checked for malware."], "blocks": 3}
    if name == "studio_publish":
        pid = "p-" + uuid.uuid4().hex[:8]
        DB["studio_publications"].append({"id": pid, "lesson_id": b["_lesson"], "tutor_id": ME, "circle_id": b["_p"]["circle_id"], "status": "live", "audience": b["_p"].get("audience", "all"), "student_ids": b["_p"].get("student_ids", []),
                                          "publish_at": NOW, "available_from": None, "available_until": None, "version": 1, "title": L[b["_lesson"]]["title"]})
        return 200, pid
    if name == "studio_circle_students": return 200, [{"student_id": KID2, "name": "Ada Adult"}]
    if name == "studio_duplicate_lesson":
        src = dict(L[b["_id"]]); src["id"] = str(uuid.uuid4()); src["title"] = "Copy of " + src["title"]; DB["studio_lessons"].append(src); return 200, src["id"]
    if name == "studio_archive_lesson": L[b["_id"]]["archived"] = b["_archived"]; return 200, None
    if name == "studio_delete_lesson": DB["studio_lessons"].remove(L[b["_id"]]); return 200, None
    if name == "studio_restore_version":
        v = [x for x in DB["studio_lesson_versions"] if x["lesson_id"] == b["_id"] and x["version"] == b["_version"]][0]
        l = L[b["_id"]]; l.update({k: v["data"][k] for k in ("title", "content")}); l["rev"] += 1; return 200, {"rev": l["rev"]}
    if name in ("studio_link", "studio_update_publication", "studio_unpublish", "studio_complete"): return 200, None
    if name == "save_quiz": return 200, "q-1"
    if name == "studio_progress_report": return 200, [{"student_id": KID2, "student": "Ada Adult", "opened_at": NOW, "completed_at": None, "answered": 1, "correct": 1, "questions": 2}]
    if name == "studio_my_lessons":
        row = {"id": PUB, "title": "Quadratics", "subject": "Math", "grade": "9", "tutor": "Grace", "circle": "Algebra Club", "released_at": "2026-12-20T10:00:00Z", "available_until": None,
               "languages": ["fr", "en"], "opened_at": None, "completed_at": None, "answered": 0, "correct": 0, "questions": 1}
        return 200, [dict(row, child_id=None, child=None)] if b.get("_persona") != "parent" else [dict(row, child_id=KID1, child="Amara", opened_at="2026-12-21T10:00:00Z", answered=1, correct=1)]
    if name == "studio_open": return 200, {"answers": {}, "completed_at": None, "student": True}
    if name == "studio_answer": return 200, {"correct": b["_choice"] == 0, "correct_index": 0, "explanation": "Factor it: (x+2)(x+3).", "first": True}
    return None

def studio_handler(persona):
    async def handle(route):
        req = route.request
        url = req.url
        if "/storage/v1/object/sign/" in url and req.method == "POST":
            return await route.fulfill(status=200, content_type="application/json", body=json.dumps({"signedURL": "/object/sign/materials/f?token=t"}))
        if "/storage/v1/object/sign/materials/f" in url or "/storage/v1/object/sign" in url:
            return await route.fulfill(status=200, content_type="text/plain", body="Worksheet: factor x^2+5x+6.")
        path = url.split(SUPA, 1)[1].split("?")[0]
        query = url.split("?", 1)[1] if "?" in url else ""
        body = {}
        try: body = json.loads(req.post_data or "{}")
        except Exception: pass
        if path.startswith("/storage/v1/object/"):
            return await route.fulfill(status=200, content_type="text/plain", body="Worksheet: factor x^2+5x+6.")
        if path.startswith("/rest/v1/rpc/"):
            name = path[len("/rest/v1/rpc/"):]
            r = rpc(name, dict(body, _persona=persona))
            if r is None: return await route.fallback()
            CALLS.append((name, body))
            return await route.fulfill(status=r[0], content_type="application/json", body=json.dumps(r[1]))
        t = path[len("/rest/v1/"):]
        if t not in DB: return await route.fallback()
        CALLS.append((req.method + " " + t, body))
        if req.method == "GET": data = match(DB[t], query)
        elif req.method == "POST":
            row = dict(body); row.setdefault("id", str(uuid.uuid4()))
            if t == "studio_lessons": row.update({"tutor_id": ME, "rev": 1, "archived": False, "updated_at": NOW, "content": {"sections": []}, "translations": {}, "summary": "", **body})
            if t in ("studio_resources", "studio_folders", "studio_presentations", "studio_boards"): row.setdefault("owner_id", ME); row.setdefault("tags", []); row.setdefault("description", ""); row.setdefault("updated_at", NOW); row.setdefault("created_at", NOW)
            DB[t].append(row); data = [row]
        elif req.method == "PATCH":
            for r in match(DB[t], query): r.update(body)
            data = match(DB[t], query)
        elif req.method == "DELETE":
            for r in match(DB[t], query): DB[t].remove(r)
            data = []
        await route.fulfill(status=200, content_type="application/json", body=json.dumps(data))
    return handle

async def server_fakes(pg):
    async def ai(route):
        CALLS.append(("ai-lesson", json.loads(route.request.post_data)))
        await route.fulfill(status=200, content_type="application/json", body=json.dumps({"title": "Factoring quadratics", "objectives": ["Factor trinomials"], "summary": "We factor and solve.",
          "sections": [{"id": "a1", "title": "Explain", "blocks": [{"id": "x1", "type": "text", "html": "<p>A quadratic has the form ax²+bx+c.</p>", "ai": True, "reviewed": False},
                                                                   {"id": "x2", "type": "question", "kind": "mcq", "prompt": "Roots of x²−1?", "options": ["±1", "0"], "correct": 0, "explanation": "Difference of squares.", "ai": True, "reviewed": False}]}],
          "homework": ["Factor five trinomials."], "quiz": [{"type": "question", "kind": "tf", "prompt": "x²=4 has two roots.", "options": ["True", "False"], "correct": 0, "explanation": "±2"}], "followups": ["Graph a parabola."], "remaining": 59}))
    async def tr(route):
        b = json.loads(route.request.post_data); CALLS.append(("translate", b))
        await route.fulfill(status=200, content_type="application/json", body=json.dumps({"to": b["to"], "items": [{"k": x["k"], "t": "[FR] " + x["t"]} for x in b["items"]]}))
    async def up(route):
        CALLS.append(("upload", route.request.url))
        p = unquote(route.request.url.split("path=", 1)[1])
        await route.fulfill(status=200, content_type="application/json", body=json.dumps({"path": p, "status": "clean"}))
    await pg.route("**/api/studio/ai-lesson", ai)
    await pg.route("**/api/studio/translate", tr)
    await pg.route("**/api/files/upload**", up)

async def openS(br, persona, errs, width=1280):
    calls = []
    pg = await open2(br, persona, errs, calls, width=width, onboarding=SEEN)
    await pg.add_init_script("document.addEventListener('securitypolicyviolation', function (e) { (window.__csp = window.__csp || []).push(e.violatedDirective + ' ' + e.blockedURI); });")
    pg.on("console", lambda m: errs.append(persona + " console: " + m.text) if m.type == "error" and "Content Security Policy" in m.text else None)
    await pg.route(SUPA + "/**", studio_handler(persona))
    await server_fakes(pg)
    return pg

async def axe(pg, label, total):
    if not await pg.evaluate("!!window.axe"): await pg.evaluate(AXE + "\n;0")  # page.evaluate is not subject to the page's CSP
    r = await pg.evaluate("axe.run(document, {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}}).then(r => r.violations.map(v => ({id: v.id, impact: v.impact, n: v.nodes.length, t: v.nodes[0].target.join(' ')})))")
    total.extend((label, v) for v in r)
    print("  axe", label, "->", "clean" if not r else r)

def called(name): return [b for n, b in CALLS if n == name]

async def main():
    errs, ax = [], []
    async with async_playwright() as p:
        br = await p.chromium.launch()
        # Tutor contexts bypass CSP only for the axe injection; the CSP itself is checked separately below.
        pg = await openS(br, "tutor", errs)
        await pg.goto(B + "app.html#tutor/studio"); await pg.wait_for_selector("#studio-main"); await pg.wait_for_timeout(500)
        check("tutor menu has Teaching Studio", "Teaching Studio" in await pg.inner_text("#side-nav"))
        prim = await pg.inner_text(".studio-primary")
        check("four primary buttons", all(x in prim for x in ["Create Lesson", "Prepare With AI", "Upload Resources", "Publish"]), prim)
        check("all 11 workspace sections in the nav", await pg.locator("#studio-nav-list li").count() == 11)
        check("empty state shows the steps", "Create" in await pg.inner_text(".stepper") and await pg.locator(".studio-welcome").count() == 1)
        await pg.click("[data-studio-nav]"); await pg.wait_for_timeout(100)
        check("navigation collapses", await pg.get_attribute("[data-studio-nav]", "aria-expanded") == "false" and await pg.is_hidden("#studio-nav-list"))
        await pg.click("[data-studio-nav]")

        # ---------- guided creation ----------
        await pg.click(".studio-primary a:has-text('Create Lesson')"); await pg.wait_for_selector("#nl-form")
        await pg.click("#nl-form [type=submit]"); await pg.wait_for_timeout(100)
        check("missing title gives a helpful error", "Enter a title" in await pg.inner_text("#nl-form") and await pg.get_attribute("#nl-title", "aria-invalid") == "true")
        await pg.fill("#nl-title", "Quadratic equations"); await pg.fill("#nl-subject", "Math"); await pg.select_option("#nl-grade", "9")
        await pg.fill("#nl-obj", "Factor quadratics\nSolve by factoring")
        await pg.click("#nl-form [type=submit]"); await pg.wait_for_selector("#ed"); await pg.wait_for_timeout(400)
        L = DB["studio_lessons"][0]
        check("lesson created from the standard template", len(L["content"]["sections"]) == 6 and L["objectives"] == ["Factor quadratics", "Solve by factoring"], [s["title"] for s in L["content"]["sections"]])
        check("editor opens on its own address", re.search(r"#tutor/studio/e-[0-9a-f-]{36}$", pg.url) is not None, pg.url)

        # ---------- editor ----------
        first = pg.locator("[data-rich]").first
        await first.click(); await pg.keyboard.type("Today we factor quadratics.")
        await pg.wait_for_timeout(1900)
        saves = called("studio_save_lesson")
        check("autosave sends the text, with revision", saves and "Today we factor" in json.dumps(saves[-1]["_patch"]["content"]) and saves[-1]["_kind"] == "auto", saves[-1]["_rev"] if saves else "")
        check("status says saved", "saved" in (await pg.inner_text("#ed-status")).lower(), await pg.inner_text("#ed-status"))
        # paste is cleaned
        await pg.evaluate("""() => { const a = document.querySelector('[data-rich]'); a.focus(); const dt = new DataTransfer(); dt.setData('text/html', '<p style="color:red" onclick="x()">Pasted <b>bold</b><script>alert(1)</script></p>'); a.dispatchEvent(new ClipboardEvent('paste', {clipboardData: dt, bubbles: true, cancelable: true})); }""")
        html = await pg.inner_html("[data-rich] >> nth=0")
        check("pasted content is cleaned (no script, styles or handlers)", "Pasted" in html and "script" not in html and "onclick" not in html and "style" not in html, html[:160])
        # equation block
        sid = L["content"]["sections"][0]["id"]
        await pg.click(f'[data-ed=add-menu][data-sid="{sid}"]'); await pg.click(f'[data-ed=add-block][data-type=math][data-sid="{sid}"]'); await pg.wait_for_timeout(100)
        m = pg.locator("input[data-k=tex]").last
        await m.fill("x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}"); await pg.wait_for_timeout(100)
        check("equation preview draws MathML", await pg.locator(".math-preview math mfrac").count() >= 1 and await pg.locator(".math-preview math msqrt").count() >= 1)
        # question block in Practice
        await pg.locator("textarea[data-k=prompt]").first.fill("Which are the roots of x²+5x+6?")
        opts = pg.locator("[data-qopt]")
        await opts.nth(0).fill("-2 and -3"); await opts.nth(1).fill("2 and 3")
        await pg.locator("[data-qcorrect]").first.check(); await pg.wait_for_timeout(1900)
        q = [b for s in DB["studio_lessons"][0]["content"]["sections"] for b in s["blocks"] if b["type"] == "question"][0]
        check("question, answers and correct answer are saved", q["prompt"].startswith("Which") and q["options"][:2] == ["-2 and -3", "2 and 3"] and q["correct"] == 0, q)
        # reorder, delete and undo
        n0 = await pg.locator(".ed-block").count()
        await pg.locator("[data-ed=blk-del]").first.click(); await pg.wait_for_timeout(100)
        n1 = await pg.locator(".ed-block").count()
        await pg.click("[data-ed=undo]"); await pg.wait_for_timeout(150)
        n2 = await pg.locator(".ed-block").count()
        check("delete then undo brings the block back", n1 == n0 - 1 and n2 == n0, (n0, n1, n2))
        await pg.click("[data-ed=redo]"); await pg.wait_for_timeout(150)
        check("redo deletes it again", await pg.locator(".ed-block").count() == n0 - 1)
        await pg.click("[data-ed=undo]"); await pg.wait_for_timeout(100)
        t0 = [s["title"] for s in DB["studio_lessons"][0]["content"]["sections"]]
        await pg.locator("[data-ed=sec-down]").first.click(); await pg.wait_for_timeout(1900)
        t1 = [s["title"] for s in DB["studio_lessons"][0]["content"]["sections"]]
        check("sections reorder with the keyboard buttons", t1[0] == t0[1] and t1[1] == t0[0], t1[:2])
        check("focus stays on the move button", await pg.evaluate("document.activeElement.dataset.ed") == "sec-down")
        # conflict
        FLAGS["conflict"] = True
        await first.click(); await pg.keyboard.type(" More."); await pg.wait_for_timeout(1900)
        check("a save from another window shows the conflict choice", "changed somewhere else" in await pg.inner_text("#ed-alert"))
        check("the local copy is kept on the device", await pg.evaluate("Object.keys(localStorage).some(k => k.startsWith('ssc.studio.backup.'))"))
        await pg.click("#cf-mine"); await pg.wait_for_timeout(500)
        check("keep mine saves over it after keeping the other version", called("studio_save_lesson")[-1]["_kind"] == "manual" and "More." in json.dumps(DB["studio_lessons"][0]["content"]))
        # versions
        await pg.click("[data-ed=versions]"); await pg.wait_for_selector("#vh-close")
        check("version history lists saved versions", await pg.locator("#modal-body [data-ver]").count() >= 2)
        await ax_scan(pg, "version history", ax)
        await pg.click("#vh-close")
        await ax_scan(pg, "lesson editor", ax)

        # ---------- details and translations ----------
        await pg.click("[data-tab=details]"); await pg.fill("#d-sum", "We factor quadratics and solve them."); await pg.wait_for_timeout(1900)
        check("details tab saves the summary", DB["studio_lessons"][0]["summary"].startswith("We factor"))
        await pg.click("[data-tab=translations]"); await pg.select_option("#tr-lang", "fr"); await pg.click("[data-tr=ai]"); await pg.wait_for_selector(".tr-grid"); await pg.wait_for_timeout(300)
        tc = called("translate")[-1]
        check("math is never sent for translation", not any("frac" in x["t"] for x in tc["items"]) and any(x["k"] == "title" for x in tc["items"]))
        check("side-by-side review shows original and translation", await pg.locator(".tr-row").count() > 3 and "[FR]" in await pg.inner_text(".tr-grid"))
        await pg.check("#tr-ok"); await pg.wait_for_timeout(1900)
        T = DB["studio_lessons"][0]["translations"].get("fr", {})
        check("translation saved with the math kept", T.get("reviewed") is True and "frac" in json.dumps(T.get("content")) and T.get("title", "").startswith("[FR]"))
        await pg.click("[data-tab=content]")

        # ---------- preview and publish ----------
        FLAGS["errors"] = True
        await pg.click("[data-ed=preview]"); await pg.wait_for_selector(".sp-wrap"); await pg.wait_for_timeout(300)
        check("preview shows the lesson as students see it", "Quadratic equations" in await pg.inner_text("#sp-view") and await pg.locator("#sp-view .lv-section").count() == 6)
        check("teacher notes and answer keys hidden by default", await pg.locator("#sp-view .lv-option.is-correct").count() == 0)
        check("problems block publishing", await pg.is_disabled("#sp-pub") and "Fix before publishing" in await pg.inner_text("#sp-checks"))
        await pg.check("#sp-ans"); await pg.locator("#sp-view [aria-expanded]").first.click()
        check("answer keys can be verified in preview", await pg.locator("#sp-view .lv-option.is-correct").count() == 1)
        await pg.check("input[name=sp-w][value=desktop]")
        check("screen size switch", "w-desktop" in await pg.get_attribute("#sp-device", "class"))
        await pg.select_option("#sp-lang", "fr"); await pg.wait_for_timeout(100)
        check("translation can be previewed", "[FR]" in await pg.inner_text("#sp-view"))
        await ax_scan(pg, "preview as student", ax)
        await pg.click("#sp-edit"); FLAGS["errors"] = False
        await pg.click("[data-ed=publish]"); await pg.wait_for_selector(".sp-wrap"); await pg.wait_for_timeout(300)
        check("publish enabled once checks pass", not await pg.is_disabled("#sp-pub"))
        await pg.click("#sp-pub"); await pg.wait_for_selector("#pub-form"); await pg.wait_for_timeout(300)
        await pg.check("input[name=pb-aud][value=selected]"); await pg.wait_for_timeout(200)
        await pg.check("[data-stu]"); await pg.wait_for_timeout(200)
        v = called("studio_validate")[-1]
        check("publish checks the chosen students on the server", v["_p"]["audience"] == "selected" and v["_p"]["student_ids"] == [KID2], v["_p"])
        await pg.check("input[name=pb-when][value=later]"); await pg.fill("#pb-at", "2026-12-30T09:00"); await pg.dispatch_event("#pb-at", "change"); await pg.wait_for_timeout(200)
        check("schedule button wording", "Schedule" in await pg.inner_text("#pb-go"))
        await ax_scan(pg, "publish dialog", ax)
        await pg.click("#pb-go"); await pg.wait_for_timeout(700)
        pb = called("studio_publish")
        check("publish sends circle, audience and schedule", pb and pb[-1]["_p"]["circle_id"] == "c1" and pb[-1]["_p"]["publish_at"].startswith("2026-12-30"), pb[-1] if pb else "")
        check("lands in the publishing center", "#tutor/studio/publish" in pg.url and "Quadratic equations" in await pg.inner_text("#studio-main"))
        await pg.click("[data-pc=unpub]"); await pg.wait_for_timeout(400)
        check("unpublish asks and calls the server", len(called("studio_unpublish")) == 1)

        # ---------- AI assistant ----------
        await pg.goto(B + "app.html#tutor/studio/ai"); await pg.wait_for_selector("#ai-form")
        await pg.fill("#ai-topic", "Factoring"); await pg.select_option("#ai-grade", "9"); await pg.click("#ai-form [type=submit]")
        await pg.wait_for_selector("#aid-make")
        check("AI draft is shown marked as not reviewed", "AI draft" in await pg.inner_text(".ai-draft") and "Factoring quadratics" in await pg.inner_text(".ai-draft"))
        check("AI request carries the inputs", called("ai-lesson")[-1]["topic"] == "Factoring" and called("ai-lesson")[-1]["grade"] == "9")
        await ax_scan(pg, "AI assistant", ax)
        await pg.click("#aid-make"); await pg.wait_for_selector("#ed"); await pg.wait_for_timeout(400)
        L2 = DB["studio_lessons"][-1]
        check("lesson created from the AI draft, still unreviewed", L2["title"] == "Factoring quadratics" and all(b.get("reviewed") is False for s in L2["content"]["sections"] for b in s["blocks"]))
        check("AI quiz and homework drafts are linked to the lesson", len(called("save_quiz")) == 1 and len([b for b in called("studio_link") if b["_lesson"] == L2["id"]]) == 2)
        check("AI blocks show a Reviewed checkbox", await pg.locator("[data-reviewed]").count() >= 2 and await pg.locator(".ed-block.needs-review").count() >= 2)
        await pg.locator("[data-reviewed]").first.check(); await pg.wait_for_timeout(1900)
        check("ticking Reviewed is saved", DB["studio_lessons"][-1]["content"]["sections"][0]["blocks"][0]["reviewed"] is True)

        # ---------- library ----------
        await pg.goto(B + "app.html#tutor/studio/library"); await pg.wait_for_selector("#lib-file")
        tmp = OUT + "worksheet.txt"; open(tmp, "w").write("Factor x^2+5x+6.")
        bad = OUT + "virus.exe"; open(bad, "w").write("MZ")
        await pg.set_input_files("#lib-file", [tmp, bad]); await pg.wait_for_timeout(700)
        prog = await pg.inner_text("#lib-progress")
        check("supported files upload into the tutor's own studio folder", called("upload") and (ME + "%2Fstudio%2F") in called("upload")[-1] or (ME + "/studio/") in unquote(called("upload")[-1]), called("upload")[-1] if called("upload") else "")
        check("unsupported files are refused with a reason", "isn't supported" in prog, prog)
        await pg.fill("#lib-q", "worksheet"); await pg.wait_for_timeout(100)
        check("library search", await pg.locator(".lib-item").count() == 1)
        await pg.click("[data-lib=view]"); await pg.wait_for_selector(".pv-text");
        check("file preview shows the text", "Worksheet" in await pg.inner_text(".pv-text"))
        await pg.click("#pv-close")
        await pg.click("[data-lib=edit]"); await pg.fill("#rd-tags", "algebra, grade 9, <b>x</b>"); await pg.click("#rd-form [type=submit]"); await pg.wait_for_timeout(300)
        r = DB["studio_resources"][0]
        check("tags are saved cleaned", r["tags"] == ["algebra", "grade 9", "bx/b"], r["tags"])
        await ax_scan(pg, "resource library", ax)

        # ---------- presentations ----------
        await pg.goto(B + "app.html#tutor/studio/present"); await pg.wait_for_selector("[data-pr=from]")
        await pg.select_option("#pr-lesson", DB["studio_lessons"][0]["id"]); await pg.click("[data-pr=from]"); await pg.wait_for_selector("#sl-list"); await pg.wait_for_timeout(300)
        P = DB["studio_presentations"][0]
        check("slides built from the lesson (title, sections, math, questions)", len(P["slides"]) >= 6 and any(s["layout"] == "math" for s in P["slides"]) and any(s["layout"] == "question" for s in P["slides"]))
        check("question slides keep the answer in speaker notes only", any(s["layout"] == "question" and "Answer:" in s["notes"] and "correct" not in s for s in P["slides"]))
        await ax_scan(pg, "slide editor", ax)
        await pg.click("[data-sl=present]"); await pg.wait_for_selector(".present"); await pg.wait_for_timeout(200)
        await pg.keyboard.press("ArrowRight")
        check("presenting moves through slides", "Slide 2 of" in await pg.inner_text("#pv-count"))
        await pg.click("[data-pv=notes]")
        check("presenter view shows notes and next slide", not await pg.is_hidden("#pv-notes"))
        await pg.keyboard.press("Escape"); await pg.wait_for_timeout(100)
        check("Escape leaves the presentation and focus returns", await pg.locator(".present").count() == 0 and await pg.evaluate("document.activeElement.dataset.sl") == "present")

        # ---------- whiteboard ----------
        await pg.goto(B + "app.html#tutor/studio/board"); await pg.wait_for_selector("#wb-new"); await pg.click("#wb-new"); await pg.wait_for_selector("#wb-canvas")
        await pg.click("[data-wb=axes]"); await pg.click("[data-wb=grid]")
        await pg.check("input[name=wb-tool][value=circle]")
        box = await pg.locator("#wb-shape").bounding_box()
        await pg.mouse.move(box["x"] + 300, box["y"] + 200); await pg.mouse.down(); await pg.mouse.move(box["x"] + 360, box["y"] + 240, steps=4); await pg.mouse.up()
        await pg.wait_for_timeout(1900)
        S = DB["studio_boards"][0]["strokes"]
        check("math tools draw axes, grid and a circle, and save", len(S) > 40 and any(s.get("text") == "x" for s in S) and any(len(s.get("points", [])) == 73 for s in S), len(S))
        await pg.context.close()

        # ---------- student ----------
        seed_pub()
        pg = await openS(br, "student", errs)
        await pg.goto(B + "app.html#student/learn"); await pg.wait_for_selector(".learn-list")
        check("student menu has Lesson materials", "Lesson materials" in await pg.inner_text("#side-nav"))
        await pg.click(".learn-link"); await pg.wait_for_selector("#lv-body .lv-question"); await pg.wait_for_timeout(300)
        check("no image with event handler ever reaches the page", await pg.locator("#lv-body img").count() == 0)
        check("the answer isn't on the page before answering", await pg.locator(".lv-option.is-correct").count() == 0 and "Factor it" not in await pg.inner_text("#lv-body"))
        await pg.locator(".lv-option input").nth(1).check(); await pg.click(".lv-question .btn-primary"); await pg.wait_for_timeout(300)
        fb = await pg.inner_text(".lv-feedback")
        check("answer is checked on the server, with explanation", called("studio_answer")[-1] == {"_pub": PUB, "_block": "b3", "_choice": 1} and "Not quite" in fb and "Factor it" in fb, fb)
        await pg.select_option("#lv-lang", "fr"); await pg.wait_for_timeout(200)
        check("student can switch language", "Quadratiques" in await pg.inner_text("#lv-h1") and await pg.get_attribute("#lv-h1", "lang") == "fr")
        await pg.select_option("#lv-lang", "en")
        await pg.click(".lv-file button"); await pg.wait_for_selector(".pv-text")
        check("student opens the lesson's file", "Worksheet" in await pg.inner_text(".pv-text"))
        await pg.click("#lf-close")
        await pg.click("#lv-done"); await pg.wait_for_timeout(300)
        check("student marks the lesson finished", called("studio_complete")[-1] == {"_pub": PUB, "_done": True} and "finished" in await pg.inner_text("#lv-done-text"))
        await ax_scan(pg, "student lesson", ax)
        await pg.goto(B + "app.html#student/studio"); await pg.wait_for_timeout(600)
        check("students cannot open the Teaching Studio", await pg.locator("#studio-main").count() == 0)
        await pg.context.close()

        # ---------- parent ----------
        pg = await openS(br, "parent", errs)
        await pg.goto(B + "app.html#parent/learn"); await pg.wait_for_selector(".learn-list")
        check("parent sees the child's lesson", "Amara" in await pg.inner_text(".learn-list") and "1/1 correct" in await pg.inner_text(".learn-list"))
        await pg.click(".learn-link"); await pg.wait_for_selector(".learn-kids"); await pg.wait_for_timeout(300)
        check("parent view is read-only, with progress", await pg.locator(".lv-question .btn-primary").count() == 0 and "1 of 1 questions correct" in await pg.inner_text(".learn-kids") and await pg.locator("#lv-done").count() == 0)
        await ax_scan(pg, "parent lesson", ax)
        await pg.goto(B + "app.html#parent/studio"); await pg.wait_for_timeout(500)
        check("parents cannot open the Teaching Studio", await pg.locator("#studio-main").count() == 0)
        await pg.context.close()

        # ---------- sanitiser, CSP, mobile ----------
        pg = await openS(br, "tutor", errs, width=390)
        await pg.goto(B + "app.html#tutor/studio"); await pg.wait_for_selector("#studio-main"); await pg.wait_for_timeout(400)
        clean = await pg.evaluate("""SSCStudio.sanitize('<img src=x onerror=alert(1)><script>alert(1)</script><a href="javascript:alert(1)">bad</a><a href="https://example.org" onclick="x">ok</a><b style="x">b</b><iframe src=x></iframe><svg onload=alert(1)>')""")
        check("sanitiser keeps only safe formatting", "img" not in clean and "script" not in clean and "javascript" not in clean and "onclick" not in clean and "iframe" not in clean and "svg" not in clean and 'href="https://example.org"' in clean and "<b>b</b>" in clean, clean)
        csp = await pg.get_attribute("meta[http-equiv=Content-Security-Policy]", "content")
        check("page CSP allows private previews (blob media and frames) and nothing wider", "media-src 'self' blob:" in csp and "frame-src 'self' blob:" in csp and "unsafe" not in csp)
        check("no sideways scrolling on a phone", await pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
        await pg.goto(B + "app.html#tutor/studio/e-" + DB["studio_lessons"][0]["id"]); await pg.wait_for_selector("#ed"); await pg.wait_for_timeout(400)
        check("editor fits a phone screen", await pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
        await pg.screenshot(path=OUT + "studio_mobile_editor.png", full_page=False)
        await ax_scan(pg, "editor on phone", ax)
        await pg.context.close()
        await br.close()
    fails = [n for n, ok in results if not ok]
    print("\n%d/%d passed" % (len(results) - len(fails), len(results)), "| axe violations:", len(ax), "| JS errors:", errs or "none")
    if fails or ax or errs: raise SystemExit(1)

async def ax_scan(pg, label, ax):
    await axe(pg, label, ax)

asyncio.run(main())

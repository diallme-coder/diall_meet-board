"""Live PDF sharing and interactive blackboard.
Part A, Teaching Studio (app page, with its real security policy): open a PDF from My lessons, annotate,
blackboard, equation, undo/redo, zoom, clear, save notes, share with students, ask AI, share live; students
and parents read shared notes.
Part B, a live meeting with a real meeting server: tutor, two circle students, a parent observer and a
student from another circle. Checks who sees the PDF, page following, the pen (grant, forge, revoke),
reconnection, contributor names, saving and ending. The database is faked here; its rules are tested
in tests/db/live_pdf_test.sql."""
import asyncio, base64, json, os, re, subprocess, threading, time, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
HERE = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(HERE, "test_studio.py")).read()
exec(src[:src.index("\nasync def main")])  # B, SUPA, ME, personas, open2, studio_handler, DB, CALLS, openS, axe, check, results
PDF = open(os.path.join(HERE, "fixtures", "fractions.pdf"), "rb").read()
RPDF = "99999999-9999-4999-8999-999999999999"
DB.update({"teach_notes": [], "study_circles": [{"id": "c1", "name": "Algebra Club", "meeting_id": "m1", "tutor_id": ME}]})
_rpc = rpc
def rpc(name, b):  # noqa: F811  (extends the Studio fake with the live-teaching functions)
    if name == "teach_save_notes":
        if b.get("_id"):
            n = [x for x in DB["teach_notes"] if x["id"] == b["_id"]][0]
        else:
            n = {"id": str(uuid.uuid4()), "owner_id": ME, "title": "Teaching notes", "pages": {}, "boards": [], "contributors": {}, "shared_circle": None, "file_path": None, "file_name": None, "resource_id": None}
            DB["teach_notes"].append(n)
        p = b["_patch"]
        for k in ("title", "pages", "boards", "contributors"):
            if k in p: n[k] = p[k]
        if p.get("resource_id"):
            r = [x for x in DB["studio_resources"] if x["id"] == p["resource_id"]][0]
            n.update({"resource_id": r["id"], "file_path": r["path"], "file_name": r["name"]})
        n["updated_at"] = NOW
        return 200, {"id": n["id"], "updated_at": NOW}
    if name == "teach_share_notes":
        n = [x for x in DB["teach_notes"] if x["id"] == b["_id"]][0]; n["shared_circle"] = b["_circle"] if b["_share"] else None; n["shared_at"] = NOW
        return 200, None
    if name == "teach_start": return 200, {"session": "s-1", "code": "abc-defg-hij"}
    if name == "teach_my_notes":
        rows = [n for n in DB["teach_notes"] if n.get("shared_circle")]
        return 200, [{"id": n["id"], "title": n["title"], "file_name": n["file_name"], "tutor": "Grace", "circle": "Algebra Club", "shared_at": NOW,
                      "child_id": KID1 if b.get("_persona") == "parent" else None, "child": "Amara" if b.get("_persona") == "parent" else None,
                      "pages": len(n["pages"]), "boards": len(n["boards"])} for n in rows]
    if name == "teach_delete_notes": DB["teach_notes"] = [x for x in DB["teach_notes"] if x["id"] != b["_id"]]; return 200, None
    return _rpc(name, b)

async def pdf_route(pg):
    async def h(route):
        if route.request.method == "GET" and "/storage/v1/object/sign/materials/f" in route.request.url:
            CALLS.append(("pdf-download", route.request.url))
            return await route.fulfill(status=200, content_type="application/pdf", body=PDF)
        await route.fallback()
    await pg.route(SUPA + "/storage/v1/object/sign/**", h)
    async def ai(route):
        b = json.loads(route.request.post_data); CALLS.append(("teach-ai", b))
        await route.fulfill(status=200, content_type="application/json", body=json.dumps({"title": "Adding fractions", "steps": ["Find a common denominator: 4.", "Add the numerators: 2 + 1 = 3."],
            "questions": [{"q": "1/3 + 1/3?", "answer": "2/3", "why": "Same denominator."}] if b["mode"] == "practice" else [], "remaining": 17}))
    await pg.route("**/api/teach/ai", ai)

async def draw(pg, sel=".tb-ink", dx=0, dy=0):
    await pg.locator(sel).first.scroll_into_view_if_needed()
    box = await pg.locator(sel).first.bounding_box()
    x, y = box["x"] + 80 + dx, box["y"] + 80 + dy
    await pg.mouse.move(x, y); await pg.mouse.down()
    for i in range(1, 8): await pg.mouse.move(x + i * 14, y + i * 6)
    await pg.mouse.up()

# ---------------------------------------------------------------- Part B: fake Supabase for the meeting server
TUTOR, S1, S2, PARENT, OUTSIDER = ME, KID2, "33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444", "55555555-5555-4555-8555-555555555555"
class FakeSupa(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        auth = self.headers.get("Authorization", "")
        try: sub = json.loads(base64.urlsafe_b64decode(auth.split(".")[1] + "==")).get("sub")
        except Exception: sub = None
        out = None
        if self.path.endswith("/rpc/join_meeting"): out = {"status": "allowed", "title": "Algebra Club", "host": sub == TUTOR}
        if self.path.endswith("/rpc/watch_session"): out = {"status": "allowed", "title": "Algebra Club", "host": False, "observer": sub == PARENT} if sub == PARENT else {"status": "denied"}
        data = json.dumps(out).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)

def jwt_for(sub):
    enc = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")
    return enc({"alg": "HS256"}) + "." + enc({"sub": sub, "aal": "aal1", "exp": int(time.time()) + 3600}) + ".sig"

SESSION = {"id": "77777777-7777-4777-8777-777777777777", "title": "fractions.pdf", "file_path": ME + "/studio/r/fractions.pdf", "file_name": "fractions.pdf", "mode": "tutor", "tutor": "Grace"}
LIVE = {"mode": "tutor", "writers": set(), "ended": False}
MCALLS = []
MB = "http://localhost:8092/"
ROOM = "abc-defg-hij"

async def member(br, name, sub, errs, session, watch=False, width=1280):
    ctx = await br.new_context(viewport={"width": width, "height": 900}, bypass_csp=True)  # the test server's own policy names the fake database
    sess = {"access_token": jwt_for(sub), "refresh_token": "r", "expires_at": 9999999999, "user": None}
    await ctx.add_init_script("localStorage.setItem('ssc:auth', %s)" % json.dumps(json.dumps(sess)))
    pg = await ctx.new_page()
    pg.on("pageerror", lambda e: errs.append(name + ": " + str(e)))
    async def supa(route):
        u, m = route.request.url, route.request.method
        def ok(body): return route.fulfill(status=200, content_type="application/json", body=json.dumps(body))
        if "/auth/v1/user" in u: return await ok({"id": sub, "email": name + "@example.com", "user_metadata": {"full_name": name}})
        if "/storage/v1/object/sign/" in u and m == "POST": MCALLS.append((name, "sign")); return await ok({"signedURL": "/object/sign/materials/f?token=t"})
        if "/storage/v1/object/sign/materials/f" in u: MCALLS.append((name, "download")); return await route.fulfill(status=200, content_type="application/pdf", body=PDF)
        if "rpc/" in u:
            fn = u.split("rpc/")[1].split("?")[0]; b = json.loads(route.request.post_data or "{}"); MCALLS.append((name, fn, b))
            if fn == "teach_session_for":
                if LIVE["ended"] or session is None: return await ok(None)
                s = dict(SESSION, mode=LIVE["mode"], **session)
                if not s.get("host"): s["can_write"] = LIVE["mode"] == "collab" and sub in LIVE["writers"]
                return await ok(s)
            if fn == "teach_set_mode": LIVE["mode"] = b["_mode"]; LIVE["writers"] = set() if b["_mode"] == "tutor" else LIVE["writers"]; return await ok(None)
            if fn == "teach_grant":
                (LIVE["writers"].add if b["_allow"] else LIVE["writers"].discard)(b["_user"]); return await ok(None)
            if fn == "teach_save_notes": return await ok({"id": "88888888-8888-4888-8888-888888888888", "updated_at": NOW})
            if fn == "teach_end": LIVE["ended"] = True; return await ok(None)
            return await ok(None)
        return await ok([])
    await pg.route(SUPA + "/**", supa)
    async def ai(route):
        MCALLS.append((name, "teach-ai", json.loads(route.request.post_data)))
        await route.fulfill(status=200, content_type="application/json", body=json.dumps({"title": "Adding fractions", "steps": ["Find a common denominator."], "questions": [], "remaining": 9}))
    await pg.route("**/api/teach/ai", ai)
    await pg.goto(MB + "meeting.html?room=" + ROOM + ("&watch=1" if watch else "")); await pg.wait_for_timeout(900)
    if not await pg.input_value("#display-name"): await pg.fill("#display-name", name)
    await pg.click("#lobby-form button[type=submit]")
    await pg.wait_for_selector("#room:not([hidden])", timeout=10000)
    return pg

async def state(pg): return await pg.evaluate("window.SSCTeach ? SSCTeach.state() : null")

async def main():
    errs, ax = [], []
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        br = await p.chromium.launch(args=["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--disable-features=WebRtcHideLocalIpsWithMdns"])
        # ================= Part A: Teaching Studio
        DB["studio_resources"].append({"id": RPDF, "owner_id": ME, "folder_id": None, "name": "fractions.pdf", "kind": "pdf", "path": ME + "/studio/r/fractions.pdf", "url": None, "size": len(PDF), "tags": [], "description": "", "created_at": NOW})
        pg = await openS(br, "tutor", errs)
        await pdf_route(pg)
        await pg.goto(B + "app.html#tutor/studio"); await pg.wait_for_selector("[data-ls=openpdf]")
        check("My lessons has an Open PDF button", "Open PDF" in await pg.inner_text("[data-ls=openpdf]"))
        await pg.click("[data-ls=openpdf]"); await pg.wait_for_selector("#pick-lib [data-lib=pick]")
        await pg.click("#pick-lib [data-lib=pick]"); await pg.wait_for_selector(".tb-thumb"); await pg.wait_for_timeout(1500)
        check("the PDF opens in the workspace with its pages", await pg.locator(".tb-thumbs .tb-thumb").count() == 2 and "Page 1 of 2" in await pg.inner_text(".tb-where"), await pg.inner_text(".tb-where"))
        acts = await pg.inner_text(".pw-actions")
        check("five actions: Share Live, Blackboard, Annotate, Save Notes, Share With Students", all(x in acts for x in ["Share Live", "Blackboard", "Annotate", "Save Notes", "Share With Students"]), acts)
        painted = await pg.evaluate("(() => { const c = document.querySelector('.tb-pdf'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let ink = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 200 || d[i + 2] < 200) ink++; return ink; })()")
        check("PDF.js draws the page (text pixels present)", painted > 1500, painted)
        tools = await pg.inner_text(".tb-tools")
        check("all blackboard tools present", all(t in tools for t in ["Pen", "Highlighter", "Eraser", "Text", "Line", "Arrow", "Rectangle", "Circle", "Equation", "Undo", "Redo", "Clear", "Fit"]) and await pg.locator(".tb-color").count() == 8, tools)
        await draw(pg)
        await pg.click("[data-tool=circle]"); await draw(pg, dy=120)
        await pg.click("[data-act=insert-math]"); await pg.fill(".tb-dialog textarea", "\\frac{1}{2}+\\frac{1}{4}=\\frac{3}{4}")
        prev = await pg.inner_text(".tb-mathpreview")
        check("equation editor previews the maths", "½" in prev or "1⁄2" in prev or "⁄" in prev, prev)
        await pg.click(".tb-dok")
        await pg.click("[data-act=undo]"); await pg.click("[data-act=redo]")
        check("undo then redo", not await pg.is_disabled("[data-act=undo]"))
        await pg.click("[data-act=zoom-in]")
        check("zoom changes the page size", "125%" in await pg.inner_text(".tb-zoom"))
        await pg.click("[data-act=zoom-fit]")
        await pg.click("[data-go=p2]"); await pg.wait_for_timeout(400)
        check("page change", "Page 2 of 2" in await pg.inner_text(".tb-where"))
        await pg.click("[data-pw=board]"); await pg.wait_for_timeout(300)
        check("Blackboard opens a new board page", await pg.locator(".tb-boards .tb-thumb").count() == 1 and "Blackboard 1" in await pg.inner_text(".tb-where"))
        await draw(pg)
        check("Back to the PDF page you were on", "Back to PDF page 2" in await pg.inner_text(".tb-back"))
        await pg.click(".tb-back"); await pg.wait_for_timeout(300)
        await pg.click("[data-act=clear]"); await pg.wait_for_selector(".tb-dialog[open]")
        check("Clear asks first", "Clear the notes on this page" in await pg.inner_text(".tb-dialog h2"))
        await pg.click(".tb-dialog [value=cancel]")
        await ax_scan(pg, "PDF workspace", ax)
        # AI
        await pg.click(".tai [data-mode=practice]"); await pg.wait_for_selector(".tai-q")
        a = [b for n, b in CALLS if n == "teach-ai"][-1]
        check("Ask AI sends the page's text (from PDF.js)", "decimals" in a["page"] and a["page_no"] == 2 and a["mode"] == "practice", a["page"][:80])
        # save, share
        await pg.fill("#pw-title", "Fractions lesson notes")
        await pg.click("[data-pw=save]"); await pg.wait_for_timeout(500)
        N = DB["teach_notes"][0] if DB["teach_notes"] else {}
        check("Save Notes keeps annotations apart from the PDF", N.get("resource_id") == RPDF and len(N.get("pages", {}).get("1", [])) == 3 and len(N["boards"]) == 1 and len(N["boards"][0]["strokes"]) == 1, (N.get("pages"), N.get("boards")))
        await pg.click("[data-pw=share]"); await pg.wait_for_selector("#tn-form")
        await pg.click("#tn-form [type=submit]"); await pg.wait_for_timeout(200)
        check("sharing needs the reviewed confirmation", not DB["teach_notes"][0].get("shared_circle"))
        await pg.check("#tn-ok"); await pg.click("#tn-form [type=submit]"); await pg.wait_for_timeout(400)
        check("Share With Students shares the notes with the circle", DB["teach_notes"][0].get("shared_circle") == "c1")
        # share live
        await pg.route("**/meeting.html*", lambda r: r.fulfill(status=200, content_type="text/html", body="<p>meeting</p>"))
        await pg.click("[data-pw=live]"); await pg.wait_for_selector("#lv-form")
        check("Share Live lists the tutor's Study Circles", "Algebra Club" in await pg.inner_text("#lv-circle"))
        await ax_scan(pg, "Share Live dialog", ax)
        await pg.click("#lv-form [type=submit]"); await pg.wait_for_timeout(1200)
        ts = [b for n, b in CALLS if n == "teach_start"]
        check("Share Live starts a session with the PDF and notes, then opens the meeting", ts and ts[-1]["_circle"] == "c1" and ts[-1]["_resource"] == RPDF and ts[-1]["_notes"] == DB["teach_notes"][0]["id"] and "meeting.html?room=abc-defg-hij" in pg.url, pg.url)
        csp = await pg.evaluate("JSON.stringify(window.__csp || [])")
        check("PDF.js works under the page's security policy", csp == "[]", csp)
        # reopen saved notes
        await pg.goto(B + "app.html#tutor/studio"); await pg.wait_for_selector(".notes-list a")
        await pg.click(".notes-list a"); await pg.wait_for_selector(".tb-thumb"); await pg.wait_for_timeout(800)
        check("saved notes reopen with their PDF and blackboard", await pg.input_value("#pw-title") == "Fractions lesson notes" and await pg.locator(".tb-boards .tb-thumb").count() == 1)
        await pg.context.close()
        # students and parents read shared notes
        for who in ("student", "parent"):
            pg = await openS(br, who, errs)
            await pdf_route(pg)
            await pg.goto(B + "app.html#" + who + "/learn"); await pg.wait_for_selector(".learn-list")
            check(who + " sees shared teaching notes", "Fractions lesson notes" in await pg.inner_text("#view"))
            await pg.click("a[href*='/learn/n-']"); await pg.wait_for_selector(".tb-thumb"); await pg.wait_for_timeout(800)
            check(who + " reads the notes on the PDF, read-only", await pg.is_hidden(".tb-tools") and "Page 1 of 2" in await pg.inner_text(".tb-where"))
            await ax_scan(pg, who + " notes viewer", ax)
            await pg.context.close()

        # ================= Part B: live meeting
        fs = ThreadingHTTPServer(("127.0.0.1", 8091), FakeSupa); threading.Thread(target=fs.serve_forever, daemon=True).start()
        env = dict(os.environ, PORT="8092", SUPABASE_URL="http://127.0.0.1:8091", LIVEKIT_URL="", ANTHROPIC_API_KEY="", SSC_SERVER_SECRET="", CLAMD_HOST="")
        srv = subprocess.Popen(["node", os.path.join(HERE, "../../server.js")], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(1.5)
        try:
            tutor = await member(br, "Grace", TUTOR, errs, {"host": True, "notes_id": None, "resource_id": RPDF, "members": [S1, S2], "observer": False})
            amara = await member(br, "Amara", S1, errs, {"host": False, "observer": False})
            sia = await member(br, "Sia", S2, errs, {"host": False, "observer": False}, width=390)
            parent = await member(br, "Mr Diallo", PARENT, errs, {"host": False, "observer": True}, watch=True)
            outsider = await member(br, "Olly", OUTSIDER, errs, None)
            await tutor.wait_for_timeout(4000)
            st_t, st_a, st_p, st_o = await state(tutor), await state(amara), await state(parent), await state(outsider)
            check("the tutor is sharing live", st_t and st_t["active"] and st_t["host"])
            check("circle students and the parent see the PDF", st_a["active"] and st_p["active"] and not await amara.is_hidden(".pane-pdf") and "Page 1 of 2" in await amara.inner_text(".tb-where"))
            check("a student from another circle sees nothing and never downloads the PDF", not st_o["active"] and not any(c[0] == "Olly" and c[1] in ("sign", "download") for c in MCALLS))
            check("students follow: no drawing tools and no page buttons", await amara.is_hidden(".tb-tools") and await amara.is_disabled("[data-act=next]"))
            check("bottom toolbar: Share Live tools (PDF, Blackboard, Save Notes)", not await tutor.is_hidden("#ctl-pdf") and not await tutor.is_hidden("#ctl-tboard") and not await tutor.is_hidden("#ctl-savenotes") and await amara.is_hidden("#ctl-savenotes"))
            await draw(tutor); await tutor.wait_for_timeout(1200)
            check("the tutor's writing appears for students and the parent", (await state(amara))["counts"].get("p1") == 1 and (await state(parent))["counts"].get("p1") == 1, (await state(amara))["counts"])
            await tutor.click("[data-act=next]"); await tutor.wait_for_timeout(1500)
            check("page changes follow the tutor", (await state(amara))["current"] == "p2" and (await state(sia))["current"] == "p2" and (await state(parent))["current"] == "p2")
            await tutor.click("#ctl-tboard"); await tutor.wait_for_timeout(1500)
            check("Blackboard switches everyone to a blackboard", (await state(amara))["current"].startswith("b") and "Blackboard 1" in await amara.inner_text(".tb-where"))
            await tutor.click(".tb-back"); await tutor.wait_for_timeout(1200)
            check("back to the PDF page without ending the session", (await state(amara))["current"] == "p2")
            # forged messages from a student without the pen
            await sia.evaluate("SSCMeet.sendAll({type: 'lpdf', op: 'stroke', sid: '%s', surface: 'p2', stroke: {id: 'forged1', tool: 'pen', color: '#d92d20', size: 4, points: [[10,10],[200,200]], by: 'host'}})" % SESSION["id"])
            await sia.evaluate("SSCMeet.sendAll({type: 'lpdf', op: 'nav', sid: '%s', surface: 'p1'})" % SESSION["id"])
            await sia.evaluate("SSCMeet.sendAll({type: 'lpdf', op: 'mode', sid: '%s', mode: 'collab', writers: ['%s']})" % (SESSION["id"], S2))
            await tutor.wait_for_timeout(1200)
            check("a student without the pen can't draw, turn pages or give themselves the pen", (await state(tutor))["counts"].get("p2") is None and (await state(amara))["current"] == "p2" and not (await state(sia))["canWrite"], (await state(tutor))["counts"])
            # collaborative mode
            await tutor.select_option("#lp-mode", "collab"); await tutor.wait_for_selector("#lp-writers-dlg[open]"); await tutor.wait_for_timeout(300)
            names = await tutor.inner_text("#lp-writers-dlg")
            check("only the circle's students can be given the pen (not the parent or the other student)", "Amara" in names and "Sia" in names and "Diallo" not in names and "Olly" not in names, names)
            await ax_scan(tutor, "who can write dialog", ax)
            await tutor.click("#lp-writers-dlg [data-name=Amara]"); await tutor.wait_for_timeout(1200)
            check("granting is checked by the database", any(c[0] == "Grace" and c[1] == "teach_grant" and c[2]["_user"] == S1 and c[2]["_allow"] for c in MCALLS))
            await tutor.click("#lp-writers-dlg button[type=submit]")
            check("the student is told they can write", (await state(amara))["canWrite"] and not await amara.is_hidden(".tb-tools"))
            await draw(amara); await amara.wait_for_timeout(1500)
            authors = (await state(tutor))["authors"]
            check("the student's writing reaches everyone, labelled as theirs", "u:" + S1 in authors and (await state(sia))["counts"].get("p2") == 1, authors)
            await tutor.check(".tb-labels-input"); await tutor.wait_for_timeout(200)
            await amara.evaluate("SSCMeet.sendAll({type: 'lpdf', op: 'stroke', sid: '%s', surface: 'p2', stroke: {id: 'pose1', tool: 'pen', color: '#d92d20', size: 4, points: [[10,10],[20,20]], by: 'host'}})" % SESSION["id"])
            await tutor.wait_for_timeout(800)
            check("a student can't sign strokes as the tutor", (await state(tutor))["authors"].count("host") == 1 and (await state(tutor))["authors"].count("u:" + S1) == 2, (await state(tutor))["authors"])
            # revoke
            await tutor.click("#lp-writers"); await tutor.wait_for_selector("#lp-writers-dlg[open]")
            await tutor.click("#lp-writers-dlg [data-name=Amara]"); await tutor.wait_for_timeout(1000)
            await tutor.click("#lp-writers-dlg button[type=submit]")
            check("revoking takes the pen back immediately", not (await state(amara))["canWrite"] and await amara.is_hidden(".tb-tools"))
            before = (await state(tutor))["counts"].get("p2")
            await amara.evaluate("SSCMeet.sendAll({type: 'lpdf', op: 'stroke', sid: '%s', surface: 'p2', stroke: {id: 'late1', tool: 'pen', color: '#d92d20', size: 4, points: [[10,10],[20,20]]}})" % SESSION["id"])
            await tutor.wait_for_timeout(800)
            check("strokes sent after revoking are ignored", (await state(tutor))["counts"].get("p2") == before)
            # reconnection
            await sia.reload(); await sia.wait_for_timeout(800)
            if not await sia.input_value("#display-name"): await sia.fill("#display-name", "Sia")
            await sia.click("#lobby-form button[type=submit]"); await sia.wait_for_selector("#room:not([hidden])"); await sia.wait_for_timeout(4500)
            s2 = await state(sia)
            check("someone who reconnects gets the current page and annotations", s2["active"] and s2["current"] == "p2" and s2["counts"].get("p1") == 1 and s2["counts"].get("p2") == before, s2)
            # AI tab
            await amara.click("#tab-ai") if not await amara.is_hidden("#tab-ai") and not await amara.is_hidden("#side") else await amara.evaluate("SSCMeet.openPanel('ai')")
            await amara.wait_for_selector(".panel-ai [data-mode=explain]"); await amara.click(".panel-ai [data-mode=explain]"); await amara.wait_for_selector(".panel-ai .tai-out ol")
            ai = [c for c in MCALLS if c[0] == "Amara" and c[1] == "teach-ai"]
            check("students ask the AI Tutor about the current page", ai and "decimals" in ai[-1][2]["page"] and ai[-1][2]["page_no"] == 2)
            await ax_scan(amara, "student in live PDF meeting", ax)
            await ax_scan(tutor, "tutor in live PDF meeting", ax)
            await sia.screenshot(path=OUT + "live_pdf_student_phone.png")
            await tutor.screenshot(path=OUT + "live_pdf_tutor.png")
            # save and end
            await tutor.click("#ctl-savenotes"); await tutor.wait_for_timeout(600)
            sv = [c for c in MCALLS if c[0] == "Grace" and c[1] == "teach_save_notes"]
            check("Save Notes stores pages, boards and who contributed", sv and "u:" + S1 in json.dumps(sv[-1][2]["_patch"]["contributors"]) and sv[-1][2]["_patch"]["pages"].get("2"), sv[-1][2]["_patch"].get("contributors") if sv else "")
            tutor.on("dialog", lambda d: asyncio.ensure_future(d.accept()))
            await tutor.click("#lp-end"); await tutor.wait_for_timeout(1500)
            check("ending sharing closes it for everyone", not (await state(amara))["active"] and not (await state(parent))["active"] and any(c[1] == "teach_end" for c in MCALLS if len(c) > 1))
            for x in (tutor, amara, sia, parent, outsider): await x.context.close()
        finally:
            srv.terminate(); fs.shutdown()
        await br.close()
    fails = [n for n, ok in results if not ok]
    print("\n%d/%d passed" % (len(results) - len(fails), len(results)), "| axe violations:", len(ax), "| JS errors:", errs or "none")
    if fails or ax or errs: raise SystemExit(1)

async def ax_scan(pg, label, ax): await axe(pg, label, ax)

asyncio.run(main())

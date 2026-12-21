"""Live Translation in the meeting: an English tutor, a French student and a Spanish parent in one room.
The browser's speech recognition and voices are replaced by test stand-ins, and the translation API is faked,
so this checks the whole flow in the page (not the AI's translation quality)."""
import asyncio, json, os, re
from playwright.async_api import async_playwright
import base64, time
B = "http://localhost:8080/"
SUPA = "https://jictreknoeqqfnzwzpvy.supabase.co"
def jwt(aal):
    enc = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")
    return enc({"alg": "HS256"}) + "." + enc({"sub": "11111111-1111-1111-1111-111111111111", "aal": aal, "exp": int(time.time()) + 3600}) + ".sig"

OUT = os.environ.get("QA_OUT", "/tmp/")
AXE = open(os.environ.get("AXE_PATH") or os.path.join(os.path.dirname(__file__), "node_modules/axe-core/axe.min.js")).read()
ROOM = "abc-defg-hij"
results = []
def check(name, ok, extra=""):
    results.append((name, bool(ok)))
    print(("PASS " if ok else "FAIL ") + name + (" | " + str(extra)[:300].replace("\n", " / ") if extra != "" else ""))

# Stand-ins for the browser's speech services. window.__say(text) acts as if the person said it.
FAKE_SPEECH = """
(() => {
  const LOCAL = %s;
  class FakeRec {
    constructor() { this.lang = 'en-US'; this.continuous = false; this.interimResults = false; this.processLocally = false; window.__recs = (window.__recs || []).concat(this); }
    static async available(o) { window.__availCalls = (window.__availCalls || 0) + 1; return o.processLocally ? (LOCAL ? 'available' : 'unavailable') : 'available'; }
    static async install() { return true; }
    start() { this.running = true; window.__activeRec = this; setTimeout(() => this.onstart && this.onstart(), 5); }
    abort() { this.running = false; setTimeout(() => this.onend && this.onend(), 5); }
    stop() { this.abort(); }
  }
  window.SpeechRecognition = FakeRec; window.webkitSpeechRecognition = FakeRec;
  window.__say = (text, interim) => {
    const r = window.__activeRec; if (!r || !r.running) return false;
    const res = [{ transcript: text }]; res.isFinal = !interim;
    r.onresult({ resultIndex: 0, results: [res] }); return true;
  };
  const voices = ['en-US', 'fr-FR', 'es-ES', 'de-DE'].map((l) => ({ lang: l, name: 'Test ' + l, default: false, localService: true, voiceURI: l }));
  window.__spoken = [];
  const synth = { speaking: false, pending: false, getVoices: () => voices, cancel() { this.speaking = false; },
    speak(u) { window.__spoken.push({ text: u.text, lang: u.lang, volume: u.volume }); this.speaking = true; setTimeout(() => { this.speaking = false; u.onend && u.onend(); }, 30); }, onvoiceschanged: null };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  window.SpeechSynthesisUtterance = function (t) { this.text = t; };
})();
"""

TR = {  # what the fake translation service answers
  "Today, we are learning how to solve quadratic equations.": {"fr": "Aujourd'hui, nous allons apprendre à résoudre des équations du second degré.", "es": "Hoy aprenderemos a resolver ecuaciones cuadráticas.", "de": "Heute lernen wir, quadratische Gleichungen zu lösen."},
  "Je ne comprends pas le discriminant.": {"en": "I don't understand the discriminant.", "es": "No entiendo el discriminante."},
}

async def new_ctx(br, local=True):
    ctx = await br.new_context(viewport={"width": 1280, "height": 860}, permissions=["microphone", "camera"], bypass_csp=True)  # bypass only so the axe scanner can be injected
    session = {"access_token": jwt("aal1"), "refresh_token": "r", "expires_at": 9999999999, "user": None}
    await ctx.add_init_script("localStorage.setItem('ssc:auth', %s)" % json.dumps(json.dumps(session)))
    await ctx.add_init_script(FAKE_SPEECH % ("true" if local else "false"))
    return ctx

async def participant(br, name, ctxinfo, calls, errs, width=1280, local=True, tr_status=200, ctx_override=None, ctx=None):
    ctx = ctx or await new_ctx(br, local)
    pg = await ctx.new_page()
    await pg.set_viewport_size({"width": width, "height": 860})
    pg.on("pageerror", lambda e: errs.append(name + ": " + str(e)))
    async def supa(route):
        u = route.request.url
        if "/auth/v1/user" in u: return await route.fulfill(status=200, content_type="application/json", body=json.dumps({"id": "u-" + name, "email": name + "@example.com", "user_metadata": {"full_name": name}}))
        if "rpc/translation_context" in u: return await route.fulfill(status=200, content_type="application/json", body=json.dumps(ctx_override or ctxinfo))
        if "translation_prefs" in u and route.request.method == "GET": return await route.fulfill(status=200, content_type="application/json", body="[]")
        if "rpc/" in u: calls.append((u.split("rpc/")[1], route.request.post_data)); return await route.fulfill(status=200, content_type="application/json", body="null")
        return await route.fulfill(status=200, content_type="application/json", body="[]")
    await pg.route(SUPA + "/**", supa)
    await pg.route("**/api/config", lambda r: r.fulfill(status=404, body="no server"))  # same-browser meeting mode
    await pg.route("**/api/translate/status", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps({"configured": True, "ai": "ready", "languages": []})))
    async def tr(route):
        body = json.loads(route.request.post_data); calls.append(("caption", body))
        if "FAIL" in body["text"]: return await route.fulfill(status=502, content_type="application/json", body=json.dumps({"error": "Translation isn't available right now.", "reason": "unavailable"}))
        t = {k: v for k, v in TR.get(body["text"], {}).items() if k in body["to"]}
        if "<img" in body["text"]: t = {k: body["text"] for k in body["to"]}
        await route.fulfill(status=tr_status, content_type="application/json", body=json.dumps({"detected": body["from"], "t": t}))
    await pg.route("**/api/translate/caption", tr)
    async def tutor(route):
        calls.append(("tutor", json.loads(route.request.post_data)))
        await route.fulfill(status=200, content_type="application/json", body=json.dumps({"answer": "Une équation du second degré contient x².", "items": [{"a": "discriminant", "b": "discriminant"}, {"a": "<b>racine</b>", "b": "root"}], "remaining": 9}))
    await pg.route("**/api/translate/tutor", tutor)
    async def doc(route):
        calls.append(("document", json.loads(route.request.post_data)))
        await route.fulfill(status=200, content_type="application/json", body=json.dumps({"text": "Résolvez 2x + 3 = 7.\n\nMontrez votre travail.", "to": "fr"}))
    await pg.route("**/api/translate/document", doc)
    await pg.goto(B + "meeting.html?room=" + ROOM); await pg.wait_for_timeout(700)
    await pg.fill("#display-name", name)
    await pg.click("#lobby-form button[type=submit]")
    await pg.wait_for_selector("#room:not([hidden])", timeout=8000)
    return pg

async def open_translate(pg):
    if await pg.is_hidden("#panel-translate") or await pg.is_hidden("#side"):
        await pg.click("#ctl-translate")
    await pg.wait_for_selector("#xl-listen", timeout=5000)

async def set_listen(pg, code):
    await open_translate(pg); await pg.select_option("#xl-listen", code); await pg.wait_for_timeout(200)

async def caption_text(pg):
    return await pg.inner_text("#xl-lines") if await pg.locator("#xl-lines .xl-row").count() else ""

async def main():
    errs = []
    ctxinfo = {"enabled": True, "languages": ["en", "fr", "es", "ar", "pt", "zh", "de", "it", "ru", "hi"], "signed_in": True, "minor": False, "speech": "on",
               "transcripts": "unavailable", "retention_days": 0, "host": False, "consented": False}
    async with async_playwright() as p:
        br = await p.chromium.launch(args=["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"])
        tcalls, scalls, pcalls = [], [], []
        room = await new_ctx(br)  # one browser, three tabs: the meeting's same-browser mode connects them
        tutor = await participant(br, "Ms Rivera", ctxinfo, tcalls, errs, ctx=room)
        student = await participant(br, "Amara", ctxinfo, scalls, errs, width=390, ctx=room)
        parent = await participant(br, "Mr Diallo", ctxinfo, pcalls, errs, ctx=room)
        await tutor.wait_for_timeout(2500)

        check("joining a meeting makes no speech-engine calls", await student.evaluate("!window.__availCalls"))
        check("toolbar has a Translate button", await tutor.locator("#ctl-translate").count() == 1 and "Translate" in await tutor.inner_text("#ctl-translate"))
        await set_listen(student, "fr"); await set_listen(parent, "es"); await set_listen(tutor, "en")
        await parent.check("#xl-mode-both"); await parent.wait_for_timeout(200)
        await tutor.click("#xl-avail summary"); await tutor.wait_for_timeout(400)
        check("availability is shown per language for speech, translation and voice", "Speech to text" in await tutor.text_content("#xl-avail") and "Yes, on this device" in await tutor.text_content("#xl-avail") and "Hindi" in await tutor.text_content("#xl-avail"))

        # Tutor turns on the microphone and speech translation
        await tutor.click("#ctl-mic"); await tutor.wait_for_timeout(400)
        await tutor.select_option("#xl-speak", "en")
        await tutor.click("#xl-speech-btn"); await tutor.wait_for_timeout(600)
        check("speech recognition runs on the device when it can", await tutor.evaluate("window.__activeRec && window.__activeRec.processLocally === true && window.__activeRec.lang === 'en-US'"))
        await student.wait_for_timeout(600)
        notice = await student.inner_text("#xl-notice")
        check("everyone is told whose speech is being processed", "Ms Rivera" in notice and "Nothing is saved" in notice, notice)

        await tutor.evaluate("window.__say('Today, we are', true)"); await tutor.wait_for_timeout(300)
        await tutor.evaluate("window.__say('Today, we are learning how to solve quadratic equations.')"); await tutor.wait_for_timeout(1500)
        req = [c[1] for c in tcalls if c[0] == "caption"]
        check("one request translates into every listener's language", req and sorted(req[-1]["to"]) == ["es", "fr"] and req[-1]["from"] == "en", req[-1] if req else req)
        s_cap = await caption_text(student); p_cap = await caption_text(parent)
        check("French student reads French subtitles with the speaker's name", "Aujourd'hui, nous allons apprendre à résoudre des équations du second degré." in s_cap and "Ms Rivera" in s_cap, s_cap)
        check("Spanish parent reads Spanish subtitles", "Hoy aprenderemos a resolver ecuaciones cuadráticas." in p_cap, p_cap)
        spoken = await parent.evaluate("window.__spoken")
        check("Spanish parent hears it in a Spanish computer voice", any(s["lang"] == "es-ES" and "Hoy aprenderemos" in s["text"] for s in spoken), spoken)
        check("subtitles-only listener hears nothing", await student.evaluate("window.__spoken.length") == 0)
        check("tutor sees their own line", "You" in await caption_text(tutor))
        await student.screenshot(path=OUT + "xl_student_phone.png")
        await parent.screenshot(path=OUT + "xl_parent.png")

        # Show original, subtitle size
        await student.check("#xl-orig"); await student.wait_for_timeout(200)
        check("original words can be shown under the translation", "English: Today, we are learning" in await caption_text(student))
        await student.select_option("#xl-size", "xl")
        check("subtitle size changes", await student.get_attribute("#xl-captions", "data-size") == "xl")

        # Student changes language during the meeting
        await set_listen(student, "de"); await tutor.wait_for_timeout(1000)
        await tutor.evaluate("window.__say('Today, we are learning how to solve quadratic equations.')"); await tutor.wait_for_timeout(1500)
        req = [c[1] for c in tcalls if c[0] == "caption"]
        check("changing language mid-meeting updates what the speaker sends", sorted(req[-1]["to"]) == ["de", "es"], req[-1]["to"])
        check("student now reads German", "Heute lernen wir" in await caption_text(student))
        await set_listen(student, "fr")

        # A second speaker at the same time (French student)
        await student.click("#ctl-mic"); await student.wait_for_timeout(300)
        await student.select_option("#xl-speak", "fr"); await student.click("#xl-speech-btn"); await student.wait_for_timeout(500)
        await student.evaluate("window.__say('Je ne comprends pas le discriminant.')")
        await tutor.evaluate("window.__say('Today, we are learning how to solve quadratic equations.')"); await parent.wait_for_timeout(1800)
        rows = await parent.locator("#xl-lines .xl-row").count()
        p_cap = await caption_text(parent)
        check("two people speaking show as two separate lines", rows >= 2 and "No entiendo el discriminante." in p_cap and "Amara" in p_cap, p_cap.replace("\n", " | "))
        check("tutor reads the student in English", "I don't understand the discriminant." in await caption_text(tutor))

        # Translation failure is shown clearly
        await tutor.evaluate("window.__say('FAIL this sentence please.')"); await student.wait_for_timeout(3500)
        s_cap = await caption_text(student)
        check("when translation fails, listeners see the original and a clear note", "Translation unavailable" in s_cap and "FAIL this sentence please." in s_cap, s_cap)

        # Hostile text is shown as text
        await tutor.evaluate("window.__say('<img src=x onerror=alert(1)> hello')"); await student.wait_for_timeout(1500)
        check("caption text is never treated as HTML", await student.locator("#xl-lines img").count() == 0 and "<img src=x" in await caption_text(student))

        # Mute original voices while listening to translations
        await parent.check("#xl-mute"); await parent.wait_for_timeout(300)
        vols = await parent.evaluate("Array.from(document.querySelectorAll('#room .tile video:not(.mirror)')).map(v => v.volume)")
        check("original voices are muted for the parent", vols and all(v == 0 for v in vols), vols)
        await parent.uncheck("#xl-mute"); await parent.wait_for_timeout(200)
        check("and come back when unmuted", all(v == 1 for v in await parent.evaluate("Array.from(document.querySelectorAll('#room .tile video:not(.mirror)')).map(v => v.volume)")))

        # Turning the microphone off stops speech recognition
        await tutor.click("#ctl-mic"); await tutor.wait_for_timeout(1800)
        check("muting the microphone stops speech-to-text", await tutor.evaluate("!window.__activeRec.running"))

        # AI Tutor help on a line (student)
        await student.click("#tab-translate"); await student.wait_for_timeout(300)
        await student.click("[data-xl-ask]"); await student.select_option("#xl-tutor-mode", "vocab")
        await student.click(".xl-tutor-form button[type=submit]"); await student.wait_for_timeout(600)
        out = await student.inner_text(".xl-tutor-out")
        tcall = [c[1] for c in scalls if c[0] == "tutor"]
        check("AI Tutor explains a translated line in the student's language", "Une équation du second degré" in out and tcall and tcall[-1]["mode"] == "vocab" and tcall[-1]["lang"] == "fr", tcall[-1] if tcall else out)
        check("AI answers are shown as text", await student.locator(".xl-tutor-out b").count() == 0 and "<b>racine</b>" in out)
        await student.click(".xl-items [data-xl-word]"); await student.wait_for_timeout(200)
        check("words can be saved to My words", "discriminant" in await student.inner_text("#xl-words") or await student.evaluate("JSON.parse(localStorage.getItem('ssc.translate.words')||'[]').length") > 0)

        # Material translation
        await student.fill("#xl-doc-text", "Solve 2x + 3 = 7.\n\nShow your work.")
        await student.click("#xl-doc-go"); await student.wait_for_timeout(500)
        dcall = [c[1] for c in scalls if c[0] == "document"]
        check("pasted homework is translated into my language", dcall and dcall[-1]["to"] == "fr" and "Résolvez 2x + 3 = 7." in await student.inner_text("#xl-doc-out"))

        # Pronunciation practice
        await student.click("[data-xl-practice][aria-label*='Je ne comprends']"); await student.wait_for_timeout(200)
        await student.click(".xl-practice .btn-primary"); await student.wait_for_timeout(200)
        await student.evaluate("window.__say(\"Je ne comprends pas le\")"); await student.wait_for_timeout(200)
        res = await student.inner_text(".xl-practice [role=status]")
        check("pronunciation practice scores the words said", "%" in res and "discriminant" in res, res)

        # Accessibility of the panel and subtitles
        await tutor.click("#tab-translate"); await tutor.wait_for_timeout(300)
        await tutor.add_script_tag(content=AXE)
        v = await tutor.evaluate("""async () => (await axe.run(document.querySelector('#side'), {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa']}})).violations.map(x => x.id + ':' + x.nodes.length)""")
        check("translation panel has no WCAG A/AA violations", not v, v)
        await tutor.keyboard.press("Escape")
        check("no horizontal scroll on the phone", await student.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
        await student.screenshot(path=OUT + "xl_student_panel.png", full_page=False)
        await room.close()

        # ---------- A child whose parent allows only on-device speech, on a browser that can't do it ----------
        kid = dict(ctxinfo, minor=True, speech="on_device")
        kcalls = []
        k = await participant(br, "Kid", kid, kcalls, errs, local=False)
        await open_translate(k); await k.click("#ctl-mic"); await k.wait_for_timeout(300)
        await k.click("#xl-speech-btn"); await k.wait_for_timeout(500)
        check("child's speech isn't sent to an online service when the parent allows on-device only", await k.evaluate("!window.__activeRec") and "only when it can run on this computer" in await k.inner_text(".toast-region"))
        await k.context.close()
        off = dict(ctxinfo, minor=True, speech="off")
        k = await participant(br, "Kid2", off, kcalls, errs)
        await open_translate(k)
        check("child with speech translation off can't turn it on, and is told why", await k.is_disabled("#xl-speech-btn") and "parent has turned off" in await k.inner_text("#xl-speech-why"))
        check("but can still choose a language to read others", await k.is_enabled("#xl-listen"))
        await k.context.close()

        # ---------- Adult on a browser without on-device speech: asked before using the online service ----------
        a = await participant(br, "Adult", ctxinfo, [], errs, local=False)
        await open_translate(a); await a.click("#ctl-mic"); await a.wait_for_timeout(300)
        await a.click("#xl-speech-btn"); await a.wait_for_timeout(300)
        dlg = a.locator("dialog.confirm-dialog[open]")
        check("people are asked before their voice goes to the browser's online service", await dlg.count() == 1 and "Google for Chrome" in await dlg.inner_text())
        await a.keyboard.press("Escape"); await a.wait_for_timeout(200)
        check("saying no keeps speech-to-text off", await a.evaluate("!window.__activeRec"))
        await a.context.close()

        # ---------- Signed-out guest ----------
        ctxg = await br.new_context(permissions=["microphone", "camera"])
        await ctxg.add_init_script(FAKE_SPEECH % "true")
        g = await ctxg.new_page(); g.on("pageerror", lambda e: errs.append("guest: " + str(e)))
        await g.route("**/api/config", lambda r: r.fulfill(status=404, body=""))
        await g.route("**/api/translate/status", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps({"configured": True, "ai": "ready"})))
        await g.goto(B + "meeting.html?room=" + ROOM); await g.wait_for_timeout(500)
        await g.fill("#display-name", "Guest"); await g.click("#lobby-form button[type=submit]"); await g.wait_for_selector("#room:not([hidden])")
        await open_translate(g)
        check("guests must sign in to translate their speech", await g.is_disabled("#xl-speech-btn") and "Sign in" in await g.inner_text("#xl-speech-why"))
        await ctxg.close()

        # ---------- Simulated demo, clearly labelled ----------
        d = await participant(br, "Demo viewer", ctxinfo, [], errs)
        await d.goto(B + "meeting.html?room=" + ROOM + "&demo=translation"); await d.wait_for_timeout(500)
        await d.fill("#display-name", "Viewer"); await d.click("#lobby-form button[type=submit]"); await d.wait_for_selector("#room:not([hidden])")
        await set_listen(d, "fr")
        check("demo is labelled as simulated", "Simulated demo" in await d.inner_text("#panel-translate"))
        await d.click("#xl-demo"); await d.wait_for_timeout(1200)
        dc = await caption_text(d)
        check("demo shows a French line marked simulated", "Aujourd'hui" in dc and "Simulated demo" in dc and "demo tutor" in dc, dc)
        await d.screenshot(path=OUT + "xl_demo.png")
        await d.context.close()
        await br.close()
    print("\nJS errors:", errs or "none")
    print("PASSED %d of %d" % (sum(1 for r in results if r[1]), len(results)))
    if errs or not all(r[1] for r in results): raise SystemExit(1)

asyncio.run(main())

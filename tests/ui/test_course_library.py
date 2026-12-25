"""Browser checks for Teaching Studio → Course library, using the real curriculum (curriculum/build/seed-*.json).
Search and filters, course and lesson pages (tutor view with answers and notes), adding a lesson or a whole
course (with or without a graded quiz draft and its results setting), reviewing AI drafts section by section,
"Generate another lesson with AI", course progress, sanitising, mobile, CSP and axe.
The database is faked in memory; its own rules are tested in tests/db/course_library_test.sql."""
import asyncio, glob, json, os, re, uuid
HERE = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(HERE, "test_studio.py")).read()
exec(src[:src.index("\nasync def main")])  # B, SUPA, ME, personas, open2, studio_handler, DB, CALLS, openS, axe, check, results

ROOT = os.path.dirname(os.path.dirname(HERE))
seeds = sorted(glob.glob(os.path.join(ROOT, "curriculum", "build", "seed-*.json")))
assert len(seeds) == 7, "run python3 curriculum/build.py first"
DB["library_courses"], DB["library_lessons"] = [], []
for f in seeds:
    d = json.load(open(f, encoding="utf-8"))
    DB["library_courses"].append(d["course"]); DB["library_lessons"].extend(d["lessons"])
DB["library_courses"].sort(key=lambda c: c["sort"])
LIB = {l["id"]: l for l in DB["library_lessons"]}

_rpc = rpc
def rpc(name, b):  # noqa: F811  (extends the Studio fake with the Course Library functions)
    if name == "library_my_copies":
        return 200, [{"library_lesson_id": l["library_lesson_id"], "lesson_id": l["id"], "title": l["title"], "updated_at": NOW, "archived": False}
                     for l in DB["studio_lessons"] if l.get("library_lesson_id")]
    if name == "library_use":
        L = LIB.get(b["_lesson"])
        if not L: return 400, {"message": "Lesson not found."}
        c = [x for x in DB["library_courses"] if x["id"] == L["course_id"]][0]
        row = {"id": str(uuid.uuid4()), "tutor_id": ME, "title": L["title"], "subject": c["subject"], "grade": c["grade"], "language": c["language"], "duration_min": L["duration_min"],
               "objectives": L["objectives"], "summary": L["summary"], "content": json.loads(json.dumps(L["content"])), "translations": {}, "rev": 1, "archived": False,
               "updated_at": NOW, "library_lesson_id": L["id"]}
        DB["studio_lessons"].append(row)
        qid = None
        if b.get("_quiz"):
            qid = str(uuid.uuid4())
            DB["quizzes"].append({"id": qid, "title": "Quiz: " + L["title"], "status": "draft", "lesson_id": row["id"], "circle_id": None, "results_visibility": b["_quiz"]["results_visibility"]})
        return 200, {"lesson_id": row["id"], "quiz_id": qid}
    if name == "library_use_course":
        out = [rpc("library_use", {"_lesson": l["id"], "_quiz": b.get("_quiz")})[1] for l in DB["library_lessons"] if l["course_id"] == b["_course"]]
        return 200, out
    if name == "library_course_progress":
        return 200, [{"student_id": KID2, "student": "Ada Adult", "circle": "Algebra Club", "assigned": 4, "opened": 3, "completed": 2, "answered": 12, "correct": 9, "quiz_attempts": 2, "quiz_average": 85.0},
                     {"student_id": KID1, "student": "Amara", "circle": "Algebra Club", "assigned": 4, "opened": 0, "completed": 0, "answered": 0, "correct": 0, "quiz_attempts": 0, "quiz_average": None}]
    return _rpc(name, b)

async def no_hscroll(pg): return await pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
async def csp(pg): return await pg.evaluate("window.__csp || []")

async def main():
    errs, ax = [], []
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        br = await p.chromium.launch()
        pg = await openS(br, "tutor", errs)
        await pg.goto(B + "app.html#tutor/studio"); await pg.wait_for_selector("#studio-main"); await pg.wait_for_timeout(400)
        check("Teaching Studio menu has Course library", "Course library" in await pg.inner_text("#studio-nav-list"))
        check("My lessons offers the course library", await pg.locator("#studio-main a[href='#tutor/studio/courses']").count() >= 1)

        # ---------- search and filters ----------
        await pg.click("#studio-nav-list a[href='#tutor/studio/courses']"); await pg.wait_for_selector("#cl-filters"); await pg.wait_for_timeout(300)
        intro = await pg.inner_text("#studio-main")
        check("library shows 7 courses and 70 lessons", "7 courses and 70 ready-to-teach lessons" in intro)
        check("one card per course", await pg.locator(".cl-course").count() == 7)
        check("every lesson is listed", await pg.locator("#cl-lessons tbody tr").count() == 70)
        check("result count is announced", await pg.get_attribute("#cl-count", "role") == "status" and "70" in await pg.inner_text("#cl-count"))
        labels = await pg.inner_text("#cl-filters")
        check("filters: search, level, grade, subject, course, language, difficulty", all(x in labels for x in ["Search lessons", "Level", "Grade", "Subject", "Course", "Language", "Difficulty"]))
        await ax_scan(pg, "course library", ax)
        await pg.fill("#cl-q", "phishing"); await pg.wait_for_timeout(150)
        rows = await pg.inner_text("#cl-lessons")
        check("search finds the phishing lesson", "Recognising Scams and Phishing" in rows and await pg.locator("#cl-lessons tbody tr").count() >= 1, rows[:120])
        await pg.fill("#cl-q", "equivalent fractions"); await pg.wait_for_timeout(150)
        check("search with two words matches both", "Equivalent Fractions" in await pg.inner_text("#cl-lessons") and await pg.locator(".cl-course").count() == 1)
        await pg.fill("#cl-q", "zzqqxx"); await pg.wait_for_timeout(150)
        check("no match explains what to do", "No lessons match" in await pg.inner_text("#cl-lessons") and "Try fewer words" in await pg.inner_text("#cl-count"))
        await pg.click("#cl-filters [type=reset]"); await pg.wait_for_timeout(150)
        check("clear filters shows everything again", await pg.locator("#cl-lessons tbody tr").count() == 70)
        await pg.select_option("#cl-level", "kindergarten"); await pg.wait_for_timeout(100)
        check("level filter (kindergarten = 10 lessons)", await pg.locator("#cl-lessons tbody tr").count() == 10)
        await pg.select_option("#cl-level", ""); await pg.select_option("#cl-grade", "7"); await pg.wait_for_timeout(100)
        check("grade filter (grade 7 = pre-algebra)", await pg.locator("#cl-lessons tbody tr").count() == 10 and "Integers" in await pg.inner_text("#cl-lessons"))
        await pg.select_option("#cl-grade", ""); await pg.select_option("#cl-subject", "Biology"); await pg.wait_for_timeout(100)
        check("subject filter", await pg.locator("#cl-lessons tbody tr").count() == 10 and "Photosynthesis" in await pg.inner_text("#cl-lessons"))
        await pg.select_option("#cl-subject", ""); await pg.select_option("#cl-diff", "advanced"); await pg.wait_for_timeout(100)
        adv = await pg.locator("#cl-lessons tbody tr").count()
        check("difficulty filter", 0 < adv < 70, adv)
        await pg.select_option("#cl-diff", ""); await pg.select_option("#cl-course", "adult-english"); await pg.select_option("#cl-lang", "en"); await pg.wait_for_timeout(100)
        check("course and language filters", await pg.locator("#cl-lessons tbody tr").count() == 10 and "Greetings and Introductions" in await pg.inner_text("#cl-lessons"))
        await pg.click("#cl-filters [type=reset]"); await pg.wait_for_timeout(100)

        # ---------- course page ----------
        await pg.goto(B + "app.html#tutor/studio/c-g4-fractions"); await pg.wait_for_selector(".cl-lessons"); await pg.wait_for_timeout(200)
        body = await pg.inner_text("#studio-main")
        check("course page lists its 10 lessons", await pg.locator(".cl-lesson").count() == 10 and "Elementary school" in body and "Grade 4" in body)
        hrefs = await pg.eval_on_selector_all("#studio-main .plain-list a", "els => els.map(a => [a.href, a.rel, a.target])")
        check("course resources are https links that open safely", hrefs and all(h.startswith("https://") and "noopener" in r and t == "_blank" for h, r, t in hrefs), hrefs[:2])
        check("course actions: add all, AI, progress, upload", all(x in body for x in ["Add all 10 lessons", "Generate another lesson with AI", "Course progress", "Upload PDFs and presentations"]))
        await ax_scan(pg, "course page", ax)

        # ---------- lesson preview (tutor view) ----------
        await pg.goto(B + "app.html#tutor/studio/l-g4-fractions-03"); await pg.wait_for_selector("#cl-body .cl-sec"); await pg.wait_for_timeout(200)
        secs = await pg.eval_on_selector_all("#cl-body .cl-sec > h3", "els => els.map(e => e.textContent)")
        want = ["Overview", "Learn", "Worked examples", "Guided practice", "Activity: Fraction wall match", "Check your understanding (quiz)", "Homework", "For families", "Learn more"]
        check("lesson has every part, in order", secs == want, secs)
        check("five quiz questions, each with its correct answer and explanation", await pg.locator(".cl-q").count() == 5 and await pg.locator(".cl-qopts li.correct").count() == 5 and await pg.locator(".cl-expl").count() == 5)
        check("tutor notes and answer keys are shown and labelled tutor-only", await pg.locator(".cl-note").count() == 3 and "Tutor only" in await pg.inner_text(".cl-note >> nth=0"))
        check("equations are drawn as MathML", await pg.locator("#cl-body math mfrac").count() >= 1)
        ex = await pg.inner_text("#cl-body .cl-sec >> nth=2")
        check("at least two worked examples", "Example 1" in ex and "Example 2" in ex)
        hw = await pg.locator("#cl-body .cl-sec:has(h3:text-is('Homework')) ol li").count()
        check("five homework exercises", hw == 5, hw)
        check("preview says students never see this page", "Students never see this page" in await pg.inner_text("#studio-main"))
        check("next lesson link", await pg.locator(".cl-pager a:has-text('Lesson 4')").count() == 1)
        await ax_scan(pg, "lesson preview", ax)
        await pg.goto(B + "app.html#tutor/studio/l-adult-english-05"); await pg.wait_for_selector("#cl-body .cl-sec"); await pg.wait_for_timeout(150)
        secs = await pg.eval_on_selector_all("#cl-body .cl-sec > h3", "els => els.map(e => e.textContent)")
        check("adult lessons have no parent summary", "For families" not in secs and "Homework" in secs, secs)
        await pg.goto(B + "app.html#tutor/studio/l-nope-99"); await pg.wait_for_timeout(400)
        check("an unknown lesson shows a helpful message", "isn't in the library" in await pg.inner_text("#studio-main"))

        # ---------- add one lesson with a quiz ----------
        await pg.goto(B + "app.html#tutor/studio/l-g7-prealgebra-08"); await pg.wait_for_selector("[data-cl=add]")
        await pg.click("[data-cl=add]"); await pg.wait_for_selector("#cl-add-form")
        dlg = await pg.inner_text("#modal")
        check("add dialog explains AI review and offers a graded quiz", "AI draft" in dlg and "graded quiz draft" in dlg and await pg.input_value("#cl-results") == "manual")
        await ax_scan(pg, "add dialog", ax)
        await pg.select_option("#cl-results", "after_due")
        await pg.click("#cl-add-form [type=submit]"); await pg.wait_for_selector("#ed"); await pg.wait_for_timeout(500)
        use = called("library_use")
        check("library_use sends the lesson and the quiz setting", use and use[-1]["_lesson"] == "g7-prealgebra-08" and use[-1]["_quiz"] == {"results_visibility": "after_due", "max_attempts": 1}, use[-1:] if use else "")
        check("the new copy opens in the editor", re.search(r"#tutor/studio/e-[0-9a-f-]{36}$", pg.url) is not None, pg.url)
        check("a quiz draft was made with the chosen results setting", DB["quizzes"] and DB["quizzes"][-1]["results_visibility"] == "after_due")
        check("every part is marked AI draft in the editor", await pg.locator(".ed-block.needs-review").count() >= 20, await pg.locator(".ed-block.needs-review").count())
        check("each section offers Mark section reviewed", await pg.locator("[data-ed=sec-review]").count() >= 8)
        copy = DB["studio_lessons"][-1]; s0 = copy["content"]["sections"][0]["id"]
        before = len(called("studio_save_lesson"))
        await pg.click(f'[data-ed=sec-review][data-sid="{s0}"]'); await pg.wait_for_timeout(300)
        check("after confirming, that section's drafts are reviewed", await pg.locator(f'.ed-sec[data-sid="{s0}"] .needs-review').count() == 0 and await pg.locator(f'[data-ed=sec-review][data-sid="{s0}"]').count() == 0)
        check("other sections still need review", await pg.locator(".ed-block.needs-review").count() > 0)
        await pg.wait_for_timeout(1900)
        saves = called("studio_save_lesson")[before:]
        sent = saves[-1]["_patch"]["content"]["sections"] if saves else []
        check("the review is saved", sent and all(b_["reviewed"] for b_ in sent[0]["blocks"]) and not all(b_["reviewed"] for b_ in sent[1]["blocks"]))

        # ---------- the library now knows it was added; add without a quiz ----------
        await pg.goto(B + "app.html#tutor/studio/courses"); await pg.wait_for_selector("#cl-lessons tbody tr"); await pg.wait_for_timeout(200)
        check("added lessons show Open my copy", await pg.locator("#cl-lessons a:has-text('Open my copy')").count() == 1)
        await pg.click("[data-cl-add='k-math-01']"); await pg.wait_for_selector("#cl-add-form")
        await pg.uncheck("#cl-add-form [name=quiz]")
        check("results setting is disabled without a quiz", await pg.is_disabled("#cl-results"))
        await pg.click("#cl-add-form [type=submit]"); await pg.wait_for_selector("#ed"); await pg.wait_for_timeout(300)
        check("adding without a quiz sends no quiz", called("library_use")[-1] == {"_lesson": "k-math-01", "_quiz": None})
        await pg.goto(B + "app.html#tutor/studio/c-college-statistics"); await pg.wait_for_selector("[data-cl=course]")
        await pg.click("[data-cl-add='college-statistics-02']"); await pg.wait_for_selector("#cl-add-form")
        n0 = len(called("library_use"))
        await pg.click("#cl-add-form [data-cl-cancel]"); await pg.wait_for_timeout(200)
        check("cancel adds nothing", len(called("library_use")) == n0 and not await pg.locator("#modal[open]").count())

        # ---------- add a whole course ----------
        await pg.click("[data-cl=course]"); await pg.wait_for_selector("#cl-add-form")
        check("whole-course dialog says how many lessons", "Add 10 lessons" in await pg.inner_text("#cl-add-form"))
        await pg.click("#cl-add-form [type=submit]"); await pg.wait_for_timeout(700)
        uc = called("library_use_course")
        check("whole course is added in one call, with quiz setting", uc and uc[-1]["_course"] == "college-statistics" and uc[-1]["_quiz"]["results_visibility"] == "manual")
        check("then My lessons lists the course's lessons", pg.url.endswith("#tutor/studio") and "Hypothesis Testing" in await pg.inner_text("#studio-main"))

        # ---------- generate another lesson with AI ----------
        await pg.goto(B + "app.html#tutor/studio/c-g10-biology"); await pg.wait_for_selector("[data-cl=ai]")
        await pg.click("[data-cl=ai]"); await pg.wait_for_selector("#ai-form"); await pg.wait_for_timeout(200)
        check("AI assistant is prefilled from the course", await pg.input_value("#ai-subject") == "Biology" and await pg.input_value("#ai-grade") == "10" and "Grade 10 Biology" in await pg.input_value("#ai-notes"))
        check("the topic is left for the tutor", await pg.input_value("#ai-topic") == "")

        # ---------- course progress ----------
        await pg.goto(B + "app.html#tutor/studio/g-g4-fractions"); await pg.wait_for_selector("#studio-main table"); await pg.wait_for_timeout(200)
        prog = await pg.inner_text("#studio-main table")
        check("course progress lists students with lessons finished and quiz results", "Ada Adult" in prog and "2 of 4" in prog and "average 85" in prog and "None yet" in prog, prog[:200])
        check("progress was asked for this course", called("library_course_progress")[-1] == {"_course": "g4-fractions"})
        await ax_scan(pg, "course progress", ax)

        # ---------- sanitising: a catalogue lesson can't run code in the page ----------
        bad = json.loads(json.dumps(LIB["k-math-01"])); bad["id"] = "k-math-99"; bad["number"] = 99
        bad["content"]["sections"][1]["blocks"][0]["html"] = '<p>Hi<img src=x onerror="window.__xss=1"><a href="javascript:window.__xss=2">x</a><script>window.__xss=3</script></p>'
        bad["content"]["sections"][0]["blocks"][2]["text"] = '<img src=x onerror="window.__xss=4">'
        DB["library_lessons"].append(bad); LIB[bad["id"]] = bad
        await pg.goto(B + "app.html#tutor/studio/l-k-math-99"); await pg.wait_for_selector("#cl-body .cl-sec"); await pg.wait_for_timeout(300)
        check("unsafe markup in a lesson is neutralised", await pg.evaluate("window.__xss") is None and await pg.locator("#cl-body img, #cl-body script, #cl-body a[href^='javascript']").count() == 0)
        DB["library_lessons"].remove(bad)

        check("no Content Security Policy violations", not await csp(pg), await csp(pg))

        # ---------- phone ----------
        ph = await openS(br, "tutor", errs, width=390)
        await ph.goto(B + "app.html#tutor/studio/courses"); await ph.wait_for_selector("#cl-lessons tbody tr"); await ph.wait_for_timeout(300)
        check("library works on a phone without sideways scrolling", await no_hscroll(ph))
        await ph.goto(B + "app.html#tutor/studio/l-g10-biology-05"); await ph.wait_for_selector("#cl-body .cl-sec"); await ph.wait_for_timeout(300)
        check("lesson preview fits a phone", await no_hscroll(ph))
        await ph.screenshot(path=os.environ.get("QA_OUT", "/tmp/") + "course_library_phone.png", full_page=False)
        await pg.goto(B + "app.html#tutor/studio/courses"); await pg.wait_for_selector("#cl-lessons tbody tr"); await pg.wait_for_timeout(200)
        await pg.screenshot(path=os.environ.get("QA_OUT", "/tmp/") + "course_library.png", full_page=False)
        await pg.goto(B + "app.html#tutor/studio/l-g4-fractions-03"); await pg.wait_for_selector("#cl-body .cl-sec"); await pg.wait_for_timeout(200)
        await pg.screenshot(path=os.environ.get("QA_OUT", "/tmp/") + "course_library_lesson.png", full_page=False)

        # ---------- students and parents ----------
        for persona in ("student", "parent"):
            CALLS.clear()
            sp = await openS(br, persona, errs)
            await sp.goto(B + "app.html#tutor/studio/courses"); await sp.wait_for_timeout(900)
            check(persona + " cannot open the course library", await sp.locator("#cl-filters").count() == 0)
            check(persona + "'s page never asks for library lessons", not [n for n, _ in CALLS if "library_" in n], [n for n, _ in CALLS if "library_" in n])
        await br.close()
    print("\n".join(("PASS " if ok else "FAIL ") + n for n, ok in results))
    total = sum(1 for _, ok in results if ok)
    print(f"{total}/{len(results)} passed | axe violations: {len(ax)} | JS errors: {'; '.join(errs) or 'none'}")
    if errs or ax or total != len(results): raise SystemExit(1)

async def ax_scan(pg, label, ax): await axe(pg, label, ax)

asyncio.run(main())

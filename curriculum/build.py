#!/usr/bin/env python3
"""Course Library builder.

Reads curriculum/src/<course>.json (the authoring format, see curriculum/README.md), checks that every
lesson has every required part, converts each lesson to Teaching Studio blocks, and writes:
  * curriculum/build/library.json                      (everything, for tests)
  * supabase/migrations/0020_course_library_<course>.sql (one seed migration per course)

Every block is marked ai=true / reviewed=false: these lessons were written with AI, so a tutor must
review each part in the editor before it can be published (studio_validate enforces this).

Usage: python3 curriculum/build.py [--check]   (--check: validate only, write nothing)
"""
import html, json, os, re, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(ROOT)
LEVELS = ["kindergarten", "elementary", "middle", "high", "college", "adult"]
GRADES = {"k", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "college", "adult"}
DIFF = {"beginner", "intermediate", "advanced"}
ALLOWED_TAGS = {"b", "i", "u", "ul", "ol", "li", "a", "sub", "sup", "br", "p"}
# Same pattern as private.studio_unsafe() in the database.
UNSAFE = re.compile(r"<\s*/?\s*(script|iframe|object|embed|style|link|meta|form|svg|math\s+xlink)|javascript\s*:|vbscript\s*:|data\s*:\s*text/html|\son[a-z]+\s*=", re.I)
TAG = re.compile(r"<(/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>")
TAGLIKE = re.compile(r"<\s*/?\s*[a-zA-Z!]")

errors = []


def err(where, msg):
    errors.append(f"{where}: {msg}")


def check_html(where, s):
    if not isinstance(s, str) or not s.strip():
        err(where, "empty text")
        return
    if UNSAFE.search(s):
        err(where, "looks like runnable code")
    for m in TAG.finditer(s):
        tag, attrs = m.group(2).lower(), m.group(3)
        if tag not in ALLOWED_TAGS:
            err(where, f"tag <{tag}> isn't allowed")
        if tag == "a" and not m.group(1):
            h = re.search(r'href="([^"]+)"', attrs)
            if not h or not h.group(1).startswith("https://"):
                err(where, "links must be https")
        elif attrs.strip() and tag != "a":
            err(where, f"<{tag}> can't have attributes")
    if len(s) > 4000:
        err(where, "text is too long")


def plain(where, s, limit=1000):
    if not isinstance(s, str) or not s.strip():
        err(where, "empty")
    elif len(s) > limit:
        err(where, f"longer than {limit} characters")
    elif UNSAFE.search(s) or TAGLIKE.search(s):
        err(where, "must be plain text (no tags)")


def esc(s):
    """Plain text that goes inside our generated HTML."""
    return html.escape(s, quote=False)


class Ids:
    def __init__(self):
        self.n = 0

    def __call__(self, p):
        self.n += 1
        return f"{p}{self.n}"


def blk(ids, btype, **kw):
    b = {"id": ids("b"), "type": btype}
    b.update(kw)
    b["ai"] = True
    b["reviewed"] = False
    return b


def ol(items):
    return "<ol>" + "".join(f"<li>{x}</li>" for x in items) + "</ol>"


def balanced(course_id, n, i, q):
    """Multiple-choice answers: put the correct choice in a rotating position (others keep their order), so
    the right answer isn't usually in the same place. True/false keeps True, False."""
    if q.get("tf"):
        return ["True", "False"], q["c"]
    opts = list(q["o"])
    right = opts.pop(q["c"])
    target = (sum(map(ord, course_id)) + n * 5 + i) % (len(opts) + 1)
    opts.insert(target, right)
    return opts, target


def convert(course, L):
    """One authoring lesson -> Studio content (sections and blocks)."""
    ids = Ids()
    secs = []

    def sec(title, blocks):
        secs.append({"id": ids("s"), "title": title, "blocks": blocks})

    notes = "Tutor notes:\n" + "\n".join("• " + x for x in L["notes"])
    sec("Overview", [
        blk(ids, "objectives", items=L["obj"]),
        blk(ids, "text", html=f"<p>{L['sum']}</p><p><b>Level:</b> {esc(course['level_name'])} · <b>Subject:</b> {esc(course['subject'])} · "
                              f"<b>Recommended time:</b> {L['dur']} minutes</p>"),
        blk(ids, "note", text=notes),
    ])
    learn = []
    for item in L["learn"]:
        if item.startswith("$"):
            learn.append(blk(ids, "math", tex=item[1:].strip()))
        elif item.startswith("## "):
            learn.append(blk(ids, "heading", text=item[3:].strip()))
        else:
            learn.append(blk(ids, "text", html=f"<p>{item}</p>"))
    sec("Learn", learn)
    exb = []
    for i, e in enumerate(L["ex"], 1):
        exb.append(blk(ids, "heading", text=f"Example {i}: {e['t']}"))
        exb.append(blk(ids, "text", html=ol(e["s"]) + f"<p><b>Answer:</b> {e['a']}</p>"))
        if e.get("tex"):
            exb.append(blk(ids, "math", tex=e["tex"]))
    sec("Worked examples", exb)
    gp = L["gp"]
    sec("Guided practice", [
        blk(ids, "text", html=f"<p>{gp['i']}</p>" + ol(gp["q"])),
        blk(ids, "note", text="Guided practice answers:\n" + "\n".join(f"{i}. {re.sub('<[^>]+>', '', a)}" for i, a in enumerate(gp["a"], 1))),
    ])
    a = L["act"]
    sec("Activity: " + a["t"], [blk(ids, "text", html=(f"<p><b>You need:</b> {a['m']}</p>" if a.get("m") else "") + ol(a["s"]))])
    qs = []
    for i, q in enumerate(L["quiz"]):
        opts, c = balanced(course["id"], L["n"], i, q)
        qs.append(blk(ids, "question", kind="tf" if q.get("tf") else "mcq", prompt=q["q"], options=opts, correct=c, explanation=q["e"]))
    sec("Check your understanding (quiz)", qs)
    hw = L["hw"]
    sec("Homework", [
        blk(ids, "text", html="<p>Complete these five exercises.</p>" + ol(hw["q"])),
        blk(ids, "note", text="Homework answer key:\n" + "\n".join(f"{i}. {re.sub('<[^>]+>', '', x)}" for i, x in enumerate(hw["a"], 1))),
    ])
    if L.get("parent"):
        sec("For families", [blk(ids, "text", html=f"<p>{L['parent']}</p>")])
    res = L.get("res") or course["resources"]
    sec("Learn more", [blk(ids, "text", html="<p>Free resources (they open in a new tab and have their own terms of use):</p><ul>" +
                                              "".join(f'<li><a href="{u}">{esc(t)}</a></li>' for t, u in res) + "</ul>")])
    return {"sections": secs}


LEVEL_NAMES = {"kindergarten": "Kindergarten", "elementary": "Elementary school", "middle": "Middle school",
               "high": "High school", "college": "College", "adult": "Adult education"}


def check_course(c):
    w = c.get("id", "?")
    for k in ("id", "title", "level", "grade", "subject", "difficulty", "language", "description", "resources", "lessons"):
        if k not in c:
            err(w, f"missing {k}")
    if errors:
        return
    if not re.fullmatch(r"[a-z0-9-]{3,40}", c["id"]): err(w, "bad id")
    if c["level"] not in LEVELS: err(w, "bad level")
    if c["grade"] not in GRADES: err(w, "bad grade")
    if c["difficulty"] not in DIFF: err(w, "bad difficulty")
    if not re.fullmatch(r"[a-z]{2,3}", c["language"]): err(w, "bad language")
    plain(w + " description", c["description"], 1000)
    for t, u in c["resources"]:
        if not u.startswith("https://"): err(w, f"resource {t} isn't https")
    adult = c["level"] in ("college", "adult")
    nums = [L.get("n") for L in c["lessons"]]
    if nums != list(range(1, 11)): err(w, f"lessons must be numbered 1–10, got {nums}")
    for L in c["lessons"]:
        lw = f"{w} lesson {L.get('n')}"
        for k in ("t", "dur", "diff", "obj", "sum", "learn", "ex", "gp", "act", "hw", "quiz", "notes"):
            if k not in L: err(lw, f"missing {k}")
        if any(k not in L for k in ("t", "dur", "obj", "learn", "ex", "gp", "act", "hw", "quiz", "notes")):
            continue
        plain(lw + " title", L["t"], 120)
        if not (5 <= L["dur"] <= 480): err(lw, "duration must be 5–480 minutes")
        if L.get("diff") not in DIFF: err(lw, "bad difficulty")
        if not (2 <= len(L["obj"]) <= 8): err(lw, "needs 2–8 objectives")
        for o in L["obj"]: plain(lw + " objective", o, 300)
        check_html(lw + " summary", L.get("sum", ""))
        if len(L["learn"]) < 3: err(lw, "the explanation needs at least 3 parts")
        for x in L["learn"]:
            if x.startswith("$"):
                if not x[1:].strip(): err(lw, "empty equation")
            elif x.startswith("## "):
                plain(lw + " heading", x[3:], 200)
            else:
                check_html(lw + " explanation", x)
        if len(L["ex"]) < 2: err(lw, "needs at least two worked examples")
        for e in L["ex"]:
            plain(lw + " example title", e.get("t", ""), 160)
            if len(e.get("s", [])) < 2: err(lw, f"example “{e.get('t')}” needs at least 2 steps")
            for s in e.get("s", []): check_html(lw + " example step", s)
            check_html(lw + " example answer", e.get("a", ""))
        gp = L["gp"]
        check_html(lw + " guided intro", gp.get("i", ""))
        if len(gp.get("q", [])) < 3 or len(gp.get("q", [])) != len(gp.get("a", [])): err(lw, "guided practice needs 3+ questions, each with an answer")
        for s in gp.get("q", []) + gp.get("a", []): check_html(lw + " guided practice", s)
        a = L["act"]
        plain(lw + " activity title", a.get("t", ""), 100)
        if len(a.get("s", [])) < 3: err(lw, "the activity needs at least 3 steps")
        for s in a.get("s", []): check_html(lw + " activity step", s)
        hw = L["hw"]
        if len(hw.get("q", [])) != 5 or len(hw.get("a", [])) != 5: err(lw, "homework needs exactly 5 exercises and 5 answers")
        for s in hw.get("q", []) + hw.get("a", []): check_html(lw + " homework", s)
        if len(L["quiz"]) != 5: err(lw, "the quiz needs exactly 5 questions")
        for i, q in enumerate(L["quiz"], 1):
            qw = f"{lw} quiz {i}"
            plain(qw + " question", q.get("q", ""), 1000)
            plain(qw + " explanation", q.get("e", ""), 1000)
            opts = ["True", "False"] if q.get("tf") else q.get("o", [])
            if not (2 <= len(opts) <= 6): err(qw, "needs 2–6 answer choices")
            if len(set(opts)) != len(opts): err(qw, "answer choices repeat")
            for o in opts: plain(qw + " choice", o, 300)
            if not isinstance(q.get("c"), int) or not (0 <= q["c"] < len(opts)): err(qw, "correct answer index is out of range")
        if not L["notes"]: err(lw, "needs tutor notes")
        for n in L["notes"]: plain(lw + " tutor note", n, 600)
        if adult:
            if L.get("parent"): err(lw, "adult and college lessons have no parent summary")
        else:
            check_html(lw + " parent summary", L.get("parent", ""))
        for t, u in (L.get("res") or []):
            if not u.startswith("https://"): err(lw, f"resource {t} isn't https")
        content = convert(dict(c, level_name=LEVEL_NAMES[c["level"]]), L)
        size = len(json.dumps(content))
        if size > 150000: err(lw, "lesson content is too large")
        if UNSAFE.search(json.dumps(content)): err(lw, "converted content looks like runnable code")


def sql_str(s):
    return "'" + s.replace("'", "''") + "'"


def sql_json(obj):
    s = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    tag = "$j$"
    assert tag not in s
    return f"{tag}{s}{tag}::jsonb"


def course_sql(c, order):
    lines = [f"-- Course Library seed: {c['title']} (generated by curriculum/build.py, do not edit by hand).",
             "-- Re-running replaces this course's catalogue rows; tutors' own copies (studio_lessons) are untouched.",
             "begin;",
             f"insert into public.library_courses (id, title, level, grade, subject, language, difficulty, description, resources, sort) values ("
             f"{sql_str(c['id'])}, {sql_str(c['title'])}, {sql_str(c['level'])}, {sql_str(c['grade'])}, {sql_str(c['subject'])}, {sql_str(c['language'])}, "
             f"{sql_str(c['difficulty'])}, {sql_str(c['description'])}, {sql_json([{'title': t, 'url': u} for t, u in c['resources']])}, {order})",
             "on conflict (id) do update set title = excluded.title, level = excluded.level, grade = excluded.grade, subject = excluded.subject, language = excluded.language,",
             "  difficulty = excluded.difficulty, description = excluded.description, resources = excluded.resources, sort = excluded.sort, updated_at = now();"]
    for L in c["lessons"]:
        lid = f"{c['id']}-{L['n']:02d}"
        content = convert(dict(c, level_name=LEVEL_NAMES[c["level"]]), L)
        lines.append(
            "insert into public.library_lessons (id, course_id, number, title, duration_min, difficulty, objectives, summary, parent_summary, content) values ("
            f"{sql_str(lid)}, {sql_str(c['id'])}, {L['n']}, {sql_str(L['t'])}, {L['dur']}, {sql_str(L['diff'])}, {sql_json(L['obj'])}, "
            f"{sql_str(re.sub('<[^>]+>', '', L['sum']))}, {sql_str(re.sub('<[^>]+>', '', L.get('parent', '')))}, {sql_json(content)})\n"
            "on conflict (id) do update set course_id = excluded.course_id, number = excluded.number, title = excluded.title, duration_min = excluded.duration_min,\n"
            "  difficulty = excluded.difficulty, objectives = excluded.objectives, summary = excluded.summary, parent_summary = excluded.parent_summary,\n"
            "  content = excluded.content, updated_at = now();")
    lines.append("commit;")
    return "\n".join(lines) + "\n"


ORDER = ["k-math", "g4-fractions", "g7-prealgebra", "g10-biology", "college-statistics", "adult-digital-literacy", "adult-english"]


def main():
    check_only = "--check" in sys.argv
    courses = []
    for name in sorted(os.listdir(os.path.join(ROOT, "src"))):
        if not name.endswith(".json"):
            continue
        with open(os.path.join(ROOT, "src", name), encoding="utf-8") as f:
            try:
                c = json.load(f)
            except json.JSONDecodeError as e:
                err(name, f"invalid JSON: {e}")
                continue
        if c.get("id") + ".json" != name:
            err(name, "file name must match the course id")
        check_course(c)
        courses.append(c)
    if errors:
        print("\n".join(errors))
        print(f"\n{len(errors)} problem(s).")
        sys.exit(1)
    courses.sort(key=lambda c: ORDER.index(c["id"]) if c["id"] in ORDER else 99)
    n = sum(len(c["lessons"]) for c in courses)
    print(f"OK: {len(courses)} courses, {n} lessons, {n * 5} quiz questions, {n * 5} homework exercises.")
    if check_only:
        return
    os.makedirs(os.path.join(ROOT, "build"), exist_ok=True)
    out = []
    for i, c in enumerate(courses, 1):
        cc = dict(c, level_name=LEVEL_NAMES[c["level"]])
        out.append({"id": c["id"], "title": c["title"], "level": c["level"], "grade": c["grade"], "subject": c["subject"], "language": c["language"],
                    "difficulty": c["difficulty"], "lessons": [{"id": f"{c['id']}-{L['n']:02d}", "number": L["n"], "title": L["t"], "duration_min": L["dur"],
                                                                "content": convert(cc, L)} for L in c["lessons"]]})
        path = os.path.join(REPO, "supabase", "migrations", f"0020_course_library_{i}_{c['id'].replace('-', '_')}.sql")
        with open(path, "w", encoding="utf-8") as f:
            f.write(course_sql(c, i))
    # Compact per-course data files (rows as stored in library_courses / library_lessons). Loaded into a
    # database as data only (see docs/course-library.md), with a SHA-256 check.
    hashes = {}
    for i, c in enumerate(courses, 1):
        cc = dict(c, level_name=LEVEL_NAMES[c["level"]])
        doc = {"course": {"id": c["id"], "title": c["title"], "level": c["level"], "grade": c["grade"], "subject": c["subject"],
                          "language": c["language"], "difficulty": c["difficulty"], "description": c["description"],
                          "resources": [{"title": t, "url": u} for t, u in c["resources"]], "sort": i},
               "lessons": [{"id": f"{c['id']}-{L['n']:02d}", "course_id": c["id"], "number": L["n"], "title": L["t"], "duration_min": L["dur"],
                            "difficulty": L["diff"], "objectives": L["obj"], "summary": re.sub("<[^>]+>", "", L["sum"]),
                            "parent_summary": re.sub("<[^>]+>", "", L.get("parent", "")), "content": convert(cc, L)} for L in c["lessons"]]}
        data = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        with open(os.path.join(ROOT, "build", f"seed-{c['id']}.json"), "wb") as f:
            f.write(data)
        hashes[c["id"]] = __import__("hashlib").sha256(data).hexdigest()
    with open(os.path.join(ROOT, "build", "SHA256SUMS"), "w") as f:
        f.write("".join(f"{h}  seed-{k}.json\n" for k, h in hashes.items()))
    with open(os.path.join(ROOT, "build", "library.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print("Wrote curriculum/build/library.json and the seed migrations.")


if __name__ == "__main__":
    main()

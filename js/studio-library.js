/* Teaching Studio → Course library (professional tutors only).
 * A catalogue of ready-to-teach courses (7 courses, 70 lessons at launch) that tutors search, preview with
 * answers and tutor notes, and add to My lessons. Added lessons are ordinary Studio drafts: the tutor reviews
 * every AI-written part, edits, translates, publishes to a Study Circle, and can make a graded quiz.
 * Routes: #tutor/studio/courses (search), c-<course> (course), l-<lesson> (lesson preview), g-<course> (progress).
 * The catalogue is readable only by tutors (RLS); students and parents only ever see a tutor's published copy. */
(function () {
  "use strict";
  const APP = window.SSCApp, DB = window.SSCDB, C = window.SSCStudio, SA = window.SSCStudioApp;
  if (!APP || !C || !SA) return;
  const esc = SSC.esc, empty = APP.empty, fmt = APP.fmt, q = encodeURIComponent;

  const LEVELS = [["kindergarten", "Kindergarten"], ["elementary", "Elementary school"], ["middle", "Middle school"], ["high", "High school"], ["college", "College"], ["adult", "Adult education"]];
  const DIFFS = [["beginner", "Beginner"], ["intermediate", "Intermediate"], ["advanced", "Advanced"]];
  const levelName = function (v) { const m = LEVELS.find(function (x) { return x[0] === v; }); return m ? m[1] : v; };
  const diffName = function (v) { const m = DIFFS.find(function (x) { return x[0] === v; }); return m ? m[1] : v; };
  const RESULTS = [["manual", "When I release them (recommended)"], ["immediate", "Right after they submit"], ["after_due", "After the due date"]];

  // ---------------------------------------------------------------- data (cached for the visit)
  let cache = null;
  async function catalog(force) {
    if (cache && !force) return cache;
    const [courses, lessons] = await Promise.all([
      DB.select("library_courses", "select=id,title,level,grade,subject,language,difficulty,description,resources,sort&order=sort.asc,title.asc"),
      DB.select("library_lessons", "select=id,course_id,number,title,duration_min,difficulty,objectives,summary&order=course_id.asc,number.asc&limit=2000")
    ]);
    const byCourse = {};
    (courses || []).forEach(function (c) { byCourse[c.id] = c; c.lessons = []; });
    (lessons || []).forEach(function (l) { if (byCourse[l.course_id]) byCourse[l.course_id].lessons.push(l); });
    cache = { courses: courses || [], lessons: (lessons || []).filter(function (l) { return byCourse[l.course_id]; }), byCourse: byCourse };
    return cache;
  }
  async function copies() {
    const rows = await DB.rpc("library_my_copies", {});
    const m = {};
    (rows || []).forEach(function (r) { if (!m[r.library_lesson_id]) m[r.library_lesson_id] = r; });
    return m;
  }
  const meta = function (c) {
    const out = [];
    [levelName(c.level), C.gradeName(c.grade), c.subject, SA.langName(c.language), diffName(c.difficulty)].forEach(function (x) { if (x && out.indexOf(x) < 0) out.push(x); });
    return out;
  };

  // ---------------------------------------------------------------- add to My lessons
  // One dialog for a single lesson or a whole course. Optionally makes graded quiz drafts too.
  function addDialog(what) {
    return new Promise(function (resolve) {
      const course = what.type === "course";
      APP.openModal('<h2 id="modal-title">' + (course ? "Add the whole course to My lessons" : "Add this lesson to My lessons") + "</h2>" +
        '<p>' + (course ? "All " + esc(what.count) + " lessons of “" + esc(what.title) + "” are copied" : "“" + esc(what.title) + "” is copied") +
        " into My lessons as private drafts that you can edit, translate and publish to your Study Circles.</p>" +
        '<p class="notice notice-info"><span>These lessons were written with AI. Every part arrives marked <strong>AI draft</strong>: read and correct each part, then tick <em>Reviewed</em> (or use “Mark section reviewed”). Nothing can be published before that.</span></p>' +
        '<form id="cl-add-form" class="form-grid" novalidate>' +
        '<label class="check-row full"><input type="checkbox" name="quiz" checked> Also make ' + (course ? "a graded quiz draft for each lesson" : "a graded quiz draft") + " from the quiz questions (scores go to the Gradebook)</label>" +
        '<div class="field full"><label for="cl-results">Students see their quiz results</label><select class="input" id="cl-results" name="results">' + SA.opts(RESULTS, "manual") + "</select>" +
        '<p class="hint">You can change this, set a due date and choose the Study Circle in the quiz editor before publishing.</p></div>' +
        '<div class="full row"><button class="btn btn-primary" type="submit">' + (course ? "Add " + esc(what.count) + " lessons" : "Add lesson") + '</button><button class="btn btn-ghost" type="button" data-cl-cancel>Cancel</button></div></form>');
      const f = document.getElementById("cl-add-form"), dlg = document.getElementById("modal");
      let done = false;
      const finish = function (v) { if (done) return; done = true; dlg.removeEventListener("close", onClose); resolve(v); };
      const onClose = function () { finish(null); };
      dlg.addEventListener("close", onClose);
      f.querySelector("[name=quiz]").addEventListener("change", function () { f.results.disabled = !this.checked; });
      f.querySelector("[data-cl-cancel]").addEventListener("click", function () { APP.closeModal(); });
      f.addEventListener("submit", function (e) {
        e.preventDefault();
        const v = { quiz: f.quiz.checked ? { results_visibility: f.results.value, max_attempts: 1 } : null };
        finish(v); APP.closeModal();
      });
    });
  }
  async function addLesson(lesson) {
    const v = await addDialog({ type: "lesson", title: lesson.title });
    if (!v) return;
    let res = null;
    const ok = await APP.act(async function () { res = await DB.rpc("library_use", { _lesson: lesson.id, _quiz: v.quiz }); },
      v.quiz ? "Lesson and quiz draft added. Review each part, then publish." : "Lesson added. Review each part, then publish.");
    if (ok && res && res.lesson_id) location.hash = "#tutor/studio/e-" + q(res.lesson_id);
  }
  async function addCourse(course) {
    const v = await addDialog({ type: "course", title: course.title, count: course.lessons.length });
    if (!v) return;
    const ok = await APP.act(async function () { await DB.rpc("library_use_course", { _course: course.id, _quiz: v.quiz }); },
      course.lessons.length + " lessons added to My lessons" + (v.quiz ? ", each with a quiz draft." : "."));
    if (ok) location.hash = "#tutor/studio";
  }
  function aiNext(course) {
    try {
      sessionStorage.setItem("ssc.studio.aiPrefill", JSON.stringify({
        subject: course.subject, grade: course.grade, language: course.language,
        duration: (course.lessons[course.lessons.length - 1] || {}).duration_min || 45,
        topic: "", notes: "This lesson extends the course “" + course.title + "”, after: " + course.lessons.map(function (l) { return l.number + ". " + l.title; }).join("; ").slice(0, 700) + "."
      }));
    } catch (e) { /* storage unavailable: the form opens empty */ }
    location.hash = "#tutor/studio/ai";
  }

  // ---------------------------------------------------------------- search and filters
  const norm = function (s) { return String(s || "").toLowerCase(); };
  SA.views.courses = async function (main) {
    const [cat, mine] = await Promise.all([catalog(), copies()]);
    if (!cat.courses.length) {
      main.innerHTML = '<h2 class="h3">Course library</h2>' + empty("The course library is empty. Ask your administrator to load the courses.");
      return;
    }
    const uniq = function (k, name) {
      const seen = {}; const out = [["", "All"]];
      cat.courses.forEach(function (c) { if (!seen[c[k]]) { seen[c[k]] = 1; out.push([c[k], name ? name(c[k]) : c[k]]); } });
      return out;
    };
    const total = cat.lessons.length;
    main.innerHTML = '<div class="ls-head"><h2 class="h3">Course library</h2><div class="row">' +
        '<a class="btn btn-outline btn-sm" href="#tutor/studio/library"><span aria-hidden="true">📁</span> Upload PDFs and presentations</a></div></div>' +
      "<p>" + esc(cat.courses.length) + " courses and " + esc(total) + " ready-to-teach lessons, each with objectives, explanations, worked examples, guided practice, an activity, five homework exercises, a five-question quiz with answers, tutor notes and free resources. " +
      "Add a lesson or a whole course to <a href=\"#tutor/studio\">My lessons</a>, review it, then publish it to a Study Circle.</p>" +
      '<form class="cl-filters" id="cl-filters" role="search" aria-label="Search the course library">' +
        '<div class="field cl-search"><label for="cl-q">Search lessons</label><input class="input" id="cl-q" name="q" type="search" placeholder="For example: equivalent fractions, phishing, photosynthesis" autocomplete="off"></div>' +
        '<div class="field"><label for="cl-level">Level</label><select class="input" id="cl-level" name="level">' + SA.opts([["", "All"]].concat(LEVELS.filter(function (l) { return cat.courses.some(function (c) { return c.level === l[0]; }); })), "") + "</select></div>" +
        '<div class="field"><label for="cl-grade">Grade</label><select class="input" id="cl-grade" name="grade">' + SA.opts(uniq("grade", C.gradeName), "") + "</select></div>" +
        '<div class="field"><label for="cl-subject">Subject</label><select class="input" id="cl-subject" name="subject">' + SA.opts(uniq("subject"), "") + "</select></div>" +
        '<div class="field"><label for="cl-course">Course</label><select class="input" id="cl-course" name="course">' + SA.opts([["", "All"]].concat(cat.courses.map(function (c) { return [c.id, c.title]; })), "") + "</select></div>" +
        '<div class="field"><label for="cl-lang">Language</label><select class="input" id="cl-lang" name="language">' + SA.opts(uniq("language", SA.langName), "") + "</select></div>" +
        '<div class="field"><label for="cl-diff">Difficulty</label><select class="input" id="cl-diff" name="difficulty">' + SA.opts([["", "All"]].concat(DIFFS), "") + "</select></div>" +
        '<div class="field cl-clear"><button class="btn btn-ghost btn-sm" type="reset">Clear filters</button></div>' +
      "</form>" +
      '<p class="hint" id="cl-count" role="status" aria-live="polite"></p>' +
      '<div id="cl-courses"></div><h3 class="h4 mt-20" id="cl-lessons-h">Lessons</h3><div id="cl-lessons"></div>';
    const f = main.querySelector("#cl-filters");
    function draw() {
      const words = norm(f.q.value).split(/\s+/).filter(Boolean);
      const lv = f.level.value, gr = f.grade.value, su = f.subject.value, co = f.course.value, la = f.language.value, di = f.difficulty.value;
      const courseOk = function (c) { return (!lv || c.level === lv) && (!gr || c.grade === gr) && (!su || c.subject === su) && (!co || c.id === co) && (!la || c.language === la); };
      const list = cat.lessons.filter(function (l) {
        const c = cat.byCourse[l.course_id];
        if (!courseOk(c) || (di && l.difficulty !== di)) return false;
        if (!words.length) return true;
        const hay = norm([l.title, l.summary, (l.objectives || []).join(" "), c.title, c.subject].join(" "));
        return words.every(function (w) { return hay.indexOf(w) >= 0; });
      });
      const shown = cat.courses.filter(function (c) { return list.some(function (l) { return l.course_id === c.id; }); });
      main.querySelector("#cl-count").textContent = list.length === total ? "Showing all " + total + " lessons." : list.length + (list.length === 1 ? " lesson matches." : " lessons match.") + (list.length ? "" : " Try fewer words or clear the filters.");
      main.querySelector("#cl-courses").innerHTML = shown.length ? '<ul class="cl-course-grid">' + shown.map(function (c) {
        const n = list.filter(function (l) { return l.course_id === c.id; }).length;
        const added = c.lessons.filter(function (l) { return mine[l.id]; }).length;
        return '<li class="card cl-course"><h3 class="h4"><a href="#tutor/studio/c-' + esc(c.id) + '">' + esc(c.title) + "</a></h3>" +
          '<p class="cl-meta">' + meta(c).map(function (x) { return '<span class="pill">' + esc(x) + "</span>"; }).join(" ") + "</p>" +
          '<p class="hint">' + esc(c.lessons.length) + " lessons" + (n !== c.lessons.length ? " · " + esc(n) + " match" : "") + (added ? " · " + esc(added) + " in My lessons" : "") + "</p></li>";
      }).join("") + "</ul>" : "";
      main.querySelector("#cl-lessons").innerHTML = list.length ? '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Lessons in the course library</caption><thead><tr><th scope="col">Lesson</th><th scope="col">Course</th><th scope="col">Time</th><th scope="col">Difficulty</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>' +
        list.slice(0, 200).map(function (l) {
          const c = cat.byCourse[l.course_id], m = mine[l.id];
          return '<tr><th scope="row"><a href="#tutor/studio/l-' + esc(l.id) + '">' + esc(l.number) + ". " + esc(l.title) + '</a><br><span class="hint">' + esc(l.summary) + "</span></th>" +
            "<td>" + esc(c.title) + "</td><td>" + esc(l.duration_min ? l.duration_min + " min" : "—") + "</td><td>" + esc(diffName(l.difficulty)) + '</td><td class="row-actions">' +
            '<a class="btn btn-outline btn-sm" href="#tutor/studio/l-' + esc(l.id) + '" aria-label="Preview ' + esc(l.title) + '">Preview</a> ' +
            (m ? '<a class="btn btn-ghost btn-sm" href="#tutor/studio/e-' + esc(m.lesson_id) + '" aria-label="Open your copy of ' + esc(l.title) + '">✓ Open my copy</a>'
               : '<button class="btn btn-primary btn-sm" type="button" data-cl-add="' + esc(l.id) + '" aria-label="Add ' + esc(l.title) + ' to My lessons">Add</button>') + "</td></tr>";
        }).join("") + "</tbody></table></div>" : empty("No lessons match your search.");
    }
    f.addEventListener("input", draw);
    f.addEventListener("change", draw);
    f.addEventListener("reset", function () { setTimeout(draw, 0); });
    f.addEventListener("submit", function (e) { e.preventDefault(); draw(); });
    main.addEventListener("click", function (e) {
      const b = e.target.closest("[data-cl-add]");
      if (!b) return;
      const l = cat.lessons.find(function (x) { return x.id === b.dataset.clAdd; });
      if (l) addLesson(l);
    });
    draw();
  };

  // ---------------------------------------------------------------- one course
  SA.views.course = async function (main, id) {
    const [cat, mine] = await Promise.all([catalog(), copies()]);
    const c = cat.byCourse[id];
    if (!c) { main.innerHTML = '<p><a href="#tutor/studio/courses">← Course library</a></p>' + empty("This course isn't in the library."); return; }
    const added = c.lessons.filter(function (l) { return mine[l.id]; }).length;
    main.innerHTML = '<p><a href="#tutor/studio/courses">← Course library</a></p>' +
      '<div class="ls-head"><h2 class="h3">' + esc(c.title) + '</h2></div>' +
      '<p class="cl-meta">' + meta(c).map(function (x) { return '<span class="pill">' + esc(x) + "</span>"; }).join(" ") + "</p>" +
      "<p>" + esc(c.description) + "</p>" +
      '<div class="row mb-20" role="group" aria-label="Course actions">' +
        '<button class="btn btn-primary" type="button" data-cl="course">Add all ' + esc(c.lessons.length) + " lessons to My lessons</button>" +
        '<button class="btn btn-outline" type="button" data-cl="ai"><span aria-hidden="true">🤖</span> Generate another lesson with AI</button>' +
        '<a class="btn btn-outline" href="#tutor/studio/g-' + esc(c.id) + '"><span aria-hidden="true">📈</span> Course progress</a>' +
        '<a class="btn btn-ghost" href="#tutor/studio/library"><span aria-hidden="true">📁</span> Upload PDFs and presentations</a></div>' +
      (added ? '<p class="hint">' + esc(added) + " of " + esc(c.lessons.length) + " lessons are already in My lessons. Adding again makes new copies; your edited copies are kept.</p>" : "") +
      '<ol class="cl-lessons">' + c.lessons.map(function (l) {
        const m = mine[l.id];
        return '<li class="card cl-lesson"><div><h3 class="h4"><a href="#tutor/studio/l-' + esc(l.id) + '">Lesson ' + esc(l.number) + ": " + esc(l.title) + "</a></h3>" +
          '<p class="hint">' + esc(l.duration_min ? l.duration_min + " minutes" : "") + " · " + esc(diffName(l.difficulty)) + "</p>" +
          '<ul class="cl-objectives">' + (l.objectives || []).map(function (o) { return "<li>" + esc(o) + "</li>"; }).join("") + "</ul></div>" +
          '<div class="row-actions"><a class="btn btn-outline btn-sm" href="#tutor/studio/l-' + esc(l.id) + '" aria-label="Preview lesson ' + esc(l.number) + '">Preview</a> ' +
          (m ? '<a class="btn btn-ghost btn-sm" href="#tutor/studio/e-' + esc(m.lesson_id) + '" aria-label="Open your copy of lesson ' + esc(l.number) + '">✓ Open my copy</a> ' : "") +
          '<button class="btn btn-primary btn-sm" type="button" data-cl-add="' + esc(l.id) + '" aria-label="Add lesson ' + esc(l.number) + ' to My lessons">' + (m ? "Add again" : "Add") + "</button></div></li>";
      }).join("") + "</ol>" +
      (c.resources && c.resources.length ? '<h3 class="h4 mt-20">Free resources for this course</h3><ul class="plain-list">' + c.resources.filter(function (r) { return /^https:\/\//.test(r.url || ""); }).map(function (r) {
        return '<li><a href="' + esc(r.url) + '" target="_blank" rel="noopener noreferrer nofollow">' + esc(r.title) + ' <span class="sr-only">(opens in a new tab)</span></a></li>';
      }).join("") + '</ul><p class="hint">Linked resources belong to their publishers and have their own terms of use. The lessons themselves are original SmartShare content.</p>' : "");
    main.addEventListener("click", function (e) {
      const t = e.target.closest("[data-cl], [data-cl-add]");
      if (!t) return;
      if (t.dataset.cl === "course") addCourse(c);
      else if (t.dataset.cl === "ai") aiNext(c);
      else { const l = c.lessons.find(function (x) { return x.id === t.dataset.clAdd; }); if (l) addLesson(l); }
    });
  };

  // ---------------------------------------------------------------- lesson preview (tutor view: answers and notes shown)
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function blockEl(b) {
    switch (b.type) {
      case "heading": return el("h4", "cl-h", b.text);
      case "text": case "summary": { const d = el("div", "cl-text"); C.setSafe(d, b.html || ""); return d; }
      case "math": { const d = el("div", "cl-math"); d.appendChild(C.math(b.tex || "", true)); return d; }
      case "objectives": { const d = el("div", "cl-obj"); d.appendChild(el("p", "cl-label", "Learning objectives")); const ul = el("ul"); (b.items || []).forEach(function (x) { ul.appendChild(el("li", null, x)); }); d.appendChild(ul); return d; }
      case "note": { const d = el("div", "cl-note"); d.appendChild(el("p", "cl-label", "🔒 Tutor only (not shown to students)")); d.appendChild(el("p", "cl-pre", b.text || "")); return d; }
      case "question": {
        const d = el("div", "cl-q");
        d.appendChild(el("p", "cl-qprompt", b.prompt || ""));
        const ol = el("ol", "cl-qopts");
        (b.options || []).forEach(function (o, i) {
          const li = el("li", i === b.correct ? "correct" : null, o);
          if (i === b.correct) li.appendChild(el("span", "cl-correct", " ✓ Correct answer"));
          ol.appendChild(li);
        });
        d.appendChild(ol);
        if (b.explanation) d.appendChild(el("p", "cl-expl", "Explanation: " + b.explanation));
        d.appendChild(el("p", "hint", (b.kind === "tf" ? "True/false" : "Multiple choice") + " · graded automatically · answers are hidden from students until you release them"));
        return d;
      }
      default: return el("p", "hint", "");
    }
  }
  SA.views.liblesson = async function (main, id) {
    const [cat, mine, rows] = await Promise.all([catalog(), copies(),
      DB.select("library_lessons", "select=id,course_id,number,title,duration_min,difficulty,objectives,summary,parent_summary,content&id=eq." + q(id))]);
    const L = rows && rows[0], c = L && cat.byCourse[L.course_id];
    if (!L || !c) { main.innerHTML = '<p><a href="#tutor/studio/courses">← Course library</a></p>' + empty("This lesson isn't in the library."); return; }
    const idx = c.lessons.findIndex(function (x) { return x.id === L.id; }), prev = c.lessons[idx - 1], next = c.lessons[idx + 1], m = mine[L.id];
    main.innerHTML = '<nav class="cl-crumbs" aria-label="Breadcrumb"><a href="#tutor/studio/courses">Course library</a> › <a href="#tutor/studio/c-' + esc(c.id) + '">' + esc(c.title) + "</a></nav>" +
      '<div class="ls-head"><h2 class="h3">Lesson ' + esc(L.number) + ": " + esc(L.title) + "</h2></div>" +
      '<p class="cl-meta">' + meta(c).concat([L.duration_min ? L.duration_min + " minutes" : ""]).filter(Boolean).map(function (x) { return '<span class="pill">' + esc(x) + "</span>"; }).join(" ") + "</p>" +
      '<div class="row mb-20" role="group" aria-label="Lesson actions"><button class="btn btn-primary" type="button" data-cl="add">' + (m ? "Add another copy to My lessons" : "Add to My lessons") + "</button>" +
        (m ? '<a class="btn btn-outline" href="#tutor/studio/e-' + esc(m.lesson_id) + '">✓ Open my copy</a>' : "") + "</div>" +
      '<p class="notice notice-info"><span>This is the tutor view: answers, explanations and tutor notes are shown. Students never see this page. They see the copy you publish, without answers or notes.</span></p>' +
      '<div id="cl-body" class="cl-body"></div>' +
      '<nav class="row mt-20 cl-pager" aria-label="Other lessons in this course">' +
        (prev ? '<a class="btn btn-ghost" href="#tutor/studio/l-' + esc(prev.id) + '">← Lesson ' + esc(prev.number) + ": " + esc(prev.title) + "</a>" : "") +
        (next ? '<a class="btn btn-ghost" href="#tutor/studio/l-' + esc(next.id) + '">Lesson ' + esc(next.number) + ": " + esc(next.title) + " →</a>" : "") + "</nav>";
    const body = main.querySelector("#cl-body");
    (L.content.sections || []).forEach(function (s) {
      const sec = el("section", "cl-sec");
      sec.appendChild(el("h3", "h4", s.title || ""));
      (s.blocks || []).forEach(function (b) { sec.appendChild(blockEl(b)); });
      body.appendChild(sec);
    });
    main.querySelector('[data-cl="add"]').addEventListener("click", function () { addLesson(L); });
  };

  // ---------------------------------------------------------------- course progress
  SA.views.courseprogress = async function (main, id) {
    const cat = await catalog(), c = cat.byCourse[id];
    if (!c) { main.innerHTML = '<p><a href="#tutor/studio/courses">← Course library</a></p>' + empty("This course isn't in the library."); return; }
    const rows = await DB.rpc("library_course_progress", { _course: id }) || [];
    main.innerHTML = '<nav class="cl-crumbs" aria-label="Breadcrumb"><a href="#tutor/studio/courses">Course library</a> › <a href="#tutor/studio/c-' + esc(c.id) + '">' + esc(c.title) + "</a></nav>" +
      '<h2 class="h3">Course progress: ' + esc(c.title) + "</h2>" +
      '<p class="hint">Students who have been given lessons from this course that you published, with what they have finished and their graded quiz results. Only you can see this.</p>' +
      (rows.length ? '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Progress in ' + esc(c.title) + '</caption><thead><tr><th scope="col">Student</th><th scope="col">Study Circle</th><th scope="col">Lessons finished</th><th scope="col">Opened</th><th scope="col">In-lesson questions</th><th scope="col">Graded quizzes</th></tr></thead><tbody>' +
        rows.map(function (r) {
          const pct = r.assigned ? Math.round(100 * r.completed / r.assigned) : 0;
          return '<tr><th scope="row">' + esc(r.student) + "</th><td>" + esc(r.circle || "—") + "</td>" +
            '<td><progress class="cl-progress" max="' + esc(Math.max(r.assigned, 1)) + '" value="' + esc(r.completed) + '" aria-hidden="true"></progress> ' + esc(r.completed) + " of " + esc(r.assigned) + ' <span class="hint">(' + pct + "%)</span></td>" +
            "<td>" + esc(r.opened) + " of " + esc(r.assigned) + "</td>" +
            "<td>" + (r.answered ? esc(r.correct) + " correct of " + esc(r.answered) + " answered" : "None yet") + "</td>" +
            "<td>" + (r.quiz_attempts ? esc(r.quiz_attempts) + (r.quiz_attempts === 1 ? " attempt" : " attempts") + " · average " + esc(r.quiz_average) + "%" : "None yet") + "</td></tr>";
        }).join("") + "</tbody></table></div>"
        : empty("No progress yet. Add lessons from this course to My lessons, review them and publish them to a Study Circle. Students' progress will appear here."));
  };
})();

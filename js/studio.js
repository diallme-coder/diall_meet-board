/* Teaching Studio (professional tutors): one workspace inside the tutor dashboard to create, prepare,
 * preview and publish lessons. Create → Prepare → Preview → Publish.
 *  - Everything is a private draft until the tutor publishes it to one of their Study Circles.
 *  - The database checks every save and every publish again; this page only makes it easy.
 *  - AI drafts are marked as AI until the tutor ticks "Reviewed" on each part.
 * Sections: My lessons, Create new lesson, AI lesson assistant, Resource library, Homework & assignments,
 * Quiz builder, Presentation studio, Whiteboard, Drafts, Publishing center, Student progress.
 * The lesson editor lives in studio-editor.js; presentations and boards in studio-present.js. */
(function () {
  "use strict";
  const APP = window.SSCApp, DB = window.SSCDB, ST = window.SSCStorage, SV = window.SSCServer, C = window.SSCStudio;
  if (!APP || !C) return;
  const S = APP.sections, esc = SSC.esc, card = APP.card, empty = APP.empty, fmt = APP.fmt, st = APP.state;
  const q = encodeURIComponent;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  const GRADES = [["", "Not set"], ["k", "Kindergarten"]].concat([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(function (n) { return [String(n), "Grade " + n]; }), [["college", "College"], ["adult", "Adult learners"]]);
  const LANGS = [["en", "English"], ["fr", "French"], ["es", "Spanish"], ["ar", "Arabic"], ["pt", "Portuguese"], ["zh", "Chinese (Simplified)"], ["de", "German"], ["it", "Italian"], ["ru", "Russian"], ["hi", "Hindi"]];
  const langName = function (c) { const m = LANGS.find(function (x) { return x[0] === c; }); return m ? m[1] : c; };
  const NAV = [
    ["", "My lessons", "📚"], ["new", "Create new lesson", "➕"], ["ai", "AI lesson assistant", "🤖"], ["library", "Resource library", "📁"],
    ["homework", "Homework & assignments", "📝"], ["quiz", "Quiz builder", "❓"], ["present", "Presentation studio", "🖥️"], ["board", "Whiteboard", "✏️"],
    ["drafts", "Drafts", "🗂️"], ["publish", "Publishing center", "📤"], ["progress", "Student progress", "📈"], ["courses", "Course library", "🎓"]
  ];
  const opts = function (list, cur) { return list.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === cur ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join(""); };
  const go = function (sub) { location.hash = "#tutor/studio" + (sub ? "/" + q(sub) : ""); };
  const lines = function (t) { return String(t || "").split(/\n+/).map(function (x) { return x.trim(); }).filter(Boolean); };
  // A field's error message. The app removes old messages as fields change, so it is made again when needed.
  function fieldErr(input, msg) {
    let e = document.getElementById(input.id + "-err");
    if (!msg) { if (e) e.remove(); input.removeAttribute("aria-invalid"); return; }
    if (!e) { e = document.createElement("p"); e.className = "field-error"; e.id = input.id + "-err"; input.insertAdjacentElement("afterend", e); }
    e.textContent = msg; input.setAttribute("aria-invalid", "true");
    const d = (input.getAttribute("aria-describedby") || "").split(" ").filter(Boolean);
    if (d.indexOf(e.id) < 0) input.setAttribute("aria-describedby", d.concat(e.id).join(" "));
    input.focus();
  }
  const bid = function () { return "b" + APP.uuid().replace(/-/g, "").slice(0, 12); };

  // ---------------------------------------------------------------- data
  async function load(res) { // private file -> bytes, through a short-lived link
    const url = await ST.signedUrl("materials", res.path, 120);
    const r = await fetch(url, { credentials: "omit" });
    if (!r.ok) throw new Error("The file couldn't be downloaded (" + r.status + ").");
    return r.arrayBuffer();
  }
  const lessons = function () { return DB.select("studio_lessons", "select=id,title,subject,grade,language,duration_min,archived,updated_at,rev&tutor_id=eq." + st.me.id + "&order=updated_at.desc&limit=500"); };
  const pubs = function () { return DB.select("studio_publications", "select=id,lesson_id,circle_id,status,audience,student_ids,publish_at,available_from,available_until,version,title&tutor_id=eq." + st.me.id + "&order=publish_at.desc&limit=500"); };
  const resources = function () { return DB.select("studio_resources", "select=id,folder_id,name,kind,path,url,size,tags,description,created_at&owner_id=eq." + st.me.id + "&order=created_at.desc&limit=1000"); };
  const folders = function () { return DB.select("studio_folders", "select=id,name,parent_id&owner_id=eq." + st.me.id + "&order=name.asc"); };
  async function myCircles() { const all = await APP.circles(); return all.filter(function (c) { return c.tutor_id === st.me.id; }); }
  function blank(type) {
    const b = { id: bid(), type: type };
    if (type === "heading") b.text = "";
    if (type === "text" || type === "summary") b.html = "";
    if (type === "math") b.tex = "";
    if (type === "table") { b.rows = [["", ""], ["", ""]]; b.caption = ""; }
    if (type === "question") { b.kind = "mcq"; b.prompt = ""; b.options = ["", "", "", ""]; b.correct = null; b.explanation = ""; }
    if (type === "objectives") b.items = [""];
    if (type === "note") b.text = "";
    if (type === "image") { b.resource_id = null; b.alt = ""; b.decorative = false; b.caption = ""; }
    if (type === "video" || type === "file") { b.resource_id = null; b.title = ""; }
    return b;
  }
  const sec = function (title, blocks) { return { id: bid(), title: title, blocks: blocks || [blank("text")] }; };
  const TEMPLATES = {
    blank: { label: "Blank lesson", hint: "One empty section.", make: function () { return [sec("Introduction")]; } },
    standard: { label: "Standard lesson", hint: "Warm-up, teach, worked example, practice, check, summary.", make: function () {
      return [sec("Warm-up"), sec("Learn", [blank("heading"), blank("text")]), sec("Worked example", [blank("text"), blank("math")]),
        sec("Practice", [blank("question")]), sec("Check for understanding", [blank("question")]), sec("Summary", [blank("summary")])];
    } },
    examples: { label: "Worked examples", hint: "Two examples step by step, then the student's turn.", make: function () {
      return [sec("Example 1", [blank("text"), blank("math")]), sec("Example 2", [blank("text"), blank("math")]), sec("Your turn", [blank("question"), blank("question")])];
    } },
    flipped: { label: "Flipped classroom", hint: "Watch before class, work together in class, exit ticket.", make: function () {
      return [sec("Before class", [blank("video"), blank("text")]), sec("In class", [blank("text")]), sec("Exit ticket", [blank("question")])];
    } }
  };
  // Creates a lesson draft and saves its first content through the checked save. Returns the id.
  async function createLesson(meta, sections, kind, extra) {
    const row = await DB.insert("studio_lessons", { title: (meta.title || "Untitled lesson").slice(0, 160), subject: (meta.subject || "").slice(0, 80), grade: meta.grade || "",
      language: meta.language || "en", duration_min: meta.duration_min || null, objectives: (meta.objectives || []).slice(0, 20) });
    if (!row) throw new Error("The lesson couldn't be created.");
    await DB.rpc("studio_save_lesson", { _id: row.id, _patch: Object.assign({ content: { sections: sections } }, extra || {}), _rev: row.rev, _kind: kind || "manual" });
    return row.id;
  }

  // ---------------------------------------------------------------- shell
  function shell(cur, body, wide) {
    let collapsed = !!wide; try { collapsed = collapsed || localStorage.getItem("ssc.studio.nav") === "closed"; } catch (e) {}
    const label = (NAV.find(function (n) { return n[0] === cur; }) || ["", "Teaching Studio"])[1];
    return '<div class="studio' + (collapsed ? " nav-closed" : "") + '">' +
      '<div class="view-head studio-head"><div><h1 tabindex="-1">Teaching Studio</h1><p>Create, prepare, preview and publish lessons for your Study Circles.</p></div>' +
      '<div class="studio-primary" role="group" aria-label="Main actions">' +
        '<a class="btn btn-primary" href="#tutor/studio/new"><span aria-hidden="true">➕</span> Create Lesson</a>' +
        '<a class="btn btn-outline" href="#tutor/studio/ai"><span aria-hidden="true">🤖</span> Prepare With AI</a>' +
        '<a class="btn btn-outline" href="#tutor/studio/library"><span aria-hidden="true">📁</span> Upload Resources</a>' +
        '<a class="btn btn-outline" href="#tutor/studio/publish"><span aria-hidden="true">📤</span> Publish</a></div></div>' +
      '<div class="studio-layout"><nav class="studio-nav" aria-label="Teaching Studio sections">' +
        '<button class="btn btn-ghost btn-sm studio-nav-toggle" type="button" aria-expanded="' + !collapsed + '" aria-controls="studio-nav-list" data-studio-nav>' +
        '<span aria-hidden="true">☰</span> <span class="snt-label">' + (collapsed ? "Show sections" : "Hide sections") + '</span></button>' +
        '<ul id="studio-nav-list">' + NAV.map(function (n) {
          return '<li><a href="#tutor/studio' + (n[0] ? "/" + n[0] : "") + '"' + (n[0] === cur ? ' aria-current="page"' : "") + '><span aria-hidden="true">' + n[2] + '</span> ' + esc(n[1]) + "</a></li>";
        }).join("") + "</ul></nav>" +
      '<div class="studio-main" id="studio-main" aria-label="' + esc(label) + '">' + body + "</div></div></div>";
  }
  function stepper(at) {
    const steps = ["Create", "Prepare", "Preview", "Publish"];
    return '<ol class="stepper" aria-label="Lesson steps">' + steps.map(function (s, i) {
      return '<li class="' + (i < at ? "done" : i === at ? "now" : "") + '"' + (i === at ? ' aria-current="step"' : "") + '><span class="step-n" aria-hidden="true">' + (i < at ? "✓" : i + 1) + "</span> " + s +
        (i < at ? '<span class="sr-only"> (done)</span>' : "") + "</li>";
    }).join("") + "</ol>";
  }

  // The route sub-part says which view: "", a section key, or "e-<id>" (editor), "p-<id>" (presentation),
  // "w-<id>" (board), "r-<id>" (progress of one publication). Unknown values fall back to My lessons.
  function parseSub() {
    const sub = decodeURIComponent(st.sub || "");
    const m = /^([epwrxn])-(.+)$/.exec(sub);
    if (m && UUID.test(m[2])) return { view: { e: "editor", p: "slides", w: "boardedit", r: "report", x: "pdfwork", n: "notesedit" }[m[1]], id: m[2] };
    // Course Library: c-<course id>, l-<lesson id>, g-<course id> (progress). Library ids are short slugs.
    const lib = /^([clg])-([a-z0-9-]{3,48})$/.exec(sub);
    if (lib) return { view: { c: "course", l: "liblesson", g: "courseprogress" }[lib[1]], id: lib[2] };
    if (NAV.some(function (n) { return n[0] === sub; })) return { view: sub || "lessons", id: null };
    return { view: "lessons", id: null };
  }
  S["tutor.studio"] = async function () {
    if (!st.me) return "";
    const r = parseSub();
    const cur = { editor: "", slides: "present", boardedit: "board", report: "progress", pdfwork: "", notesedit: "", course: "courses", liblesson: "courses", courseprogress: "courses" }[r.view];
    // The PDF workspace needs the room: the section menu starts folded there.
    return shell(cur !== undefined ? cur : (r.view === "lessons" ? "" : r.view), '<p class="hint" role="status">Loading…</p>', r.view === "pdfwork" || r.view === "notesedit");
  };
  const VIEWS = {};
  APP.hooks.afterRender.push(function (view, s) {
    if (s.role !== "tutor" || s.section !== "studio") return;
    const main = view.querySelector("#studio-main");
    if (!main) return;
    const r = parseSub();
    const fn = VIEWS[r.view] || (SA.views && SA.views[r.view]);
    if (!fn) { main.innerHTML = empty("This part of the studio isn't available."); return; }
    Promise.resolve(fn(main, r.id)).catch(function (e) {
      main.innerHTML = '<div class="notice notice-error" role="alert"><div><strong>This page couldn\'t load.</strong> ' + esc(e.message || "") + "</div></div>";
    });
  });
  document.addEventListener("click", function (e) {
    const t = e.target.closest("[data-studio-nav]");
    if (!t) return;
    const root = t.closest(".studio"), open = t.getAttribute("aria-expanded") !== "true";
    root.classList.toggle("nav-closed", !open);
    t.setAttribute("aria-expanded", String(open));
    t.querySelector(".snt-label").textContent = open ? "Hide sections" : "Show sections";
    try { localStorage.setItem("ssc.studio.nav", open ? "open" : "closed"); } catch (err) {}
  });

  function statusOf(l, ps) {
    const mine = ps.filter(function (p) { return p.lesson_id === l.id && p.status !== "unpublished"; });
    if (l.archived) return '<span class="pill">Archived</span>';
    if (!mine.length) return '<span class="pill warn">Draft</span>';
    const live = mine.filter(function (p) { return p.status === "live"; }).length, sch = mine.length - live;
    return (live ? '<span class="pill ok">Published · ' + live + (live === 1 ? " circle" : " circles") + "</span> " : "") + (sch ? '<span class="pill">Scheduled · ' + sch + "</span>" : "");
  }

  // ---------------------------------------------------------------- My lessons / Drafts
  async function lessonList(main, draftsOnly) {
    const [ls, ps] = await Promise.all([lessons(), pubs()]);
    const published = new Set(ps.filter(function (p) { return p.status !== "unpublished"; }).map(function (p) { return p.lesson_id; }));
    let filter = draftsOnly ? "drafts" : "active", term = "";
    function rows() {
      const list = ls.filter(function (l) {
        if (filter === "active" && l.archived) return false;
        if (filter === "drafts" && (l.archived || published.has(l.id))) return false;
        if (filter === "published" && (!published.has(l.id) || l.archived)) return false;
        if (filter === "archived" && !l.archived) return false;
        return !term || (l.title + " " + l.subject).toLowerCase().indexOf(term) >= 0;
      });
      if (!list.length) return ls.length ? empty("No lessons match.") : "";
      return '<div class="table-wrap"><table class="data-table studio-table"><caption class="sr-only">Your lessons</caption><thead><tr><th scope="col">Lesson</th><th scope="col">Subject and grade</th><th scope="col">Status</th><th scope="col">Last saved</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>' +
        list.map(function (l) {
          return '<tr><th scope="row"><a href="#tutor/studio/e-' + esc(l.id) + '">' + esc(l.title) + "</a></th><td>" + esc([l.subject, C.gradeName(l.grade)].filter(Boolean).join(" · ") || "—") + "</td><td>" + statusOf(l, ps) + "</td><td>" + esc(fmt(l.updated_at)) + '</td><td class="row-actions">' +
            '<a class="btn btn-outline btn-sm" href="#tutor/studio/e-' + esc(l.id) + '" aria-label="Edit ' + esc(l.title) + '">Edit</a> ' +
            '<button class="btn btn-ghost btn-sm" type="button" data-ls="dup" data-id="' + esc(l.id) + '" aria-label="Duplicate ' + esc(l.title) + '">Duplicate</button> ' +
            '<button class="btn btn-ghost btn-sm" type="button" data-ls="' + (l.archived ? "restore" : "archive") + '" data-id="' + esc(l.id) + '" aria-label="' + (l.archived ? "Restore " : "Archive ") + esc(l.title) + '">' + (l.archived ? "Restore" : "Archive") + "</button> " +
            '<button class="btn btn-ghost btn-sm text-danger" type="button" data-ls="del" data-id="' + esc(l.id) + '" aria-label="Delete ' + esc(l.title) + '">Delete</button></td></tr>';
        }).join("") + "</tbody></table></div>";
    }
    const intro = ls.length ? "" : '<div class="studio-welcome">' + stepper(0) +
      "<p>Lessons you make here stay private until you publish them. You can write one yourself, start from a template, or have the AI assistant draft one for you to check.</p>" +
      '<div class="row"><a class="btn btn-primary" href="#tutor/studio/new">➕ Create your first lesson</a><a class="btn btn-outline" href="#tutor/studio/courses">🎓 Start from the course library</a><a class="btn btn-outline" href="#tutor/studio/ai">🤖 Prepare one with AI</a></div></div>';
    main.innerHTML = '<div class="ls-head"><h2 class="h3">' + (draftsOnly ? "Drafts" : "My lessons") + "</h2>" +
      (draftsOnly ? "" : '<div class="row"><a class="btn btn-outline btn-sm" href="#tutor/studio/courses">🎓 Course library</a><button class="btn btn-primary btn-sm" type="button" data-ls="openpdf">📄 Open PDF</button></div>') + "</div>" +
      (draftsOnly ? '<p class="hint">Lessons that haven\'t been published to any circle. Only you can see them.</p>' : "") + intro +
      (ls.length ? '<div class="studio-filters" role="search"><label class="sr-only" for="ls-q">Search lessons</label><input class="input" id="ls-q" type="search" placeholder="Search by title or subject" autocomplete="off">' +
        '<label class="sr-only" for="ls-f">Show</label><select class="input" id="ls-f">' + opts([["active", "All lessons"], ["drafts", "Drafts"], ["published", "Published"], ["archived", "Archived"]], filter) + "</select></div>" : "") +
      '<div id="ls-rows" aria-live="polite">' + rows() + "</div>" + (draftsOnly ? "" : '<div class="mt-20" id="ls-notes"></div>');
    if (!draftsOnly && SA.notesList) SA.notesList(main.querySelector("#ls-notes")).catch(function () {});
    const out = main.querySelector("#ls-rows");
    main.addEventListener("input", function (e) { if (e.target.id === "ls-q") { term = e.target.value.trim().toLowerCase(); out.innerHTML = rows(); } });
    main.addEventListener("change", function (e) { if (e.target.id === "ls-f") { filter = e.target.value; out.innerHTML = rows(); } });
    main.addEventListener("click", async function (e) {
      const b = e.target.closest("[data-ls]"); if (!b) return;
      if (b.dataset.ls === "openpdf") { if (SA.openPdfPicker) SA.openPdfPicker(); return; }
      const id = b.dataset.id, l = ls.find(function (x) { return x.id === id; });
      if (b.dataset.ls === "dup") { await APP.act(async function () { const nid = await DB.rpc("studio_duplicate_lesson", { _id: id }); go("e-" + nid); }, "Copy made."); return; }
      if (b.dataset.ls === "archive" || b.dataset.ls === "restore") {
        await APP.act(function () { return DB.rpc("studio_archive_lesson", { _id: id, _archived: b.dataset.ls === "archive" }); }, b.dataset.ls === "archive" ? "Archived." : "Restored.");
        l.archived = b.dataset.ls === "archive"; out.innerHTML = rows(); return;
      }
      if (b.dataset.ls === "del") {
        if (!(await APP.ask("Delete “" + l.title + "”? Its saved versions are deleted too. This can't be undone.", { confirmLabel: "Delete lesson" }))) return;
        if (await APP.act(function () { return DB.rpc("studio_delete_lesson", { _id: id }); }, "Lesson deleted.")) { ls.splice(ls.indexOf(l), 1); out.innerHTML = rows(); }
      }
    });
  }
  VIEWS.lessons = function (m) { return lessonList(m, false); };
  VIEWS.drafts = function (m) { return lessonList(m, true); };

  // ---------------------------------------------------------------- Create new lesson (guided)
  VIEWS.new = function (main) {
    main.innerHTML = stepper(0) + '<h2 class="h3">Create a new lesson</h2>' +
      '<form class="form-grid studio-form" id="nl-form" novalidate>' +
      '<div class="field full"><label for="nl-title">Lesson title <span aria-hidden="true">*</span></label><input class="input" id="nl-title" name="title" required maxlength="160" autocomplete="off"></div>' +
      '<div class="field"><label for="nl-subject">Subject</label><input class="input" id="nl-subject" name="subject" maxlength="80" placeholder="For example: Algebra"></div>' +
      '<div class="field"><label for="nl-grade">Grade level</label><select class="input" id="nl-grade" name="grade">' + opts(GRADES, "") + "</select></div>" +
      '<div class="field"><label for="nl-lang">Lesson language</label><select class="input" id="nl-lang" name="language">' + opts(LANGS, "en") + "</select></div>" +
      '<div class="field"><label for="nl-dur">Length (minutes)</label><input class="input" id="nl-dur" name="duration" type="number" min="5" max="480" step="5" value="45"></div>' +
      '<div class="field full"><label for="nl-obj">Learning objectives</label><textarea class="input" id="nl-obj" name="objectives" rows="3" aria-describedby="nl-obj-hint" placeholder="Solve two-step equations"></textarea><p class="hint" id="nl-obj-hint">One per line. Students see these at the top of the lesson.</p></div>' +
      '<fieldset class="full choice-cards"><legend>Start from</legend>' + Object.keys(TEMPLATES).map(function (k, i) {
        return '<label class="choice"><input type="radio" name="tpl" value="' + k + '"' + (i === 1 ? " checked" : "") + "><span><strong>" + esc(TEMPLATES[k].label) + "</strong><small>" + esc(TEMPLATES[k].hint) + "</small></span></label>";
      }).join("") + "</fieldset>" +
      '<div class="full row"><button class="btn btn-primary" type="submit">Create lesson and open the editor</button><a class="btn btn-ghost" href="#tutor/studio">Cancel</a></div></form>';
    main.querySelector("#nl-title").focus();
    main.querySelector("#nl-form").addEventListener("submit", async function (e) {
      e.preventDefault();
      const f = e.target, tIn = f.querySelector("#nl-title"), title = tIn.value.trim();
      if (!title) { fieldErr(tIn, "Enter a title for the lesson."); return; }
      fieldErr(tIn, null);
      const btn = f.querySelector("[type=submit]"); btn.disabled = true; btn.textContent = "Creating…";
      const dur = parseInt(f.duration.value, 10);
      const ok = await APP.act(async function () {
        const id = await createLesson({ title: title, subject: f.subject.value.trim(), grade: f.grade.value, language: f.language.value,
          duration_min: dur >= 5 && dur <= 480 ? dur : null, objectives: lines(f.objectives.value) }, TEMPLATES[f.tpl.value].make(), "manual");
        go("e-" + id);
      }, "Lesson created.");
      if (!ok) { btn.disabled = false; btn.textContent = "Create lesson and open the editor"; }
    });
  };

  // ---------------------------------------------------------------- AI lesson assistant
  VIEWS.ai = function (main) {
    main.innerHTML = stepper(1) + '<h2 class="h3">AI lesson assistant</h2>' +
      '<p>Describe the lesson and the assistant drafts an outline, explanations, worked examples, practice, homework and quiz questions. ' +
      "Every part is marked <strong>AI draft</strong> until you check it and tick <em>Reviewed</em>; nothing can be published before that.</p>" +
      '<form class="form-grid studio-form" id="ai-form" novalidate>' +
      '<div class="field"><label for="ai-subject">Subject</label><input class="input" id="ai-subject" name="subject" maxlength="80" placeholder="Mathematics"></div>' +
      '<div class="field"><label for="ai-topic">Topic <span aria-hidden="true">*</span></label><input class="input" id="ai-topic" name="topic" required maxlength="200" placeholder="Factoring quadratic equations"></div>' +
      '<div class="field"><label for="ai-grade">Grade level</label><select class="input" id="ai-grade" name="grade">' + opts(GRADES, "") + "</select></div>" +
      '<div class="field"><label for="ai-dur">Length (minutes)</label><input class="input" id="ai-dur" name="duration" type="number" min="5" max="480" step="5" value="45"></div>' +
      '<div class="field"><label for="ai-lang">Language of the lesson</label><select class="input" id="ai-lang" name="language">' + opts(LANGS, "en") + "</select></div>" +
      '<div class="field full"><label for="ai-obj">Learning objectives</label><textarea class="input" id="ai-obj" name="objectives" rows="3" aria-describedby="ai-obj-h"></textarea><p class="hint" id="ai-obj-h">One per line. Leave empty and the assistant suggests some.</p></div>' +
      '<div class="field full"><label for="ai-notes">Notes for the assistant</label><textarea class="input" id="ai-notes" name="notes" rows="2" maxlength="1000" placeholder="My students find negative numbers hard. Use real-life examples."></textarea></div>' +
      '<fieldset class="full"><legend>Also prepare</legend><label class="check-row"><input type="checkbox" name="mkquiz" checked> A quiz draft from the quiz questions</label>' +
      '<label class="check-row"><input type="checkbox" name="mkhw" checked> A homework draft</label></fieldset>' +
      '<p class="hint full">Don\'t include students\' names or personal details. What you type is sent to the AI service to write the draft.</p>' +
      '<div class="full row"><button class="btn btn-primary" type="submit">🤖 Prepare the lesson</button></div></form><div id="ai-out" aria-live="polite"></div>';
    const form = main.querySelector("#ai-form"), out = main.querySelector("#ai-out");
    // The Course Library can hand over a course's subject, grade and a suggested next topic.
    try {
      const pre = JSON.parse(sessionStorage.getItem("ssc.studio.aiPrefill") || "null");
      sessionStorage.removeItem("ssc.studio.aiPrefill");
      if (pre && typeof pre === "object") {
        if (typeof pre.subject === "string") form.subject.value = pre.subject.slice(0, 80);
        if (typeof pre.topic === "string") form.topic.value = pre.topic.slice(0, 200);
        if (GRADES.some(function (g) { return g[0] === pre.grade; })) form.grade.value = pre.grade;
        if (LANGS.some(function (g) { return g[0] === pre.language; })) form.language.value = pre.language;
        if (pre.duration >= 5 && pre.duration <= 480) form.duration.value = String(pre.duration);
        if (typeof pre.notes === "string") form.notes.value = pre.notes.slice(0, 1000);
      }
    } catch (e) { /* no prefill */ }
    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      const topic = form.topic.value.trim();
      if (!topic) { fieldErr(form.topic, "Enter the topic of the lesson."); return; }
      fieldErr(form.topic, null);
      const btn = form.querySelector("[type=submit]"); btn.disabled = true; btn.textContent = "Preparing… (this can take up to a minute)";
      out.innerHTML = '<p class="hint" role="status">The assistant is writing the lesson…</p>';
      const dur = parseInt(form.duration.value, 10);
      const req = { subject: form.subject.value.trim(), topic: topic, grade: form.grade.value, duration: dur >= 5 && dur <= 480 ? dur : 45, language: form.language.value,
        objectives: lines(form.objectives.value), notes: form.notes.value.trim() };
      try {
        const r = await SV.call("/api/studio/ai-lesson", { json: req });
        showDraft(out, r, req, { quiz: form.mkquiz.checked, hw: form.mkhw.checked });
      } catch (x) {
        out.innerHTML = '<div class="notice notice-error" role="alert"><div><strong>The lesson couldn\'t be prepared.</strong> ' + esc(x.message) + "</div></div>";
      } finally { btn.disabled = false; btn.textContent = "🤖 Prepare the lesson"; }
    });
  };
  function showDraft(out, r, req, want) {
    out.innerHTML = '<section class="card ai-draft" aria-labelledby="aid-h"><div class="card-head"><h2 class="h3" id="aid-h">Draft: ' + esc(r.title) + '</h2><span class="pill warn">AI draft · not reviewed</span></div>' +
      '<p class="hint">Read it through. You can change anything in the editor after you create the lesson.</p>' +
      '<div class="preview-frame" id="aid-view"></div>' +
      (r.homework && r.homework.length ? "<h3 class=\"h4\">Homework ideas</h3><ul>" + r.homework.map(function (x) { return '<li dir="auto">' + esc(x) + "</li>"; }).join("") + "</ul>" : "") +
      (r.quiz && r.quiz.length ? '<p>📝 ' + r.quiz.length + " quiz questions drafted.</p>" : "") +
      (r.followups && r.followups.length ? "<h3 class=\"h4\">Follow-up activities</h3><ul>" + r.followups.map(function (x) { return '<li dir="auto">' + esc(x) + "</li>"; }).join("") + "</ul>" : "") +
      '<div class="row"><button class="btn btn-primary" type="button" id="aid-make">Create lesson from this draft</button><button class="btn btn-ghost" type="button" id="aid-again">Try again</button></div></section>';
    C.render(out.querySelector("#aid-view"), { title: r.title, subject: req.subject, grade: req.grade, language: req.language, objectives: r.objectives, summary: r.summary, content: { sections: r.sections } }, { headingLevel: 3, showAnswers: true });
    out.querySelector("#aid-again").addEventListener("click", function () { out.innerHTML = ""; document.getElementById("ai-topic").focus(); });
    out.querySelector("#aid-make").addEventListener("click", async function (e) {
      e.target.disabled = true; e.target.textContent = "Creating…";
      const ok = await APP.act(async function () {
        const sections = r.sections.slice();
        if (r.followups && r.followups.length) sections.push({ id: bid(), title: "Follow-up", blocks: [{ id: bid(), type: "text", html: "<ul>" + r.followups.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>", ai: true, reviewed: false }] });
        const id = await createLesson({ title: r.title, subject: req.subject, grade: req.grade, language: req.language, duration_min: req.duration, objectives: r.objectives },
          sections, "ai", { summary: r.summary || "" });
        if (want.quiz && r.quiz && r.quiz.length) {
          const qid = await DB.rpc("save_quiz", { _quiz: { title: ("Quiz: " + r.title).slice(0, 120), subject: req.subject, source: "ai", instructions: "", assign_all: true,
            questions: r.quiz.map(function (x) { return { kind: x.kind, prompt: x.prompt, options: x.options, correct_index: x.correct, points: 1, explanation: x.explanation || "", ai_generated: true, reviewed: false }; }) } });
          await DB.rpc("studio_link", { _kind: "quiz", _item: qid, _lesson: id });
        }
        if (want.hw && r.homework && r.homework.length) {
          const aid = await DB.rpc("save_assignment", { _id: null, _title: ("Homework: " + r.title).slice(0, 120), _subject: req.subject, _instructions: r.homework.map(function (x, i) { return (i + 1) + ". " + x; }).join("\n").slice(0, 4000), _due: null, _student: null, _circle: null });
          await DB.rpc("studio_link", { _kind: "assignment", _item: aid, _lesson: id });
        }
        go("e-" + id);
      }, "Lesson created. Review each part, then tick Reviewed.");
      if (!ok) { e.target.disabled = false; e.target.textContent = "Create lesson from this draft"; }
    });
    out.querySelector("#aid-h").setAttribute("tabindex", "-1"); out.querySelector("#aid-h").focus();
  }

  // ---------------------------------------------------------------- Resource library
  const KIND_OF = function (name, type) {
    const ext = (/\.([a-z0-9]+)$/i.exec(name) || [])[1] || "";
    const e = ext.toLowerCase();
    if (e === "pdf") return "pdf"; if (e === "docx") return "docx"; if (e === "pptx") return "pptx"; if (e === "xlsx") return "xlsx";
    if (/^(png|jpe?g|webp)$/.test(e)) return "image"; if (/^(mp4|webm)$/.test(e)) return "video"; if (e === "txt") return "text";
    return null;
  };
  const ICON = { pdf: "📕", docx: "📘", pptx: "📙", xlsx: "📗", image: "🖼️", video: "🎬", text: "📄", link: "🔗" };
  const size = function (n) { return n == null ? "" : n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / 1048576).toFixed(1) + " MB"; };
  VIEWS.library = async function (main, _id, pickMode) {
    let [res, fol] = await Promise.all([resources(), folders()]);
    let folder = "", term = "", kind = "";
    function list() {
      const items = res.filter(function (r) {
        if (folder && r.folder_id !== folder) return false;
        if (kind && r.kind !== kind) return false;
        return !term || (r.name + " " + (r.tags || []).join(" ") + " " + r.description).toLowerCase().indexOf(term) >= 0;
      });
      if (!items.length) return res.length ? empty("No files match.") : empty("Your library is empty. Upload files above; they stay private until you use them in a published lesson.");
      return '<ul class="lib-grid">' + items.map(function (r) {
        return '<li class="lib-item"><span class="lib-icon" aria-hidden="true">' + (ICON[r.kind] || "📄") + '</span><span class="lib-name" dir="auto">' + esc(r.name) + "</span>" +
          '<span class="lib-meta">' + esc(C.KINDS[r.kind] || r.kind) + (r.size ? " · " + size(r.size) : "") + "</span>" +
          ((r.tags || []).length ? '<span class="lib-tags">' + r.tags.map(function (t) { return '<span class="tag">' + esc(t) + "</span>"; }).join("") + "</span>" : "") +
          '<span class="lib-actions">' + (pickMode ? '<button class="btn btn-primary btn-sm" type="button" data-lib="pick" data-id="' + esc(r.id) + '" aria-label="Use ' + esc(r.name) + '">Use</button> ' : "") +
          '<button class="btn btn-outline btn-sm" type="button" data-lib="view" data-id="' + esc(r.id) + '" aria-label="Preview ' + esc(r.name) + '">Preview</button> ' +
          (!pickMode && r.kind === "pdf" ? '<a class="btn btn-primary btn-sm" href="#tutor/studio/x-' + esc(r.id) + '" aria-label="Open ' + esc(r.name) + ' to teach and annotate">Open PDF</a> ' : "") +
          (pickMode ? "" : '<button class="btn btn-ghost btn-sm" type="button" data-lib="edit" data-id="' + esc(r.id) + '" aria-label="Edit details of ' + esc(r.name) + '">Details</button> ' +
          '<button class="btn btn-ghost btn-sm text-danger" type="button" data-lib="del" data-id="' + esc(r.id) + '" aria-label="Delete ' + esc(r.name) + '">Delete</button>') + "</span></li>";
      }).join("") + "</ul>";
    }
    main.innerHTML = (pickMode ? "" : '<h2 class="h3">Resource library</h2><p class="hint">Word, PDF, PowerPoint, Excel, images and videos (up to 20 MB; videos up to 50 MB). Files are private. Students can open a file only when it\'s part of a lesson published to them.</p>') +
      (pickMode ? "" : '<div class="drop" id="lib-drop"><span class="drop-icon" aria-hidden="true">📁</span><strong>Drag files here or choose files</strong><span>PDF, DOCX, PPTX, XLSX, PNG, JPG, WEBP, MP4, WEBM, TXT</span>' +
        '<label class="sr-only" for="lib-file">Choose files to upload</label><input id="lib-file" type="file" multiple accept=".pdf,.docx,.pptx,.xlsx,.png,.jpg,.jpeg,.webp,.mp4,.webm,.txt"></div>' +
        '<div id="lib-progress" aria-live="polite"></div>' +
        '<details class="mt-8"><summary>Add a link to a website or video</summary><form class="form-grid" id="lib-link"><div class="field"><label for="ll-name">Name</label><input class="input" id="ll-name" name="name" maxlength="200" required></div>' +
        '<div class="field"><label for="ll-url">Web address (https)</label><input class="input" id="ll-url" name="url" type="url" required placeholder="https://"></div><div class="full"><button class="btn btn-outline" type="submit">Add link</button></div></form></details>') +
      '<div class="studio-filters mt-8" role="search"><label class="sr-only" for="lib-q">Search the library</label><input class="input" id="lib-q" type="search" placeholder="Search names, tags and descriptions" autocomplete="off">' +
      '<label class="sr-only" for="lib-kind">Type</label><select class="input" id="lib-kind">' + opts([["", "All types"]].concat(Object.keys(C.KINDS).map(function (k) { return [k, C.KINDS[k]]; })), kind) + "</select>" +
      '<label class="sr-only" for="lib-folder">Folder</label><select class="input" id="lib-folder"></select>' +
      (pickMode ? "" : '<button class="btn btn-ghost btn-sm" type="button" data-lib="newfolder">+ New folder</button>') + "</div>" +
      '<div id="lib-list" aria-live="polite">' + list() + "</div>";
    const out = main.querySelector("#lib-list"), fsel = main.querySelector("#lib-folder");
    function folderOpts() { fsel.innerHTML = opts([["", "All folders"]].concat(fol.map(function (f) { return [f.id, "📂 " + f.name]; })), folder); }
    folderOpts();
    main.addEventListener("input", function (e) { if (e.target.id === "lib-q") { term = e.target.value.trim().toLowerCase(); out.innerHTML = list(); } });
    main.addEventListener("change", function (e) {
      if (e.target.id === "lib-kind") { kind = e.target.value; out.innerHTML = list(); }
      if (e.target.id === "lib-folder") { folder = e.target.value; out.innerHTML = list(); }
      if (e.target.id === "lib-file") { upload(Array.from(e.target.files)); e.target.value = ""; }
    });
    const drop = main.querySelector("#lib-drop");
    if (drop) {
      drop.addEventListener("dragover", function (e) { e.preventDefault(); drop.classList.add("over"); });
      drop.addEventListener("dragleave", function () { drop.classList.remove("over"); });
      drop.addEventListener("drop", function (e) { e.preventDefault(); drop.classList.remove("over"); upload(Array.from(e.dataTransfer.files || [])); });
    }
    const link = main.querySelector("#lib-link");
    if (link) link.addEventListener("submit", async function (e) {
      e.preventDefault();
      const u = link.url.value.trim(), n = link.name.value.trim();
      if (!/^https:\/\/[^\s<>"]{3,500}$/.test(u)) { APP.toast("Use a web address that starts with https://"); link.url.focus(); return; }
      if (!n) { APP.toast("Give the link a name."); link.name.focus(); return; }
      await APP.act(async function () { const row = await DB.insert("studio_resources", { name: n, kind: "link", url: u, folder_id: folder || null }); res.unshift(row); out.innerHTML = list(); link.reset(); }, "Link added.");
    });
    async function upload(files) {
      const prog = main.querySelector("#lib-progress");
      for (const f of files) {
        const k = KIND_OF(f.name, f.type);
        const max = k === "video" ? 50 * 1048576 : 20 * 1048576;
        const line = document.createElement("p"); line.className = "hint"; prog.appendChild(line);
        if (!k) { line.className = "notice notice-warn"; line.textContent = "“" + f.name + "” wasn't added: this type of file isn't supported."; continue; }
        if (f.size > max) { line.className = "notice notice-warn"; line.textContent = "“" + f.name + "” is too big (" + size(f.size) + "). The limit is " + size(max) + "."; continue; }
        line.textContent = "Uploading “" + f.name + "”…";
        try {
          const path = st.me.id + "/studio/" + APP.uuid() + "/" + APP.safeFileName(f.name);
          const up = await ST.upload("materials", path, f);
          const row = await DB.insert("studio_resources", { name: f.name.slice(0, 200), kind: k, path: up.path || path, size: f.size, folder_id: folder || null });
          res.unshift(row);
          line.textContent = "✓ “" + f.name + "” uploaded" + (up.status === "clean" ? " and checked for malware." : ".");
        } catch (x) { line.className = "notice notice-error"; line.textContent = "“" + f.name + "” couldn't be uploaded: " + x.message; }
      }
      out.innerHTML = list();
    }
    main.addEventListener("click", async function (e) {
      const b = e.target.closest("[data-lib]"); if (!b) return;
      const r = res.find(function (x) { return x.id === b.dataset.id; });
      if (b.dataset.lib === "pick" && pickMode) { pickMode(r); return; }
      if (b.dataset.lib === "view") { previewDialog(r); return; }
      if (b.dataset.lib === "newfolder") {
        APP.openModal('<form id="nf-form"><h2 id="modal-title" class="h3">New folder</h2><div class="field"><label for="nf-name">Folder name</label><input class="input" id="nf-name" maxlength="80" required></div>' +
          '<div class="dialog-actions"><button class="btn btn-outline" type="button" data-close-modal>Cancel</button><button class="btn btn-primary" type="submit">Create folder</button></div></form>');
        const fm = document.getElementById("nf-form");
        fm.querySelector("[data-close-modal]").addEventListener("click", APP.closeModal);
        fm.addEventListener("submit", async function (ev) {
          ev.preventDefault(); const v = fm.querySelector("#nf-name").value.trim(); if (!v) return;
          await APP.act(async function () { const row = await DB.insert("studio_folders", { name: v }); fol.push(row); folder = row.id; folderOpts(); out.innerHTML = list(); APP.closeModal(); }, "Folder created.");
        });
        return;
      }
      if (b.dataset.lib === "edit") { detailsDialog(r, fol, function () { out.innerHTML = list(); }); return; }
      if (b.dataset.lib === "del") {
        if (!(await APP.ask("Delete “" + r.name + "” from your library? Lessons that use it will show “File not available” until you choose another file.", { confirmLabel: "Delete file" }))) return;
        await APP.act(async function () {
          await DB.remove("studio_resources", "id=eq." + r.id);
          if (r.path) await ST.remove("materials", r.path).catch(function () {});
          res = res.filter(function (x) { return x.id !== r.id; }); out.innerHTML = list();
        }, "File deleted.");
      }
    });
  };
  function previewDialog(r) {
    APP.openModal('<h2 id="modal-title" class="h3" dir="auto">' + esc(r.name) + '</h2><p class="hint">' + esc(C.KINDS[r.kind] || "") + (r.size ? " · " + size(r.size) : "") + '</p><div id="pv-box" class="pv-box"></div>' +
      '<div class="dialog-actions">' + (r.path ? '<button class="btn btn-outline" type="button" id="pv-dl">Download</button>' : "") + '<button class="btn btn-primary" type="button" id="pv-close">Close</button></div>');
    document.getElementById("pv-close").addEventListener("click", APP.closeModal);
    const dl = document.getElementById("pv-dl");
    if (dl) dl.addEventListener("click", async function () { try { location.assign(await ST.signedUrl("materials", r.path, 60, true)); } catch (e) { APP.toast(e.message); } });
    C.preview(document.getElementById("pv-box"), r, load);
  }
  function detailsDialog(r, fol, done) {
    APP.openModal('<form id="rd-form"><h2 id="modal-title" class="h3">File details</h2>' +
      '<div class="field"><label for="rd-name">Name</label><input class="input" id="rd-name" maxlength="200" required value="' + esc(r.name) + '"></div>' +
      '<div class="field"><label for="rd-tags">Tags</label><input class="input" id="rd-tags" aria-describedby="rd-tags-h" value="' + esc((r.tags || []).join(", ")) + '"><p class="hint" id="rd-tags-h">Separate tags with commas, for example: algebra, grade 8.</p></div>' +
      '<div class="field"><label for="rd-folder">Folder</label><select class="input" id="rd-folder">' + opts([["", "No folder"]].concat(fol.map(function (f) { return [f.id, f.name]; })), r.folder_id || "") + "</select></div>" +
      '<div class="field"><label for="rd-desc">Description</label><textarea class="input" id="rd-desc" rows="3" maxlength="1000" aria-describedby="rd-desc-h">' + esc(r.description || "") + '</textarea><p class="hint" id="rd-desc-h">For images, this is used as the picture description for students who can\'t see it.</p></div>' +
      '<div class="dialog-actions"><button class="btn btn-outline" type="button" id="rd-cancel">Cancel</button><button class="btn btn-primary" type="submit">Save details</button></div></form>');
    const fm = document.getElementById("rd-form");
    document.getElementById("rd-cancel").addEventListener("click", APP.closeModal);
    fm.addEventListener("submit", async function (e) {
      e.preventDefault();
      const tags = fm.querySelector("#rd-tags").value.split(",").map(function (t) { return t.trim().replace(/[<>]/g, "").slice(0, 30); }).filter(Boolean).slice(0, 20);
      const v = { name: fm.querySelector("#rd-name").value.trim().slice(0, 200) || r.name, tags: tags, folder_id: fm.querySelector("#rd-folder").value || null, description: fm.querySelector("#rd-desc").value.slice(0, 1000) };
      await APP.act(async function () { await DB.update("studio_resources", "id=eq." + r.id, v); Object.assign(r, v); APP.closeModal(); done(); }, "Details saved.");
    });
  }
  // A library picker for the editor: resolves with the chosen resource (or null).
  function pickResource(kinds) {
    return new Promise(function (resolve) {
      let picked = null;
      APP.openModal('<h2 id="modal-title" class="h3">Choose from your library</h2><p class="hint">Need something new? Upload it in the <a href="#tutor/studio/library" target="_blank" rel="noopener">Resource library</a> (opens in a new tab), then come back.</p><div id="pick-lib"></div>' +
        '<div class="dialog-actions"><button class="btn btn-outline" type="button" id="pick-cancel">Cancel</button></div>');
      const box = document.getElementById("pick-lib");
      document.getElementById("pick-cancel").addEventListener("click", APP.closeModal);
      document.getElementById("modal").addEventListener("close", function f() { document.getElementById("modal").removeEventListener("close", f); resolve(picked); });
      VIEWS.library(box, null, function (r) {
        if (kinds && kinds.indexOf(r.kind) < 0) { APP.toast("Choose " + kinds.map(function (k) { return C.KINDS[k]; }).join(" or ").toLowerCase() + "."); return; }
        picked = r; APP.closeModal();
      }).then(function () { if (kinds) { const s = box.querySelector("#lib-kind"); if (s && kinds.length === 1) { s.value = kinds[0]; s.dispatchEvent(new Event("change", { bubbles: true })); } } });
    });
  }

  // ---------------------------------------------------------------- Homework & quizzes
  async function linked(table, fields) {
    const [rows, ls] = await Promise.all([DB.select(table, "select=" + fields + "&tutor_id=eq." + st.me.id + "&lesson_id=not.is.null&order=created_at.desc&limit=300"), lessons()]);
    const names = {}; ls.forEach(function (l) { names[l.id] = l.title; });
    return { rows: rows, names: names, lessons: ls };
  }
  function lessonPicker(ls, id) {
    return '<label for="' + id + '">Lesson</label><select class="input" id="' + id + '">' + ls.filter(function (l) { return !l.archived; }).map(function (l) { return '<option value="' + esc(l.id) + '">' + esc(l.title) + "</option>"; }).join("") + "</select>";
  }
  VIEWS.homework = async function (main) {
    const d = await linked("assignments", "id,title,status,due_at,lesson_id,circle_id");
    main.innerHTML = '<h2 class="h3">Homework &amp; assignments</h2><p class="hint">Homework made from a lesson is linked to it. Create it here, then finish and publish it on the Assignments page (with the usual preview and checks).</p>' +
      (d.lessons.length ? card("Make homework from a lesson", '<form class="form-grid" id="hw-form"><div class="field">' + lessonPicker(d.lessons, "hw-lesson") + "</div>" +
        '<fieldset class="field"><legend>How</legend><label class="check-row"><input type="radio" name="how" value="blank" checked> Start blank</label><label class="check-row"><input type="radio" name="how" value="questions"> From the lesson\'s practice questions</label></fieldset>' +
        '<div class="full"><button class="btn btn-primary" type="submit">Create homework draft</button></div></form>') : empty("Create a lesson first.")) +
      '<h3 class="h4 mt-20">Homework linked to lessons</h3>' +
      (d.rows.length ? '<ul class="plain-list">' + d.rows.map(function (a) { return '<li><a href="#tutor/asgedit/' + esc(a.id) + '">' + esc(a.title) + "</a> " + APP.pill(a.status === "draft" ? "pending" : a.status) + ' <span class="hint">· ' + esc(d.names[a.lesson_id] || "") + (a.due_at ? " · due " + esc(fmt(a.due_at)) : "") + "</span></li>"; }).join("") + "</ul>" : empty("None yet."));
    const f = main.querySelector("#hw-form");
    if (f) f.addEventListener("submit", async function (e) {
      e.preventDefault();
      const lid = f.querySelector("#hw-lesson").value;
      await APP.act(async function () {
        const l = (await DB.select("studio_lessons", "select=title,subject,content&id=eq." + lid))[0];
        let ins = "";
        if (f.how.value === "questions") {
          const qs = [].concat.apply([], (l.content.sections || []).map(function (s) { return (s.blocks || []).filter(function (b) { return b.type === "question"; }); }));
          ins = qs.map(function (x, i) { return (i + 1) + ". " + x.prompt + "\n" + (x.options || []).map(function (o, j) { return "   " + String.fromCharCode(65 + j) + ") " + o; }).join("\n"); }).join("\n\n");
          if (!ins) throw new Error("This lesson has no questions yet.");
        }
        const aid = await DB.rpc("save_assignment", { _id: null, _title: ("Homework: " + l.title).slice(0, 120), _subject: l.subject, _instructions: ins.slice(0, 4000), _due: null, _student: null, _circle: null });
        await DB.rpc("studio_link", { _kind: "assignment", _item: aid, _lesson: lid });
        location.hash = "#tutor/asgedit/" + q(aid);
      }, "Homework draft created.");
    });
  };
  VIEWS.quiz = async function (main) {
    const d = await linked("quizzes", "id,title,status,lesson_id,circle_id");
    main.innerHTML = '<h2 class="h3">Quiz builder</h2><p class="hint">Turn a lesson\'s questions into a quiz (multiple choice and true/false, graded automatically, with explanations), or open the full quiz builder for manual, bulk or AI questions. You set deadlines and publish from there.</p>' +
      (d.lessons.length ? card("Make a quiz from a lesson", '<form class="form-grid" id="qz-form"><div class="field">' + lessonPicker(d.lessons, "qz-lesson") + '</div><div class="full row"><button class="btn btn-primary" type="submit">Create quiz draft from its questions</button><a class="btn btn-outline" href="#tutor/quizzes">Open the quiz center</a></div></form>') : empty("Create a lesson first.")) +
      '<h3 class="h4 mt-20">Quizzes linked to lessons</h3>' +
      (d.rows.length ? '<ul class="plain-list">' + d.rows.map(function (x) { return '<li><a href="#tutor/quizedit/' + esc(x.id) + '">' + esc(x.title) + "</a> " + APP.pill(x.status === "draft" ? "pending" : x.status) + ' <span class="hint">· ' + esc(d.names[x.lesson_id] || "") + "</span></li>"; }).join("") + "</ul>" : empty("None yet."));
    const f = main.querySelector("#qz-form");
    if (f) f.addEventListener("submit", async function (e) {
      e.preventDefault();
      const lid = f.querySelector("#qz-lesson").value;
      await APP.act(async function () {
        const l = (await DB.select("studio_lessons", "select=title,subject,content&id=eq." + lid))[0];
        const qs = [].concat.apply([], (l.content.sections || []).map(function (s) { return (s.blocks || []).filter(function (b) { return b.type === "question"; }); }));
        if (!qs.length) throw new Error("This lesson has no questions yet. Add question blocks in the editor first.");
        const qid = await DB.rpc("save_quiz", { _quiz: { title: ("Quiz: " + l.title).slice(0, 120), subject: l.subject, source: qs.some(function (x) { return x.ai; }) ? "ai" : "manual", assign_all: true,
          questions: qs.map(function (x) { return { kind: x.kind === "tf" ? "tf" : "mcq", prompt: x.prompt, options: x.options, correct_index: x.correct, points: 1, explanation: x.explanation || "", ai_generated: !!x.ai, reviewed: !x.ai || !!x.reviewed }; }) } });
        await DB.rpc("studio_link", { _kind: "quiz", _item: qid, _lesson: lid });
        location.hash = "#tutor/quizedit/" + q(qid);
      }, "Quiz draft created.");
    });
  };

  // ---------------------------------------------------------------- Publishing center
  const toLocal = function (d) { if (!d) return ""; const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
  const fromLocal = function (v) { return v ? new Date(v).toISOString() : ""; };
  VIEWS.publish = async function (main) {
    const [ls, ps, circs] = await Promise.all([lessons(), pubs(), myCircles()]);
    const lname = {}, cname = {}; ls.forEach(function (l) { lname[l.id] = l.title; }); circs.forEach(function (c) { cname[c.id] = c.name; });
    const now = Date.now();
    const state = function (p) {
      if (p.status === "unpublished") return '<span class="pill">Unpublished</span>';
      if (new Date(p.publish_at).getTime() > now) return '<span class="pill">Scheduled · ' + esc(fmt(p.publish_at)) + "</span>";
      if (p.available_until && new Date(p.available_until).getTime() < now) return '<span class="pill">Closed</span>';
      return '<span class="pill ok">Live</span>';
    };
    main.innerHTML = '<h2 class="h3">Publishing center</h2><p class="hint">Publish a lesson from its editor (Preview, then Publish). Here you see everything you\'ve published, change dates and audiences, and unpublish.</p>' +
      (ls.filter(function (l) { return !l.archived; }).length ? '<div class="row mb-20"><label class="sr-only" for="pc-lesson">Lesson to publish</label><select class="input" id="pc-lesson">' + ls.filter(function (l) { return !l.archived; }).map(function (l) { return '<option value="' + esc(l.id) + '">' + esc(l.title) + "</option>"; }).join("") + '</select><button class="btn btn-primary" type="button" id="pc-go">📤 Preview and publish</button></div>' : "") +
      (ps.length ? '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Published lessons</caption><thead><tr><th scope="col">Lesson</th><th scope="col">Study Circle</th><th scope="col">Who</th><th scope="col">Status</th><th scope="col">Available</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>' +
        ps.map(function (p) {
          return '<tr><th scope="row">' + (lname[p.lesson_id] ? '<a href="#tutor/studio/e-' + esc(p.lesson_id) + '">' + esc(p.title) + "</a>" : esc(p.title)) + (p.version > 1 ? ' <span class="hint">(v' + esc(p.version) + ")</span>" : "") + "</th><td>" + esc(cname[p.circle_id] || "—") + "</td><td>" +
            (p.audience === "all" ? "All students" : esc((p.student_ids || []).length) + " chosen") + "</td><td>" + state(p) + "</td><td>" + esc(p.available_from ? fmt(p.available_from) : "Now") + (p.available_until ? " – " + esc(fmt(p.available_until)) : "") + '</td><td class="row-actions">' +
            (p.status !== "unpublished" ? '<button class="btn btn-outline btn-sm" type="button" data-pc="dates" data-id="' + esc(p.id) + '">Dates</button> <button class="btn btn-outline btn-sm" type="button" data-pc="update" data-id="' + esc(p.id) + '" aria-label="Send the latest version of ' + esc(p.title) + '">Update content</button> ' +
              '<a class="btn btn-ghost btn-sm" href="#tutor/studio/r-' + esc(p.id) + '">Progress</a> <button class="btn btn-ghost btn-sm text-danger" type="button" data-pc="unpub" data-id="' + esc(p.id) + '">Unpublish</button>' : "") + "</td></tr>";
        }).join("") + "</tbody></table></div>" : empty("Nothing published yet."));
    const goBtn = main.querySelector("#pc-go");
    if (goBtn) goBtn.addEventListener("click", function () { SA.openPublish = true; go("e-" + main.querySelector("#pc-lesson").value); });
    main.addEventListener("click", async function (e) {
      const b = e.target.closest("[data-pc]"); if (!b) return;
      const p = ps.find(function (x) { return x.id === b.dataset.id; });
      if (b.dataset.pc === "unpub") {
        if (!(await APP.ask("Unpublish “" + p.title + "”? Students and parents can no longer open it. Their progress is kept, and you can publish again later.", { confirmLabel: "Unpublish" }))) return;
        if (await APP.act(function () { return DB.rpc("studio_unpublish", { _pub: p.id }); }, "Unpublished.")) APP.rerender();
      }
      if (b.dataset.pc === "update") {
        const v = await DB.rpc("studio_validate", { _lesson: p.lesson_id, _p: null }).catch(function (x) { return { errors: [x.message] }; });
        if ((v.errors || []).length) { APP.toast("Fix the lesson first: " + v.errors[0]); go("e-" + p.lesson_id); return; }
        if (!(await APP.ask("Send the latest saved version of “" + p.title + "” to its students? They're told the lesson was updated.", { confirmLabel: "Update lesson" }))) return;
        if (await APP.act(function () { return DB.rpc("studio_update_publication", { _pub: p.id, _p: {}, _content: true }); }, "Lesson updated.")) APP.rerender();
      }
      if (b.dataset.pc === "dates") {
        APP.openModal('<form id="pd-form"><h2 id="modal-title" class="h3">Dates for “' + esc(p.title) + '”</h2>' +
          '<div class="field"><label for="pd-from">Students can open it from</label><input class="input" type="datetime-local" id="pd-from" value="' + esc(toLocal(p.available_from)) + '" aria-describedby="pd-h"></div>' +
          '<div class="field"><label for="pd-until">Until</label><input class="input" type="datetime-local" id="pd-until" value="' + esc(toLocal(p.available_until)) + '"></div><p class="hint" id="pd-h">Leave empty for no limit. Times are in your time zone.</p>' +
          '<div class="dialog-actions"><button class="btn btn-outline" type="button" id="pd-cancel">Cancel</button><button class="btn btn-primary" type="submit">Save dates</button></div></form>');
        document.getElementById("pd-cancel").addEventListener("click", APP.closeModal);
        document.getElementById("pd-form").addEventListener("submit", async function (ev) {
          ev.preventDefault();
          const pp = { available_from: fromLocal(document.getElementById("pd-from").value), available_until: fromLocal(document.getElementById("pd-until").value) };
          if (await APP.act(function () { return DB.rpc("studio_update_publication", { _pub: p.id, _p: pp, _content: false }); }, "Dates saved.")) { APP.closeModal(); APP.rerender(); }
        });
      }
    });
  };

  // ---------------------------------------------------------------- Student progress
  VIEWS.progress = async function (main) {
    const ps = (await pubs()).filter(function (p) { return p.status !== "unpublished"; });
    main.innerHTML = '<h2 class="h3">Student progress</h2><p class="hint">Who has opened each published lesson, how many questions they answered correctly, and who finished it.</p>' +
      (ps.length ? '<ul class="plain-list">' + ps.map(function (p) { return '<li><a href="#tutor/studio/r-' + esc(p.id) + '">' + esc(p.title) + '</a> <span class="hint">· published ' + esc(fmt(p.publish_at)) + "</span></li>"; }).join("") + "</ul>" : empty("Publish a lesson to see progress."));
  };
  VIEWS.report = async function (main, id) {
    const [p] = await DB.select("studio_publications", "select=id,title,lesson_id,publish_at&id=eq." + id);
    if (!p) { main.innerHTML = empty("This publication wasn't found."); return; }
    const rows = await DB.rpc("studio_progress_report", { _pub: id });
    const done = rows.filter(function (r) { return r.completed_at; }).length, opened = rows.filter(function (r) { return r.opened_at; }).length;
    main.innerHTML = '<p><a href="#tutor/studio/progress">← All lessons</a></p><h2 class="h3">Progress: ' + esc(p.title) + "</h2>" +
      '<div class="mini-stats"><div class="stat"><strong>' + rows.length + '</strong><span>students</span></div><div class="stat"><strong>' + opened + '</strong><span>opened it</span></div><div class="stat"><strong>' + done + "</strong><span>finished</span></div></div>" +
      (rows.length ? '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Progress by student</caption><thead><tr><th scope="col">Student</th><th scope="col">Opened</th><th scope="col">Questions correct</th><th scope="col">Finished</th></tr></thead><tbody>' +
        rows.map(function (r) {
          return '<tr><th scope="row">' + esc(r.student) + "</th><td>" + esc(r.opened_at ? fmt(r.opened_at) : "Not yet") + "</td><td>" + (r.questions ? esc(r.correct) + " of " + esc(r.questions) + (r.answered < r.questions ? ' <span class="hint">(' + esc(r.answered) + " answered)</span>" : "") : "—") + "</td><td>" + (r.completed_at ? "✓ " + esc(fmt(r.completed_at)) : "Not yet") + "</td></tr>";
        }).join("") + "</tbody></table></div>" : empty("No students in the audience yet."));
  };

  // Shared with studio-editor.js and studio-present.js
  const SA = window.SSCStudioApp = {
    views: {}, load: load, go: go, lessons: lessons, pubs: pubs, resources: resources, myCircles: myCircles, blank: blank, bid: bid, stepper: stepper,
    pickResource: pickResource, previewDialog: previewDialog, GRADES: GRADES, LANGS: LANGS, langName: langName, opts: opts, lines: lines, toLocal: toLocal, fromLocal: fromLocal, openPublish: false
  };
})();

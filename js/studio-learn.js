/* Lesson materials for students and parents: lessons that tutors published to their Study Circles.
 * Students open a lesson, answer its questions (checked on the server: the answer key never reaches the
 * page), switch language, open files, and mark the lesson finished. Parents see the same lessons
 * read-only, with their child's progress. Unpublished, scheduled or expired lessons are never shown. */
(function () {
  "use strict";
  const APP = window.SSCApp, DB = window.SSCDB, ST = window.SSCStorage, C = window.SSCStudio;
  if (!APP || !C) return;
  const S = APP.sections, esc = SSC.esc, st = APP.state, fmt = APP.fmt, el = C.el;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const LANG = { en: "English", fr: "Français", es: "Español", ar: "العربية", pt: "Português", zh: "中文", de: "Deutsch", it: "Italiano", ru: "Русский", hi: "हिन्दी" };
  const subId = function () { const s = decodeURIComponent(st.sub || ""); return UUID.test(s) ? s : null; };
  async function load(res) {
    const url = await ST.signedUrl("materials", res.path, 120);
    const r = await fetch(url, { credentials: "omit" });
    if (!r.ok) throw new Error(r.status === 400 || r.status === 404 ? "This file isn't available." : "The file couldn't be downloaded.");
    return r.arrayBuffer();
  }
  function openFile(r, title) {
    APP.openModal('<h2 id="modal-title" class="h3" dir="auto">' + esc(title || r.name) + '</h2><div id="lf-box" class="pv-box"></div><div class="dialog-actions">' +
      (r.path ? '<button class="btn btn-outline" type="button" id="lf-dl">Download</button>' : "") + '<button class="btn btn-primary" type="button" id="lf-close">Close</button></div>');
    document.getElementById("lf-close").addEventListener("click", APP.closeModal);
    const dl = document.getElementById("lf-dl");
    if (dl) dl.addEventListener("click", async function () { try { location.assign(await ST.signedUrl("materials", r.path, 60, true)); } catch (e) { APP.toast(e.message); } });
    C.preview(document.getElementById("lf-box"), r, load);
  }

  // ---------------------------------------------------------------- list
  function listHtml(rows, parent) {
    if (!rows.length) return APP.empty(parent ? "No lesson materials for your children yet. When their tutors publish lessons to their Study Circles, they appear here." : "No lesson materials yet. When your tutors publish lessons to your Study Circles, they appear here.");
    return '<ul class="learn-list">' + rows.map(function (r) {
      const pct = r.questions ? Math.round((r.correct / r.questions) * 100) : null;
      const state = r.completed_at ? '<span class="pill ok">Finished</span>' : r.opened_at ? '<span class="pill warn">Started</span>' : '<span class="pill">New</span>';
      return '<li class="learn-item"><a class="learn-link" href="#' + st.role + "/learn/" + esc(r.id) + '"><span class="learn-title" dir="auto">' + esc(r.title) + "</span>" +
        '<span class="learn-meta">' + esc([r.subject, C.gradeName(r.grade), r.tutor ? "from " + r.tutor : "", r.circle].filter(Boolean).join(" · ")) + "</span></a>" +
        '<span class="learn-state">' + (parent && r.child ? '<span class="child-chip">' + esc(r.child) + "</span> " : "") + state +
        (r.questions && r.answered ? ' <span class="hint">' + esc(r.correct) + "/" + esc(r.questions) + " correct" + (pct != null ? " (" + pct + "%)" : "") + "</span>" : "") +
        (r.available_until ? ' <span class="hint">Open until ' + esc(fmt(r.available_until)) + "</span>" : "") +
        ((r.languages || []).length > 1 ? ' <span class="hint">🌐 ' + esc(r.languages.map(function (l) { return LANG[l] || l; }).join(", ")) + "</span>" : "") + "</span></li>";
    }).join("") + "</ul>";
  }
  async function section(parent) {
    const id = subId();
    if (id) return '<div id="learn-view" data-id="' + esc(id) + '"><p class="hint" role="status">Loading the lesson…</p></div>';
    const rows = await DB.rpc("studio_my_lessons", {});
    const mine = parent ? rows.filter(function (r) { return r.child_id; }) : rows.filter(function (r) { return !r.child_id; });
    return APP.head("Lesson materials", parent ? "Lessons your children's tutors have shared with them, and how they're doing." : "Lessons your tutors have shared with you.") + listHtml(mine, parent);
  }
  S["student.learn"] = function () { return section(false); };
  S["parent.learn"] = function () { return section(true); };

  // ---------------------------------------------------------------- viewer
  APP.hooks.afterRender.push(function (view, s) {
    if (s.section !== "learn" || (s.role !== "student" && s.role !== "parent")) return;
    const box = view.querySelector("#learn-view"); if (!box) return;
    viewer(box, box.dataset.id, s.role === "parent").catch(function (e) {
      box.innerHTML = APP.head("Lesson materials") + '<div class="notice notice-error" role="alert"><div><strong>This lesson isn\'t available.</strong> ' + esc(e.message || "") +
        '</div></div><p><a href="#' + s.role + '/learn">← All lesson materials</a></p>';
    });
  });
  async function viewer(box, id, parent) {
    const [pubs, res, info] = await Promise.all([
      DB.select("studio_publications", "select=id,title,subject,grade,language,objectives,summary,content,translations,available_until,tutor_id&id=eq." + id),
      DB.select("studio_publication_resources", "select=resource_id,name,kind,path,url&publication_id=eq." + id),
      DB.rpc("studio_open", { _pub: id })
    ]);
    const p = pubs[0];
    if (!p) throw new Error("It may have been unpublished or its dates have passed.");
    const files = {}; res.forEach(function (r) { files[r.resource_id] = { id: r.resource_id, name: r.name, kind: r.kind, path: r.path, url: r.url }; });
    const langs = [p.language].concat(Object.keys(p.translations || {}));
    let lang = p.language;
    try { const pref = localStorage.getItem("ssc.learn.lang"); if (pref && langs.indexOf(pref) >= 0) lang = pref; } catch (e) {}
    const answers = Object.assign({}, info.answers || {});
    const student = !parent && info.student;
    let kids = [];
    if (parent) {
      const prog = await DB.select("studio_progress", "select=student_id,opened_at,completed_at,answers&publication_id=eq." + id);
      const names = await APP.names(prog.map(function (g) { return g.student_id; }));
      kids = prog.map(function (g) { return Object.assign({ name: names[g.student_id] || "Your child" }, g); });
    }
    const qCount = [].concat.apply([], (p.content.sections || []).map(function (s) { return (s.blocks || []).filter(function (b) { return b.type === "question"; }); })).length;
    box.innerHTML = '<p><a href="#' + st.role + '/learn">← All lesson materials</a></p>' +
      '<article class="learn-article" aria-labelledby="lv-h1"><header class="learn-head"><h1 id="lv-h1" tabindex="-1" dir="auto"></h1>' +
      (langs.length > 1 ? '<div class="learn-lang"><label for="lv-lang">Language</label><select class="input input-sm" id="lv-lang">' + langs.map(function (c) { return '<option value="' + esc(c) + '"' + (c === lang ? " selected" : "") + ' lang="' + esc(c) + '">' + esc(LANG[c] || c) + "</option>"; }).join("") + "</select></div>" : "") +
      "</header>" +
      (parent ? '<section class="card learn-kids" aria-label="Progress"><h2 class="h4">Progress</h2>' + (kids.length ? '<ul class="plain-list">' + kids.map(function (k) {
          const a = Object.keys(k.answers || {}), ok = a.filter(function (x) { return k.answers[x].correct; }).length;
          return "<li><strong>" + esc(k.name) + "</strong>: " + (k.completed_at ? "finished " + esc(fmt(k.completed_at)) : "opened " + esc(fmt(k.opened_at))) + (qCount ? " · " + ok + " of " + qCount + " questions correct" + (a.length < qCount ? " (" + a.length + " answered)" : "") : "") + "</li>";
        }).join("") + "</ul>" : '<p class="mb-0">Not opened yet.</p>') + "</section>" : "") +
      '<div id="lv-body"></div>' +
      (student ? '<div class="learn-done card"><p id="lv-done-text" class="mb-8"></p><button class="btn btn-primary" type="button" id="lv-done"></button></div>' : "") + "</article>";
    function draw() {
      const T = lang !== p.language && p.translations[lang] ? p.translations[lang] : null;
      const lesson = { title: T ? T.title : p.title, subject: p.subject, grade: p.grade, language: lang, objectives: T ? T.objectives : p.objectives, summary: T ? T.summary : p.summary, content: T ? T.content : p.content };
      const h = box.querySelector("#lv-h1"); h.textContent = lesson.title; h.setAttribute("lang", lang);
      C.render(box.querySelector("#lv-body"), lesson, {
        headingLevel: 2, files: files, loadFile: load, answers: answers, onOpenFile: openFile,
        readOnlyNote: parent ? "Only students answer questions." : null,
        answer: student ? async function (bid, choice) {
          const r = await DB.rpc("studio_answer", { _pub: id, _block: bid, _choice: choice });
          if (r.first) answers[bid] = { choice: choice, correct: r.correct };
          return r;
        } : null
      });
    }
    draw();
    box.querySelector("#lv-h1").focus();
    const sel = box.querySelector("#lv-lang");
    if (sel) sel.addEventListener("change", function () { lang = sel.value; try { localStorage.setItem("ssc.learn.lang", lang); } catch (e) {} draw(); APP.toast("Showing the lesson in " + (LANG[lang] || lang) + "."); });
    if (student) {
      let done = !!info.completed_at;
      const btn = box.querySelector("#lv-done"), txt = box.querySelector("#lv-done-text");
      const paint = function () { txt.textContent = done ? "✓ You finished this lesson." : "When you've worked through the lesson, mark it as finished."; btn.textContent = done ? "Mark as not finished" : "Mark as finished"; btn.className = done ? "btn btn-outline" : "btn btn-primary"; };
      paint();
      btn.addEventListener("click", async function () {
        btn.disabled = true;
        if (await APP.act(function () { return DB.rpc("studio_complete", { _pub: id, _done: !done }); }, done ? null : "Well done! Your tutor can see you finished.")) { done = !done; paint(); }
        btn.disabled = false;
      });
    }
  }
})();

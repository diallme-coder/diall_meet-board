/* Preview before publishing: assignments (with attachments), announcements, quizzes and exams, and a
 * Study Circle check. Everything starts as a draft that only its author sees. The preview shows what
 * students will see, and the database re-checks everything when Publish is pressed. */
(function () {
  "use strict";
  const APP = window.SSCApp, DB = window.SSCDB, ST = window.SSCStorage;
  if (!APP) return;
  const S = APP.sections, esc = SSC.esc, card = APP.card, head = APP.head, empty = APP.empty, fmt = APP.fmt, st = APP.state;
  const q = encodeURIComponent;

  // ---------------- shared review dialog ----------------
  function checks(v) {
    const e = (v && v.errors) || [], w = (v && v.warnings) || [];
    return (e.length ? '<div class="notice notice-error mb-20" role="alert"><div><strong>Fix before publishing</strong><ul>' + e.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul></div></div>" : '<div class="notice notice-ok mb-20">✅ <span>Ready to publish: no problems found.</span></div>') +
      (w.length ? '<div class="notice notice-warn mb-20"><div><strong>Check these</strong><ul>' + w.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul></div></div>" : "");
  }
  // opts: { title, preview(): html, validate(): Promise<v>, recipients(v): text, controls: html, onControl(el): Promise, publishLabel, publish(form): Promise }
  // Resolves true once published.
  function review(opts) {
    return new Promise(function (resolve) {
      let v = null, busy = false;
      async function draw() {
        try { v = await opts.validate(); } catch (e) { v = { errors: [e.message], warnings: [] }; }
        const ok = !(v.errors || []).length;
        APP.openModal('<div class="review"><h2 id="modal-title">' + esc(opts.title) + '</h2><div class="review-grid">' +
          '<section class="review-preview" aria-label="What students will see"><p class="hint">What students will see</p><div class="preview-frame">' + opts.preview() + "</div></section>" +
          '<section class="review-checks" aria-label="Checks">' + checks(v) + '<p class="recip">👥 ' + esc(opts.recipients(v)) + "</p>" + (typeof opts.controls === "function" ? opts.controls() : opts.controls || "") + "</section></div>" +
          '<div class="dialog-actions"><button class="btn btn-outline" type="button" data-rv="cancel">Keep editing</button><button class="btn btn-primary" type="button" data-rv="publish"' + (ok ? "" : " disabled") + ">" + esc(opts.publishLabel || "Publish") + "</button></div></div>");
      }
      const body = document.getElementById("modal-body"), dlg = document.getElementById("modal");
      function cleanup() { body.removeEventListener("click", onClick); body.removeEventListener("change", onChange); dlg.removeEventListener("close", onClose); }
      function onClose() { cleanup(); resolve(false); }
      async function onClick(e) {
        const b = e.target.closest("[data-rv]");
        if (!b || busy) return;
        if (b.dataset.rv === "cancel") { cleanup(); APP.closeModal(); resolve(false); return; }
        busy = true; b.disabled = true;
        try { await opts.publish(body); cleanup(); APP.closeModal(); resolve(true); }
        catch (err) { APP.toast(err.message); b.disabled = false; await draw(); }
        finally { busy = false; }
      }
      async function onChange(e) {
        if (!opts.onControl || !e.target.closest("[data-rv-control]")) return;
        const sel = e.target.id ? "#" + e.target.id : '[name="' + e.target.name + '"][value="' + e.target.value + '"]';
        try { await opts.onControl(e.target); } catch (err) { APP.toast(err.message); }
        await draw();
        const back = body.querySelector(sel); if (back) back.focus();
      }
      body.addEventListener("click", onClick); body.addEventListener("change", onChange); dlg.addEventListener("close", onClose);
      draw();
    });
  }
  const recipientsText = function (n) { return n === 1 ? "1 student will receive this (and their parents are told)." : n + " students will receive this (and their parents are told)."; };

  // ---------------- assignments ----------------
  async function teaching() {
    const [lessons, circs] = await Promise.all([DB.select("lessons", "select=student_id&tutor_id=eq." + st.me.id), APP.circles()]);
    const mine = circs.filter(function (c) { return c.tutor_id === st.me.id; });
    const ids = Array.from(new Set(lessons.map(function (l) { return l.student_id; }).concat([].concat.apply([], mine.map(function (c) { return c.members.filter(function (m) { return m.status === "active"; }).map(function (m) { return m.student_id; }); })))));
    return { mine: mine, studentIds: ids };
  }
  S["tutor.assignments"] = async function () {
    const [list, t, hw] = await Promise.all([
      DB.select("assignments", "select=*&tutor_id=eq." + st.me.id + "&order=created_at.desc"),
      teaching(),
      DB.select("homework", "select=id,assignment_id&tutor_id=eq." + st.me.id + "&assignment_id=not.is.null")
    ]);
    const n = await APP.names(t.studentIds.concat(list.map(function (a) { return a.student_id; })));
    const cname = {}; t.mine.forEach(function (c) { cname[c.id] = c.name; });
    const count = {}; hw.forEach(function (h) { count[h.assignment_id] = (count[h.assignment_id] || 0) + 1; });
    const targets = t.studentIds.map(function (id) { return '<option value="s:' + esc(id) + '">' + esc(n[id] || "Student") + "</option>"; }).join("") +
      (t.mine.length ? '<optgroup label="Study Circles">' + t.mine.map(function (c) { return '<option value="c:' + esc(c.id) + '">' + esc(c.name) + " (whole circle)</option>"; }).join("") + "</optgroup>" : "");
    const drafts = list.filter(function (a) { return a.status === "draft"; }), pub = list.filter(function (a) { return a.status !== "draft"; });
    const row = function (a) {
      const who = a.circle_id ? "Circle: " + (cname[a.circle_id] || "Study Circle") : n[a.student_id] || "Student";
      return '<div class="item"><div><div class="t">' + esc(a.title) + " " + (a.status === "draft" ? '<span class="pill warn">Draft: only you see it</span>' : '<span class="pill ok">Published</span>') + (a.subject ? ' <span class="pill">' + esc(a.subject) + "</span>" : "") +
        '</div><div class="s">' + esc(who) + " · " + (a.due_at ? "due " + esc(fmt(a.due_at)) : "no due date") + (a.status === "draft" ? "" : " · " + (count[a.id] || 0) + " submitted") + "</div></div>" +
        '<div class="actions">' + (a.status === "draft" ? '<a class="btn btn-primary btn-sm" href="#tutor/asgedit/' + esc(a.id) + '">Continue</a>' : '<a class="btn btn-outline btn-sm" href="#tutor/homework">Review work</a>') +
        '<button class="btn btn-outline btn-sm" type="button" data-action="delete-assignment" data-id="' + esc(a.id) + '">Delete</button></div></div>';
    };
    return head("Assignments", "Write a draft, attach files, preview it the way students will see it, then publish.") + '<div class="stack">' +
      card("New assignment", targets ? '<form data-form="asg-draft" class="form-grid">' +
        '<div class="field"><label for="as-title">Title</label><input class="input" id="as-title" name="title" maxlength="120" required></div>' +
        '<div class="field"><label for="as-target">For</label><select class="input" id="as-target" name="target" required>' + targets + "</select><span class=\"hint\">Only your own students and Study Circles are listed.</span></div>" +
        '<div class="field"><label for="as-subject">Subject</label><input class="input" id="as-subject" name="subject" maxlength="80"></div>' +
        '<div class="field"><label for="as-due">Due (optional)</label><input class="input" id="as-due" name="due" type="datetime-local"></div>' +
        '<div class="field full"><label for="as-ins">Instructions</label><textarea class="input" id="as-ins" name="instructions" maxlength="4000" rows="3"></textarea></div>' +
        '<div class="full"><button class="btn btn-primary" type="submit">Save draft</button> <span class="hint">Next you can attach files and preview. Students see nothing until you publish.</span></div></form>' : empty("You can assign work once you have students in lessons or Study Circles.")) +
      (drafts.length ? card("Drafts", drafts.map(row).join("")) : "") +
      card("Published", pub.length ? pub.map(row).join("") : empty("No published assignments yet.")) + "</div>";
  };
  APP.FORMS["asg-draft"] = async function (f) {
    const t = String(f.target || "");
    const id = await DB.rpc("save_assignment", { _id: null, _title: f.title, _subject: f.subject || "", _instructions: f.instructions || "", _due: f.due ? new Date(f.due).toISOString() : null,
      _student: t.indexOf("s:") === 0 ? t.slice(2) : null, _circle: t.indexOf("c:") === 0 ? t.slice(2) : null });
    APP.toast("Draft saved"); location.hash = "#tutor/asgedit/" + id;
  };
  const localDt = function (iso) { if (!iso) return ""; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  const SCAN = { clean: ['ok', "Virus check passed"], pending: ["warn", "Not checked yet"], infected: ["bad", "Blocked: malware"], rejected: ["bad", "Blocked"], error: ["bad", "Check failed"], missing: ["bad", "Missing"] };

  async function loadDraft(id) {
    const rows = await DB.select("assignments", "select=*&id=eq." + q(id) + "&tutor_id=eq." + st.me.id);
    if (!rows.length) throw new Error("Assignment not found.");
    const files = await DB.select("assignment_files", "select=*&assignment_id=eq." + q(id) + "&order=created_at.asc");
    const scans = files.length ? await DB.rpc("file_status", { _bucket: "materials", _names: files.map(function (x) { return x.file_path; }) }) : [];
    const sm = {}; scans.forEach(function (x) { sm[x.name] = x.status; });
    files.forEach(function (x) { x.scan = sm[x.file_path] || "pending"; });
    const a = rows[0];
    const who = a.circle_id ? ((await APP.circles()).find(function (c) { return c.id === a.circle_id; }) || {}).name : (await APP.names([a.student_id]))[a.student_id];
    return { a: a, files: files, who: who || (a.circle_id ? "Study Circle" : "Student") };
  }
  S["tutor.asgedit"] = async function () {
    const d = await loadDraft(st.sub);
    st.asg = d;
    const a = d.a;
    if (a.status !== "draft") return head(a.title, "Already published.") + card("Published", '<p>This assignment is published and can\'t be edited.</p><a class="btn btn-outline" href="#tutor/assignments">Back to assignments</a>');
    return head("Draft: " + a.title, "For " + d.who + ". Only you can see this draft.", '<div class="row"><a class="btn btn-outline" href="#tutor/assignments">Back</a><button class="btn btn-primary" type="button" data-action="asg-review">Preview and publish</button></div>') +
      '<div class="stack">' + card("Details", '<form data-form="asg-save" class="form-grid"><input type="hidden" name="id" value="' + esc(a.id) + '">' +
        '<div class="field"><label for="ae-title">Title</label><input class="input" id="ae-title" name="title" maxlength="120" value="' + esc(a.title) + '" required></div>' +
        '<div class="field"><label for="ae-subject">Subject</label><input class="input" id="ae-subject" name="subject" maxlength="80" value="' + esc(a.subject || "") + '"></div>' +
        '<div class="field"><label for="ae-due">Due (optional)</label><input class="input" id="ae-due" name="due" type="datetime-local" value="' + esc(localDt(a.due_at)) + '"></div>' +
        '<div class="field"><span class="label">For</span><p class="mb-0">' + esc(d.who) + "</p></div>" +
        '<div class="field full"><label for="ae-ins">Instructions</label><textarea class="input" id="ae-ins" name="instructions" maxlength="4000" rows="5">' + esc(a.instructions || "") + "</textarea></div>" +
        '<div class="full"><button class="btn btn-outline" type="submit">Save changes</button></div></form>') +
      card("Attachments", (d.files.length ? d.files.map(function (x) {
        const s = SCAN[x.scan] || SCAN.pending;
        return '<div class="item"><div><div class="t">📎 ' + esc(x.file_name) + ' <span class="pill ' + s[0] + '">' + esc(s[1]) + '</span></div><div class="s">' + esc(Math.max(1, Math.round((x.size || 0) / 1024))) + " KB</div></div>" +
          '<div class="actions"><button class="btn btn-outline btn-sm" type="button" data-action="open-file" data-bucket="materials" data-path="' + esc(x.file_path) + '">Open</button><button class="btn btn-outline btn-sm" type="button" data-action="asg-unattach" data-id="' + esc(x.id) + '">Remove</button></div></div>';
      }).join("") : empty("No files attached.")) +
        '<form data-form="asg-attach" class="row mt-20"><label class="sr-only" for="ae-file">File to attach</label><input class="input" id="ae-file" type="file" name="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.docx,.xlsx,.pptx" required><button class="btn btn-outline" type="submit">Upload and attach</button></form>' +
        '<p class="hint mb-0">PDF, images, text, Word, Excel or PowerPoint up to 20 MB. Each file is checked for its real type, macros and scripts, and scanned for malware. Students can open a file only after it passes and only while they\'re assigned.</p>') + "</div>";
  };
  APP.FORMS["asg-save"] = async function (f) {
    const a = st.asg.a;
    await DB.rpc("save_assignment", { _id: a.id, _title: f.title, _subject: f.subject || "", _instructions: f.instructions || "", _due: f.due ? new Date(f.due).toISOString() : null, _student: a.student_id, _circle: a.circle_id });
    APP.toast("Saved"); APP.rerender();
  };
  APP.FORMS["asg-attach"] = async function (f, form) {
    const file = form.querySelector('input[type="file"]').files[0];
    if (!file) throw new Error("Choose a file.");
    if (file.size > 20 * 1024 * 1024) throw new Error("Files must be 20 MB or smaller.");
    const path = st.me.id + "/" + APP.uuid() + "-" + APP.safeFileName(file.name);
    APP.toast("Checking and uploading…");
    const r = await ST.upload("materials", path, file);
    try { await DB.rpc("attach_assignment_file", { _assignment: st.asg.a.id, _path: path, _name: file.name.slice(0, 200), _size: file.size }); }
    catch (e) { await ST.remove("materials", path).catch(function () {}); throw e; }
    APP.toast(r.status === "clean" ? "Attached. Virus check passed." : "Attached. It hasn't been virus-checked yet."); APP.rerender();
  };
  Object.assign(APP.hooks.actions, {
    "asg-unattach": async function (b, d) {
      if (!await APP.ask("Remove this file from the assignment?")) return;
      await APP.act(async function () { const p = await DB.rpc("remove_assignment_file", { _id: d.id }); await ST.remove("materials", p).catch(function () {}); }, "Removed") && APP.rerender();
    },
    "asg-review": async function () {
      const d = await loadDraft(st.asg.a.id).catch(function (e) { APP.toast(e.message); return null; });
      if (!d) return;
      const a = d.a;
      const done = await review({
        title: "Preview: " + a.title,
        preview: function () {
          return '<div class="item"><div><div class="t">' + esc(a.title) + (a.subject ? ' <span class="pill">' + esc(a.subject) + "</span>" : "") + ' <span class="pill warn">to do</span></div>' +
            '<div class="s">' + esc(st.profile.full_name || "Your professional") + " · " + (a.due_at ? "due " + esc(fmt(a.due_at)) : "no due date") + "</div>" +
            (a.instructions ? '<div class="d">' + esc(a.instructions) + "</div>" : "") +
            (d.files.length ? '<ul class="plain-list mt-20">' + d.files.map(function (x) { return "<li>📎 " + esc(x.file_name) + "</li>"; }).join("") + "</ul>" : "") + "</div></div>";
        },
        validate: function () { return DB.rpc("validate_assignment", { _id: a.id }); },
        recipients: function (v) { return a.circle_id ? recipientsText(v.recipients || 0) + " (" + d.who + ")" : "Only " + d.who + " (and their parents are told)."; },
        publishLabel: "Publish assignment",
        publish: function () { return DB.rpc("publish_assignment", { _id: a.id }); }
      });
      if (done) { APP.toast("Published. Students and parents are notified."); location.hash = "#tutor/assignments"; }
    }
  });

  // ---------------- announcements ----------------
  S["tutor.announcements"] = async function () {
    const [rows, circs] = await Promise.all([DB.select("announcements", "select=*&tutor_id=eq." + st.me.id + "&order=created_at.desc&limit=100"), APP.circles()]);
    const mine = circs.filter(function (c) { return c.tutor_id === st.me.id; });
    const cname = {}; mine.forEach(function (c) { cname[c.id] = c.name; });
    st.annRows = rows; st.annCircles = mine;
    const label = { draft: '<span class="pill warn">Draft</span>', scheduled: '<span class="pill">Scheduled</span>', published: '<span class="pill ok">Published</span>' };
    return head("Announcements", "Tell one Study Circle about changes, reminders or news. Students and their parents receive it.") + '<div class="stack">' +
      card("New announcement", mine.length ? annForm({}) : empty("Create a Study Circle first.")) +
      card("Your announcements", rows.length ? rows.map(function (a) {
        return '<div class="item"><div><div class="t">' + esc(a.title) + " " + (label[a.status] || "") + '</div><div class="s">' + esc(cname[a.circle_id] || "Study Circle") + " · " +
          (a.status === "published" ? "sent " + esc(fmt(a.published_at)) : a.status === "scheduled" ? "sends " + esc(fmt(a.publish_at)) : "saved " + esc(fmt(a.updated_at))) + '</div><div class="d">' + esc(String(a.body).slice(0, 240)) + "</div></div>" +
          '<div class="actions">' + (a.status !== "published" ? '<button class="btn btn-outline btn-sm" type="button" data-action="ann-edit" data-id="' + esc(a.id) + '">Edit</button><button class="btn btn-primary btn-sm" type="button" data-action="ann-review" data-id="' + esc(a.id) + '">Preview and publish</button>' : "") +
          '<button class="btn btn-outline btn-sm" type="button" data-action="ann-delete" data-id="' + esc(a.id) + '">Delete</button></div></div>';
      }).join("") : empty("No announcements yet.")) + "</div>";
  };
  function annForm(a) {
    return '<form data-form="ann-save" class="form-grid"><input type="hidden" name="id" value="' + esc(a.id || "") + '">' +
      '<div class="field"><label for="an-circle' + esc(a.id || "") + '">Study Circle</label><select class="input" id="an-circle' + esc(a.id || "") + '" name="circle" required>' +
      (st.annCircles || []).map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === a.circle_id ? " selected" : "") + ">" + esc(c.name) + "</option>"; }).join("") + "</select></div>" +
      '<div class="field"><label for="an-title' + esc(a.id || "") + '">Title</label><input class="input" id="an-title' + esc(a.id || "") + '" name="title" maxlength="120" value="' + esc(a.title || "") + '" required></div>' +
      '<div class="field full"><label for="an-body' + esc(a.id || "") + '">Message</label><textarea class="input" id="an-body' + esc(a.id || "") + '" name="body" maxlength="4000" rows="4" required>' + esc(a.body || "") + "</textarea>" +
      '<span class="hint">Don\'t include students\' personal details. Links are shown as plain text.</span></div>' +
      '<div class="full"><button class="btn btn-primary" type="submit">Save draft and preview</button>' + (a.id ? ' <button class="btn btn-outline" type="button" data-close>Cancel</button>' : "") + "</div></form>";
  }
  APP.FORMS["ann-save"] = async function (f) {
    const id = await DB.rpc("save_announcement", { _id: f.id || null, _circle: f.circle, _title: f.title, _body: f.body });
    APP.closeModal();
    await APP.rerender();
    APP.hooks.actions["ann-review"](null, { id: id });
  };
  async function annReview(id) {
    const rows = await DB.select("announcements", "select=*&id=eq." + q(id));
    const a = rows[0]; if (!a) throw new Error("Announcement not found.");
    const circle = (st.annCircles || []).find(function (c) { return c.id === a.circle_id; }) || {};
    let when = localDt(a.publish_at);
    const whenIso = function () { return when ? new Date(when).toISOString() : null; };
    return review({
      title: "Preview: " + a.title,
      preview: function () { return '<article class="announcement"><h3 class="h3">📣 ' + esc(a.title) + '</h3><p class="hint">' + esc(circle.name || "Study Circle") + " · from " + esc(st.profile.full_name || "your professional") + '</p><p class="pre">' + esc(a.body) + "</p></article>"; },
      validate: function () { return DB.rpc("validate_announcement", { _id: a.id, _publish_at: whenIso() }); },
      recipients: function (v) { return recipientsText(v.recipients || 0) + " (" + (circle.name || "Study Circle") + ")"; },
      controls: function () { return '<div class="field"><label for="an-when">Send</label><input class="input" id="an-when" type="datetime-local" data-rv-control value="' + esc(when) + '"><span class="hint">Leave empty to send now.</span></div>'; },
      onControl: function (el) { when = el.value; return Promise.resolve(); },
      publishLabel: "Publish",
      publish: function () { return DB.rpc("publish_announcement", { _id: a.id, _publish_at: whenIso() }); }
    });
  }
  Object.assign(APP.hooks.actions, {
    "ann-edit": function (b, d) { const a = (st.annRows || []).find(function (x) { return x.id === d.id; }); if (a) APP.openModal('<h2 id="modal-title">Edit announcement</h2>' + annForm(a)); },
    "ann-review": async function (b, d) {
      try { if (await annReview(d.id)) { APP.toast("Announcement published or scheduled"); APP.rerender(); } } catch (e) { APP.toast(e.message); }
    },
    "ann-delete": async function (b, d) { if (await APP.ask("Delete this announcement? People who already got it keep their notification.") && await APP.act(function () { return DB.rpc("delete_announcement", { _id: d.id }); }, "Deleted")) APP.rerender(); }
  });
  // Students and parents see published announcements on their Study Circles page.
  ["student.circles", "parent.circles"].forEach(function (k) {
    const base = S[k]; if (!base) return;
    S[k] = async function () {
      const [html, rows] = await Promise.all([base(), DB.select("announcements", "select=id,title,body,published_at,circle_id&status=eq.published&order=published_at.desc&limit=10").catch(function () { return []; })]);
      if (!rows.length) return html;
      return html + '<div class="mt-20">' + card("Announcements", rows.map(function (a) {
        return '<article class="item announcement"><div><div class="t">📣 ' + esc(a.title) + '</div><div class="s">' + esc(fmt(a.published_at)) + '</div><p class="d pre">' + esc(a.body) + "</p></div></article>"; }).join("")) + "</div>";
    };
  });

  // ---------------- quizzes and exams ----------------
  // Called by the quiz editor after saving: final check, quiz or exam, then publish.
  function reviewQuiz(id, qz) {
    let kind = qz.kind || "quiz";
    return review({
      title: "Before you publish “" + (qz.title || "Untitled") + "”",
      preview: function () {
        return "<p><strong>" + (kind === "exam" ? "Exam" : "Quiz") + ":</strong> " + esc(qz.title || "Untitled") + "</p><p>" + esc(qz.questions.length) + " question(s) · " +
          esc(qz.questions.reduce(function (a, x) { return a + (Number(x.points) || 0); }, 0)) + " points" + (qz.time_limit_minutes ? " · " + esc(qz.time_limit_minutes) + " minutes" : "") +
          (qz.due_at ? " · due " + esc(fmt(qz.due_at)) : "") + '</p><p class="hint mb-0">Use Preview in the editor to see every question as students will. Answer keys stay on the server.</p>';
      },
      validate: function () { return DB.rpc("validate_quiz", { _quiz: id }); },
      recipients: function (v) { return recipientsText(v.recipients || 0); },
      controls: function () {
        return '<fieldset class="switch3"><legend><strong>Type</strong><small>Exams are checked for a time limit, one attempt and scores released by you.</small></legend>' +
          '<label><input type="radio" name="qz-kind" value="quiz" data-rv-control' + (kind === "quiz" ? " checked" : "") + "> Quiz</label>" +
          '<label><input type="radio" name="qz-kind" value="exam" data-rv-control' + (kind === "exam" ? " checked" : "") + "> Exam</label></fieldset>";
      },
      onControl: async function (el) { if (el.name === "qz-kind") { kind = el.value; qz.kind = kind; await DB.rpc("set_quiz_kind", { _quiz: id, _kind: kind }); } },
      publishLabel: qz.publish_mode === "later" ? "Schedule" : "Publish now",
      publish: function () { return Promise.resolve(); } // the editor publishes after this resolves
    });
  }

  // ---------------- Study Circle check ----------------
  APP.hooks.afterRender.push(function (view, s) {
    if (s.role !== "tutor" || s.section !== "circles") return;
    APP.circles().then(function (list) {
      const mine = list.filter(function (c) { return c.tutor_id === st.me.id; });
      if (!mine.length) return;
      view.insertAdjacentHTML("beforeend", '<div class="mt-20">' + card("Check a Study Circle", '<p>Before inviting students or posting work, check the circle\'s settings: name, subject, meeting room and members waiting for parent approval.</p>' +
        '<div class="row"><label class="sr-only" for="cc-pick">Study Circle</label><select class="input" id="cc-pick">' + mine.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.name) + "</option>"; }).join("") + '</select><button class="btn btn-outline" type="button" data-action="circle-check">Check</button></div><div id="cc-out" class="mt-20" aria-live="polite"></div>') + "</div>");
    }).catch(function () {});
  });
  APP.hooks.actions["circle-check"] = async function () {
    const out = document.getElementById("cc-out");
    try {
      const v = await DB.rpc("validate_circle", { _circle: document.getElementById("cc-pick").value });
      out.innerHTML = checks(v) + '<p class="mb-0">👥 ' + esc(v.members) + " active member(s), " + esc(v.pending) + " waiting for a parent.</p>";
    } catch (e) { out.textContent = e.message; }
  };

  // ---------------- meeting safety settings (hosts) ----------------
  APP.hooks.afterRender.push(function (view, s) {
    if (s.section !== "host") return;
    DB.select("meetings", "select=id,title,code,waiting_room,screen_share,recording&host_id=eq." + st.me.id + "&order=created_at.desc&limit=50").then(function (rows) {
      st.hostMeetings = rows;
      if (!rows.length) return;
      view.insertAdjacentHTML("beforeend", '<div class="mt-20">' + card("Meeting safety", '<form data-form="mtg-settings" class="form-grid">' +
        '<div class="field full"><label for="ms-m">Meeting</label><select class="input" id="ms-m" name="meeting" data-ms-pick>' + rows.map(function (m) { return '<option value="' + esc(m.id) + '">' + esc(m.title) + " (" + esc(m.code) + ")</option>"; }).join("") + "</select></div>" +
        '<label class="toggle-row full"><input type="checkbox" name="waiting"' + (rows[0].waiting_room ? " checked" : "") + '><span><strong>Waiting room</strong><small>Invited people wait until you let them in.</small></span></label>' +
        '<div class="field"><label for="ms-share">Who can share a screen</label><select class="input" id="ms-share" name="screen"><option value="everyone"' + (rows[0].screen_share === "everyone" ? " selected" : "") + '>Everyone (except observers)</option><option value="host"' + (rows[0].screen_share === "host" ? " selected" : "") + ">Only me, unless I let someone present</option></select></div>" +
        '<div class="field"><label for="ms-rec">Recording</label><select class="input" id="ms-rec" name="recording"><option value="off"' + (rows[0].recording === "off" ? " selected" : "") + '>Off</option><option value="consent"' + (rows[0].recording === "consent" ? " selected" : "") + ">Allowed if everyone agrees</option></select></div>" +
        '<p class="hint full">Parents who observe are always shown to everyone in the meeting. Meeting links only work for invited accounts; each join is checked on the server.</p>' +
        '<div class="full"><button class="btn btn-primary" type="submit">Save meeting settings</button></div></form>') + "</div>");
    }).catch(function () {});
  });
  document.getElementById("view").addEventListener("change", function (e) {
    if (!e.target.matches("[data-ms-pick]")) return;
    const m = (st.hostMeetings || []).find(function (x) { return x.id === e.target.value; }); if (!m) return;
    const f = e.target.form;
    f.waiting.checked = !!m.waiting_room; f.screen.value = m.screen_share; f.recording.value = m.recording;
  });
  APP.FORMS["mtg-settings"] = async function (f) {
    await DB.rpc("update_meeting_settings", { _meeting: f.meeting, _waiting: f.waiting === "on", _screen: f.screen, _recording: f.recording });
    const m = (st.hostMeetings || []).find(function (x) { return x.id === f.meeting; });
    if (m) { m.waiting_room = f.waiting === "on"; m.screen_share = f.screen; m.recording = f.recording; }
    APP.toast("Meeting settings saved");
  };

  window.SSCPublish = { review: review, reviewQuiz: reviewQuiz };
})();

/* SmartShare Classroom: curriculum distribution (admins), tutor student views, and small aliases
   for pages that reuse existing data. Loaded after app.js and app-security.js. */
(function () {
  "use strict";
  const APP = window.SSCApp, DB = window.SSCDB, S = APP.sections;
  const esc = APP.esc, head = APP.head, card = APP.card, empty = APP.empty, pill = APP.pill, stat = APP.stat, fmtDay = APP.fmtDay;
  const st = APP.state;
  const staff = APP.staffGuard;
  const dateOnly = function (v) { return v ? fmtDay(v) : "No due date"; };
  const tick = function (n) { return esc(n == null ? 0 : n); };

  // ---------- Admin: Curriculum Library ----------
  const catalogView = staff(async function () {
    const rows = await DB.rpc("curriculum_catalog", {});
    st.catalog = rows;
    const role = st.role;
    return head("Curriculum Library", "Courses tutors can teach from. Counts only: tutors' own lessons stay private.") +
      card("Courses", rows.length
        ? '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Courses in the library</caption><thead><tr><th scope="col">Course</th><th scope="col">Level</th><th scope="col">Lessons</th><th scope="col">Tutors assigned</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>' +
          rows.map(function (c) {
            return '<tr><th scope="row">' + esc(c.title) + '<br><span class="hint">' + esc([c.subject, c.language].filter(Boolean).join(" · ")) + "</span></th><td>" + esc([c.level, c.grade].filter(Boolean).join(", ")) + "</td><td>" + tick(c.lessons) + "</td><td>" + tick(c.tutors) + "</td>" +
              '<td><div class="actions"><button class="btn btn-outline btn-sm" type="button" data-action="cur-outline" data-id="' + esc(c.id) + '">View outline</button>' +
              '<a class="btn btn-primary btn-sm" href="#' + esc(role) + '/assign">Assign</a></div></td></tr>';
          }).join("") + "</tbody></table></div>"
        : empty("The library has no courses yet."));
  });

  APP.hooks.actions["cur-outline"] = async function (b, d) {
    try {
      const c = await DB.rpc("curriculum_course", { _course: d.id });
      const lessons = c.lessons || [];
      APP.openModal('<h2 id="modal-title">' + esc(c.title) + '</h2><p class="hint">' + esc([c.level, c.grade, c.subject].filter(Boolean).join(" · ")) + "</p>" +
        (c.description ? "<p>" + esc(c.description) + "</p>" : "") +
        (lessons.length ? '<ol class="outline">' + lessons.map(function (l) {
          return "<li><strong>" + esc(l.title) + "</strong>" + (l.duration_min ? ' <span class="hint">' + esc(l.duration_min) + " min</span>" : "") + (l.summary ? "<br><span>" + esc(l.summary) + "</span>" : "") + "</li>";
        }).join("") + "</ol>" : empty("This course has no lessons yet.")) +
        '<div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Close</button></div>');
    } catch (err) { APP.toast(err.message || "Couldn't load this course."); }
  };

  // ---------- Admin: Assign to Tutors ----------
  function tutorBoxes(rows) {
    return rows.length ? rows.map(function (t) {
      return '<label class="chip-check"><input type="checkbox" name="tutor" value="' + esc(t.id) + '"> ' + esc(t.name) + (t.subjects && t.subjects.length ? ' <span class="hint">' + esc(t.subjects.join(", ")) + "</span>" : "") + "</label>";
    }).join("") : empty("No approved tutors match that search.");
  }
  const assignView = staff(async function () {
    const [courses, tutors] = await Promise.all([DB.rpc("curriculum_catalog", {}), DB.rpc("curriculum_tutors", { _q: "" })]);
    const today = new Date().toISOString().slice(0, 10);
    return head("Assign to Tutors", "Give a course to one or more approved tutors. Each tutor is told once, and can then copy the lessons into their Teaching Studio.") +
      '<div class="stack">' +
      card("Choose tutors", '<form data-form="cur-tutor-search" class="row mb-20" role="search"><label for="ct-q">Search tutors</label><input class="input" id="ct-q" name="q" type="search" maxlength="80" placeholder="Search by name"><button class="btn btn-outline" type="submit">Search</button></form>' +
        '<form data-form="cur-assign" class="stack" id="cur-assign-form">' +
        '<div class="field"><label for="ca-course">Course</label><select class="input" id="ca-course" name="course" required>' +
        '<option value="">Choose a course</option>' + courses.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.title) + "</option>"; }).join("") + "</select></div>" +
        '<fieldset class="chip-list"><legend>Tutors</legend><div id="cur-tutor-list" class="chip-checks">' + tutorBoxes(tutors) + "</div></fieldset>" +
        '<div class="form-grid"><div class="field"><label for="ca-due">Due date (optional)</label><input class="input" id="ca-due" name="due_on" type="date" min="' + today + '"></div>' +
        '<div class="field"><label for="ca-note">Note for tutors (optional)</label><textarea class="input" id="ca-note" name="note" maxlength="500" rows="3"></textarea></div></div>' +
        '<div><button class="btn btn-primary" type="submit">Assign course</button></div></form>') + "</div>";
  });

  APP.FORMS["cur-tutor-search"] = async function (f) {
    const rows = await DB.rpc("curriculum_tutors", { _q: String(f.q || "").trim().slice(0, 80) });
    const box = document.getElementById("cur-tutor-list");
    if (box) box.innerHTML = tutorBoxes(rows);
  };

  APP.FORMS["cur-assign"] = async function (f, form) {
    const ids = Array.prototype.map.call(form.querySelectorAll('input[name="tutor"]:checked'), function (x) { return x.value; });
    if (!f.course) throw new Error("Choose a course.");
    if (!ids.length) throw new Error("Choose at least one tutor.");
    const r = await DB.rpc("curriculum_assign", { _course: f.course, _tutors: ids, _due: f.due_on || null, _note: String(f.note || "").trim() });
    APP.toast("Assigned to " + (r && r.assigned ? r.assigned : ids.length) + (ids.length === 1 ? " tutor" : " tutors"));
    location.hash = "#" + st.role + "/distribution";
    APP.route();
  };

  // ---------- Admin: Distribution Reports ----------
  const distributionView = staff(async function () {
    const rows = await DB.rpc("curriculum_report", {});
    const live = rows.filter(function (r) { return r.status !== "withdrawn"; });
    const overdue = live.filter(function (r) { return r.overdue; }).length;
    const reached = live.reduce(function (n, r) { return n + (r.students_reached || 0); }, 0);
    return head("Distribution Reports", "Who has which course, and how far they've got. Counts only; no lesson content or student names.") +
      '<div class="grid grid-3 mb-20">' + stat(live.length, "Active assignments") + stat(overdue, "Past due") + stat(reached, "Students reached") + "</div>" +
      card("Assignments", rows.length
        ? '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Curriculum assignments</caption><thead><tr><th scope="col">Course</th><th scope="col">Tutor</th><th scope="col">Due</th><th scope="col">Status</th><th scope="col">Lessons copied</th><th scope="col">Published</th><th scope="col">Students reached</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>' +
          rows.map(function (r) {
            const withdrawn = r.status === "withdrawn";
            return "<tr><th scope=\"row\">" + esc(r.course) + "</th><td>" + esc(r.tutor) + "</td><td>" + esc(dateOnly(r.due_on)) + (r.overdue ? ' <span class="pill warn">past due</span>' : "") + "</td><td>" + pill(withdrawn ? "withdrawn" : r.status) + "</td>" +
              "<td>" + tick(r.lessons_copied) + " / " + tick(r.lessons_total) + "</td><td>" + tick(r.lessons_published) + "</td><td>" + tick(r.students_reached) + "</td><td>" +
              (withdrawn ? "" : '<button class="btn btn-outline btn-sm" type="button" data-action="cur-withdraw" data-id="' + esc(r.id) + '" data-name="' + esc(r.tutor) + '">Withdraw</button>') + "</td></tr>";
          }).join("") + "</tbody></table></div>"
        : empty("No courses have been assigned yet. Use Assign to Tutors to start."));
  });

  APP.hooks.actions["cur-withdraw"] = async function (b, d) {
    if (!await APP.ask("Withdraw this course from " + d.name + "? Their lessons already copied stay in their Teaching Studio.")) return;
    if (await APP.act(function () { return DB.rpc("curriculum_unassign", { _id: d.id }); }, "Assignment withdrawn")) APP.rerender();
  };

  // ---------- Tutor: Students and Student Progress ----------
  S["tutor.students"] = async function () {
    const list = await APP.circles();
    const byStudent = {};
    list.forEach(function (c) {
      (c.members || []).filter(function (m) { return m.status === "active"; }).forEach(function (m) {
        const row = byStudent[m.student_id] = byStudent[m.student_id] || { name: m.name || "Student", circles: [] };
        if (row.circles.indexOf(c.name) < 0) row.circles.push(c.name);
      });
    });
    const rows = Object.keys(byStudent).map(function (k) { return byStudent[k]; }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
    return head("Students", "Students in your Study Circles. Lessons, homework files and recordings stay private to you and the student's family.") +
      card("In your circles", rows.length
        ? rows.map(function (s) { return '<div class="item"><div><div class="t">' + esc(s.name) + '</div><div class="s">' + esc(s.circles.join(", ")) + "</div></div></div>"; }).join("")
        : empty("No students yet. Students appear here once they join one of your Study Circles."));
  };

  S["tutor.progress"] = async function () {
    const [rows, courses] = await Promise.all([DB.rpc("tutor_gradebook", {}), DB.rpc("my_curriculum", {}).catch(function () { return []; })]);
    const per = {};
    rows.forEach(function (r) {
      const s = per[r.student_id] = per[r.student_id] || { name: r.student || "Student", quizzes: {}, pct: [] };
      s.pct.push(Number(r.best_percent) || 0); s.quizzes[r.quiz_id] = true;
    });
    const list = Object.keys(per).map(function (k) { return per[k]; }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
    const studentsCard = card("Quiz results by student", list.length
      ? '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Quiz results by student</caption><thead><tr><th scope="col">Student</th><th scope="col">Quizzes</th><th scope="col">Average best score</th></tr></thead><tbody>' +
        list.map(function (s) {
          const avg = s.pct.reduce(function (a, b) { return a + b; }, 0) / s.pct.length;
          return '<tr><th scope="row">' + esc(s.name) + "</th><td>" + tick(Object.keys(s.quizzes).length) + "</td><td>" + tick(Math.round(avg)) + "%</td></tr>";
        }).join("") + "</tbody></table></div>"
      : empty("Results appear here as students submit quizzes."));
    const courseCard = card("Courses you teach", courses.length
      ? courses.map(function (c) {
        return '<div class="item"><div><div class="t">' + esc(c.course) + " " + pill(c.status) + '</div><div class="s">' + esc(c.lessons_copied || 0) + " of " + esc(c.lessons_total || 0) + " lessons in your Studio · " + esc(c.lessons_published || 0) + " published · " + esc(c.students_reached || 0) + " students reached" + (c.due_on ? " · due " + esc(fmtDay(c.due_on)) : "") + "</div></div></div>";
      }).join("")
      : empty("No courses assigned to you yet. Administrators assign courses from the Curriculum Library."));
    return head("Student Progress", "Quiz results and how far you've got with assigned courses.") + '<div class="stack">' + studentsCard + courseCard + "</div>";
  };

  // ---------- Pages that reuse existing views ----------
  S["admin.curriculum"] = S["super_admin.curriculum"] = catalogView;
  S["admin.assign"] = S["super_admin.assign"] = assignView;
  S["admin.distribution"] = S["super_admin.distribution"] = distributionView;
  S["parent.tutors"] = S["parent.find"];       // the family's tutors and the professional directory
  S["parent.controls"] = S["parent.children"]; // the per-child permission settings
  S["super_admin.analytics"] = S["super_admin.reports"];
})();

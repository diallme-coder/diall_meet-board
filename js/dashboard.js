/* Role dashboards. Sample data comes from js/data.js; replace with API calls once the backend exists. */
(function () {
  "use strict";
  const esc = SSC.esc;
  const D = window.SSC_DATA;
  const panel = document.getElementById("dash-panel");
  const ROLES = ["student", "tutor", "professional", "admin"];
  const TITLES = { student: "Student dashboard", tutor: "Tutor dashboard", professional: "Professional dashboard", admin: "Administrator dashboard" };

  // Local-only state for buttons that will call the backend later.
  const local = { requests: {}, verify: {} };

  const live = '<span class="badge badge-live">Works now</span>';
  const backend = '<span class="badge badge-backend">Needs backend</span>';
  const demo = '<span class="badge badge-demo">Sample data</span>';

  function stats(list) {
    return '<div class="grid grid-4">' + list.map(function (s) {
      return '<div class="card stat"><div class="num">' + esc(s[0]) + '</div><div class="lbl">' + esc(s[1]) + "</div></div>";
    }).join("") + "</div>";
  }
  function head(role, sub, actions) {
    const name = SSC.store("name");
    return '<div class="card-head mb-20"><div><h1 class="h-dash">' + esc(TITLES[role]) + "</h1>" +
      '<p class="muted mb-0">' + esc(name ? "Welcome back, " + name + ". " + sub : sub) + "</p></div>" +
      '<div class="row">' + (actions || "") + "</div></div>";
  }
  function card(title, badges, body) {
    return '<section class="card"><div class="card-head"><h2 class="h3">' + esc(title) + '</h2><span class="row">' + badges + "</span></div>" + body + "</section>";
  }
  function joinBtn(room, label) {
    return '<a class="btn btn-outline btn-sm" href="meeting.html?room=' + encodeURIComponent(room) + '">' + esc(label || "Join") + "</a>";
  }

  // ---------------- Student ----------------
  function student() {
    const s = D.student;
    const bookings = SSC.store("bookings") || [];
    const hw = SSC.store("homework") || [];
    return head("student", "Here's what's coming up.",
        '<a class="btn btn-primary" href="homework.html">AI Homework Help</a><a class="btn btn-outline" href="tutors.html">Find a tutor</a>') +
      stats(s.stats) +
      '<div class="grid grid-2 mt-20">' +
        card("Upcoming sessions", demo, '<ul class="list">' + s.sessions.map(function (x) {
          return '<li><span><strong>' + esc(x.title) + '</strong><br><span class="sub">' + esc(x.with) + " · " + esc(x.when) + "</span></span>" + joinBtn(x.room) + "</li>";
        }).join("") + "</ul>") +
        card("Assignments", demo + backend, '<ul class="list">' + s.assignments.map(function (a) {
          return '<li><span><strong>' + esc(a.title) + '</strong><br><span class="sub">' + esc(a.course) + '</span></span><span class="pill ' + esc(a.status) + '">' + esc(a.due) + "</span></li>";
        }).join("") + "</ul>") +
        card("Progress by subject", demo, '<ul class="list">' + s.progress.map(function (p) {
          return '<li><span class="grow"><strong>' + esc(p[0]) + '</strong><progress max="100" value="' + Number(p[1]) + '" aria-label="' + esc(p[0]) + " progress " + Number(p[1]) + ' percent"></progress></span><span class="pill">' + Number(p[1]) + "%</span></li>";
        }).join("") + "</ul>") +
        card("My booking requests", live,
          bookings.length ? '<ul class="list">' + bookings.slice().reverse().map(function (b) {
            return '<li><span><strong>' + esc(b.topic) + '</strong><br><span class="sub">' + esc(b.tutor) + " · " + esc(b.date) + " " + esc(b.time) + '</span></span><span class="pill warn">' + esc(b.status) + "</span></li>";
          }).join("") + '</ul><p class="hint mb-0">Saved in this browser tab. Sending to tutors needs a backend.</p>'
          : '<p class="muted">No requests yet. <a href="tutors.html">Book a tutor</a> and it will show here.</p>') +
        card("Recent homework help", live,
          hw.length ? '<ul class="list">' + hw.slice(0, 5).map(function (h) {
            return "<li><span>" + esc(h.text) + "</span></li>";
          }).join("") + "</ul>"
          : '<p class="muted">Nothing yet. Try the <a href="homework.html">Math step solver</a>.</p>') +
        card("Study tools", live, '<div class="row"><a class="btn btn-outline btn-sm" href="meeting.html?new=1">Start a study room</a><a class="btn btn-outline btn-sm" href="homework.html">Solve an equation</a></div>') +
      "</div>";
  }

  // ---------------- Tutor ----------------
  function tutor() {
    const t = D.tutor;
    return head("tutor", "You have sessions and new requests today.",
        '<a class="btn btn-primary" href="meeting.html?new=1">Start a session now</a>') +
      stats(t.stats) +
      '<div class="grid grid-2 mt-20">' +
        card("Today's schedule", demo, '<ul class="list">' + t.schedule.map(function (x) {
          return '<li><span><strong>' + esc(x.time) + " · " + esc(x.topic) + '</strong><br><span class="sub">' + esc(x.student) + "</span></span>" + joinBtn(x.room, "Open room") + "</li>";
        }).join("") + "</ul>") +
        card("Booking requests", demo + backend, '<ul class="list" id="req-list">' + t.requests.map(function (r) {
          const st = local.requests[r.id];
          return '<li><span><strong>' + esc(r.topic) + '</strong><br><span class="sub">' + esc(r.student) + " · " + esc(r.when) + "</span></span>" +
            (st ? '<span class="pill ' + (st === "Accepted" ? "ok" : "bad") + '">' + esc(st) + "</span>"
                : '<span class="row"><button class="btn btn-primary btn-sm" type="button" data-req="' + r.id + '" data-act="Accepted" aria-label="Accept ' + esc(r.student) + '">Accept</button>' +
                  '<button class="btn btn-outline btn-sm" type="button" data-req="' + r.id + '" data-act="Declined" aria-label="Decline ' + esc(r.student) + '">Decline</button></span>') +
            "</li>";
        }).join("") + "</ul>") +
        card("My students", demo, '<div class="table-wrap"><table><caption class="sr-only">Students and progress</caption><thead><tr><th scope="col">Student</th><th scope="col">Course</th><th scope="col">Progress</th></tr></thead><tbody>' +
          t.students.map(function (s) {
            return "<tr><td>" + esc(s[0]) + "</td><td>" + esc(s[1]) + '</td><td><progress max="100" value="' + Number(s[2]) + '" aria-label="' + Number(s[2]) + ' percent"></progress></td></tr>';
          }).join("") + "</tbody></table></div>") +
        card("Earnings and payouts", demo + backend, '<p>This month: <strong>$1,240</strong> from 31 sessions.</p><p class="muted mb-0">Payouts, invoices and tax forms need a payment provider on the server.</p>') +
      "</div>";
  }

  // ---------------- Professional ----------------
  function professional() {
    const p = D.professional;
    return head("professional", "Meetings, presentations and team rooms.",
        '<a class="btn btn-primary" href="meeting.html?new=1">Start presenting</a>') +
      stats(p.stats) +
      '<div class="grid grid-2 mt-20">' +
        card("Upcoming meetings", demo, '<ul class="list">' + p.meetings.map(function (m) {
          return '<li><span><strong>' + esc(m.title) + '</strong><br><span class="sub">' + esc(m.when) + " · " + Number(m.people) + " people</span></span>" + joinBtn(m.room, "Start") + "</li>";
        }).join("") + "</ul>") +
        card("Presentation decks", demo + backend, '<ul class="list">' + p.decks.map(function (d) {
          return '<li><span><strong>' + esc(d[0]) + '</strong><br><span class="sub">' + esc(d[1]) + '</span></span><span class="pill">PDF</span></li>';
        }).join("") + '</ul><p class="hint mb-0">Saving decks to your account needs cloud storage. Today you can present any PDF from the Files panel inside a meeting.</p>') +
        card("Team rooms", demo, '<ul class="list">' + p.rooms.map(function (r) {
          return '<li><span><strong>' + esc(r[0]) + '</strong><br><span class="sub">' + esc(r[1]) + "</span></span>" + joinBtn(r[2], "Open") + "</li>";
        }).join("") + "</ul>") +
        card("Recordings", backend, '<p class="muted mb-0">Recordings, transcripts and meeting summaries need a media server and storage. They will appear here once connected.</p>') +
      "</div>";
  }

  // ---------------- Admin ----------------
  function admin() {
    const a = D.admin;
    return head("admin", "Platform health, people and safety.", "") +
      stats(a.stats) +
      '<div class="grid mt-20">' +
        card("Users", demo + live + " search",
          '<div class="field"><label for="user-search">Search users</label><input class="input" id="user-search" type="search" placeholder="Name, email or role"></div>' +
          '<div class="table-wrap"><table><caption class="sr-only">Users</caption><thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">MFA</th></tr></thead><tbody id="user-rows"></tbody></table></div>') +
      '</div><div class="grid grid-2 mt-20">' +
        card("Tutor verification", demo + backend, '<ul class="list">' + a.verification.map(function (v) {
          const st = local.verify[v.id];
          return '<li><span><strong>' + esc(v.name) + '</strong><br><span class="sub">' + esc(v.subjects) + " · " + esc(v.docs) + "</span></span>" +
            (st ? '<span class="pill ' + (st === "Approved" ? "ok" : "bad") + '">' + esc(st) + "</span>"
                : '<span class="row"><button class="btn btn-primary btn-sm" type="button" data-verify="' + v.id + '" data-act="Approved" aria-label="Approve ' + esc(v.name) + '">Approve</button>' +
                  '<button class="btn btn-outline btn-sm" type="button" data-verify="' + v.id + '" data-act="Rejected" aria-label="Reject ' + esc(v.name) + '">Reject</button></span>') +
            "</li>";
        }).join("") + "</ul>") +
        card("Safety reports", demo + backend, '<ul class="list">' + a.reports.map(function (r) {
          return '<li><span><strong>' + esc(r.what) + '</strong><br><span class="sub">' + esc(r.where) + " · " + esc(r.when) + '</span></span><span class="pill ' + esc(r.severity) + '">' + (r.severity === "bad" ? "High" : "Medium") + "</span></li>";
        }).join("") + "</ul>") +
        card("Security and privacy settings", backend, '<ul class="list">' + a.security.map(function (s, i) {
          return '<li><label class="radio" for="sec-' + i + '"><input type="checkbox" id="sec-' + i + '" ' + (s[1] ? "checked" : "") + ' disabled> ' + esc(s[0]) + "</label></li>";
        }).join("") + '</ul><p class="hint mb-0">These policies must be enforced on the server, so they are read-only until the backend exists.</p>') +
        card("Feature status", "", '<ul class="list">' +
          [["Video, mic and screen share", 1], ["Whiteboard and chat", 1], ["Document sharing in meetings", 1], ["Math step solver", 1], ["Tutor search", 1],
           ["Cross-device meetings (signaling + TURN)", 0], ["Accounts, sign-in and roles", 0], ["AI tutor (server-side AI API)", 0], ["Bookings, payments and email", 0], ["Recording and storage", 0]]
          .map(function (f) { return "<li><span>" + esc(f[0]) + "</span>" + (f[1] ? live : backend) + "</li>"; }).join("") + "</ul>") +
      "</div>";
  }

  function renderUsers(q) {
    const rows = document.getElementById("user-rows");
    if (!rows) return;
    q = (q || "").toLowerCase();
    const list = D.admin.users.filter(function (u) { return !q || (u.name + " " + u.email + " " + u.role).toLowerCase().includes(q); });
    rows.innerHTML = list.map(function (u) {
      return "<tr><td>" + esc(u.name) + "</td><td>" + esc(u.email) + "</td><td>" + esc(u.role) + '</td><td><span class="pill ' + (u.status === "Active" ? "ok" : "bad") + '">' + esc(u.status) + "</span></td><td>" + (u.mfa ? "On" : '<span class="pill warn">Off</span>') + "</td></tr>";
    }).join("") || '<tr><td colspan="5" class="muted">No users match.</td></tr>';
  }

  const VIEWS = { student: student, tutor: tutor, professional: professional, admin: admin };

  // In preview, show only the dashboards that match the user's active roles.
  function allowedRoles() {
    const u = SSCPolicy.previewUser();
    if (!u) return ROLES.slice();
    if (u.level !== "user") return ROLES.slice();
    if (!u.enabled) return [];
    return ROLES.filter(function (r) { return r !== "admin" && u.roles[r] && SSCPolicy.state.roles[r].enabled; });
  }
  function show(role, focus) {
    const allowed = allowedRoles();
    ROLES.forEach(function (r) { document.getElementById("tab-" + r).hidden = allowed.indexOf(r) < 0; });
    if (!allowed.length) {
      const u = SSCPolicy.previewUser();
      panel.innerHTML = '<div class="card"><h1 class="h-dash">No dashboard available</h1><p class="mb-0">' +
        esc(u && !u.enabled ? "This account is disabled. Contact an administrator." : "This account has no active role. Contact an administrator.") + "</p></div>";
      return;
    }
    if (allowed.indexOf(role) < 0) role = allowed[0];
    ROLES.forEach(function (r) {
      const t = document.getElementById("tab-" + r);
      const on = r === role;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
    });
    panel.setAttribute("aria-labelledby", "tab-" + role);
    panel.innerHTML = VIEWS[role]();
    document.title = TITLES[role] + " — SmartShare Classroom";
    if (role === "admin") {
      renderUsers("");
      panel.querySelector(".h-dash").insertAdjacentHTML("afterend", '<p class="mb-0"><a class="btn btn-primary btn-sm" href="admin.html">Open admin console</a></p>');
      document.getElementById("user-search").addEventListener("input", function (e) { renderUsers(e.target.value); });
    }
    if (focus) panel.focus();
  }

  document.querySelector(".role-tabs").addEventListener("click", function (e) {
    const b = e.target.closest("[data-role]");
    if (!b) return;
    history.replaceState(null, "", "#" + b.dataset.role);
    show(b.dataset.role);
  });
  document.querySelector(".role-tabs").addEventListener("keydown", function (e) {
    const keys = ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "Home", "End"];
    if (keys.indexOf(e.key) < 0) return;
    e.preventDefault();
    const cur = ROLES.indexOf((location.hash || "#student").slice(1));
    let n = cur;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") n = (cur + 1) % ROLES.length;
    if (e.key === "ArrowUp" || e.key === "ArrowLeft") n = (cur + ROLES.length - 1) % ROLES.length;
    if (e.key === "Home") n = 0;
    if (e.key === "End") n = ROLES.length - 1;
    history.replaceState(null, "", "#" + ROLES[n]);
    show(ROLES[n]);
    document.getElementById("tab-" + ROLES[n]).focus();
  });

  panel.addEventListener("click", function (e) {
    const r = e.target.closest("[data-req]");
    if (r) {
      local.requests[r.dataset.req] = r.dataset.act;
      show("tutor");
      SSC.toast("Marked as " + r.dataset.act.toLowerCase() + " in this preview. Notifying the student needs a backend.");
      return;
    }
    const v = e.target.closest("[data-verify]");
    if (v) {
      local.verify[v.dataset.verify] = v.dataset.act;
      show("admin");
      SSC.toast("Marked as " + v.dataset.act.toLowerCase() + " in this preview. Saving the decision needs a backend.");
    }
  });

  window.addEventListener("ssc:policy", function () { show((location.hash || "#student").slice(1)); });
  window.addEventListener("hashchange", function () { show(location.hash.slice(1)); });
  show((location.hash || "#student").slice(1));
})();

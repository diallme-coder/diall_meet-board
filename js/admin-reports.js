/* Admin console — report library.
 * Ideas adapted from directory-management report tools: a categorized, searchable library of
 * ready-made reports, filters per report, acting on users straight from a report,
 * CSV export, print/PDF, scheduled delivery, and delegating which reports admins may run.
 */
(function () {
  "use strict";
  const P = window.SSCPolicy;
  const esc = SSC.esc;
  const $ = function (id) { return document.getElementById(id); };
  const CATS = ["All", "Users", "Roles", "Permissions", "Administrators", "Access reviews"];
  const LEVEL = { user: "Simple user", admin: "Admin", super: "Super admin" };
  let cat = "All", openId = null;
  const picked = new Set();

  // ---------- Helpers ----------
  const yes = function (b) { return b ? "Yes" : "No"; };
  const roleList = function (u) { return P.ROLES.filter(function (r) { return u.roles[r.id]; }).map(function (r) { return r.label; }).join(", ") || "None"; };
  const lastSeen = function (u) { return u.lastActive == null ? "Never" : u.lastActive === 0 ? "Today" : u.lastActive + " days ago"; };
  const USER_COLS = [
    ["Name", function (u) { return u.name; }], ["Email", function (u) { return u.email; }],
    ["Level", function (u) { return LEVEL[u.level]; }], ["Account", function (u) { return u.enabled ? "Enabled" : "Disabled"; }],
    ["Roles", roleList], ["Last active", lastSeen], ["MFA", function (u) { return yes(u.mfa); }]
  ];
  const users = function () { return P.state.users; };
  const activeRoles = function (u) { return P.ROLES.filter(function (r) { return u.roles[r.id] && P.state.roles[r.id].enabled; }); };

  // ---------- Report library ----------
  const REPORTS = [
    { id: "all-users", cat: "Users", name: "All users", desc: "Every account with level, status, roles and last activity.", users: true, rows: users },
    { id: "disabled", cat: "Users", name: "Disabled accounts", desc: "Accounts that are switched off.", users: true, rows: function () { return users().filter(function (u) { return !u.enabled; }); } },
    { id: "inactive", cat: "Users", name: "Inactive users", desc: "No activity for a chosen number of days. Disable them right from the report.", users: true,
      param: { label: "Inactive for at least", options: [["7", "7 days"], ["30", "30 days"], ["90", "90 days"]], value: "30" },
      rows: function (v) { return users().filter(function (u) { return u.lastActive != null && u.lastActive >= Number(v); }); } },
    { id: "never", cat: "Users", name: "Users who never signed in", desc: "Accounts created but never used.", users: true, rows: function () { return users().filter(function (u) { return u.lastActive == null; }); } },
    { id: "recent", cat: "Users", name: "Recently created users", desc: "New accounts in the chosen period.", users: true,
      param: { label: "Created in the last", options: [["7", "7 days"], ["30", "30 days"], ["365", "year"]], value: "30" },
      rows: function (v) { return users().filter(function (u) { return u.created <= Number(v); }); } },
    { id: "no-mfa", cat: "Users", name: "Users without multi-factor sign-in", desc: "Accounts protected by a password only.", users: true, rows: function () { return users().filter(function (u) { return !u.mfa; }); } },

    { id: "by-role", cat: "Roles", name: "Users by role", desc: "Everyone who holds a chosen role.", users: true,
      param: { label: "Role", options: P.ROLES.map(function (r) { return [r.id, r.label]; }), value: "student" },
      rows: function (v) { return users().filter(function (u) { return u.roles[v]; }); } },
    { id: "no-role", cat: "Roles", name: "Users with no active role", desc: "Simple users who currently can't do anything.", users: true,
      rows: function () { return users().filter(function (u) { return u.level === "user" && !activeRoles(u).length; }); } },
    { id: "multi-role", cat: "Roles", name: "Users with more than one role", desc: "For example a student who is also a tutor.", users: true,
      rows: function () { return users().filter(function (u) { return P.ROLES.filter(function (r) { return u.roles[r.id]; }).length > 1; }); } },
    { id: "role-off", cat: "Roles", name: "Users affected by a role turned off", desc: "People holding a role that is off platform-wide.", users: true,
      rows: function () { return users().filter(function (u) { return P.ROLES.some(function (r) { return u.roles[r.id] && !P.state.roles[r.id].enabled; }); }); } },

    { id: "who-can", cat: "Permissions", name: "Who can …", desc: "Effective access: everyone allowed to do a chosen thing right now.", users: true,
      param: { label: "Permission", options: P.CAPS.map(function (c) { return [c.id, c.label]; }), value: "screen.share" },
      rows: function (v) { return users().filter(function (u) { return P.check(u, v).ok; }); } },
    { id: "blocked", cat: "Permissions", name: "Who is blocked from …", desc: "Everyone who can't do a chosen thing, with the reason.", users: true,
      param: { label: "Permission", options: P.CAPS.map(function (c) { return [c.id, c.label]; }), value: "files.share" },
      extraCol: ["Reason", function (u, v) { return P.check(u, v).reason; }],
      rows: function (v) { return users().filter(function (u) { return !P.check(u, v).ok; }); } },
    { id: "matrix", cat: "Permissions", name: "Role permission matrix", desc: "What each role is allowed to do.",
      cols: [["Permission", function (c) { return c.label; }]].concat(P.ROLES.map(function (r) { return [r.label, function (c) { return P.state.roles[r.id].enabled ? (P.state.roles[r.id].caps[c.id] ? "Allowed" : "Blocked") : "Role off"; }]; })),
      rows: function () { return P.CAPS; } },

    { id: "admins", cat: "Administrators", name: "Admins and super admins", desc: "Everyone with administrator access.", users: true, superOnly: true,
      rows: function () { return users().filter(function (u) { return u.level !== "user"; }); } },
    { id: "admin-caps", cat: "Administrators", name: "What admins can do", desc: "The delegated powers of the admin level.", superOnly: true,
      cols: [["Power", function (c) { return c.label; }], ["Admins", function (c) { return P.state.adminCaps[c.id] ? "Allowed" : "Blocked"; }], ["Super admins", function () { return "Always"; }]],
      rows: function () { return P.ADMIN_CAPS; } },
    { id: "changes", cat: "Administrators", name: "Changes by administrators", desc: "Who changed what, and when.", superOnly: true,
      param: { label: "Made by", options: [["all", "Everyone"], ["Admin", "Admins"], ["Super admin", "Super admins"]], value: "all" },
      cols: [["When", function (l) { return new Date(l.at).toLocaleString(); }], ["By", function (l) { return l.by; }], ["Change", function (l) { return l.text; }]],
      rows: function (v) { return P.state.log.filter(function (l) { return v === "all" || l.by === v; }); } },

    { id: "priv-review", cat: "Access reviews", name: "Privileged access review", desc: "Admins and super admins with MFA and activity, for a periodic sign-off.", users: true, superOnly: true,
      rows: function () { return users().filter(function (u) { return u.level !== "user"; }); } },
    { id: "disabled-roles", cat: "Access reviews", name: "Disabled accounts still holding roles", desc: "Clean-up list: switch their roles off too.", users: true,
      rows: function () { return users().filter(function (u) { return !u.enabled && P.ROLES.some(function (r) { return u.roles[r.id]; }); }); } },
    { id: "stale-access", cat: "Access reviews", name: "Inactive users who can still share files", desc: "No activity in 30+ days but still allowed to share files.", users: true,
      rows: function () { return users().filter(function (u) { return u.lastActive != null && u.lastActive >= 30 && P.check(u, "files.share").ok; }); } }
  ];

  function canRun(r) { return P.canRunReports() && (!r.superOnly || P.actorIsSuper()); }
  function lockReason(r) {
    if (!P.canRunReports()) return "A super admin has turned off reports for admins.";
    if (r.superOnly && !P.actorIsSuper()) return "Super admin only";
    return "";
  }

  // ---------- Library view ----------
  function renderLibrary() {
    const q = $("rep-q").value.trim().toLowerCase();
    $("rep-cats").innerHTML = CATS.map(function (c) {
      const n = REPORTS.filter(function (r) { return c === "All" || r.cat === c; }).length;
      return '<li><button type="button" class="rep-cat" data-cat="' + esc(c) + '" aria-pressed="' + (c === cat) + '">' + esc(c) + ' <span class="pill">' + n + "</span></button></li>";
    }).join("");
    const list = REPORTS.filter(function (r) {
      return (cat === "All" || r.cat === cat) && (!q || (r.name + " " + r.desc).toLowerCase().includes(q));
    });
    $("rep-list").innerHTML = list.map(function (r) {
      const lock = lockReason(r);
      return '<li class="card rep-card"><div><span class="rep-cat-label">' + esc(r.cat) + "</span>" +
        "<h3>" + esc(r.name) + (r.superOnly ? ' <span class="level level-super">Super admin</span>' : "") + "</h3>" +
        '<p class="muted mb-0">' + esc(r.desc) + "</p></div>" +
        (lock ? '<span class="lock">🔒 ' + esc(lock) + "</span>"
              : '<button class="btn btn-primary btn-sm" type="button" data-run="' + r.id + '">Run report</button>') + "</li>";
    }).join("") || '<li class="muted">No reports match.</li>';
    renderSchedules();
  }

  // ---------- Report view ----------
  function current() { return REPORTS.find(function (r) { return r.id === openId; }); }
  function columns(r) {
    let cols = r.cols || USER_COLS;
    if (r.extraCol) cols = cols.concat([r.extraCol]);
    return cols;
  }
  function data(r) { return r.rows(r.param ? r.param.value : undefined); }

  function renderReport() {
    const r = current();
    if (!r) return;
    if (!canRun(r)) { closeReport(); return; }
    const rows = data(r);
    const cols = columns(r);
    const v = r.param ? r.param.value : undefined;
    $("rep-title").textContent = r.name;
    $("rep-desc").textContent = r.desc;
    $("rep-param").innerHTML = r.param
      ? '<label for="rep-param-sel">' + esc(r.param.label) + '</label><select class="input" id="rep-param-sel">' +
        r.param.options.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === v ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join("") + "</select>"
      : "";
    $("rep-actions").hidden = !r.users;
    Array.from(picked).forEach(function (id) { if (!rows.some(function (u) { return u.id === id; }) || !P.canManageUser(P.user(id))) picked.delete(id); });
    $("rep-head").innerHTML = "<tr>" + (r.users ? '<th scope="col"><input type="checkbox" id="rep-all" aria-label="Select all rows you can manage"></th>' : "") +
      cols.map(function (c) { return '<th scope="col">' + esc(c[0]) + "</th>"; }).join("") + "</tr>";
    $("rep-body").innerHTML = rows.map(function (row) {
      const can = r.users && P.canManageUser(row);
      return "<tr>" + (r.users ? '<td><input type="checkbox" data-pick="' + esc(row.id) + '" aria-label="Select ' + esc(row.name) + '"' + (picked.has(row.id) ? " checked" : "") + (can ? "" : ' disabled title="You can\'t manage this account"') + "></td>" : "") +
        cols.map(function (c) { return "<td>" + esc(c[1](row, v)) + "</td>"; }).join("") + "</tr>";
    }).join("") || '<tr><td colspan="' + (cols.length + 1) + '" class="muted">Nothing to report. 🎉</td></tr>';
    const all = $("rep-all");
    if (all) {
      const manageable = rows.filter(P.canManageUser);
      all.checked = manageable.length > 0 && manageable.every(function (u) { return picked.has(u.id); });
      all.disabled = manageable.length === 0;
    }
    $("rep-count").textContent = rows.length + (rows.length === 1 ? " result" : " results") + " · generated " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    paintPicked();
  }
  function paintPicked() {
    $("rep-picked").textContent = picked.size + " selected";
    document.querySelectorAll("[data-ract]").forEach(function (b) { b.disabled = picked.size === 0; });
  }
  function openReport(id) {
    openId = id;
    picked.clear();
    $("rep-library").hidden = true;
    $("rep-view").hidden = false;
    renderReport();
    $("rep-title").focus();
  }
  function closeReport() {
    openId = null;
    $("rep-view").hidden = true;
    $("rep-library").hidden = false;
  }

  // ---------- Export ----------
  function csvCell(x) {
    let s = String(x == null ? "" : x);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheet formula injection
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function exportCSV() {
    const r = current();
    const cols = columns(r), v = r.param ? r.param.value : undefined;
    const lines = [cols.map(function (c) { return csvCell(c[0]); }).join(",")]
      .concat(data(r).map(function (row) { return cols.map(function (c) { return csvCell(c[1](row, v)); }).join(","); }));
    const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = r.id + "-" + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ---------- Schedules (delivery needs the server) ----------
  function renderSchedules() {
    const list = P.state.schedules || [];
    $("rep-schedules").innerHTML = list.length ? list.map(function (s, i) {
      return "<li><span><strong>" + esc(s.name) + '</strong><br><span class="sub">' + esc(s.freq) + " · " + esc(s.format) + " to " + esc(s.email) + '</span></span><span class="row"><span class="badge badge-backend">Waiting for server</span>' +
        '<button class="btn btn-sm btn-outline" type="button" data-unsched="' + i + '" aria-label="Remove schedule for ' + esc(s.name) + '">Remove</button></span></li>';
    }).join("") : '<li class="muted">No scheduled reports yet. Open a report and choose Schedule.</li>';
  }

  // ---------- Events ----------
  $("rep-cats").addEventListener("click", function (e) {
    const b = e.target.closest("[data-cat]"); if (!b) return;
    cat = b.dataset.cat; renderLibrary();
    document.querySelector('[data-cat="' + CSS.escape(cat) + '"]').focus();
  });
  $("rep-q").addEventListener("input", renderLibrary);
  $("rep-list").addEventListener("click", function (e) {
    const b = e.target.closest("[data-run]"); if (b) openReport(b.dataset.run);
  });
  $("rep-back").addEventListener("click", function () { closeReport(); renderLibrary(); });
  $("rep-param").addEventListener("change", function (e) {
    if (e.target.id !== "rep-param-sel") return;
    current().param.value = e.target.value; picked.clear(); renderReport();
  });
  $("rep-body").addEventListener("change", function (e) {
    const c = e.target.closest("[data-pick]"); if (!c) return;
    if (c.checked) picked.add(c.dataset.pick); else picked.delete(c.dataset.pick);
    paintPicked();
  });
  $("rep-head").addEventListener("change", function (e) {
    if (e.target.id !== "rep-all") return;
    data(current()).filter(P.canManageUser).forEach(function (u) { if (e.target.checked) picked.add(u.id); else picked.delete(u.id); });
    renderReport();
  });
  document.querySelectorAll("[data-ract]").forEach(function (b) {
    b.addEventListener("click", function () {
      const ids = Array.from(picked), act = b.dataset.ract;
      if (act === "acct-off" && !confirm("Disable " + ids.length + " account(s) from this report?")) return;
      try {
        ids.forEach(function (id) {
          if (act === "acct-off") P.setUserEnabled(id, false);
          if (act === "acct-on") P.setUserEnabled(id, true);
          if (act === "roles-off") P.setAllUserRoles(id, false);
          if (act === "roles-on") P.setAllUserRoles(id, true);
        });
        SSC.toast("Updated " + ids.length + " user(s) from “" + current().name + "”");
      } catch (err) { SSC.toast(err.message); }
      picked.clear();
      renderReport();
    });
  });
  $("rep-csv").addEventListener("click", exportCSV);
  $("rep-print").addEventListener("click", function () { window.print(); });
  $("rep-sched").addEventListener("click", function () {
    $("sched-error").textContent = "";
    $("sched-dialog").showModal();
    $("sched-email").focus();
  });
  $("sched-cancel").addEventListener("click", function () { $("sched-dialog").close(); });
  $("sched-form").addEventListener("submit", function (e) {
    e.preventDefault();
    const email = $("sched-email").value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { $("sched-error").textContent = "Enter a valid email address."; return; }
    P.addSchedule({ report: openId, name: current().name, freq: $("sched-freq").value, format: $("sched-format").value, email: email.slice(0, 120) });
    $("sched-dialog").close();
    SSC.toast("Schedule saved. Emails start once the server is connected.");
  });
  $("rep-schedules").addEventListener("click", function (e) {
    const b = e.target.closest("[data-unsched]"); if (b) P.removeSchedule(Number(b.dataset.unsched));
  });

  window.addEventListener("ssc:policy", function () { if (openId) renderReport(); else renderLibrary(); });
  renderLibrary();
})();

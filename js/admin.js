/* Admin console UI. All rules live in js/policy.js; this file only draws and calls it. */
(function () {
  "use strict";
  const P = window.SSCPolicy;
  const esc = SSC.esc;
  const $ = function (id) { return document.getElementById(id); };
  const selected = new Set();
  const LEVEL_LABEL = { user: "Simple user", admin: "Admin", super: "Super admin" };

  function sw(checked, label, data, disabled, danger) {
    return '<button type="button" role="switch" class="switch' + (danger ? " danger" : "") + '" aria-checked="' + !!checked + '" aria-label="' + esc(label) + '"' +
      (disabled ? ' disabled title="' + esc(disabled) + '"' : "") +
      Object.keys(data).map(function (k) { return " data-" + k + '="' + esc(data[k]) + '"'; }).join("") + "></button>";
  }
  function levelBadge(l) { return '<span class="level level-' + l + '">' + LEVEL_LABEL[l] + "</span>"; }
  function run(fn) {
    try { fn(); } catch (err) { SSC.toast(err.message); }
  }
  // Re-rendering replaces the buttons; put keyboard focus back on the same control.
  function refocus(el) {
    if (!el || !el.dataset) return;
    const sel = Object.keys(el.dataset).map(function (k) {
      return "[data-" + k.replace(/[A-Z]/g, function (c) { return "-" + c.toLowerCase(); }) + '="' + CSS.escape(el.dataset[k]) + '"]';
    }).join("");
    const again = sel && document.querySelector(sel);
    if (again) again.focus();
  }

  // ---------- Actor ----------
  function paintActor() {
    document.querySelectorAll("[data-actor]").forEach(function (b) {
      const on = b.dataset.actor === P.state.actor;
      b.setAttribute("aria-checked", String(on));
      b.tabIndex = on ? 0 : -1;
    });
    $("level-legend").innerHTML =
      "<span>" + levelBadge("user") + " can be switched on and off by admins and super admins</span>" +
      "<span>" + levelBadge("admin") + " can be changed by super admins only</span>" +
      "<span>" + levelBadge("super") + " full control, always at least one</span>";
  }
  document.querySelector(".segmented").addEventListener("click", function (e) {
    const b = e.target.closest("[data-actor]");
    if (!b) return;
    P.setActor(b.dataset.actor);
    selected.clear();
    SSC.toast("You are now signed in as " + P.actorLabel() + " (preview)");
  });
  document.querySelector(".segmented").addEventListener("keydown", function (e) {
    if (["ArrowLeft", "ArrowRight"].indexOf(e.key) < 0) return;
    P.setActor(P.actorIsSuper() ? "admin" : "super");
    document.querySelector('[data-actor="' + P.state.actor + '"]').focus();
  });

  // ---------- Users ----------
  function visibleUsers() {
    const q = $("user-q").value.trim().toLowerCase();
    const f = $("user-filter").value;
    return P.state.users.filter(function (u) {
      if (q && !(u.name + " " + u.email).toLowerCase().includes(q)) return false;
      if (f === "user" && u.level !== "user") return false;
      if (f === "staff" && u.level === "user") return false;
      if (f === "enabled" && !u.enabled) return false;
      if (f === "disabled" && u.enabled) return false;
      return true;
    });
  }
  function renderUsers() {
    const rows = visibleUsers().map(function (u) {
      const can = P.canManageUser(u);
      const why = can ? "" : (u.level === "user" ? "Admins can't manage users right now" : "Only a super admin can change " + LEVEL_LABEL[u.level].toLowerCase() + "s");
      const roleCells = P.ROLES.map(function (r) {
        const platformOff = !P.state.roles[r.id].enabled;
        return '<td><span class="switch-cell">' + sw(u.roles[r.id], r.label + " role for " + u.name, { act: "role", id: u.id, role: r.id }, why) +
          (platformOff && u.roles[r.id] ? '<span title="Turned off for the platform">off platform-wide</span>' : "") + "</span></td>";
      }).join("");
      return '<tr class="' + (u.enabled ? "" : "is-disabled") + '">' +
        '<td><input type="checkbox" data-select="' + esc(u.id) + '" aria-label="Select ' + esc(u.name) + '"' + (selected.has(u.id) ? " checked" : "") + (can ? "" : " disabled") + "></td>" +
        '<td><span class="u-name">' + esc(u.name) + '</span><span class="u-email">' + esc(u.email) + "</span></td>" +
        "<td>" + levelBadge(u.level) + "</td>" +
        '<td><span class="switch-cell">' + sw(u.enabled, "Account for " + u.name, { act: "account", id: u.id }, why, true) + (u.enabled ? "Enabled" : "Disabled") + "</span></td>" +
        roleCells +
        '<td><div class="row-actions">' +
          (can ? '<button class="btn btn-sm btn-outline" type="button" data-act="all-on" data-id="' + esc(u.id) + '" aria-label="Enable all roles for ' + esc(u.name) + '">All on</button>' +
                 '<button class="btn btn-sm btn-outline" type="button" data-act="all-off" data-id="' + esc(u.id) + '" aria-label="Disable all roles for ' + esc(u.name) + '">All off</button>'
               : '<span class="lock">🔒 ' + esc(why) + "</span>") +
          '<button class="btn btn-sm btn-outline" type="button" data-act="preview" data-id="' + esc(u.id) + '" aria-label="Preview the site as ' + esc(u.name) + '">Preview as</button>' +
        "</div></td></tr>";
    });
    $("user-rows").innerHTML = rows.join("") || '<tr><td colspan="8" class="muted">No users match.</td></tr>';
    // Drop selections the current actor may no longer manage.
    Array.from(selected).forEach(function (id) { if (!P.canManageUser(P.user(id))) selected.delete(id); });
    paintBulk();
  }
  function paintBulk() {
    $("bulk-count").textContent = selected.size + " selected";
    document.querySelectorAll("[data-bulk]").forEach(function (b) { b.disabled = selected.size === 0; });
    const manageable = visibleUsers().filter(P.canManageUser);
    $("select-all").checked = manageable.length > 0 && manageable.every(function (u) { return selected.has(u.id); });
  }

  $("user-rows").addEventListener("change", function (e) {
    const c = e.target.closest("[data-select]");
    if (!c) return;
    if (c.checked) selected.add(c.dataset.select); else selected.delete(c.dataset.select);
    paintBulk();
  });
  $("select-all").addEventListener("change", function (e) {
    visibleUsers().filter(P.canManageUser).forEach(function (u) { if (e.target.checked) selected.add(u.id); else selected.delete(u.id); });
    renderUsers();
  });
  $("user-rows").addEventListener("click", function (e) {
    const t = e.target.closest("[data-act]");
    if (!t || t.disabled) return;
    const id = t.dataset.id, u = P.user(id);
    run(function () {
      switch (t.dataset.act) {
        case "role": P.setUserRole(id, t.dataset.role, t.getAttribute("aria-checked") !== "true"); break;
        case "account":
          if (u.enabled && !confirm("Disable " + u.name + "'s account? They won't be able to use anything until it's enabled again.")) return;
          P.setUserEnabled(id, !u.enabled); break;
        case "all-on": P.setAllUserRoles(id, true); SSC.toast("All roles enabled for " + u.name); break;
        case "all-off": P.setAllUserRoles(id, false); SSC.toast("All roles disabled for " + u.name); break;
        case "preview":
          P.setPreview(id);
          SSC.toast("Previewing as " + u.name + ". Open any page to see what they can do.");
          break;
      }
    });
    refocus(t);
  });
  document.querySelectorAll("[data-bulk]").forEach(function (b) {
    b.addEventListener("click", function () {
      const ids = Array.from(selected);
      const act = b.dataset.bulk;
      if (act === "acct-off" && !confirm("Disable " + ids.length + " account(s)?")) return;
      run(function () {
        ids.forEach(function (id) {
          if (act === "roles-on") P.setAllUserRoles(id, true);
          if (act === "roles-off") P.setAllUserRoles(id, false);
          if (act === "acct-on") P.setUserEnabled(id, true);
          if (act === "acct-off") P.setUserEnabled(id, false);
        });
        SSC.toast("Updated " + ids.length + " user(s)");
      });
    });
  });
  $("user-q").addEventListener("input", renderUsers);
  $("user-filter").addEventListener("change", renderUsers);

  // ---------- Role permissions ----------
  function renderPerms() {
    const sup = P.actorIsSuper();
    $("role-switches").innerHTML = P.ROLES.map(function (r) {
      const on = P.state.roles[r.id].enabled;
      const count = P.state.users.filter(function (u) { return u.roles[r.id]; }).length;
      return '<div class="card role-card"><div><h3>' + r.label + '</h3><p class="muted">' + count + " user(s) · " + (on ? "On" : "Off for everyone") + "</p></div>" +
        sw(on, r.label + " role for the whole platform", { pact: "role-enabled", role: r.id }, sup ? "" : "Super admin only") + "</div>";
    }).join("");

    const canEdit = P.canEditRolePermissions();
    $("perm-note").textContent = canEdit ? "Changes apply right away to everyone with that role." : "Your admin account can't edit role permissions. Ask a super admin.";
    let group = "";
    $("perm-rows").innerHTML = P.CAPS.map(function (c) {
      let head = "";
      if (c.group !== group) { group = c.group; head = '<tr class="group-row"><th colspan="4" scope="colgroup">' + esc(group) + "</th></tr>"; }
      return head + '<tr><th scope="row">' + esc(c.label) + "</th>" + P.ROLES.map(function (r) {
        return "<td>" + sw(P.state.roles[r.id].caps[c.id], c.label + " for " + r.label + "s", { pact: "cap", role: r.id, cap: c.id }, canEdit ? "" : "Not allowed for your account") + "</td>";
      }).join("") + "</tr>";
    }).join("");

    $("admin-cap-rows").innerHTML = P.ADMIN_CAPS.map(function (c) {
      return '<tr><th scope="row">' + esc(c.label) + "</th><td>" + sw(P.state.adminCaps[c.id], c.label + " for admins", { pact: "admin-cap", cap: c.id }, sup ? "" : "Super admin only") + "</td></tr>";
    }).join("");
  }
  $("panel-perms").addEventListener("click", function (e) {
    const t = e.target.closest("[data-pact]");
    if (!t || t.disabled) return;
    const on = t.getAttribute("aria-checked") !== "true";
    run(function () {
      if (t.dataset.pact === "role-enabled") {
        if (!on && !confirm("Turn off the " + t.dataset.role + " role for everyone?")) return;
        P.setRoleEnabled(t.dataset.role, on);
      }
      if (t.dataset.pact === "cap") P.setRoleCap(t.dataset.role, t.dataset.cap, on);
      if (t.dataset.pact === "admin-cap") P.setAdminCap(t.dataset.cap, on);
    });
    refocus(t);
  });

  // ---------- Administrators ----------
  function renderAdmins() {
    const body = $("admins-body");
    if (!P.actorIsSuper()) {
      body.innerHTML = '<div class="card"><h2 class="h3">Super admin only</h2><p class="mb-0">Only a super admin can add, remove or change administrators. Switch to <strong>Super admin</strong> at the top of the page to try it.</p></div>' +
        '<h2 class="h3 mt-28">Current administrators</h2><ul class="list card">' +
        P.state.users.filter(function (u) { return u.level !== "user"; }).map(function (u) {
          return "<li><span><strong>" + esc(u.name) + '</strong><br><span class="sub">' + esc(u.email) + "</span></span>" + levelBadge(u.level) + "</li>";
        }).join("") + "</ul>";
      return;
    }
    body.innerHTML = '<p class="muted">Promote a user to admin or super admin, or demote them back to a simple user. There must always be at least one super admin.</p>' +
      '<div class="table-wrap"><table class="admin-table"><caption class="sr-only">Administrator levels</caption><thead><tr><th scope="col">User</th><th scope="col">Level</th></tr></thead><tbody>' +
      P.state.users.map(function (u) {
        return '<tr><td><span class="u-name">' + esc(u.name) + '</span><span class="u-email">' + esc(u.email) + "</span></td>" +
          '<td><label class="sr-only" for="lvl-' + esc(u.id) + '">Level for ' + esc(u.name) + "</label>" +
          '<select class="input level-select" id="lvl-' + esc(u.id) + '" data-level="' + esc(u.id) + '">' +
          ["user", "admin", "super"].map(function (l) { return '<option value="' + l + '"' + (u.level === l ? " selected" : "") + ">" + LEVEL_LABEL[l] + "</option>"; }).join("") +
          "</select></td></tr>";
      }).join("") + "</tbody></table></div>";
  }
  $("admins-body").addEventListener("change", function (e) {
    const s = e.target.closest("[data-level]");
    if (!s) return;
    run(function () { P.setLevel(s.dataset.level, s.value); SSC.toast("Level updated"); });
    renderAll();
  });

  // ---------- Log ----------
  function renderLog() {
    const l = P.state.log;
    $("log-list").innerHTML = l.length ? l.map(function (x) {
      return "<li><span><strong>" + esc(x.by) + "</strong> " + esc(x.text) + '</span><span class="log-time">' +
        esc(new Date(x.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })) + "</span></li>";
    }).join("") : '<li class="muted">No changes yet.</li>';
    $("reset-all").disabled = !P.actorIsSuper();
    $("reset-all").title = P.actorIsSuper() ? "" : "Super admin only";
  }
  $("reset-all").addEventListener("click", function () {
    if (!confirm("Reset all users, roles and permissions to the defaults?")) return;
    run(function () { P.reset(); SSC.toast("Everything was reset"); });
  });

  // ---------- Tabs ----------
  const TABS = ["users", "reports", "perms", "admins", "log"];
  function openTab(name, focus) {
    TABS.forEach(function (t) {
      const on = t === name;
      $("tab-" + t).setAttribute("aria-selected", String(on));
      $("tab-" + t).tabIndex = on ? 0 : -1;
      $("panel-" + t).hidden = !on;
    });
    if (focus) $("tab-" + name).focus();
  }
  TABS.forEach(function (t) { $("tab-" + t).addEventListener("click", function () { openTab(t); }); });
  document.querySelector(".admin-tabs").addEventListener("keydown", function (e) {
    if (["ArrowLeft", "ArrowRight"].indexOf(e.key) < 0) return;
    const i = TABS.findIndex(function (t) { return $("tab-" + t).getAttribute("aria-selected") === "true"; });
    openTab(TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length], true);
  });

  function renderAll() { paintActor(); renderUsers(); renderPerms(); renderAdmins(); renderLog(); }
  window.addEventListener("ssc:policy", renderAll);
  renderAll();
})();

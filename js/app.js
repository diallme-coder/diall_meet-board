/* SmartShare Classroom — signed-in app.
 * Each role has its own dashboard and menu. What a user can see or change is decided by the
 * database (Row Level Security + checked functions); this UI only shows what the server allows.
 */
(function () {
  "use strict";
  const A = window.SSCAuth, DB = window.SSCDB, ST = window.SSCStorage;
  const esc = SSC.esc;
  const $ = function (id) { return document.getElementById(id); };
  const view = $("view");

  const ROLE_INFO = {
    super_admin: { label: "Super Admin", sub: "Full platform management" },
    admin: { label: "Admin", sub: "Users and operations" },
    tutor: { label: "Professional (Tutor)", sub: "Lessons, meetings and presentations" },
    parent: { label: "Parent", sub: "Your child's learning" },
    student: { label: "Student", sub: "Tutoring and lessons" },
    professional: { label: "Professional (old role)", sub: "" },
    applicant: { label: "Professional applicant", sub: "Waiting for approval" },
    none: { label: "No active role", sub: "Contact an administrator" }
  };
  const ROLE_ORDER = ["super_admin", "admin", "tutor", "parent", "student"];

  // Menus per role. [section id, label]
  // Every page a role may open (the address bar can only reach these). The sidebar (NAV below) shows the
  // main ones; the rest are opened from inside related pages and from search. The server and the database
  // still check every request: hiding a link is never the protection.
  const MENUS = {
    student: [["home", "Dashboard"], ["lessons", "My Lessons"], ["learn", "Lesson materials"], ["assignments", "Homework & Assignments"], ["homework", "Homework help"], ["quizzes", "Quizzes & Exams"], ["ai", "AI Tutor"], ["memory", "SmartMemory"],
      ["circles", "My Study Circles"], ["live", "Live Classroom"], ["messages", "Messages"], ["grades", "Grades & Results"], ["progress", "Learning Progress"], ["calendar", "Calendar"],
      ["find", "Find a professional"], ["requests", "My tutoring requests"], ["meetings", "Invited meetings"], ["payments", "Payments"], ["family", "My parents"], ["apply", "Become a professional"]],
    // Students under 18: tutoring only inside parent-approved circles and lessons.
    student_minor: [["home", "Dashboard"], ["lessons", "My Lessons"], ["learn", "Lesson materials"], ["assignments", "Homework & Assignments"], ["homework", "Homework help"], ["quizzes", "Quizzes & Exams"], ["ai", "AI Tutor"], ["memory", "SmartMemory"],
      ["circles", "My Study Circles"], ["live", "Live Classroom"], ["messages", "Messages"], ["grades", "Grades & Results"], ["progress", "Learning Progress"], ["calendar", "Calendar"], ["family", "My parents"]],
    student_locked: [["home", "Dashboard"], ["family", "My parents"]],
    // Elementary-school children: fewer, friendlier items.
    student_kid: [["home", "My day"], ["lessons", "My lessons"], ["learn", "Lesson materials"], ["assignments", "My work"], ["homework", "Homework"], ["quizzes", "My quizzes"], ["ai", "Homework helper"],
      ["circles", "My groups"], ["live", "Live class"], ["grades", "My grades"], ["progress", "My progress"], ["family", "My parents"]],
    parent: [["home", "Dashboard"], ["children", "My Children"], ["circles", "Study Circles"], ["tutors", "Tutors"], ["live", "Live Sessions"], ["progress", "Academic Progress"], ["grades", "Homework & Grades"],
      ["learn", "Lesson materials"], ["calendar", "Calendar"], ["messages", "Messages"], ["payments", "Subscription & Billing"], ["controls", "Parental Controls"],
      ["find", "Find a professional"], ["requests", "Tutoring requests"], ["family", "Link a child"], ["meetings", "Invited meetings"]],
    tutor: [["home", "Dashboard"], ["lessons", "My Lessons"], ["studio", "Teaching Studio"], ["assignments", "Assignments"], ["homework", "Students' homework"], ["quizzes", "Quiz Builder"], ["memory", "SmartMemory"], ["bank", "Question bank"],
      ["circles", "My Study Circles"], ["live", "Live Classroom"], ["host", "Meetings & presentations"], ["recordings", "Recordings"], ["students", "Students"], ["calendar", "Calendar"],
      ["gradebook", "Gradebook"], ["progress", "Student Progress"], ["messages", "Messages"],
      ["requests", "Tutoring requests"], ["announcements", "Announcements"], ["payments", "Invoices & payments"], ["meetings", "Invited meetings"], ["profile", "Public profile"]],
    admin: [["home", "Dashboard"], ["curriculum", "Curriculum Library"], ["assign", "Assign to Tutors"], ["approvals", "Tutor Approvals"], ["users", "User Management"], 
      ["distribution", "Distribution Reports"], ["support", "Support Center"], ["reports", "Reports"], ["operations", "Operations"], ["billing", "Billing support"], ["ai", "AI Tutor & costs"],
      ["security", "Security Center"], ["audit", "Audit log"]],
    super_admin: [["home", "Overview"], ["users", "User Management"], ["admins", "Admin Management"], ["roles", "Roles & Permissions"], ["billing", "Billing & pricing"], ["subscriptions", "Billing & Revenue"],
      ["analytics", "Analytics"], ["security", "Security Center"], ["audit", "Audit Logs"], ["settings", "Platform Settings"],
      ["approvals", "Tutor approvals"], ["support", "Support Center"], ["reports", "Reports"], ["operations", "Operations"], ["ai", "AI Tutor & costs"], ["curriculum", "Curriculum Library"],
      ["assign", "Assign to Tutors"], ["distribution", "Distribution Reports"], ],
    applicant: [["home", "Application status"]],
    none: [["home", "Overview"], ["apply", "Become a professional"]]
  };
  // The sidebar: groups of the main pages, per role. [key, label, icon]; items the role can't open are dropped.
  const NAV = {
    student: [["learning", "Learning", [["home", "Dashboard", "home"], ["lessons", "My Lessons", "lessons"], ["assignments", "Homework & Assignments", "assignments"], ["quizzes", "Quizzes & Exams", "quizzes"], ["ai", "AI Tutor", "ai"], ["memory", "SmartMemory", "memory"]]],
      ["collab", "Collaboration", [["circles", "My Study Circles", "circles"], ["live", "Live Classroom", "live"], ["messages", "Messages", "messages"]]],
      ["myprogress", "My progress", [["grades", "Grades & Results", "grades"], ["progress", "Learning Progress", "progress"], ["calendar", "Calendar", "calendar"]]]],
    student_kid: [["learning", "Learning", [["home", "My day", "home"], ["lessons", "My lessons", "lessons"], ["assignments", "My work", "assignments"], ["quizzes", "My quizzes", "quizzes"], ["ai", "Homework helper", "ai"]]],
      ["collab", "Together", [["circles", "My groups", "circles"], ["live", "Live class", "live"]]],
      ["myprogress", "My progress", [["grades", "My grades", "grades"], ["progress", "My progress", "progress"]]]],
    student_locked: [["learning", "Getting started", [["home", "Dashboard", "home"], ["family", "My parents", "family"]]]],
    parent: [["family", "My family", [["home", "Dashboard", "home"], ["children", "My Children", "children"], ["circles", "Study Circles", "circles"], ["tutors", "Tutors", "tutors"]]],
      ["monitoring", "Learning monitoring", [["live", "Live Sessions", "live"], ["progress", "Academic Progress", "progress"], ["grades", "Homework & Grades", "grades"], ["calendar", "Calendar", "calendar"]]],
      ["communication", "Communication", [["messages", "Messages", "messages"], ["@notifications", "Notifications", "notifications"]]],
      ["account", "Account", [["payments", "Subscription & Billing", "payments"], ["controls", "Parental Controls", "controls"]]]],
    tutor: [["teaching", "Teaching", [["home", "Dashboard", "home"], ["lessons", "My Lessons", "lessons"], ["studio", "Teaching Studio", "studio"], ["assignments", "Assignments", "assignments"], ["quizzes", "Quiz Builder", "quizzes"], ["memory", "SmartMemory", "memory"], ["studio/library", "Resource Library", "library"]]],
      ["classroom", "Classroom", [["circles", "My Study Circles", "circles"], ["live", "Live Classroom", "live"], ["students", "Students", "students"], ["calendar", "Calendar", "calendar"]]],
      ["performance", "Performance", [["gradebook", "Gradebook", "gradebook"], ["progress", "Student Progress", "progress"], ["messages", "Messages", "messages"]]]],
    admin: [["management", "Management", [["home", "Dashboard", "home"], ["curriculum", "Curriculum Library", "curriculum"], ["assign", "Assign to Tutors", "assign"], ["approvals", "Tutor Approvals", "approvals"]]],
      ["operations", "Operations", [["users", "User Management", "users"],  ["distribution", "Distribution Reports", "distribution"], ["support", "Support Center", "support"]]]],
    super_admin: [["platform", "Platform", [["home", "Overview", "home"], ["users", "User Management", "users"], ["admins", "Admin Management", "admins"], ["roles", "Roles & Permissions", "roles"]]],
      ["business", "Business", [["billing", "Billing & pricing", "billing"], ["subscriptions", "Billing & Revenue", "subscriptions"], ["analytics", "Analytics", "analytics"]]],
      ["security", "Security", [["security", "Security Center", "security"], ["audit", "Audit Logs", "audit"], ["settings", "Platform Settings", "settings"]]]],
    applicant: [["main", "Application", [["home", "Application status", "home"]]]],
    none: [["main", "Getting started", [["home", "Overview", "home"], ["apply", "Become a professional", "apply"]]]]
  };
  NAV.student_minor = NAV.student;
  // Pages opened from inside another page light up that page's menu item.
  const NAV_PARENT = {
    student: { learn: "lessons", homework: "assignments", takequiz: "quizzes", meetings: "live", find: "home", requests: "home", payments: "home", family: "home", apply: "home" },
    parent: { learn: "grades", find: "tutors", requests: "tutors", family: "children", meetings: "live" },
    tutor: { homework: "assignments", bank: "quizzes", quizedit: "quizzes", quizresults: "quizzes", asgedit: "assignments", host: "live", recordings: "live", meetings: "live",
      requests: "students", announcements: "circles", payments: "home", profile: "home" },
    admin: { reports: "distribution", operations: "home", billing: "support", ai: "home", security: "home", audit: "home" },
    super_admin: { approvals: "users", support: "users", reports: "analytics", operations: "analytics", ai: "analytics", curriculum: "analytics", assign: "analytics", distribution: "analytics", circles: "users" }
  };
  // One-tap shortcuts at the top of the sidebar for each role's most common task.
  const QUICK = {
    student: [["#student/ai", "Ask the AI Tutor", "ai"], ["#student/live", "Join a class", "live"]],
    parent: [["#parent/progress", "Academic progress", "progress"], ["#parent/live", "Watch live", "live"]],
    tutor: [["#tutor/studio/new", "Create lesson", "plus"], ["#tutor/live", "Start a class", "live"]],
    admin: [["#admin/assign", "Assign curriculum", "assign"], ["#admin/approvals", "Review tutors", "approvals"]],
    super_admin: [["#super_admin/billing", "Edit plans", "billing"], ["#super_admin/security", "Security", "security"]]
  };


  const state = { me: null, profile: null, roles: [], role: null, section: "home", pendingApp: null, family: [], childId: SSC.store("child") || null };

  // ---------- Helpers ----------
  const fmt = function (d) { return d ? new Date(d).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "Not scheduled"; };
  const fmtDay = function (d) { return d ? new Date(d).toLocaleDateString([], { dateStyle: "medium" }) : ""; };
  const initials = function (n) { const p = String(n || "?").trim().split(/\s+/); return ((p[0] || "?")[0] + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase(); };
  const pill = function (status) {
    const cls = { open: "warn", pending: "warn", pending_parent: "warn", accepted: "ok", approved: "ok", scheduled: "ok", completed: "", declined: "bad", rejected: "bad", cancelled: "bad", active: "ok", suspended: "bad" }[status] || "";
    return '<span class="pill ' + cls + '">' + esc(String(status).replace(/_/g, " ").replace("pending parent", "waiting for parent")) + "</span>";
  };
  const card = function (title, body, extra) {
    return '<section class="card"><div class="card-head"><h2 class="h3">' + esc(title) + "</h2>" + (extra || "") + "</div>" + body + "</section>";
  };
  const head = function (title, sub, actions) {
    return '<div class="view-head"><div><h1 tabindex="-1">' + esc(title) + "</h1>" + (sub ? "<p>" + esc(sub) + "</p>" : "") + "</div>" + (actions || "") + "</div>";
  };
  const empty = function (t) { return '<p class="empty">' + esc(t) + "</p>"; };
  const joinLink = function (code, label) { return '<a class="btn btn-primary btn-sm" href="meeting.html?room=' + encodeURIComponent(code) + '">' + esc(label || "Join") + "</a>"; };
  const isStaff = function () { return state.roles.indexOf("admin") >= 0 || state.roles.indexOf("super_admin") >= 0; };
  const isSuper = function () { return state.roles.indexOf("super_admin") >= 0; };
  const has = function (r) { return state.roles.indexOf(r) >= 0; };
  const canHost = function () { return has("tutor") || isStaff(); };
  // Under 18 (or no birth date yet) and only a student: parent-controlled.
  function isMinor() {
    if (!has("student") || has("tutor") || isStaff()) return false;
    const bd = state.profile && state.profile.birth_date;
    if (!bd) return true;
    const d = new Date(bd + "T00:00:00"); d.setFullYear(d.getFullYear() + 18);
    return d > new Date();
  }
  const LEVELS = { elementary: { label: "Elementary school", short: "Elementary", icon: "🎒" }, middle: { label: "Middle school", short: "Middle school", icon: "📘" },
    high: { label: "High school", short: "High school", icon: "🎓" }, college: { label: "College or university", short: "College", icon: "🏛️" } };
  function ageOf(bd) { if (!bd) return null; const d = new Date(bd + "T00:00:00"); return isNaN(d) ? null : (Date.now() - d) / (365.25 * 864e5); }
  // The level the student chose, or a guess from their age.
  function levelFor(p) {
    if (p && LEVELS[p.grade_level]) return p.grade_level;
    const a = ageOf(p && p.birth_date);
    return a == null ? "middle" : a < 11 ? "elementary" : a < 14 ? "middle" : a < 18 ? "high" : "college";
  }
  function privacyOf(id) { return (state.privacy || []).find(function (x) { return x.id === id; }) || {}; }
  // Under 13 (or no birth date) and no parent permission yet.
  function needsConsent() { const pv = privacyOf(state.me.id); return isMinor() && !!pv.needs_consent && !pv.consented; }
  // Super Admin can hide menu items per role (students, tutors, parents). Hidden items leave the sidebar only.
  function hiddenNav(role) { const h = (state.settings && state.settings.nav_hidden) || {}; return Array.isArray(h[role]) ? h[role] : []; }
  function menuFor(role) {
    const list = menuForBase(role);
    if (role !== "student" && role !== "tutor" && role !== "parent") return list;
    const hid = hiddenNav(role);
    return hid.length ? list.filter(function (m) { return hid.indexOf(m[0]) < 0; }) : list;
  }
  function menuForBase(role) {
    if (role === "student" && isMinor()) {
      if (!parentsOf().length || needsConsent()) return MENUS.student_locked;
      return MENUS[levelFor(state.profile) === "elementary" ? "student_kid" : "student_minor"];
    }
    // Admins see only the tools in their assigned scopes (when scopes are switched on).
    if (role === "admin" && state.sec && state.sec.scopes_enforced) {
      const need = { users: "users", approvals: "users", support: "support", billing: "support", ai: "reports", reports: "reports", operations: "reports", security: "security", audit: "security",
        curriculum: "curriculum", assign: "curriculum", distribution: "curriculum", circles: "families" };
      return MENUS.admin.filter(function (m) { return !need[m[0]] || (state.sec.admin_scopes || []).indexOf(need[m[0]]) >= 0; });
    }
    return MENUS[role];
  }
  // Which NAV set applies (students have age-based variants).
  function navVariant(role) {
    if (role === "student" && isMinor()) {
      if (!parentsOf().length || needsConsent()) return "student_locked";
      return levelFor(state.profile) === "elementary" ? "student_kid" : "student_minor";
    }
    return role;
  }
  function navFor(role) {
    const allowed = {}; (menuFor(role) || []).forEach(function (m) { allowed[m[0]] = true; });
    return (NAV[navVariant(role)] || []).map(function (g) {
      return { id: g[0], label: g[1], items: g[2].filter(function (it) { return it[0].charAt(0) === "@" || allowed[it[0].split("/")[0]]; }) };
    }).filter(function (g) { return g.items.length; });
  }
  function toast(msg) { SSC.toast(msg); }
  // Privileged actions may ask for a fresh passkey check (error hint "stepup"): confirm, then try once more.
  async function act(fn, okMsg) {
    try { await fn(); if (okMsg) toast(okMsg); return true; }
    catch (err) {
      if (err && err.hint === "stepup" && window.SSCPasskeys) {
        try {
          if (await window.SSCPasskeys.stepUp(err.message)) { await fn(); if (okMsg) toast(okMsg); return true; }
          return false;
        } catch (e2) { toast(e2.message || "Something went wrong."); return false; }
      }
      toast(err.message || "Something went wrong."); return false;
    }
  }
  async function names(ids) {
    ids = Array.from(new Set(ids.filter(Boolean)));
    if (!ids.length) return {};
    const rows = await DB.rpc("get_display_names", { _ids: ids });
    const map = {};
    rows.forEach(function (r) { map[r.id] = r.full_name || "Unnamed user"; });
    return map;
  }
  function safeFileName(n) { return String(n).replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80) || "file"; }
  function uuid() { return crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2); }
  function q(v) { return encodeURIComponent(v); }

  // ---------- Modal ----------
  // Dialogs: focus moves in on open, Escape closes (native <dialog>), the rest of the page is inert while
  // open, and focus returns to the control that opened it (WCAG 2.4.3).
  let modalOpener = null;
  function openModal(html) {
    if (!$("modal").open) modalOpener = document.activeElement;
    $("modal-body").innerHTML = html;
    const title = $("modal-body").querySelector("#modal-title") || $("modal-body").querySelector("h1, h2, h3");
    if (title && !title.id) title.id = "modal-title";
    if (!title) $("modal").setAttribute("aria-label", "Dialog"); else $("modal").removeAttribute("aria-label");
    enhanceForms($("modal-body"));
    if (!$("modal").open) $("modal").showModal();
    const f = $("modal-body").querySelector("input:not([type=hidden]), textarea, select, button");
    if (f) f.focus();
  }
  function closeModal() { if ($("modal").open) $("modal").close(); }
  $("modal").addEventListener("close", function () {
    const o = modalOpener; modalOpener = null;
    if (o && document.contains(o) && typeof o.focus === "function") o.focus();
  });

  // Accessible confirmation before destructive or high-impact actions (replaces window.confirm).
  // Resolves true only when the person presses the confirm button. Escape or "Go back" resolve false.
  function ask(message, opts) {
    opts = opts || {};
    const m = String(message);
    const danger = opts.danger !== undefined ? opts.danger : /^(Delete|Remove|Suspend|Cancel|Withdraw|Sign out|Close this|Release|Give|Leave)/i.test(m);
    const label = opts.confirmLabel || (/^Delete/i.test(m) ? "Delete" : /^Remove/i.test(m) ? "Remove" : /^Suspend/i.test(m) ? "Suspend" : /^Cancel/i.test(m) ? "Yes, cancel it"
      : /^Withdraw/i.test(m) ? "Withdraw" : /^Sign out/i.test(m) ? "Sign out" : /^Give/i.test(m) ? "Give access" : /^Release/i.test(m) ? "Release results" : /^Close this/i.test(m) ? "Close it"
      : /^Unlock/i.test(m) ? "Unlock" : /^Leave/i.test(m) ? "Leave" : "Continue");
    return new Promise(function (resolve) {
      const opener = document.activeElement;
      const d = document.createElement("dialog");
      d.className = "confirm-dialog";
      d.setAttribute("role", "alertdialog");
      d.setAttribute("aria-labelledby", "cf-title");
      d.setAttribute("aria-describedby", "cf-msg");
      d.innerHTML = '<div class="dialog-body"><h2 id="cf-title" class="h3">' + esc(opts.title || (danger ? "Please confirm" : "Are you sure?")) + '</h2><p id="cf-msg">' + esc(m) + "</p>" +
        '<div class="dialog-actions"><button class="btn btn-outline" type="button" data-cf="no">Go back</button><button class="btn ' + (danger ? "btn-danger" : "btn-primary") + '" type="button" data-cf="yes">' + esc(label) + "</button></div></div>";
      document.body.appendChild(d);
      const done = function (v) { if (d.open) d.close(); d.remove(); if (opener && document.contains(opener)) opener.focus(); resolve(v); };
      d.addEventListener("cancel", function (e) { e.preventDefault(); done(false); });
      d.addEventListener("click", function (e) { const b = e.target.closest("[data-cf]"); if (b) done(b.dataset.cf === "yes"); });
      d.addEventListener("keydown", function (e) { // keep Tab inside the two buttons
        if (e.key !== "Tab") return;
        const bs = d.querySelectorAll("button"), first = bs[0], last = bs[bs.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      });
      d.showModal();
      d.querySelector(danger ? '[data-cf="no"]' : '[data-cf="yes"]').focus(); // the safe choice has focus for risky actions
    });
  }

  // Forms: helper text is linked to its field, and problems are shown next to each field (aria-invalid,
  // aria-describedby) and in a summary at the top that screen readers announce (role="alert").
  let fieldSeq = 0;
  function fieldLabel(el) {
    const l = el.labels && el.labels[0];
    return ((l && l.textContent) || el.getAttribute("aria-label") || el.name || "This field").replace(/\s*\(optional\)\s*$/i, "").trim();
  }
  function describe(el, id, on) {
    const ids = (el.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean).filter(function (x) { return x !== id; });
    if (on) ids.push(id);
    if (ids.length) el.setAttribute("aria-describedby", ids.join(" ")); else el.removeAttribute("aria-describedby");
  }
  function enhanceForms(root) {
    root.querySelectorAll("form").forEach(function (form) {
      form.noValidate = true; // our own messages replace the browser's pop-ups
      form.querySelectorAll(".field").forEach(function (fld) {
        const ctl = fld.querySelector("input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea"), hint = fld.querySelector(".hint");
        if (!ctl || !hint) return;
        if (!ctl.id) ctl.id = "fld-" + (++fieldSeq);
        if (!hint.id) hint.id = ctl.id + "-hint";
        describe(ctl, hint.id, true);
      });
    });
  }
  function messageFor(el) {
    const v = el.validity, name = fieldLabel(el);
    if (v.valueMissing) return (el.tagName === "SELECT" || el.type === "radio" || el.type === "checkbox" || el.type === "file" ? "Choose " : "Enter ") + name.charAt(0).toLowerCase() + name.slice(1) + ".";
    if (v.typeMismatch && el.type === "email") return "Enter an email address like name@example.com.";
    if (v.typeMismatch && el.type === "url") return "Enter a web address starting with https://.";
    if (v.tooShort) return name + " must be at least " + el.minLength + " characters.";
    if (v.tooLong) return name + " must be " + el.maxLength + " characters or fewer.";
    if (v.rangeUnderflow) return name + " must be " + el.min + " or more.";
    if (v.rangeOverflow) return name + " must be " + el.max + " or less.";
    if (v.badInput || v.stepMismatch) return "Enter a valid value for " + name.charAt(0).toLowerCase() + name.slice(1) + ".";
    return el.validationMessage || "Check " + name + ".";
  }
  function clearErrors(form) {
    form.querySelectorAll(".field-error").forEach(function (e) { const c = form.querySelector('[aria-describedby~="' + e.id + '"]'); if (c) describe(c, e.id, false); e.remove(); });
    form.querySelectorAll('[aria-invalid="true"]').forEach(function (c) { c.removeAttribute("aria-invalid"); });
    const sum = form.querySelector(".form-errors"); if (sum) sum.remove();
  }
  function showErrors(form, problems, general) {
    clearErrors(form);
    const items = problems.map(function (el) {
      if (!el.id) el.id = "fld-" + (++fieldSeq);
      const msg = messageFor(el), id = el.id + "-err";
      const p = document.createElement("p");
      p.className = "field-error"; p.id = id;
      p.innerHTML = '<span aria-hidden="true">⚠ </span>' + esc(msg); // icon plus words: status isn't shown by colour alone
      const anchor = el.closest(".field") ? (el.closest(".field").querySelector(".hint") || el) : el;
      anchor.insertAdjacentElement("afterend", p);
      el.setAttribute("aria-invalid", "true");
      describe(el, id, true);
      return '<li><a href="#' + esc(el.id) + '">' + esc(msg) + "</a></li>";
    });
    const sum = document.createElement("div");
    sum.className = "form-errors"; sum.setAttribute("role", "alert"); sum.tabIndex = -1;
    sum.innerHTML = "<p><strong>" + (general ? esc(general) : (problems.length === 1 ? "There is 1 problem to fix:" : "There are " + problems.length + " problems to fix:")) + "</strong></p>" + (items.length ? "<ul>" + items.join("") + "</ul>" : "");
    form.insertBefore(sum, form.firstElementChild && form.firstElementChild.matches("h2, h1") ? form.firstElementChild.nextSibling : form.firstChild);
    sum.addEventListener("click", function (e) { const a = e.target.closest("a[href^='#']"); if (!a) return; e.preventDefault(); const t = document.getElementById(a.getAttribute("href").slice(1)); if (t) t.focus(); });
    sum.focus();
  }
  function onFieldInput(e) {
    const el = e.target;
    if (el.getAttribute && el.getAttribute("aria-invalid") === "true" && el.checkValidity()) {
      el.removeAttribute("aria-invalid");
      const err = document.getElementById(el.id + "-err"); if (err) { describe(el, err.id, false); err.remove(); }
    }
  }
  $("modal").addEventListener("click", async function (e) {
    if (e.target.closest("[data-close]")) { closeModal(); return; }
    const b = e.target.closest("[data-cal]");
    if (!b) return;
    const id = b.dataset.id, a = b.dataset.cal;
    const run = async function (fn, msg) { b.disabled = true; if (await act(fn, msg)) { closeModal(); rerender(); } else b.disabled = false; };
    if (a === "approve") run(function () { return DB.rpc("lesson_action", { _lesson: id, _action: "approve" }); }, "Lesson approved");
    else if (a === "cancel") { if (await ask("Cancel this lesson? Everyone involved is told.")) run(function () { return DB.rpc("lesson_action", { _lesson: id, _action: "cancel" }); }, "Lesson cancelled"); }
    else if (a === "accept" || a === "decline") run(function () { return DB.rpc("respond_reschedule", { _lesson: id, _accept: a === "accept" }); }, a === "accept" ? "New time accepted" : "Kept the old time");
    else if (a === "propose") openModal(proposeForm(id));
    else if (a === "complete") { const ev = state.calEvents["lesson:" + id]; openModal(completeForm(id, ev && ev.title)); }
    else if (a === "cancel-session") { if (await ask("Cancel this Study Circle session?")) run(function () { return DB.rpc("cancel_circle_session", { _session: id }); }, "Session cancelled"); }
  });

  // ---------- Boot ----------
  async function boot() {
    if (!A.session) { location.replace("auth.html?next=app.html"); return; }
    try { state.me = await A.getUser(); }
    catch (e) { await A.signOut(); location.replace("auth.html?next=app.html"); return; }
    if (A.needsMfa()) { location.replace("auth.html?next=app.html"); return; }
    await loadIdentity();
    $("app-loading").hidden = true;
    refreshBell();
    window.addEventListener("hashchange", route);
    route();
  }
  async function loadIdentity() {
    const uid = state.me.id;
    const [prof, roles, apps] = await Promise.all([
      DB.select("profiles", "select=*&id=eq." + uid),
      DB.select("user_roles", "select=role&user_id=eq." + uid),
      DB.select("tutor_applications", "select=*&user_id=eq." + uid + "&order=created_at.desc")
    ]);
    state.profile = prof[0] || { full_name: "", status: "active" };
    state.roles = roles.map(function (r) { return r.role; }).sort(function (a, b) { return ROLE_ORDER.indexOf(a) - ROLE_ORDER.indexOf(b); });
    state.apps = apps;
    state.pendingApp = apps.find(function (a) { return a.status === "pending"; }) || null;
    state.family = (has("parent") || has("student")) ? await DB.rpc("my_family", {}).catch(function () { return []; }) : [];
    state.privacy = (has("parent") || has("student")) ? await DB.rpc("family_privacy", {}).catch(function () { return []; }) : [];
    state.sec = await DB.rpc("my_security_state", {}).catch(function () { return {}; }) || {};
    state.navRaw = await DB.rpc("nav_badges", {}).catch(function () { return {}; }) || {};
    await loadSettings();
    const name = state.profile.full_name || state.me.email;
    $("user-chip").innerHTML = '<span class="avatar" aria-hidden="true">' + esc(initials(name)) + '</span><span class="u-text">' + esc(name) + "</span>";

    const available = state.roles.slice();
    if (!available.length) available.push(state.pendingApp ? "applicant" : "none");
    state.available = available;
    const sw = $("role-switch");
    sw.innerHTML = available.map(function (r) { return '<option value="' + r + '">' + esc(ROLE_INFO[r].label) + "</option>"; }).join("");
    sw.hidden = true; // roles are switched from the account menu
  }
  async function loadSettings() {
    try { state.settings = (await DB.select("platform_settings", "select=*"))[0] || {}; } catch (e) { state.settings = state.settings || {}; }
    // Before migration 0025 the columns are missing: both values are undefined and nothing is forced.
    if (window.SSCShell) window.SSCShell.applySite(state.settings.sidebar_style, state.settings.site_theme);
  }
  $("role-switch").addEventListener("change", function (e) { location.hash = "#" + e.target.value + "/home"; });
  $("sign-out").addEventListener("click", async function () {
    await disablePush().catch(function () {}); // this browser stops getting this account's alerts
    await A.signOut(); location.replace("auth.html");
  });
  $("menu-btn").addEventListener("click", function () {
    const open = $("app-side").classList.toggle("open");
    $("menu-btn").setAttribute("aria-expanded", String(open));
  });

  // ---------- Router ----------
  function route() {
    // The address bar is untrusted input: role and section are taken only from our own lists, and the
    // optional item id must look like an id. Nothing from the address reaches the page as raw text.
    const parts = location.hash.replace(/^#/, "").split("/");
    const want = parts[0], wantSection = parts[1] || "home";
    const rawSub = (want === "account" || want === "notifications" ? parts[1] : parts[2]) || "";
    state.sub = /^[A-Za-z0-9_-]{1,64}$/.test(rawSub) ? encodeURIComponent(rawSub) : "";
    let section;
    if (want === "account" || want === "notifications") { state.role = state.role || state.available[0]; section = want === "account" ? "account" : "notifications"; }
    else {
      const role = state.available.find(function (r) { return r === want; }) || state.available[0];
      state.role = role;
      const menu = menuFor(role);
      const hidden = { tutor: ["quizedit", "quizresults", "asgedit"], student: ["takequiz"] }[role] || [];  // opened from inside other pages
      section = ["support"].concat(hidden, menu.map(function (m) { return m[0]; })).find(function (k) { return k === wantSection; }) || "home";
    }
    state.section = section;
    $("role-switch").value = state.role;
    rememberVisit();
    renderNav();
    $("app-side").classList.remove("open");
    $("menu-btn").setAttribute("aria-expanded", "false");
    render();
  }
  // Lucide icons (lucide-static 1.96.0, ISC licence), drawn with the text colour.
  const ICONS = {
    home: "<rect width=\"7\" height=\"9\" x=\"3\" y=\"3\" rx=\"1\"/><rect width=\"7\" height=\"5\" x=\"14\" y=\"3\" rx=\"1\"/><rect width=\"7\" height=\"9\" x=\"14\" y=\"12\" rx=\"1\"/><rect width=\"7\" height=\"5\" x=\"3\" y=\"16\" rx=\"1\"/>",
    lessons: "<path d=\"M12 5v16\"/><path d=\"M20.001 19A2 2 0 0 0 22 17V5a2 2 0 0 0-1.999-2L16 3.002A5 5 0 0 0 12 5a5 5 0 0 0-4-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 1.999 2H8a5 5 0 0 1 4 2 5 5 0 0 1 4-2z\"/>",
    assignments: "<rect width=\"8\" height=\"4\" x=\"8\" y=\"2\" rx=\"1\" ry=\"1\"/><path d=\"M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2\"/><path d=\"M12 11h4\"/><path d=\"M12 16h4\"/><path d=\"M8 11h.01\"/><path d=\"M8 16h.01\"/>",
    quizzes: "<path d=\"M13 5h8\"/><path d=\"M13 12h8\"/><path d=\"M13 19h8\"/><path d=\"m3 17 2 2 4-4\"/><path d=\"m3 7 2 2 4-4\"/>",
    ai: "<path d=\"M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z\"/><path d=\"M20 2v4\"/><path d=\"M22 4h-4\"/><circle cx=\"4\" cy=\"20\" r=\"2\"/>",
    circles: "<path d=\"M18 21a8 8 0 0 0-16 0\"/><circle cx=\"10\" cy=\"8\" r=\"5\"/><path d=\"M22 20c0-3.37-2-6.5-4-8a5 5 0 0 0-.45-8.3\"/>",
    live: "<path d=\"m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5\"/><rect x=\"2\" y=\"6\" width=\"14\" height=\"12\" rx=\"2\"/>",
    messages: "<path d=\"M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z\"/>",
    grades: "<path d=\"m15.477 12.89 1.515 8.526a.5.5 0 0 1-.81.47l-3.58-2.687a1 1 0 0 0-1.197 0l-3.586 2.686a.5.5 0 0 1-.81-.469l1.514-8.526\"/><circle cx=\"12\" cy=\"8\" r=\"6\"/>",
    progress: "<path d=\"M16 7h6v6\"/><path d=\"m22 7-8.5 8.5-5-5L2 17\"/>",
    calendar: "<path d=\"M8 2v3\"/><path d=\"M16 2v3\"/><rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\"/><path d=\"M3 9h18\"/><path d=\"M8 13h.01\"/><path d=\"M12 13h.01\"/><path d=\"M16 13h.01\"/><path d=\"M8 17h.01\"/><path d=\"M12 17h.01\"/><path d=\"M16 17h.01\"/>",
    children: "<path d=\"M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5\"/><path d=\"M15 12h.01\"/><path d=\"M19.38 6.813A9 9 0 0 1 20.8 10.2a2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1\"/><path d=\"M9 12h.01\"/>",
    tutors: "<path d=\"M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z\"/><path d=\"M22 10v6\"/><path d=\"M6 12.5V16a6 3 0 0 0 12 0v-3.5\"/>",
    notifications: "<path d=\"M10.268 21a2 2 0 0 0 3.464 0\"/><path d=\"M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326\"/>",
    payments: "<rect width=\"20\" height=\"14\" x=\"2\" y=\"5\" rx=\"2\"/><line x1=\"2\" x2=\"22\" y1=\"10\" y2=\"10\"/><path d=\"M6 14h2\"/>",
    controls: "<path d=\"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z\"/><path d=\"m9 12 2 2 4-4\"/>",
    studio: "<path d=\"M13 7 8.7 2.7a2.41 2.41 0 0 0-3.4 0L2.7 5.3a2.41 2.41 0 0 0 0 3.4L7 13\"/><path d=\"m8 6 2-2\"/><path d=\"m18 16 2-2\"/><path d=\"m17 11 4.3 4.3c.94.94.94 2.46 0 3.4l-2.6 2.6c-.94.94-2.46.94-3.4 0L11 17\"/><path d=\"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z\"/><path d=\"m15 5 4 4\"/>",
    library: "<path d=\"m16 6 4 14\"/><path d=\"M12 6v14\"/><path d=\"M8 8v12\"/><path d=\"M4 4v16\"/>",
    students: "<path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\"/><path d=\"M16 3.128a4 4 0 0 1 0 7.744\"/><path d=\"M22 21v-2a4 4 0 0 0-3-3.87\"/><circle cx=\"9\" cy=\"7\" r=\"4\"/>",
    gradebook: "<path d=\"M3 9h18\"/><path d=\"M9 3v18\"/><rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\"/>",
    curriculum: "<rect width=\"8\" height=\"18\" x=\"3\" y=\"3\" rx=\"1\"/><path d=\"M7 3v18\"/><path d=\"M20.4 18.9c.2.5-.1 1.1-.6 1.3l-1.9.7c-.5.2-1.1-.1-1.3-.6L11.1 5.1c-.2-.5.1-1.1.6-1.3l1.9-.7c.5-.2 1.1.1 1.3.6Z\"/>",
    assign: "<path d=\"M10.03 15.76a3 3 0 0 0-1.8-1.8l-5.71-2.08a1 1 0 0 1 .1-1.8l17-7a1 1 0 0 1 1.3 1.3l-7 17a1 1 0 0 1-1.86-.04z\"/><path d=\"M20.7 3.3 9.34 14.66\"/>",
    approvals: "<path d=\"M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76\"/><path d=\"m16 9-5.5 5.5L8 12\"/>",
    users: "<path d=\"M10 15H6a4 4 0 0 0-4 4v2\"/><path d=\"m14.305 16.53.923-.382\"/><path d=\"m15.228 13.852-.923-.383\"/><path d=\"m16.852 12.228-.383-.923\"/><path d=\"m16.852 17.772-.383.924\"/><path d=\"m19.148 12.228.383-.923\"/><path d=\"m19.53 18.696-.382-.924\"/><path d=\"m20.772 13.852.924-.383\"/><path d=\"m20.772 16.148.924.383\"/><circle cx=\"18\" cy=\"15\" r=\"3\"/><circle cx=\"9\" cy=\"7\" r=\"4\"/>",
    distribution: "<path d=\"M3 3v16a2 2 0 0 0 2 2h16\"/><path d=\"M18 17V9\"/><path d=\"M13 17V5\"/><path d=\"M8 17v-3\"/>",
    support: "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"m4.93 4.93 4.24 4.24\"/><path d=\"m14.83 9.17 4.24-4.24\"/><path d=\"m14.83 14.83 4.24 4.24\"/><path d=\"m9.17 14.83-4.24 4.24\"/><circle cx=\"12\" cy=\"12\" r=\"4\"/>",
    admins: "<path d=\"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z\"/><path d=\"M6.376 18.91a6 6 0 0 1 11.249.003\"/><circle cx=\"12\" cy=\"11\" r=\"4\"/>",
    roles: "<path d=\"M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z\"/><circle cx=\"16.5\" cy=\"7.5\" r=\".5\" fill=\"currentColor\"/>",
    billing: "<path d=\"M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76\"/><path d=\"M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8\"/><path d=\"M12 18V6\"/>",
    subscriptions: "<path d=\"M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1\"/><path d=\"M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4\"/>",
    analytics: "<path d=\"M3 3v16a2 2 0 0 0 2 2h16\"/><path d=\"m19 9-5 5-4-4-3 3\"/>",
    security: "<path d=\"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z\"/>",
    audit: "<path d=\"M15 12h-5\"/><path d=\"M15 8h-5\"/><path d=\"M19 17V5a2 2 0 0 0-2-2H4\"/><path d=\"M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3\"/>",
    settings: "<path d=\"M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>",
    search: "<path d=\"m21 21-4.34-4.34\"/><circle cx=\"11\" cy=\"11\" r=\"8\"/>",
    chevron: "<path d=\"m6 9 6 6 6-6\"/>",
    collapse: "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/><path d=\"M9 3v18\"/><path d=\"m16 15-3-3 3-3\"/>",
    expand: "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/><path d=\"M9 3v18\"/><path d=\"m14 9 3 3-3 3\"/>",
    recent: "<path d=\"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8\"/><path d=\"M3 3v5h5\"/><path d=\"M12 7v5l4 2\"/>",
    menu: "<path d=\"M4 5h16\"/><path d=\"M4 12h16\"/><path d=\"M4 19h16\"/>",
    close: "<path d=\"M18 6 6 18\"/><path d=\"m6 6 12 12\"/>",
    plus: "<path d=\"M5 12h14\"/><path d=\"M12 5v14\"/>",
    help: "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M9 9.5a3 2.5 0 0 1 6 0c0 2-2 2-3 3.5\"/><path d=\"M12 17h.01\"/>",
    find: "<path d=\"m21 21-4.34-4.34\"/><circle cx=\"11\" cy=\"11\" r=\"8\"/>",
    requests: "<polyline points=\"22 12 16 12 14 15 10 15 8 12 2 12\"/><path d=\"M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11\"/>",
    family: "<path d=\"M8.62 13.8A2.25 2.25 0 1 1 12 10.836a2.25 2.25 0 1 1 3.38 2.966l-2.626 2.856a.998.998 0 0 1-1.507 0z\"/><path d=\"M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z\"/>",
    apply: "<path d=\"M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z\"/><path d=\"M14 2v5a1 1 0 0 0 1 1h5\"/><path d=\"M9 15h6\"/><path d=\"M12 18v-6\"/>",
    meetings: "<path d=\"m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5\"/><rect x=\"2\" y=\"6\" width=\"14\" height=\"12\" rx=\"2\"/>",
    host: "<path d=\"M2 3h20\"/><path d=\"M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3\"/><path d=\"m7 21 5-5 5 5\"/>",
    recordings: "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M6 12c0-1.7.7-3.2 1.8-4.2\"/><circle cx=\"12\" cy=\"12\" r=\"2\"/><path d=\"M18 12c0 1.7-.7 3.2-1.8 4.2\"/>",
    announcements: "<path d=\"M11 6a13 13 0 0 0 8.4-2.8A1 1 0 0 1 21 4v12a1 1 0 0 1-1.6.8A13 13 0 0 0 11 14H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z\"/><path d=\"M6 14a12 12 0 0 0 2.4 7.2 2 2 0 0 0 3.2-2.4A8 8 0 0 1 10 14\"/><path d=\"M8 6v8\"/>",
    bank: "<ellipse cx=\"12\" cy=\"5\" rx=\"9\" ry=\"3\"/><path d=\"M3 5v14a9 3 0 0 0 18 0V5\"/><path d=\"M3 12a9 3 0 0 0 18 0\"/>",
    profile: "<circle cx=\"12\" cy=\"8\" r=\"5\"/><path d=\"M20 21a8 8 0 0 0-16 0\"/>",
    reports: "<path d=\"M5 21v-6\"/><path d=\"M12 21V3\"/><path d=\"M19 21V9\"/>",
    operations: "<path d=\"M10 5H3\"/><path d=\"M12 19H3\"/><path d=\"M14 3v4\"/><path d=\"M16 17v4\"/><path d=\"M21 12h-9\"/><path d=\"M21 19h-5\"/><path d=\"M21 5h-7\"/><path d=\"M8 10v4\"/><path d=\"M8 12H3\"/>",
    learn: "<path d=\"m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2\"/>",
    homework: "<path d=\"M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z\"/><path d=\"M14 2v5a1 1 0 0 0 1 1h5\"/><path d=\"M12 12v6\"/><path d=\"m15 15-3-3-3 3\"/>",
    account: "<circle cx=\"12\" cy=\"8\" r=\"5\"/><path d=\"M20 21a8 8 0 0 0-16 0\"/>",
    devices: "<path d=\"M10 14v4\"/><path d=\"M18 5a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h7\"/><path d=\"M7 18h4\"/><rect x=\"15\" y=\"9\" width=\"7\" height=\"12\" rx=\"2\"/>",
    site: "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20\"/><path d=\"M2 12h20\"/>",
    theme: "<path d=\"M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401\"/>",
    signout: "<path d=\"m16 17 5-5-5-5\"/><path d=\"M21 12H9\"/><path d=\"M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4\"/>",
    zap: "<path d=\"M15.914 4a1.5 1.5 0 0 0-2.474-1.561l-9 9A1.5 1.5 0 0 0 5.5 14h4.002a.5.5 0 0 1 .471.666L8.086 20a1.5 1.5 0 0 0 2.475 1.56l9-9A1.5 1.5 0 0 0 18.5 10h-3.997a.5.5 0 0 1-.472-.667z\"/>",
    star: "<path d=\"M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.12 2.12 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.12 2.12 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.12 2.12 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.12 2.12 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.12 2.12 0 0 0 1.597-1.16z\"/>",
    pin: "<path d=\"M12 17v5\"/><path d=\"M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z\"/>"
  };

  function icon(k) { return '<svg class="ico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[k] || '<circle cx="12" cy="12" r="3"/>') + "</svg>"; }
  // ---------- Sidebar ----------
  const navStore = function (k, v) { try { if (v === undefined) return JSON.parse(localStorage.getItem("ssc.nav." + k) || "null"); localStorage.setItem("ssc.nav." + k, JSON.stringify(v)); } catch (e) { return null; } };
  function activeKey(r) { return (NAV_PARENT[r] && NAV_PARENT[r][state.section]) || state.section; }
  function navHref(r, key) { return key.charAt(0) === "@" ? "#" + key.slice(1) : "#" + r + "/" + key; }
  function isCurrent(r, key) {
    if (key.charAt(0) === "@") return state.section === key.slice(1);
    if (key.indexOf("/") > 0) return state.section === key.split("/")[0] && state.sub === key.split("/")[1];
    if (key === "studio" && state.section === "studio" && state.sub === "library") return false;
    return activeKey(r) === key;
  }
  // Sidebar counts come from nav_badges(); each count only shows on a page the person can open.
  function navBadgesFor(r) {
    const raw = state.navRaw || {}, out = {};
    if (r === "admin" || r === "super_admin") { out.approvals = raw.approvals; out.support = raw.support; }
    if (r === "tutor") { out.lessons = raw.curriculum; }
    if (r === "student") { out.assignments = raw.due; }
    if (r === "parent") { out.circles = raw.circle_approvals; }
    return out;
  }
  function renderNav() {
    const r = state.role;
    $("side-role").innerHTML = '<div class="role-name">' + esc(ROLE_INFO[r].label) + '</div><div class="role-sub">' + esc(ROLE_INFO[r].sub) + "</div>";
    const groups = navFor(r), closed = navStore("closed") || {}, badges = navBadgesFor(r);
    const labels = {}; (menuFor(r) || []).forEach(function (m) { labels[m[0]] = m[1]; });
    const item = function (key, label, ico) {
      const cur = isCurrent(r, key), b = badges[key];
      return '<li><a href="' + navHref(r, key) + '" data-nav-key="' + esc(key) + '"' + (cur ? ' aria-current="page"' : "") + ' data-tip="' + esc(label) + '">' + icon(ico) +
        '<span class="nav-label">' + esc(label) + "</span>" + (b ? '<span class="count" aria-label="' + esc(b + " new") + '">' + esc(b > 99 ? "99+" : b) + "</span>" : "") + "</a></li>";
    };
    let html = "";
    // Quick actions
    const quick = (QUICK[navVariant(r)] || QUICK[r] || []).filter(function (q) { const k = q[0].split("/")[1]; return labels[k]; });
    if (quick.length && navVariant(r) !== "student_locked") {
      html += '<li class="nav-quick"><span class="nav-quick-label" id="nq-l">Quick actions</span><div class="nav-quick-row" role="group" aria-labelledby="nq-l">' +
        quick.map(function (q) { return '<a class="nav-chip" href="' + q[0] + '" data-tip="' + esc(q[1]) + '">' + icon(q[2]) + '<span class="nav-label">' + esc(q[1]) + "</span></a>"; }).join("") + "</div></li>";
    }
    groups.forEach(function (g) {
      const hasCur = g.items.some(function (it) { return isCurrent(r, it[0]); });
      const open = hasCur || !closed[r + ":" + g.id];
      html += '<li class="nav-group' + (open ? " open" : "") + '" data-group="' + esc(g.id) + '"><div class="nav-group-h"><button type="button" class="nav-group-btn" aria-expanded="' + open + '" aria-controls="ng-' + esc(g.id) + '">' +
        '<span class="nav-group-t">' + esc(g.label) + "</span>" + icon("chevron") + '</button></div><ul class="nav-items" id="ng-' + esc(g.id) + '"' + (open ? "" : " hidden") + ">" +
        g.items.map(function (it) { return item(it[0], it[1], it[2]); }).join("") + "</ul></li>";
    });
    // Recently visited (this browser only), excluding pages already on screen in the menu above as current.
    const recent = (navStore("recent:" + state.me.id + ":" + r) || []).filter(function (k) { return labels[k.split("/")[0]] && !isCurrent(r, k); }).slice(0, 3);
    if (recent.length) {
      const open = !closed[r + ":recent"];
      html += '<li class="nav-group nav-recent' + (open ? " open" : "") + '" data-group="recent"><div class="nav-group-h"><button type="button" class="nav-group-btn" aria-expanded="' + open + '" aria-controls="ng-recent">' +
        '<span class="nav-group-t">Recent</span>' + icon("chevron") + '</button></div><ul class="nav-items" id="ng-recent"' + (open ? "" : " hidden") + ">" +
        recent.map(function (k) { return item(k, labels[k.split("/")[0]] || k, "recent"); }).join("") + "</ul></li>";
    }
    html += '<li class="sep" aria-hidden="true"></li>' +
      (isStaff() && (r === "admin" || r === "super_admin") ? "" : item("support", "Help & support", "help"));
    $("side-nav").innerHTML = html;
    // Accessibility contact in the footer: the support email from Platform settings, plus the in-app form.
    const sup = state.settings && state.settings.support_email;
    const supHref = "#" + r + "/support";
    $("a11y-contact").innerHTML = (sup ? 'email <a href="mailto:' + esc(sup) + '?subject=' + encodeURIComponent("Accessibility problem") + '">' + esc(sup) + "</a> or " : "") +
      '<a href="' + supHref + '">use Help &amp; support</a>';
    hooks.afterNav.forEach(function (h) { try { h(state); } catch (e) { console.warn(e); } });
  }
  // Remember the last pages opened from the menu, for "Recent".
  function rememberVisit() {
    if (!state.me || ["home", "support", "account", "notifications"].indexOf(state.section) >= 0) return;
    const key = state.section + (state.section === "studio" && state.sub === "library" ? "/library" : "");
    const id = "recent:" + state.me.id + ":" + state.role;
    const list = (navStore(id) || []).filter(function (k) { return k !== key; });
    list.unshift(key); navStore(id, list.slice(0, 6));
  }
  $("side-nav").addEventListener("click", function (e) {
    const b = e.target.closest(".nav-group-btn");
    if (!b) return;
    const li = b.closest(".nav-group"), open = b.getAttribute("aria-expanded") !== "true";
    b.setAttribute("aria-expanded", String(open)); li.classList.toggle("open", open);
    document.getElementById(b.getAttribute("aria-controls")).hidden = !open;
    const closed = navStore("closed") || {}; closed[state.role + ":" + li.dataset.group] = !open; navStore("closed", closed);
  });
  async function render() {
    if (state.cleanup) { const c = state.cleanup; state.cleanup = null; try { c(); } catch (e) {} }
    view.innerHTML = '<p class="app-loading">Loading…</p>';
    document.title = (state.section === "account" ? "Account" : state.section === "notifications" ? "Notifications" : ROLE_INFO[state.role].label) + " — SmartShare Classroom";
    try {
      if (state.profile.status === "suspended") { view.innerHTML = suspended(); return; }
      let fn = state.section === "account" || state.section === "notifications" ? sections[state.section] : (sections[state.role + "." + state.section] || sections[state.section]);
      // Professionals must use two-factor once the platform requires it; their tools are locked until they verify.
      if (state.role === "tutor" && state.sec && state.sec.tutor_needs_mfa && A.aal() !== "aal2") fn = function () { return head(ROLE_INFO.tutor.label) + mfaGate(true); };
      const ann = state.settings && state.settings.announcement;
      const unverified = state.sec && state.sec.email_required && !state.sec.email_verified;
      const html = fn ? await fn() : empty("Nothing here yet.");
      view.innerHTML = crumbs() + (ann ? '<div class="notice notice-info announce" role="status">📣 <span>' + esc(ann) + "</span></div>" : "") +
        (unverified ? '<div class="notice notice-warn mb-20" role="status">✉️ <span>Confirm your email address to use SmartShare. We sent you a link; check your inbox, then sign in again.</span></div>' : "") + html;
    } catch (err) {
      view.innerHTML = crumbs() + '<div class="card"><h1 class="h3">Couldn\'t load this page</h1><p>' + esc(err.message) + "</p></div>";
    }
    enhanceForms(view);
    hooks.afterRender.forEach(function (h) { try { h(view, state); } catch (e) { console.warn(e); } });
    const h = view.querySelector("h1");
    if (h) h.focus();
    if (state.sub) { const t = document.getElementById("sec-" + state.sub); if (t) t.scrollIntoView({ block: "start" }); }
  }
  // Where you are: dashboard › page. The last step is the current page.
  function sectionLabel() {
    if (state.section === "account") return "Account & security";
    if (state.section === "notifications") return "Notifications";
    if (state.section === "support") return "Help & support";
    const alias = { quizedit: "quizzes", quizresults: "quizzes", takequiz: "quizzes", asgedit: "assignments" }[state.section] || state.section;
    const m = (menuFor(state.role) || []).find(function (x) { return x[0] === alias; });
    const sub = { quizedit: "Edit quiz", quizresults: "Results", takequiz: "Take quiz", asgedit: "Draft" }[state.section];
    return (m ? m[1] : "Overview") + (sub ? " › " + sub : "");
  }
  function crumbs() {
    const parts = sectionLabel().split(" › ");
    const base = state.section === "home" ? [] : [['<a href="#' + state.role + '/home">' + esc(ROLE_INFO[state.role].label) + "</a>"]];
    const items = (state.section === "home" ? [esc(ROLE_INFO[state.role].label)] : []).concat(base.map(function (x) { return x[0]; }), parts.map(esc));
    return '<nav class="crumbs" aria-label="Breadcrumb"><ol>' + items.map(function (x, i) { return "<li" + (i === items.length - 1 ? ' aria-current="page"' : "") + ">" + x + "</li>"; }).join("") +
      '</ol><button class="btn btn-ghost btn-sm help-btn" type="button" data-help aria-haspopup="dialog">? Help on this page</button></nav>';
  }
  function rerender() { render(); }

  function suspended() {
    return head("Account suspended") + '<div class="card gate"><p class="mb-0">Your account is suspended, so you can\'t use SmartShare right now. If you think this is a mistake, contact your school or organization\'s administrator.</p></div>';
  }
  function mfaGate(tutor) {
    const enrolled = !!A.verifiedFactor();
    return '<div class="card gate"><h2 class="h3">Two-factor authentication required</h2>' +
      "<p>" + (tutor ? "Professional tools" : "Administrator tools") + " only work after you verify with two-factor authentication. This protects your students' information if your password is ever stolen.</p>" +
      (enrolled ? '<button class="btn btn-primary" type="button" data-action="mfa-verify">Verify now</button>'
                : '<a class="btn btn-primary" href="#account">Set up two-factor authentication</a>') + "</div>";
  }

  // =====================================================================
  // Sections
  // =====================================================================
  const sections = {};

  // ---------------- STUDENT ----------------
  sections["student.home"] = async function () {
    const uid = state.me.id;
    const [reqs, lessons, hw] = await Promise.all([
      DB.select("tutoring_requests", "select=id,status&student_id=eq." + uid),
      DB.select("lessons", "select=id,title,starts_at,status,tutor_id,meetings(code)&student_id=eq." + uid + "&status=eq.scheduled&order=starts_at.asc"),
      DB.select("homework", "select=id,feedback&student_id=eq." + uid)
    ]);
    const n = await names(lessons.map(function (l) { return l.tutor_id; }));
    const next = lessons[0];
    const notices = await studentNotices();
    const L = LEVELS[levelFor(state.profile)];
    const hi = head("Hi " + (state.profile.full_name.split(" ")[0] || "there") + " 👋", L.icon + " " + L.label + " · here's your learning at a glance.",
        isMinor() ? (parentsOf().length ? '<a class="btn btn-primary" href="#student/circles">My Study Circles</a>' : "") : '<a class="btn btn-primary" href="#student/find">Request tutoring</a>');
    if (isMinor() && (!parentsOf().length || needsConsent())) return hi + notices;
    const lvl = levelFor(state.profile);
    if (lvl === "elementary" && isMinor()) return kidHome(lessons, hw, n, notices);
    return hi + notices + bentoHome(lessons, hw, reqs, n);
  };
  // Learner dashboard as a bento grid. Only real counts and lessons; no invented figures.
  function bentoHome(lessons, hw, reqs, n) {
    const next = lessons[0];
    const waiting = hw.filter(function (h) { return !h.feedback; }).length;
    const total = hw.length;
    const done = total - waiting;
    const pct = total ? Math.round((done / total) * 100) : 0;
    const C = 2 * Math.PI * 42;
    const openReq = reqs.filter(function (r) { return r.status === "open"; }).length;
    const when = function (d) { return d ? fmt(d) : "Time to be confirmed"; };
    const upcoming = lessons.slice(0, 5).map(function (l) {
      return '<li class="bento-row"><span class="bento-dot" aria-hidden="true"></span><div class="bento-row-main"><strong>' + esc(l.title) + '</strong><span>with ' + esc(n[l.tutor_id] || "your tutor") + "</span></div>" +
        '<time class="bento-row-time" datetime="' + esc(l.starts_at || "") + '">' + esc(when(l.starts_at)) + "</time></li>";
    }).join("");
    return '<div class="bento" role="region" aria-label="Your learning overview">' +
      '<section class="bento-card bento-hero span-7" aria-labelledby="bn-next">' +
        '<p class="bento-eyebrow">Next lesson</p>' +
        (next
          ? '<h2 id="bn-next" class="bento-title">' + esc(next.title) + '</h2><p class="bento-sub">with ' + esc(n[next.tutor_id] || "your tutor") + " · " + esc(fmt(next.starts_at)) + "</p>" +
            '<div class="bento-actions">' + (next.meetings ? joinLink(next.meetings.code, "Join lesson") : '<span class="bento-muted">The join link appears here before the lesson.</span>') + "</div>"
          : '<h2 id="bn-next" class="bento-title">No lessons booked</h2><p class="bento-sub">' + (isMinor() ? "Your parent can book tutoring for you." : "Request a professional to get started.") + "</p>" +
            (isMinor() ? "" : '<div class="bento-actions"><a class="btn btn-primary" href="#student/find">Find a professional</a></div>')) +
      "</section>" +
      '<section class="bento-card span-5" aria-labelledby="bn-hw"><h2 id="bn-hw" class="bento-h">Homework feedback</h2>' +
        '<div class="bento-ring-wrap"><svg class="bento-ring" viewBox="0 0 100 100" aria-hidden="true" focusable="false"><circle cx="50" cy="50" r="42" class="bento-ring-track"/>' +
        '<circle cx="50" cy="50" r="42" class="bento-ring-fill" stroke-dasharray="' + (C * pct / 100).toFixed(1) + " " + C.toFixed(1) + '" transform="rotate(-90 50 50)"/></svg>' +
        '<div class="bento-ring-label"><strong>' + esc(total ? pct + "%" : "—") + "</strong><span>" + esc(total ? done + " of " + total + " reviewed" : "No homework yet") + "</span></div></div>" +
        '<p class="bento-muted">' + esc(waiting ? waiting + " waiting for your teacher's feedback." : total ? "Everything is reviewed." : "Homework you submit shows up here.") + "</p>" +
        '<a class="btn btn-outline btn-sm" href="#student/homework">Open homework</a></section>' +
      '<section class="bento-card span-5" aria-labelledby="bn-up"><div class="bento-head"><h2 id="bn-up" class="bento-h">Upcoming lessons</h2><a class="bento-link" href="#student/lessons">All lessons</a></div>' +
        (upcoming ? '<ul class="bento-list">' + upcoming + "</ul>" : '<p class="bento-muted">Nothing scheduled yet.</p>') + "</section>" +
      '<div class="bento-side span-3">' +
        '<section class="bento-card bento-stat" aria-labelledby="bn-req"><h2 id="bn-req" class="bento-eyebrow">Open requests</h2><p class="bento-num">' + esc(openReq) + '</p><a class="bento-link" href="#student/requests">View requests</a></section>' +
        '<section class="bento-card bento-stat" aria-labelledby="bn-lvl"><h2 id="bn-lvl" class="bento-eyebrow">Upcoming</h2><p class="bento-num">' + esc(lessons.length) + '</p><span class="bento-muted">scheduled lessons</span></section>' +
      "</div>" +
      '<section class="bento-card span-4" aria-labelledby="bn-ai"><h2 id="bn-ai" class="bento-h">Stuck on something?</h2><p class="bento-muted">Ask the AI tutor for a hint or an explanation.</p><a class="btn btn-outline btn-sm" href="#student/ai">Ask the AI tutor</a></section>' +
      '<section class="bento-card span-4" aria-labelledby="bn-go"><h2 id="bn-go" class="bento-h">Quick actions</h2><div class="bento-chips">' +
        '<a class="bento-chip" href="#student/find">Find a professional</a><a class="bento-chip" href="#student/progress">My progress</a><a class="bento-chip" href="#student/payments">Payments &amp; plan</a></div></section>' +
    "</div>";
  }
  // Elementary: big friendly tiles, short words.
  function kidHome(lessons, hw, n, notices) {
    const next = lessons[0];
    const waiting = hw.filter(function (h) { return !h.feedback; }).length;
    const tile = function (icon, title, text, action) {
      return '<section class="card kid-tile"><div class="kid-icon" aria-hidden="true">' + icon + '</div><h2 class="h3">' + esc(title) + "</h2><p>" + esc(text) + "</p>" + (action || "") + "</section>";
    };
    return head("Hi " + (state.profile.full_name.split(" ")[0] || "there") + "! 🌟", "Here's your day.") + notices +
      '<div class="kid-grid">' +
      tile("📅", "Next lesson", next ? next.title + " · " + fmt(next.starts_at) : "No lesson yet. Your parent can book one.", next && next.meetings ? joinLink(next.meetings.code, "Join now") : "") +
      tile("📝", "Homework", waiting ? waiting + " waiting for your teacher" : "All caught up!", '<a class="btn btn-outline btn-sm" href="#student/homework">Open homework</a>') +
      tile("🤖", "Homework helper", "Stuck? Ask for a hint.", '<a class="btn btn-outline btn-sm" href="#student/ai">Ask for help</a>') +
      tile("⭐", "My progress", "See how you're doing.", '<a class="btn btn-outline btn-sm" href="#student/progress">See my progress</a>') +
      "</div>";
  }
  function stat(n, label) { return '<div class="card stat"><div class="num">' + esc(n) + '</div><div class="lbl">' + esc(label) + "</div></div>"; }

  async function findView() {
    const tutors = await DB.rpc("list_tutors", {});
    const forChild = state.role === "parent";
    if (forChild && !children().length) return head("Find a professional") + linkFirst();
    return head("Find a professional (tutor)", forChild ? "Approved professionals only. Send a request for your child; a professional accepts it." : "Approved professionals only. Send a request and a professional will accept it.") +
      (tutors.length ? '<div class="grid grid-3">' + tutors.map(function (t) {
        return '<article class="card tutor-card"><div class="tutor-top"><span class="avatar" aria-hidden="true">' + esc(initials(t.full_name)) + "</span><div><h3 class=\"mb-0\">" + esc(t.full_name || "Tutor") + "</h3></div></div>" +
          "<p class=\"mb-0\">" + esc(t.bio || "No bio yet.") + '</p><div class="tags">' + (t.subjects || []).map(function (s) { return '<span class="tag">' + esc(s) + "</span>"; }).join("") + "</div>" +
          '<div class="actions"><button class="btn btn-primary btn-sm" type="button" data-action="request-tutor" data-id="' + esc(t.id) + '" data-name="' + esc(t.full_name) + '">' + (forChild ? "Request for my child" : "Request this professional") + "</button></div></article>";
      }).join("") + "</div>" : card("No professionals yet", empty("No professionals have been approved yet. You can still post an open request.") + '<button class="btn btn-primary btn-sm" type="button" data-action="request-tutor">Post an open request</button>'));
  }
  sections["student.find"] = findView;
  sections["parent.find"] = findView;
  function requestForm(tutorId, tutorName) {
    const kids = state.role === "parent" ? children() : [];
    return '<form data-form="request"><h2 id="modal-title">Request tutoring' + (tutorName ? " with " + esc(tutorName) : "") + "</h2>" +
      '<input type="hidden" name="tutor_id" value="' + esc(tutorId || "") + '">' +
      (kids.length ? '<div class="field"><label for="rq-child">For</label><select class="input" id="rq-child" name="child">' + kids.map(function (k) {
        return '<option value="' + esc(k.id) + '"' + (k.id === currentChild() ? " selected" : "") + ">" + esc(k.full_name || "My child") + "</option>"; }).join("") + "</select></div>" : "") +
      '<div class="field"><label for="rq-subject">Subject</label><input class="input" id="rq-subject" name="subject" maxlength="80" required></div>' +
      '<div class="field"><label for="rq-details">What do you need help with?</label><textarea class="input" id="rq-details" name="details" maxlength="2000" rows="4"></textarea><span class="hint">Don\'t include private information like your address or ID numbers.</span></div>' +
      '<div class="field"><label for="rq-time">Preferred time</label><input class="input" id="rq-time" name="preferred_time" maxlength="120" placeholder="e.g. Weekdays after 4 PM"></div>' +
      '<div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">Send request</button></div></form>';
  }

  sections["student.requests"] = async function () {
    const rows = await DB.select("tutoring_requests", "select=*&student_id=eq." + state.me.id + "&order=created_at.desc");
    const n = await names(rows.map(function (r) { return r.tutor_id; }).concat(rows.map(function (r) { return r.requested_by; })));
    return head("My tutoring requests", "Track what you asked for and who accepted it.", '<button class="btn btn-primary" type="button" data-action="request-tutor">New request</button>') +
      card("Requests", rows.length ? rows.map(function (r) {
        return '<div class="item"><div><div class="t">' + esc(r.subject) + " " + pill(r.status) + '</div><div class="s">' + (r.tutor_id ? "Professional: " + esc(n[r.tutor_id] || "Professional") : "Open to any professional") + " · " + esc(fmtDay(r.created_at)) + (r.preferred_time ? " · " + esc(r.preferred_time) : "") +
          (r.requested_by && r.requested_by !== r.student_id ? " · asked by " + esc(n[r.requested_by] || "your parent") : "") + "</div>" +
          (r.details ? '<div class="d">' + esc(r.details) + "</div>" : "") + "</div>" +
          (r.status === "open" || r.status === "accepted" ? '<div class="actions"><button class="btn btn-outline btn-sm" type="button" data-action="cancel-request" data-id="' + esc(r.id) + '">Cancel</button></div>' : "") + "</div>";
      }).join("") : empty("No requests yet."));
  };

  async function lessonsFor(field) {
    const rows = await DB.select("lessons", "select=*,meetings(code)&" + field + "=eq." + state.me.id + "&order=starts_at.asc.nullslast");
    const n = await names(rows.map(function (l) { return field === "student_id" ? l.tutor_id : l.student_id; }));
    return { rows: rows, n: n };
  }
  sections["student.lessons"] = async function () {
    const d = await lessonsFor("student_id");
    return head("My lessons", "Private lessons only you and your tutor can enter.") +
      card("Lessons", d.rows.length ? d.rows.map(function (l) {
        return '<div class="item"><div><div class="t">' + esc(l.title) + " " + pill(l.status) + '</div><div class="s">with ' + esc(d.n[l.tutor_id] || "your tutor") + " · " + esc(fmt(l.starts_at)) + "</div></div>" +
          (l.meetings && l.status === "scheduled" ? joinLink(l.meetings.code, "Join lesson") : "") + "</div>";
      }).join("") : empty("No lessons yet. When a professional accepts your request they'll schedule one."));
  };

  sections["student.homework"] = async function () {
    const uid = state.me.id;
    const [rows, lessons] = await Promise.all([
      DB.select("homework", "select=*&student_id=eq." + uid + "&order=created_at.desc"),
      DB.select("lessons", "select=id,title,tutor_id&student_id=eq." + uid)
    ]);
    const n = await names(rows.map(function (h) { return h.tutor_id; }).concat(lessons.map(function (l) { return l.tutor_id; })));
    const tutors = Array.from(new Set(lessons.map(function (l) { return l.tutor_id; })));
    return head("Homework", "Files are private: only you and the tutor you send them to can open them.") +
      '<div class="stack">' +
      card("Upload homework",
        '<form data-form="homework" class="form-grid">' +
        '<div class="field"><label for="hw-title">Title</label><input class="input" id="hw-title" name="title" maxlength="120" required></div>' +
        '<div class="field"><label for="hw-tutor">Send to tutor</label><select class="input" id="hw-tutor" name="tutor_id"><option value="">Keep private (no tutor)</option>' +
          tutors.map(function (t) { return '<option value="' + esc(t) + '">' + esc(n[t] || "Tutor") + "</option>"; }).join("") + "</select></div>" +
        '<div class="field full"><label for="hw-note">Note for your tutor</label><textarea class="input" id="hw-note" name="note" maxlength="2000" rows="2"></textarea></div>' +
        '<div class="field full"><label for="hw-file">File</label><input class="input" id="hw-file" name="file" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.docx" required><span class="hint">PDF, image, text or Word file up to 10 MB.</span></div>' +
        '<div class="full"><button class="btn btn-primary" type="submit">Upload</button></div></form>') +
      card("My submissions", rows.length ? rows.map(function (h) {
        return '<div class="item"><div><div class="t">' + esc(h.title) + '</div><div class="s">' + esc(h.file_name) + " · " + esc(fmtDay(h.created_at)) + " · " + (h.tutor_id ? "sent to " + esc(n[h.tutor_id] || "tutor") : "private") + "</div>" +
          (h.feedback ? '<div class="d"><strong>Feedback:</strong> ' + esc(h.feedback) + "</div>" : "") + "</div>" +
          '<div class="actions"><button class="btn btn-outline btn-sm" type="button" data-action="open-file" data-bucket="homework" data-path="' + esc(h.file_path) + '">Open</button>' +
          '<button class="btn btn-outline btn-sm" type="button" data-action="delete-homework" data-id="' + esc(h.id) + '" data-path="' + esc(h.file_path) + '">Delete</button></div></div>';
      }).join("") : empty("Nothing uploaded yet.")) + "</div>";
  };

  async function invitedMeetings() {
    const parts = await DB.select("meeting_participants", "select=meeting_id,meetings(id,code,title,kind,scheduled_at,host_id)&user_id=eq." + state.me.id);
    const ms = parts.map(function (p) { return p.meetings; }).filter(Boolean);
    const n = await names(ms.map(function (m) { return m.host_id; }));
    return { ms: ms, n: n };
  }
  sections["meetings"] = async function () {
    const d = await invitedMeetings();
    return head("My meetings", "Meetings and presentations you were invited to.") +
      '<div class="stack">' +
      card("Join with a code", '<form data-form="join-code" class="row"><label class="sr-only" for="jc">Meeting code</label><input class="input code" id="jc" name="code" placeholder="abc-defg-hij" autocomplete="off" spellcheck="false"><button class="btn btn-primary" type="submit">Join</button></form>') +
      card("Invited", d.ms.length ? d.ms.map(function (m) {
        return '<div class="item"><div><div class="t">' + esc(m.title) + ' <span class="pill">' + esc(m.kind) + '</span></div><div class="s">Host: ' + esc(d.n[m.host_id] || "Host") + " · " + esc(fmt(m.scheduled_at)) + "</div></div>" + joinLink(m.code) + "</div>";
      }).join("") : empty("No invitations yet.")) + "</div>";
  };

  sections["student.apply"] = async function () { return applyView(); };
  sections["none.apply"] = async function () { return applyView(); };
  function applyView() {
    const apps = state.apps || [];
    const latest = apps[0];
    return head("Become a Professional (Tutor)", "Professionals teach lessons and host meetings and presentations. An admin reviews every application first.") +
      '<div class="stack">' +
      (latest ? card("Your application", '<div class="item"><div><div class="t">Submitted ' + esc(fmtDay(latest.created_at)) + " " + pill(latest.status) + '</div><div class="s">Subjects: ' + esc((latest.subjects || []).join(", ") || "—") + "</div>" +
        (latest.review_note ? '<div class="d">Reviewer note: ' + esc(latest.review_note) + "</div>" : "") + "</div></div>") : "") +
      (!state.pendingApp && !has("tutor") ? card("Apply", '<form data-form="apply">' +
        '<div class="field"><label for="ap-subjects">Subjects you teach</label><input class="input" id="ap-subjects" name="subjects" maxlength="300" placeholder="Math, Physics" required></div>' +
        '<div class="field"><label for="ap-qual">Qualifications and experience</label><textarea class="input" id="ap-qual" name="qualifications" maxlength="2000" rows="4" required></textarea></div>' +
        '<button class="btn btn-primary" type="submit">Submit application</button></form>') : "") + "</div>";
  }
  sections["applicant.home"] = async function () { return applyView(); };
  sections["none.home"] = async function () {
    return head("No active role") + '<div class="card"><p>Your account doesn\'t have an active role right now. You can add one yourself:</p><div class="row">' +
      '<button class="btn btn-primary" type="button" data-action="add-role" data-role="student">I\'m a student</button>' +
      '<button class="btn btn-outline" type="button" data-action="add-role" data-role="parent">I\'m a parent</button>' +
      '<a class="btn btn-outline" href="#none/apply">I want to teach</a>' +
      "</div><p class=\"hint mt-20\">Professionals (tutors) are approved by an admin before they can teach.</p></div>";
  };

  // ---------------- TUTOR ----------------
  sections["tutor.home"] = async function () {
    const uid = state.me.id;
    const [open, mine, lessons, hw, meetings] = await Promise.all([
      DB.select("tutoring_requests", "select=id&status=eq.open&tutor_id=is.null"),
      DB.select("tutoring_requests", "select=id,status&tutor_id=eq." + uid),
      DB.select("lessons", "select=id,title,starts_at,student_id,meetings(code)&tutor_id=eq." + uid + "&status=eq.scheduled&order=starts_at.asc"),
      DB.select("homework", "select=id,feedback&tutor_id=eq." + uid),
      DB.select("meetings", "select=id,code,title,kind,scheduled_at&host_id=eq." + uid + "&kind=neq.lesson&order=scheduled_at.asc.nullslast")
    ]);
    const n = await names(lessons.map(function (l) { return l.student_id; }));
    const upcoming = meetings.filter(function (m) { return !m.scheduled_at || new Date(m.scheduled_at) > Date.now() - 3600e3; });
    return head("Professional dashboard", "Requests, lessons, homework and your meetings in one place.", '<a class="btn btn-primary" href="#tutor/host">New meeting</a>') +
      '<div class="grid grid-4 mb-20">' + stat(open.length, "Open requests") + stat(mine.filter(function (r) { return r.status === "open"; }).length, "Sent to you") +
      stat(lessons.length, "Upcoming lessons") + stat(hw.filter(function (h) { return !h.feedback; }).length, "Homework to review") + "</div>" +
      card("Upcoming lessons", lessons.length ? lessons.slice(0, 5).map(function (l) {
        return '<div class="item"><div><div class="t">' + esc(l.title) + '</div><div class="s">' + esc(n[l.student_id] || "Student") + " · " + esc(fmt(l.starts_at)) + "</div></div>" + (l.meetings ? joinLink(l.meetings.code, "Start lesson") : "") + "</div>";
      }).join("") : empty("No lessons scheduled.")) +
      '<div class="mt-20"></div>' +
      card("Meetings & presentations", upcoming.length ? upcoming.slice(0, 5).map(function (m) {
        return '<div class="item"><div><div class="t">' + esc(m.title) + ' <span class="pill">' + esc(m.kind) + '</span></div><div class="s">' + esc(fmt(m.scheduled_at)) + "</div></div>" + joinLink(m.code, "Start") + "</div>";
      }).join("") : empty("Nothing scheduled. Create a meeting or presentation and invite people."));
  };

  sections["tutor.requests"] = async function () {
    const uid = state.me.id;
    const [open, mine] = await Promise.all([
      DB.select("tutoring_requests", "select=*&status=eq.open&tutor_id=is.null&order=created_at.asc"),
      DB.select("tutoring_requests", "select=*&tutor_id=eq." + uid + "&order=created_at.desc")
    ]);
    const n = await names(open.concat(mine).map(function (r) { return r.student_id; }));
    const reqItem = function (r, actions) {
      return '<div class="item"><div><div class="t">' + esc(r.subject) + " " + pill(r.status) + '</div><div class="s">' + esc(n[r.student_id] || "Student") + " · " + esc(fmtDay(r.created_at)) + (r.preferred_time ? " · " + esc(r.preferred_time) : "") + (r.requested_by && r.requested_by !== r.student_id ? " · asked by a parent" : "") + "</div>" +
        (r.details ? '<div class="d">' + esc(r.details) + "</div>" : "") + '</div><div class="actions">' + actions + "</div></div>";
    };
    return head("Tutoring requests", "Accept a request, then schedule a private lesson.") + '<div class="stack">' +
      card("Sent to you", mine.length ? mine.map(function (r) {
        let a = "";
        if (r.status === "open") a = '<button class="btn btn-primary btn-sm" type="button" data-action="respond" data-accept="1" data-id="' + esc(r.id) + '">Accept</button><button class="btn btn-outline btn-sm" type="button" data-action="respond" data-accept="0" data-id="' + esc(r.id) + '">Decline</button>';
        if (r.status === "accepted") a = '<button class="btn btn-primary btn-sm" type="button" data-action="schedule" data-id="' + esc(r.id) + '" data-subject="' + esc(r.subject) + '">Schedule lesson</button>';
        return reqItem(r, a);
      }).join("") : empty("No requests sent to you yet.")) +
      card("Open requests from students", open.length ? open.map(function (r) {
        return reqItem(r, '<button class="btn btn-primary btn-sm" type="button" data-action="respond" data-accept="1" data-id="' + esc(r.id) + '">Accept</button>');
      }).join("") : empty("No open requests right now.")) + "</div>";
  };

  sections["tutor.lessons"] = async function () {
    const d = await lessonsFor("tutor_id");
    return head("My lessons", "Each lesson has a private meeting only you and the student can enter.") +
      card("Lessons", d.rows.length ? d.rows.map(function (l) {
        return '<div class="item"><div><div class="t">' + esc(l.title) + " " + pill(l.status) + '</div><div class="s">' + esc(d.n[l.student_id] || "Student") + " · " + esc(fmt(l.starts_at)) + "</div>" + (l.notes ? '<div class="d">' + esc(l.notes) + "</div>" : "") + "</div>" +
          '<div class="actions">' + (l.meetings && l.status === "scheduled" ? joinLink(l.meetings.code, "Start") : "") +
          '<button class="btn btn-outline btn-sm" type="button" data-action="lesson-notes" data-id="' + esc(l.id) + '" data-notes="' + esc(l.notes) + '">Notes</button>' +
          (l.status === "scheduled" ? '<button class="btn btn-outline btn-sm" type="button" data-action="lesson-report" data-id="' + esc(l.id) + '" data-title="' + esc(l.title) + '">Complete & report</button>' : "") +
          (l.status === "scheduled" || l.status === "pending_parent" ? '<button class="btn btn-outline btn-sm" type="button" data-action="lesson-propose" data-id="' + esc(l.id) + '">New time</button><button class="btn btn-outline btn-sm" type="button" data-action="lesson-status" data-status="cancelled" data-id="' + esc(l.id) + '">Cancel</button>' : "") +
          "</div></div>";
      }).join("") : empty("No lessons yet. Accept a request and schedule one."));
  };

  sections["tutor.homework"] = async function () {
    const rows = await DB.select("homework", "select=*&tutor_id=eq." + state.me.id + "&order=created_at.desc");
    const n = await names(rows.map(function (h) { return h.student_id; }));
    return head("Students' homework", "Only homework your students sent to you appears here.") +
      card("Submissions", rows.length ? rows.map(function (h) {
        return '<div class="item"><div><div class="t">' + esc(h.title) + (h.feedback ? ' <span class="pill ok">reviewed</span>' : ' <span class="pill warn">needs feedback</span>') + '</div><div class="s">' + esc(n[h.student_id] || "Student") + " · " + esc(h.file_name) + " · " + esc(fmtDay(h.created_at)) + "</div>" +
          (h.note ? '<div class="d">' + esc(h.note) + "</div>" : "") + (h.feedback ? '<div class="d"><strong>Your feedback:</strong> ' + esc(h.feedback) + "</div>" : "") + "</div>" +
          '<div class="actions"><button class="btn btn-outline btn-sm" type="button" data-action="open-file" data-bucket="homework" data-path="' + esc(h.file_path) + '">Open file</button>' +
          '<button class="btn btn-primary btn-sm" type="button" data-action="feedback" data-id="' + esc(h.id) + '" data-feedback="' + esc(h.feedback) + '">' + (h.feedback ? "Edit feedback" : "Give feedback") + "</button></div></div>";
      }).join("") : empty("No homework yet."));
  };

  sections["tutor.profile"] = async function () {
    const p = state.profile;
    return head("Public profile", "This is what students and parents see in the directory of professionals.") +
      card("Public profile", '<form data-form="profile">' +
        '<div class="field"><label for="tp-name">Name</label><input class="input" id="tp-name" name="full_name" maxlength="80" value="' + esc(p.full_name) + '" required></div>' +
        '<div class="field"><label for="tp-subjects">Subjects</label><input class="input" id="tp-subjects" name="subjects" maxlength="300" value="' + esc((p.subjects || []).join(", ")) + '"></div>' +
        '<div class="field"><label for="tp-bio">About you</label><textarea class="input" id="tp-bio" name="bio" maxlength="1000" rows="4">' + esc(p.bio) + "</textarea></div>" +
        '<button class="btn btn-primary" type="submit">Save profile</button></form>');
  };

  // ---------------- HOSTING (tutor, professional, staff) ----------------
  async function hostView() {
    const mine = await DB.select("meetings", "select=*,meeting_participants(count)&host_id=eq." + state.me.id + "&order=created_at.desc");
    const kinds = has("tutor") ? '<option value="meeting">Meeting</option><option value="presentation">Presentation</option><option value="lesson">Lesson</option>' : '<option value="meeting">Meeting</option><option value="presentation">Presentation</option>';
    return head("Meetings & presentations", "Private by default: only people you invite can enter.") + '<div class="stack">' +
      card("Create a meeting", '<form data-form="meeting" class="form-grid">' +
        '<div class="field"><label for="mt-title">Title</label><input class="input" id="mt-title" name="title" maxlength="120" required></div>' +
        '<div class="field"><label for="mt-kind">Type</label><select class="input" id="mt-kind" name="kind">' + kinds + "</select></div>" +
        '<div class="field"><label for="mt-access">Who can join</label><select class="input" id="mt-access" name="access"><option value="invited">Only people I invite (private)</option><option value="signed_in">Anyone signed in who has the code</option></select></div>' +
        '<div class="field"><label for="mt-when">When (optional)</label><input class="input" id="mt-when" name="scheduled_at" type="datetime-local"></div>' +
        '<div class="full"><button class="btn btn-primary" type="submit">Create meeting</button></div></form>') +
      card("Your meetings", mine.length ? mine.map(function (m) {
        const count = (m.meeting_participants && m.meeting_participants[0] && m.meeting_participants[0].count) || 0;
        return '<div class="item"><div><div class="t">' + esc(m.title) + ' <span class="pill">' + esc(m.kind) + "</span> " + (m.access === "invited" ? '<span class="pill ok">private</span>' : '<span class="pill warn">signed-in users</span>') + "</div>" +
          '<div class="s"><span class="code-pill">' + esc(m.code) + "</span> · " + esc(fmt(m.scheduled_at)) + " · " + count + " invited</div></div>" +
          '<div class="actions">' + joinLink(m.code, "Start") +
          '<button class="btn btn-outline btn-sm" type="button" data-action="invite" data-id="' + esc(m.id) + '" data-title="' + esc(m.title) + '">Invite</button>' +
          '<button class="btn btn-outline btn-sm" type="button" data-action="copy-link" data-code="' + esc(m.code) + '">Copy link</button>' +
          '<button class="btn btn-outline btn-sm" type="button" data-action="delete-meeting" data-id="' + esc(m.id) + '">Delete</button></div></div>';
      }).join("") : empty("No meetings yet.")) + "</div>";
  }
  sections["tutor.host"] = hostView;

  async function recordingsView() {
    const [rows, hosted] = await Promise.all([
      DB.select("recordings", "select=*,meetings(title,host_id)&order=created_at.desc"),
      DB.select("meetings", "select=id,title&host_id=eq." + state.me.id + "&order=created_at.desc")
    ]);
    return head("Recordings", "Only the meeting's host and invited participants can watch a recording. Administrators can't.") + '<div class="stack">' +
      (hosted.length ? card("Upload a recording", '<form data-form="recording" class="form-grid">' +
        '<div class="field"><label for="rc-meeting">Meeting</label><select class="input" id="rc-meeting" name="meeting_id">' + hosted.map(function (m) { return '<option value="' + esc(m.id) + '">' + esc(m.title) + "</option>"; }).join("") + "</select></div>" +
        '<div class="field"><label for="rc-title">Title</label><input class="input" id="rc-title" name="title" maxlength="120" required></div>' +
        '<div class="field full"><label for="rc-file">Video or audio file</label><input class="input" id="rc-file" name="file" type="file" accept="video/webm,video/mp4,audio/webm,audio/mpeg" required><span class="hint">WebM, MP4 or MP3 up to 50 MB.</span></div>' +
        '<div class="full"><button class="btn btn-primary" type="submit">Upload</button></div></form>') : "") +
      card("Recordings you can watch", rows.length ? rows.map(function (r) {
        const mine = r.meetings && r.meetings.host_id === state.me.id;
        return '<div class="item"><div><div class="t">' + esc(r.title) + '</div><div class="s">' + esc(r.meetings ? r.meetings.title : "") + " · " + esc(fmtDay(r.created_at)) + "</div></div>" +
          '<div class="actions"><button class="btn btn-outline btn-sm" type="button" data-action="open-file" data-bucket="recordings" data-path="' + esc(r.file_path) + '">Watch</button>' +
          (mine ? '<button class="btn btn-outline btn-sm" type="button" data-action="delete-recording" data-id="' + esc(r.id) + '" data-path="' + esc(r.file_path) + '">Delete</button>' : "") + "</div></div>";
      }).join("") : empty("No recordings yet.")) + "</div>";
  }
  sections["tutor.recordings"] = recordingsView;

  // ---------------- FAMILY & STUDY CIRCLES ----------------
  // Parents ask to link a child by email; the child confirms. Students under 18 use tutoring only
  // inside Study Circles their parent approved. The database enforces all of this.
  function children() { return (state.family || []).filter(function (f) { return f.relation === "child"; }); }
  function parentsOf() { return (state.family || []).filter(function (f) { return f.relation === "parent"; }); }
  function currentChild() {
    const kids = children();
    if (!kids.some(function (k) { return k.id === state.childId; })) state.childId = kids.length ? kids[0].id : null;
    return state.childId;
  }
  function firstName(n) { return String(n || "").trim().split(/\s+/)[0] || "your child"; }
  function linkFirst() {
    return card("Link your child first", "<p>To protect students' privacy, you only see a child's activity after they confirm the link. Enter the email your child uses for SmartShare. They'll see your request when they sign in.</p>" + linkForm());
  }
  function linkForm() {
    return '<form data-form="link-request" class="row"><label class="sr-only" for="lk-email">Your child\'s email</label>' +
      '<input class="input" id="lk-email" name="email" type="email" placeholder="child@example.com" autocomplete="off" required>' +
      '<button class="btn btn-primary" type="submit">Send link request</button></form>';
  }
  function childPicker(section) {
    const kids = children();
    if (kids.length < 2) return "";
    return '<div class="row mb-20"><label for="child-pick"><strong>Child</strong></label><select class="input child-pick" id="child-pick" data-child-pick>' + kids.map(function (k) {
      return '<option value="' + esc(k.id) + '"' + (k.id === currentChild() ? " selected" : "") + ">" + esc(k.full_name || "My child") + "</option>";
    }).join("") + "</select></div>";
  }
  const STATUS_LABEL = { active: "active", pending_parent: "waiting for parent", pending_student: "waiting for student", declined: "declined", removed: "removed" };
  const cpill = function (st) {
    const cls = { active: "ok", pending_parent: "warn", pending_student: "warn" }[st] || "";
    return '<span class="pill ' + cls + '">' + esc(STATUS_LABEL[st] || st) + "</span>";
  };
  async function circles() { return DB.rpc("my_circles", {}); }
  function circleHead(c) {
    return '<div class="t">' + esc(c.name) + ' <span class="pill">' + esc(c.subject) + "</span></div>" +
      '<div class="s">Professional: ' + esc(c.tutor || "—") + (c.description ? " · " + esc(c.description) : "") + "</div>";
  }

  // ----- Student -----
  async function studentNotices() {
    let out = "";
    if (!state.profile.birth_date) {
      out += card("Add your date of birth", "<p>We use it to keep younger students safe. You can set it once; after that only an admin can change it.</p>" +
        '<form data-form="birth-date" class="row"><label class="sr-only" for="bd">Date of birth</label><input class="input" id="bd" name="birth_date" type="date" required><button class="btn btn-primary" type="submit">Save</button></form>');
    }
    const reqs = await DB.rpc("my_link_requests", {}).catch(function () { return []; });
    const incoming = reqs.filter(function (r) { return r.direction === "incoming"; });
    if (incoming.length) {
      out += card("Parent link requests", incoming.map(function (r) {
        return '<div class="item"><div><div class="t">' + esc(r.other_name || "A parent") + '</div><div class="s">' + esc(r.other_email) + " wants to follow your lessons, requests and homework status.</div></div>" +
          '<div class="actions"><button class="btn btn-primary btn-sm" type="button" data-action="link-respond" data-accept="1" data-id="' + esc(r.id) + '">Confirm</button>' +
          '<button class="btn btn-outline btn-sm" type="button" data-action="link-respond" data-accept="0" data-id="' + esc(r.id) + '">Decline</button></div></div>';
      }).join("") + '<p class="hint mb-0">Only confirm requests from your own parent or guardian.</p>');
    }
    if (isMinor() && parentsOf().length && needsConsent()) {
      out += '<div class="card gate"><h2 class="h3">Waiting for your parent\'s permission</h2><p class="mb-0">Students under 13 can start lessons, Study Circles and the homework helper after a parent gives permission. Your parent sees a request in their SmartShare account. Ask them to open <strong>My children</strong> and give permission.</p></div>';
    }
    if (isMinor() && !parentsOf().length) {
      out += '<div class="card gate"><h2 class="h3">Ask a parent to link your account</h2><p class="mb-0">Students under 18 can use tutoring, Study Circles and lessons after a parent or guardian links their account. Ask them to create a Parent account on SmartShare and send a link request to <strong>' + esc(state.me.email) + "</strong>. It will appear here for you to confirm.</p></div>";
    }
    return out ? '<div class="stack mb-20">' + out + "</div>" : "";
  }

  sections["student.circles"] = async function () {
    const list = await circles();
    const active = list.filter(function (c) { return c.members.some(function (m) { return m.student_id === state.me.id && m.status === "active"; }); });
    const pending = list.filter(function (c) { return c.members.some(function (m) { return m.student_id === state.me.id && m.status !== "active"; }); });
    const myStatus = function (c) { return (c.members.find(function (m) { return m.student_id === state.me.id; }) || {}).status; };
    return head("My Study Circles", isMinor() ? "Your parent approves which circles you join." : "Small groups led by an approved professional.") + '<div class="stack">' +
      card("Your circles", active.length ? active.map(function (c) {
        return '<div class="item"><div>' + circleHead(c) + "</div>" + (c.code ? joinLink(c.code, "Join session") : "") + "</div>";
      }).join("") : empty(isMinor() ? "No circles yet. When a professional invites you and your parent approves, the circle appears here." : "No circles yet.")) +
      (pending.length ? card("Invitations", pending.map(function (c) {
        const st = myStatus(c);
        return '<div class="item"><div>' + circleHead(c) + "</div>" + (st === "pending_student" && !isMinor()
          ? '<div class="actions"><button class="btn btn-primary btn-sm" type="button" data-action="circle-respond" data-circle="' + esc(c.id) + '" data-student="' + esc(state.me.id) + '" data-accept="1">Accept</button><button class="btn btn-outline btn-sm" type="button" data-action="circle-respond" data-circle="' + esc(c.id) + '" data-student="' + esc(state.me.id) + '" data-accept="0">Decline</button></div>'
          : cpill(st)) + "</div>";
      }).join("")) : "") + "</div>";
  };

  sections["student.family"] = async function () {
    const ps = parentsOf();
    return head("My parents", "Linked parents see your lessons, tutoring requests, Study Circles and homework status. They can't open your homework files or recordings.") +
      (await studentNotices()) +
      card("Linked parents", ps.length ? ps.map(function (p) {
        return '<div class="item"><div><div class="t">' + esc(p.full_name || "Parent") + '</div><div class="s">Linked ' + esc(fmtDay(p.linked_at)) + "</div></div>" +
          (isMinor() ? "" : '<div class="actions"><button class="btn btn-outline btn-sm" type="button" data-action="unlink" data-id="' + esc(p.id) + '" data-name="' + esc(p.full_name || "this parent") + '">Remove</button></div>') + "</div>";
      }).join("") : empty("No parents linked.")) +
      (isMinor() && ps.length ? '<p class="hint mt-8">Need to change this? Your parent can remove the link, or contact an admin.</p>' : "");
  };

  // ----- Parent -----
  sections["parent.home"] = async function () {
    const kids = children();
    const hi = head("Hi " + (state.profile.full_name.split(" ")[0] || "there") + " 👋", "Follow your children's tutoring, Study Circles and homework.",
      kids.length ? '<a class="btn btn-primary" href="#parent/find">Book tutoring</a>' : "");
    if (!kids.length) return hi + linkFirst() + (await outgoingRequests());
    const [all, list, live] = await Promise.all([
      Promise.all(kids.map(function (k) { return DB.rpc("child_overview", { _child: k.id }).catch(function () { return null; }); })),
      circles(),
      DB.rpc("child_live_status", {}).catch(function () { return []; })
    ]);
    const approvals = pendingApprovals(list);
    const liveOf = {}; (live || []).forEach(function (x) { liveOf[x.id] = x; });
    const inSession = (live || []).filter(function (x) { return x.status === "in_session" && x.code; });
    return hi + (inSession.length ? '<div class="live-now mb-20" role="status">' + inSession.map(function (x) {
        return '<div class="live-now-item"><span class="live-dot" aria-hidden="true"></span><span><strong>' + esc(firstName(x.name)) + "</strong> is in “" + esc(x.title) + "” now</span>" + watchLink(x.code) + "</div>";
      }).join("") + "</div>" : "") + consentNotice() + (approvals.length ? '<div class="notice notice-info mb-20">🔔 <span>' + approvals.length + " Study Circle invitation" + (approvals.length > 1 ? "s need" : " needs") + ' your approval. <a href="#parent/circles">Review now</a></span></div>' : "") +
      '<div class="grid grid-2">' + all.map(function (o, i) {
      const k = kids[i];
      if (!o) return card(k.full_name || "Child", empty("Couldn't load this child's activity. Their account may be suspended."));
      const upcoming = o.lessons.filter(function (l) { return l.status === "scheduled"; }).sort(function (a, b) { return new Date(a.starts_at || 8.64e15) - new Date(b.starts_at || 8.64e15); });
      const next = upcoming[0];
      const inCircles = list.filter(function (c) { return c.members.some(function (m) { return m.student_id === k.id && m.status === "active"; }); }).length;
      return '<section class="card child-card"><div class="card-head"><div class="tutor-top"><span class="avatar" aria-hidden="true">' + esc(initials(k.full_name)) + '</span><div><h2 class="h3 mb-0">' + esc(k.full_name || "My child") + "</h2>" +
        liveChip(liveOf[k.id]) +
        '<div class="hint">' + esc(LEVELS[privacyOf(k.id).grade_level] ? LEVELS[privacyOf(k.id).grade_level].short + " · " : "") + (o.child.minor ? "Under 18 · parent-controlled" : "18 or older") + (o.child.school ? " · " + esc(o.child.school) : "") + "</div>" +
        (privacyOf(k.id).needs_consent && !privacyOf(k.id).consented ? '<span class="pill warn">Needs your permission</span>' : "") + "</div></div>" +
        '<a class="btn btn-outline btn-sm" href="#parent/children" data-action="pick-child" data-id="' + esc(k.id) + '">Manage</a></div>' +
        '<div class="mini-stats"><div><strong>' + upcoming.length + "</strong><span>Upcoming lessons</span></div>" +
        "<div><strong>" + inCircles + "</strong><span>Study Circles</span></div>" +
        "<div><strong>" + o.homework.filter(function (h) { return !h.reviewed; }).length + "</strong><span>Homework waiting</span></div></div>" +
        (next ? '<div class="item"><div><div class="t">Next: ' + esc(next.title) + '</div><div class="s">with ' + esc(next.tutor || "a professional") + " · " + esc(fmt(next.starts_at)) + "</div></div></div>"
              : empty(firstName(k.full_name) + " has no lessons scheduled.")) + "</section>";
    }).join("") + "</div>";
  };
  // Live Learning Status: 🟢 In session · 🟡 Upcoming · 🔵 Completed · 🔴 Missed
  const LIVE = { in_session: ["🟢", "In session", "live"], upcoming: ["🟡", "Upcoming", "soon"], completed: ["🔵", "Completed", "done"], missed: ["🔴", "Missed", "missed"] };
  function liveChip(x) {
    if (!x || !LIVE[x.status]) return "";
    const L = LIVE[x.status];
    const when = x.status === "in_session" ? "since " + new Date(x.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : fmt(x.at);
    return '<div class="live-chip live-' + L[2] + '"><span aria-hidden="true">' + L[0] + "</span> " + esc(L[1]) + (x.title ? ": " + esc(x.title) : "") + ' <span class="live-when">· ' + esc(when) + "</span></div>";
  }
  function watchLink(c) { return '<a class="btn btn-primary btn-sm" href="meeting.html?room=' + encodeURIComponent(c) + '&watch=1">👀 Watch Live</a>'; }
  function pendingApprovals(list) {
    const out = [];
    list.forEach(function (c) { c.members.forEach(function (m) { if (m.status === "pending_parent") out.push({ c: c, m: m }); }); });
    return out;
  }

  // Child profile and parental settings
  sections["parent.children"] = async function () {
    const id = currentChild();
    if (!id) return head("My children") + linkFirst() + (await outgoingRequests());
    const o = await DB.rpc("child_overview", { _child: id });
    const s = o.settings || { circle_mode: "single", allowed_subjects: [], allow_meetings: true, allow_camera: true, allow_microphone: true, allow_screen_share: false, allow_chat: true, allow_files: false };
    const nm = o.child.full_name || "Your child";
    const tog = function (key, label, hint) {
      return '<label class="toggle-row"><input type="checkbox" name="' + key + '"' + (s[key] ? " checked" : "") + '><span><strong>' + esc(label) + "</strong><small>" + esc(hint) + "</small></span></label>";
    };
    return head(nm, o.child.minor ? "Under 18. These settings control what " + firstName(nm) + " can do in Study Circles and lessons." : firstName(nm) + " is 18 or older. Your settings apply only while they're under 18.") + childPicker() +
      '<div class="stack mb-20">' + consentCard(id, nm) + levelCard(id, nm) + "</div>" +
      '<form data-form="child-settings" class="stack"><input type="hidden" name="child" value="' + esc(id) + '">' +
      card("Study Circle membership",
        '<fieldset class="choice-cards"><legend class="sr-only">Study Circle mode</legend>' +
        '<label class="choice"><input type="radio" name="circle_mode" value="single"' + (s.circle_mode === "single" ? " checked" : "") + '><span><strong>Single Study Circle</strong><small>One circle at a time, with a professional you approve.</small></span></label>' +
        '<label class="choice"><input type="radio" name="circle_mode" value="multiple"' + (s.circle_mode === "multiple" ? " checked" : "") + '><span><strong>Multiple Study Circles</strong><small>Several circles, limited to the subjects you allow.</small></span></label></fieldset>' +
        '<div class="field mt-20"><label for="cs-subj">Allowed subjects</label><input class="input" id="cs-subj" name="allowed_subjects" maxlength="600" value="' + esc((s.allowed_subjects || []).join(", ")) + '" placeholder="Math, Science, French"><span class="hint">Leave empty to allow any subject. Separate with commas.</span></div>') +
      card("Meeting permissions",
        '<div class="toggle-list">' +
        tog("allow_meetings", "Join live sessions", "Turn off to pause all Study Circle sessions and lessons.") +
        tog("allow_camera", "Camera", "Let your child turn on their camera.") +
        tog("allow_microphone", "Microphone", "Let your child unmute.") +
        tog("allow_screen_share", "Screen sharing", "Let your child share their screen.") +
        tog("allow_chat", "Chat", "Let your child send chat messages in sessions.") +
        tog("allow_files", "File sharing", "Let your child share files in sessions.") + "</div>") +
      card("Learning tools", '<div class="toggle-list">' +
        '<label class="toggle-row"><input type="checkbox" name="allow_ai"' + (s.allow_ai !== false ? " checked" : "") + '><span><strong>AI tutor</strong><small>Homework help with AI. Questions aren\'t saved; there\'s a daily limit.</small></span></label></div>') +
      '<div><button class="btn btn-primary" type="submit">Save settings</button></div></form>';
  };

  sections["parent.circles"] = async function () {
    const kids = children();
    if (!kids.length) return head("Study Circles") + linkFirst();
    const [list, tutors] = await Promise.all([circles(), DB.rpc("list_tutors", {})]);
    const approvals = pendingApprovals(list);
    const kidName = {}; kids.forEach(function (k) { kidName[k.id] = k.full_name || "My child"; });
    const mineKids = function (c) { return c.members.filter(function (m) { return kidName[m.student_id] && m.status === "active"; }); };
    return head("Study Circles", "Approve professionals' invitations, or create a circle with a professional you choose.",
        '<button class="btn btn-primary" type="button" data-action="new-circle">Create a circle</button>') + '<div class="stack">' +
      card("Waiting for your approval", approvals.length ? approvals.map(function (x) {
        return '<div class="item"><div>' + circleHead(x.c) + '<div class="d">For <strong>' + esc(kidName[x.m.student_id] || x.m.name) + "</strong></div></div>" +
          '<div class="actions"><button class="btn btn-primary btn-sm" type="button" data-action="circle-respond" data-circle="' + esc(x.c.id) + '" data-student="' + esc(x.m.student_id) + '" data-accept="1">Approve</button>' +
          '<button class="btn btn-outline btn-sm" type="button" data-action="circle-respond" data-circle="' + esc(x.c.id) + '" data-student="' + esc(x.m.student_id) + '" data-accept="0">Reject</button></div></div>';
      }).join("") : empty("Nothing to approve.")) +
      card("Your children's circles", list.filter(function (c) { return mineKids(c).length || c.created_by === state.me.id; }).map(function (c) {
        const ks = mineKids(c);
        return '<div class="item"><div>' + circleHead(c) + '<div class="d">' + (ks.length ? ks.map(function (m) { return esc(kidName[m.student_id]); }).join(", ") : "No children added yet") + "</div></div>" +
          '<div class="actions">' + ks.map(function (m) {
            return '<button class="btn btn-outline btn-sm" type="button" data-action="circle-remove" data-circle="' + esc(c.id) + '" data-student="' + esc(m.student_id) + '" data-name="' + esc(kidName[m.student_id]) + '">Remove ' + esc(firstName(kidName[m.student_id])) + "</button>";
          }).join("") +
          (c.created_by === state.me.id ? '<button class="btn btn-outline btn-sm" type="button" data-action="circle-add-child" data-circle="' + esc(c.id) + '">Add child</button>' +
            '<button class="btn btn-outline btn-sm" type="button" data-action="circle-edit" data-id="' + esc(c.id) + '" data-name="' + esc(c.name) + '" data-subject="' + esc(c.subject) + '" data-description="' + esc(c.description) + '">Edit</button>' +
            '<button class="btn btn-outline btn-sm" type="button" data-action="circle-delete" data-id="' + esc(c.id) + '">Delete</button>' : "") + "</div></div>";
      }).join("") || empty("No circles yet.")) + "</div>" +
      '<template id="tutor-options">' + tutors.map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(t.full_name || "Professional") + ((t.subjects || []).length ? " — " + esc(t.subjects.join(", ")) : "") + "</option>"; }).join("") + "</template>";
  };

  sections["parent.requests"] = async function () {
    const kids = children();
    if (!kids.length) return head("Tutoring requests") + linkFirst();
    const all = await Promise.all(kids.map(function (k) { return DB.rpc("child_overview", { _child: k.id }).catch(function () { return null; }); }));
    return head("Tutoring requests", "Requests for your children. Students under 18 can't send requests themselves.", '<button class="btn btn-primary" type="button" data-action="request-tutor">Book tutoring</button>') +
      '<div class="stack">' + all.map(function (o, i) {
        if (!o) return "";
        return card(kids[i].full_name || "My child", o.requests.length ? o.requests.map(function (r) {
          return '<div class="item"><div><div class="t">' + esc(r.subject) + " " + pill(r.status) + '</div><div class="s">' + (r.tutor ? "Professional: " + esc(r.tutor) : "Open to any professional") + " · " + esc(fmtDay(r.created_at)) + (r.preferred_time ? " · " + esc(r.preferred_time) : "") + (r.by_parent ? " · booked by a parent" : "") + "</div></div></div>";
        }).join("") : empty("No requests yet."));
      }).join("") + "</div>";
  };

  async function outgoingRequests() {
    const reqs = (await DB.rpc("my_link_requests", {}).catch(function () { return []; })).filter(function (r) { return r.direction === "outgoing"; });
    if (!reqs.length) return "";
    return '<div class="mt-20"></div>' + card("Link requests you sent", reqs.map(function (r) {
      return '<div class="item"><div><div class="t">' + esc(r.other_email) + " " + (r.status === "pending" ? '<span class="pill warn">waiting for your child</span>' : pill(r.status)) + '</div><div class="s">Sent ' + esc(fmtDay(r.created_at)) + "</div></div>" +
        (r.status === "pending" ? '<div class="actions"><button class="btn btn-outline btn-sm" type="button" data-action="link-respond" data-accept="0" data-id="' + esc(r.id) + '">Cancel</button></div>' : "") + "</div>";
    }).join("") + '<p class="hint mb-0">For privacy we don\'t say whether an email has an account. If nothing happens, check the address with your child.</p>');
  }

  sections["parent.family"] = async function () {
    const kids = children();
    return head("Link a child", "Your child confirms each link from their own account, so you always know the link is real.") + '<div class="stack">' +
      card("Add a child", "<ol class=\"step-list\"><li>Your child signs up as a Student (or already has an account).</li><li>Enter the email they use for SmartShare and send the request.</li><li>Your child confirms it from their dashboard.</li></ol>" + linkForm()) +
      card("Linked children", kids.length ? kids.map(function (k) {
        return '<div class="item"><div><div class="t">' + esc(k.full_name || "My child") + '</div><div class="s">Linked ' + esc(fmtDay(k.linked_at)) + "</div></div>" +
          '<div class="actions"><button class="btn btn-outline btn-sm" type="button" data-action="unlink" data-id="' + esc(k.id) + '" data-name="' + esc(k.full_name || "this child") + '">Remove</button></div></div>';
      }).join("") : empty("No children linked yet.")) + "</div>" + (await outgoingRequests());
  };

  // ----- Professional (Tutor) -----
  sections["tutor.circles"] = async function () {
    const list = (await circles()).filter(function (c) { return c.tutor_id === state.me.id; });
    return head("Study Circles", "Create circles and invite students. Students under 18 join only after their parent approves.",
        '<button class="btn btn-primary" type="button" data-action="new-circle">Create a circle</button>') +
      '<div class="stack">' + (list.length ? list.map(function (c) {
        const act = c.members.filter(function (m) { return m.status === "active"; }).length;
        return card(c.name, '<div class="s mb-8"><span class="pill">' + esc(c.subject) + "</span> " + act + " active member" + (act === 1 ? "" : "s") + (c.created_by !== state.me.id ? " · created by a parent" : "") + "</div>" +
          (c.description ? "<p>" + esc(c.description) + "</p>" : "") +
          (c.members.length ? c.members.map(function (m) {
            return '<div class="item"><div><div class="t">' + esc(m.name || "Student") + " " + cpill(m.status) + "</div>" + (m.minor ? '<div class="s">Under 18 · parent-controlled</div>' : "") + "</div>" +
              '<div class="actions"><button class="btn btn-outline btn-sm" type="button" data-action="circle-remove" data-circle="' + esc(c.id) + '" data-student="' + esc(m.student_id) + '" data-name="' + esc(m.name || "this student") + '">Remove</button></div></div>';
          }).join("") : empty("No students yet.")) +
          '<form data-form="circle-invite" class="row mt-20"><input type="hidden" name="circle" value="' + esc(c.id) + '"><label class="sr-only" for="ci-' + esc(c.id) + '">Student email</label><input class="input" id="ci-' + esc(c.id) + '" name="email" type="email" placeholder="Student\'s email" required><button class="btn btn-outline" type="submit">Invite student</button></form>',
          '<div class="actions">' + (c.code ? joinLink(c.code, "Start session") : "") +
          '<button class="btn btn-outline btn-sm" type="button" data-action="circle-session" data-id="' + esc(c.id) + '" data-name="' + esc(c.name) + '">Schedule</button>' +
          '<button class="btn btn-outline btn-sm" type="button" data-action="circle-edit" data-id="' + esc(c.id) + '" data-name="' + esc(c.name) + '" data-subject="' + esc(c.subject) + '" data-description="' + esc(c.description) + '">Edit</button>' +
          '<button class="btn btn-outline btn-sm" type="button" data-action="circle-delete" data-id="' + esc(c.id) + '">Delete</button></div>');
      }).join("") : card("No circles yet", empty("Create your first Study Circle, then invite students by email."))) + "</div>";
  };

  function circleForm(c) {
    const parent = state.role === "parent";
    const tpl = document.getElementById("tutor-options");
    return '<form data-form="circle"><h2 id="modal-title">' + (c ? "Edit circle" : "Create a Study Circle") + "</h2>" +
      (c ? '<input type="hidden" name="id" value="' + esc(c.id) + '">' : "") +
      '<div class="field"><label for="sc-name">Name</label><input class="input" id="sc-name" name="name" maxlength="80" value="' + esc(c ? c.name : "") + '" required></div>' +
      '<div class="field"><label for="sc-subject">Subject</label><input class="input" id="sc-subject" name="subject" maxlength="80" value="' + esc(c ? c.subject : "") + '" required></div>' +
      '<div class="field"><label for="sc-desc">Description (optional)</label><textarea class="input" id="sc-desc" name="description" maxlength="1000" rows="3">' + esc(c ? c.description : "") + "</textarea></div>" +
      (!c && parent ? '<div class="field"><label for="sc-tutor">Professional (Tutor)</label><select class="input" id="sc-tutor" name="tutor" required>' + (tpl ? tpl.innerHTML : "") + "</select></div>" +
        '<div class="field"><label for="sc-child">Child</label><select class="input" id="sc-child" name="child">' + children().map(function (k) { return '<option value="' + esc(k.id) + '"' + (k.id === currentChild() ? " selected" : "") + ">" + esc(k.full_name || "My child") + "</option>"; }).join("") + "</select></div>" : "") +
      '<div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">' + (c ? "Save" : "Create circle") + "</button></div></form>";
  }

  // ---------------- CHARTS (single series, one hue; value at the tip; hover tooltip; table beside) ----------------
  const BAR = "#2563eb";
  function svgEsc(s) { return esc(String(s)); }
  // Bar with a 4px rounded data end and a square baseline.
  function hbarPath(x, y, w, h) {
    if (w < 5) return '<rect x="' + x + '" y="' + y + '" width="' + Math.max(w, 1) + '" height="' + h + '" fill="' + BAR + '"/>';
    return '<path fill="' + BAR + '" d="M' + x + " " + y + "h" + (w - 4) + "a4 4 0 0 1 4 4v" + (h - 8) + "a4 4 0 0 1 -4 4h" + (-(w - 4)) + 'z"/>';
  }
  function colPath(x, y, w, h) {
    if (h < 5) return '<rect x="' + x + '" y="' + (y - Math.max(h, 1)) + '" width="' + w + '" height="' + Math.max(h, 1) + '" fill="' + BAR + '"/>';
    return '<path fill="' + BAR + '" d="M' + x + " " + y + "v" + (-(h - 4)) + "a4 4 0 0 1 4 -4h" + (w - 8) + "a4 4 0 0 1 4 4v" + (h - 4) + 'z"/>';
  }
  // rows: [{ label, value (0-100), text, tip }]
  function hbarChart(rows, title) {
    const W = 460, L = 104, R = 50, ROW = 40, BH = 18, H = rows.length * ROW + 8;
    const bw = W - L - R;
    return '<svg class="chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + svgEsc(title) + '">' +
      '<line x1="' + L + '" y1="0" x2="' + L + '" y2="' + (H - 4) + '" stroke="#e2e8f0" stroke-width="1"/>' +
      rows.map(function (r, i) {
        const y = i * ROW + (ROW - BH) / 2, w = Math.round(bw * Math.max(0, Math.min(100, r.value)) / 100);
        return '<g class="hit"><title>' + svgEsc(r.tip) + "</title>" +
          '<rect x="0" y="' + i * ROW + '" width="' + W + '" height="' + ROW + '" fill="transparent"/>' +
          '<text x="' + (L - 10) + '" y="' + (y + BH / 2) + '" text-anchor="end" dominant-baseline="central" font-size="14" fill="#334155">' + svgEsc(r.label.length > 13 ? r.label.slice(0, 12) + "…" : r.label) + "</text>" +
          hbarPath(L, y, w, BH) +
          '<text x="' + (L + w + 8) + '" y="' + (y + BH / 2) + '" dominant-baseline="central" font-size="14" font-weight="700" fill="#0b1b3a">' + svgEsc(r.text) + "</text></g>";
      }).join("") + "</svg>";
  }
  // rows: [{ label, value (count), tip }]
  function colChart(rows, title, fixedMax) {
    const W = 460, H = 200, T = 24, B = 28, Lpad = 4, max = fixedMax || Math.max(1, Math.max.apply(null, rows.map(function (r) { return r.value; })));
    const slot = (W - Lpad * 2) / rows.length, cw = Math.min(24, slot * 0.5), base = H - B, ph = H - B - T;
    return '<svg class="chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + svgEsc(title) + '">' +
      '<line x1="0" y1="' + base + '" x2="' + W + '" y2="' + base + '" stroke="#e2e8f0" stroke-width="1"/>' +
      rows.map(function (r, i) {
        const cx = Lpad + slot * i + slot / 2, h = Math.round(ph * r.value / max);
        return '<g class="hit"><title>' + svgEsc(r.tip) + "</title>" +
          '<rect x="' + (cx - slot / 2) + '" y="0" width="' + slot + '" height="' + H + '" fill="transparent"/>' +
          (r.value ? colPath(cx - cw / 2, base, cw, h) + '<text x="' + cx + '" y="' + (base - h - 6) + '" text-anchor="middle" font-size="14" font-weight="700" fill="#0b1b3a">' + svgEsc(r.text != null ? r.text : String(r.value)) + "</text>" : "") +
          '<text x="' + cx + '" y="' + (H - 8) + '" text-anchor="middle" font-size="12" fill="#64748b">' + svgEsc(r.label) + "</text></g>";
      }).join("") + "</svg>";
  }
  const pct = function (a, b) { return b ? Math.round(100 * a / b) : null; };

  // ---------------- PROGRESS (student for themselves, parent for a linked child) ----------------
  function summarize(rep) {
    const att = rep.attendance || [], asg = rep.assignments || [];
    const quizzes = (rep.quizzes || []).slice().sort(function (x, y) { return new Date(x.submitted_at) - new Date(y.submitted_at); });
    const qsub = {}; quizzes.forEach(function (x) { const k = x.subject || "Other"; (qsub[k] = qsub[k] || []).push(Number(x.best)); });
    const attended = att.filter(function (a) { return a.attended; }).length;
    const rated = att.filter(function (a) { return a.progress; });
    const subj = {};
    const S = function (k) { k = (k || "").trim() || "General"; return (subj[k] = subj[k] || { name: k, lessons: 0, attended: 0, ratings: [], assigned: 0, submitted: 0, rec: "" }); };
    att.forEach(function (a) { const s = S(a.subject); s.lessons++; if (a.attended) s.attended++; if (a.progress) s.ratings.push(a.progress); if (!s.rec && a.recommendation) s.rec = a.recommendation; });
    asg.forEach(function (a) { const s = S(a.subject); s.assigned++; if (a.submitted_at) s.submitted++; });
    // Lessons attended in each of the last 8 weeks (weeks start on Monday).
    const weeks = [], now = new Date(), monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
    for (let i = 7; i >= 0; i--) {
      const start = new Date(monday); start.setDate(start.getDate() - 7 * i);
      const end = new Date(start); end.setDate(end.getDate() + 7);
      const inWeek = att.filter(function (a) { const d = new Date(a.starts_at); return d >= start && d < end; });
      weeks.push({ start: start, total: inWeek.length, attended: inWeek.filter(function (a) { return a.attended; }).length });
    }
    return {
      lessons: att.length, attended: attended, attendanceRate: pct(attended, att.length),
      assigned: asg.length, submitted: asg.filter(function (a) { return a.submitted_at; }).length,
      avg: rated.length ? (rated.reduce(function (s, a) { return s + a.progress; }, 0) / rated.length) : null,
      subjects: Object.keys(subj).sort().map(function (k) { return subj[k]; }), weeks: weeks,
      notes: att.filter(function (a) { return a.feedback || a.recommendation; }).slice(0, 6),
      quizzes: quizzes, quizPassed: quizzes.filter(function (x) { return x.passed; }).length,
      quizAvg: quizzes.length ? Math.round(quizzes.reduce(function (t, x) { return t + Number(x.best); }, 0) / quizzes.length) : null,
      quizSubjects: Object.keys(qsub).sort().map(function (k) { return { name: k, n: qsub[k].length, avg: Math.round(qsub[k].reduce(function (t, v) { return t + v; }, 0) / qsub[k].length) }; })
    };
  }
  function progressHtml(rep, forParent) {
    const s = summarize(rep);
    const nm = forParent ? firstName(rep.student.name) : "You";
    const tile = function (v, label, hint) { return '<div class="card stat"><div class="num">' + esc(v) + '</div><div class="lbl">' + esc(label) + "</div>" + (hint ? '<div class="hint">' + esc(hint) + "</div>" : "") + "</div>"; };
    const withAsg = s.subjects.filter(function (x) { return x.assigned; });
    return '<div class="grid grid-4 mb-20">' +
        tile(s.attendanceRate == null ? "—" : s.attendanceRate + "%", "Attendance", s.attended + " of " + s.lessons + " lessons") +
        tile(s.assigned ? pct(s.submitted, s.assigned) + "%" : "—", "Homework completion", s.submitted + " of " + s.assigned + " assignments") +
        tile(s.avg == null ? "—" : s.avg.toFixed(1) + " / 5", "Average progress", "From professionals' lesson reports") +
        tile(s.quizAvg == null ? "—" : s.quizAvg + "%", "Quiz average", s.quizzes.length ? s.quizzes.length + " quiz" + (s.quizzes.length > 1 ? "zes" : "") + " · " + s.quizPassed + " passed" : "No quiz results yet") + "</div>" +
      (s.quizzes.length ? '<div class="grid grid-2 mb-20">' +
        card("Quiz scores over time", colChart(s.quizzes.slice(-10).map(function (x) {
          const v = Math.round(Number(x.best));
          return { label: new Date(x.submitted_at).toLocaleDateString([], { month: "short", day: "numeric" }), value: v, text: v + "%", tip: x.title + ": " + v + "% (" + (x.passed ? "passed" : "not passed") + ")" };
        }), "Best score on the last " + Math.min(10, s.quizzes.length) + " quizzes", 100) + '<p class="hint">Best score on each of the last ' + Math.min(10, s.quizzes.length) + " quizzes, oldest first.</p>") +
        card("Quiz average by subject", hbarChart(s.quizSubjects.map(function (x) {
          return { label: x.name, value: x.avg, text: x.avg + "%", tip: x.name + ": average " + x.avg + "% over " + x.n + " quiz" + (x.n > 1 ? "zes" : "") };
        }), "Quiz average by subject")) + "</div>" : "") +
      '<div class="grid grid-2 mb-20">' +
      card("Homework completion by subject", withAsg.length ? hbarChart(withAsg.map(function (x) {
          const v = pct(x.submitted, x.assigned);
          return { label: x.name, value: v, text: v + "%", tip: x.name + ": " + x.submitted + " of " + x.assigned + " assignments submitted (" + v + "%)" };
        }), "Homework completion by subject") : empty("No assignments yet.")) +
      card("Lessons attended per week", s.lessons ? colChart(s.weeks.map(function (w) {
          const lbl = w.start.toLocaleDateString([], { month: "short", day: "numeric" });
          return { label: lbl, value: w.attended, tip: "Week of " + lbl + ": attended " + w.attended + " of " + w.total + " lesson" + (w.total === 1 ? "" : "s") };
        }), "Lessons attended per week, last 8 weeks") : empty("No lessons yet.")) + "</div>" +
      '<div class="stack">' +
      card("Progress by subject", s.subjects.length ? '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Progress by subject</caption><thead><tr><th scope="col">Subject</th><th scope="col">Lessons attended</th><th scope="col">Assignments done</th><th scope="col">Average progress</th><th scope="col">Latest recommendation</th></tr></thead><tbody>' +
        s.subjects.map(function (x) {
          return '<tr><th scope="row">' + esc(x.name) + "</th><td>" + x.attended + " / " + x.lessons + "</td><td>" + x.submitted + " / " + x.assigned + "</td><td>" +
            (x.ratings.length ? (x.ratings.reduce(function (a, b) { return a + b; }, 0) / x.ratings.length).toFixed(1) + " / 5" : "—") + "</td><td>" + esc(x.rec || "—") + "</td></tr>";
        }).join("") + "</tbody></table></div>" : empty("Nothing to show yet.")) +
      card("Feedback and recommendations", s.notes.length ? s.notes.map(function (a) {
        return '<div class="item"><div><div class="t">' + esc(a.title) + (a.progress ? ' <span class="pill ok">' + a.progress + " / 5</span>" : "") + '</div><div class="s">' + esc(a.tutor || "Professional") + " · " + esc(fmtDay(a.starts_at)) + "</div>" +
          (a.feedback ? '<div class="d"><strong>Feedback:</strong> ' + esc(a.feedback) + "</div>" : "") + (a.recommendation ? '<div class="d"><strong>Next steps:</strong> ' + esc(a.recommendation) + "</div>" : "") + "</div></div>";
      }).join("") : empty(forParent ? "Professionals' lesson reports for " + nm + " appear here." : "Your professionals' lesson reports appear here.")) +
      card("Attendance history", (rep.attendance || []).length ? '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Attendance history</caption><thead><tr><th scope="col">Date</th><th scope="col">Lesson</th><th scope="col">Subject</th><th scope="col">Professional</th><th scope="col">Attendance</th></tr></thead><tbody>' +
        rep.attendance.map(function (a) {
          return "<tr><td>" + esc(fmt(a.starts_at)) + "</td><td>" + esc(a.title) + "</td><td>" + esc(a.subject || "—") + "</td><td>" + esc(a.tutor || "—") + "</td><td>" +
            (a.attended ? '<span class="pill ok">✓ Attended</span>' : '<span class="pill bad">✗ Missed</span>') + "</td></tr>";
        }).join("") + "</tbody></table></div>" : empty("No past lessons yet.")) + "</div>";
  }
  function reportCsv(rep) {
    const cell = function (x) { let v = String(x == null ? "" : x); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
    const s = summarize(rep);
    const lines = [["SmartShare Classroom progress report"], ["Student", rep.student.name], ["Generated", new Date(rep.generated_at).toLocaleString()], [],
      ["Attendance", (s.attendanceRate == null ? "" : s.attendanceRate + "%"), s.attended + " of " + s.lessons],
      ["Homework completion", s.assigned ? pct(s.submitted, s.assigned) + "%" : "", s.submitted + " of " + s.assigned],
      ["Average progress", s.avg == null ? "" : s.avg.toFixed(1) + " / 5"], [],
      ["Subject", "Lessons", "Attended", "Assignments", "Submitted", "Average progress", "Latest recommendation"]]
      .concat(s.subjects.map(function (x) { return [x.name, x.lessons, x.attended, x.assigned, x.submitted, x.ratings.length ? (x.ratings.reduce(function (a, b) { return a + b; }, 0) / x.ratings.length).toFixed(1) : "", x.rec]; }))
      .concat([[], ["Quiz", "Subject", "Professional", "Date", "Best score", "Passed", "Attempts"]])
      .concat(s.quizzes.map(function (x) { return [x.title, x.subject, x.tutor, new Date(x.submitted_at).toLocaleString(), x.best + "%", x.passed ? "yes" : "no", x.attempts]; }))
      .concat([[], ["Date", "Lesson", "Subject", "Professional", "Attended", "Progress", "Feedback", "Recommendation"]])
      .concat((rep.attendance || []).map(function (a) { return [new Date(a.starts_at).toLocaleString(), a.title, a.subject, a.tutor, a.attended ? "yes" : "no", a.progress || "", a.feedback, a.recommendation]; }));
    const blob = new Blob(["\ufeff" + lines.map(function (r) { return r.map(cell).join(","); }).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "progress-" + String(rep.student.name || "student").replace(/[^A-Za-z0-9]+/g, "-").toLowerCase() + "-" + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  const reportActions = '<div class="row"><button class="btn btn-outline" type="button" data-action="report-csv">Download CSV</button><button class="btn btn-outline" type="button" data-action="report-print">Print or save as PDF</button></div>';

  sections["parent.progress"] = async function () {
    const id = currentChild();
    if (!id) return head("Progress") + linkFirst();
    const rep = await DB.rpc("progress_report", { _student: id });
    state.report = rep;
    const nm = rep.student.name || "Your child";
    return head(nm + "'s progress", "Attendance, homework, quiz results and professionals' feedback. Homework files and recordings stay private to " + firstName(nm) + " and their professional.", reportActions) +
      childPicker() + '<p class="print-only">Report for ' + esc(nm) + " · " + esc(new Date().toLocaleDateString()) + "</p>" + progressHtml(rep, true);
  };
  sections["student.progress"] = async function () {
    const rep = await DB.rpc("progress_report", {});
    state.report = rep;
    return head("My progress", "Attendance, homework, quiz results and your professionals' feedback.", reportActions) + progressHtml(rep, false);
  };

  // ---------------- CALENDAR (students, parents, professionals) ----------------
  const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const EV_STATUS = { pending_parent: "waiting for parent", scheduled: "scheduled", completed: "completed", cancelled: "cancelled" };
  async function calendarView() {
    const m = state.calMonth || (function () { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); })();
    state.calMonth = m;
    const gridStart = new Date(m); gridStart.setDate(1 - ((m.getDay() + 6) % 7));
    const gridEnd = new Date(gridStart); gridEnd.setDate(gridEnd.getDate() + 42);
    const evs = await DB.rpc("calendar_events", { _from: gridStart.toISOString(), _to: gridEnd.toISOString() });
    const upcoming = await DB.rpc("calendar_events", { _from: new Date(Date.now() - 3 * 3600e3).toISOString(), _to: new Date(Date.now() + 60 * 864e5).toISOString() });
    state.calEvents = {};
    evs.concat(upcoming).forEach(function (e) { state.calEvents[e.type + ":" + e.id] = e; });
    const byDay = {};
    evs.forEach(function (e) { const k = new Date(e.starts_at).toDateString(); (byDay[k] = byDay[k] || []).push(e); });
    const today = new Date().toDateString();
    let cells = "";
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart); d.setDate(d.getDate() + i);
      const list = byDay[d.toDateString()] || [];
      cells += '<div class="cal-cell' + (d.getMonth() !== m.getMonth() ? " other" : "") + (d.toDateString() === today ? " today" : "") + '" role="gridcell" aria-label="' + esc(d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" }) + (list.length ? ", " + list.length + " event" + (list.length > 1 ? "s" : "") : "")) + '">' +
        '<span class="cal-day" aria-hidden="true">' + d.getDate() + "</span>" +
        list.slice(0, 3).map(function (e) { return evChip(e); }).join("") + (list.length > 3 ? '<span class="cal-more">+' + (list.length - 3) + " more</span>" : "") + "</div>";
    }
    const needs = upcoming.filter(function (e) { return evNeedsMe(e); });
    const roleWord = state.role === "parent" ? "your children's" : "your";
    return head("Calendar", "Lessons and Study Circle sessions in " + roleWord + " schedule. Times are shown in your time zone.") +
      (needs.length ? card("Needs your answer", needs.map(evRow).join("")) + '<div class="mt-20"></div>' : "") +
      '<section class="card"><div class="card-head"><h2 class="h3">' + esc(m.toLocaleDateString([], { month: "long", year: "numeric" })) + '</h2><div class="row"><button class="btn btn-outline btn-sm" type="button" data-action="cal-move" data-step="-1" aria-label="Previous month">‹</button><button class="btn btn-outline btn-sm" type="button" data-action="cal-move" data-step="0">Today</button><button class="btn btn-outline btn-sm" type="button" data-action="cal-move" data-step="1" aria-label="Next month">›</button></div></div>' +
      '<div class="cal-legend"><span class="ev ev-scheduled">Scheduled</span><span class="ev ev-pending_parent">Waiting for parent</span><span class="ev ev-completed">Completed</span><span class="ev ev-cancelled">Cancelled</span></div>' +
      '<div class="cal" role="grid" aria-label="Month calendar"><div class="cal-head" role="row">' + DOW.map(function (x) { return '<span role="columnheader">' + x + "</span>"; }).join("") + "</div>" +
      '<div class="cal-grid">' + cells + "</div></div></section>" +
      '<div class="mt-20"></div>' + card("Coming up (next 60 days)", upcoming.filter(function (e) { return e.status === "scheduled" || e.status === "pending_parent"; }).map(evRow).join("") || empty("Nothing scheduled."));
  }
  function evNeedsMe(e) {
    if (e.type !== "lesson") return false;
    if (e.status === "pending_parent" && e.role === "parent") return true;
    return !!(e.proposed_starts_at && !e.proposed_by_me && e.can_act && (e.proposed_by_tutor ? e.role !== "tutor" : e.role === "tutor"));
  }
  function evWho(e) {
    if (e.type === "circle") return "Study Circle “" + (e.circle || "") + "”" + (e.role === "parent" && e.children && e.children.length ? " · " + e.children.join(", ") : "") + (e.role !== "tutor" ? " · " + (e.tutor || "") : "");
    return e.role === "tutor" ? "with " + (e.student || "student") : e.role === "parent" ? (e.student || "") + " with " + (e.tutor || "") : "with " + (e.tutor || "");
  }
  function evChip(e) {
    const t = new Date(e.starts_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return '<button type="button" class="ev ev-' + esc(e.status) + (evNeedsMe(e) ? " ev-attn" : "") + '" data-action="cal-open" data-key="' + esc(e.type + ":" + e.id) + '">' + esc(t) + " " + esc(e.title) + "</button>";
  }
  function evRow(e) {
    return '<div class="item"><div><div class="t">' + esc(e.title) + " " + (e.type === "circle" ? '<span class="pill">Study Circle</span> ' : "") + '<span class="pill ' + ({ scheduled: "ok", pending_parent: "warn", cancelled: "bad" }[e.status] || "") + '">' + esc(EV_STATUS[e.status] || e.status) + "</span>" +
      (e.proposed_starts_at ? ' <span class="pill warn">new time proposed</span>' : "") + '</div><div class="s">' + esc(fmt(e.starts_at)) + " · " + esc(e.minutes + " min") + " · " + esc(evWho(e)) + "</div></div>" +
      '<div class="actions"><button class="btn btn-outline btn-sm" type="button" data-action="cal-open" data-key="' + esc(e.type + ":" + e.id) + '">' + (evNeedsMe(e) ? "Answer" : "Details") + "</button>" + (e.code ? joinLink(e.code, e.role === "tutor" ? "Start" : "Join") : "") + "</div></div>";
  }
  function evModal(e) {
    const btn = function (action, label, cls) { return '<button class="btn ' + (cls || "btn-outline") + '" type="button" data-cal="' + action + '" data-type="' + esc(e.type) + '" data-id="' + esc(e.id) + '">' + esc(label) + "</button>"; };
    const upcoming = e.status === "scheduled" || e.status === "pending_parent";
    let actions = "";
    if (e.code) actions += joinLink(e.code, e.role === "tutor" ? "Start session" : "Join session");
    if (e.type === "lesson") {
      if (e.status === "pending_parent" && e.role === "parent") actions += btn("approve", "Approve lesson", "btn-primary");
      if (evNeedsMe(e) && e.proposed_starts_at) actions += btn("accept", "Accept new time", "btn-primary") + btn("decline", "Keep old time");
      if (upcoming && e.can_act) actions += btn("propose", "Propose a new time") + btn("cancel", "Cancel lesson", "btn-danger");
      if (e.role === "tutor" && e.status === "scheduled" && new Date(e.starts_at) < new Date()) actions += btn("complete", "Complete & write report", "btn-primary");
    } else if (e.role === "tutor" && e.status === "scheduled") actions += btn("cancel-session", "Cancel session", "btn-danger");
    return '<div><h2 id="modal-title">' + esc(e.title) + "</h2>" +
      '<dl class="ev-details"><dt>When</dt><dd>' + esc(fmt(e.starts_at)) + " (" + esc(e.minutes) + " minutes)</dd>" +
      (e.subject ? "<dt>Subject</dt><dd>" + esc(e.subject) + "</dd>" : "") + "<dt>Who</dt><dd>" + esc(evWho(e)) + "</dd>" +
      "<dt>Status</dt><dd>" + esc(EV_STATUS[e.status] || e.status) + "</dd>" +
      (e.proposed_starts_at ? "<dt>New time proposed</dt><dd>" + esc(fmt(e.proposed_starts_at)) + (e.proposed_by_me ? " (by you, waiting for an answer)" : "") + "</dd>" : "") + "</dl>" +
      (e.role === "parent" && e.status === "scheduled" ? '<p class="hint">When the session starts, Watch Live appears on your overview.</p>' : "") +
      '<div class="dialog-actions wrap">' + actions + '<button class="btn btn-outline" type="button" data-close>Close</button></div></div>';
  }
  function proposeForm(id) {
    return '<form data-form="propose"><h2 id="modal-title">Propose a new time</h2><input type="hidden" name="id" value="' + esc(id) + '">' +
      '<div class="field"><label for="pp-when">New date and time</label><input class="input" id="pp-when" name="starts_at" type="datetime-local" required></div>' +
      '<p class="hint">The other side accepts or keeps the old time. Nothing changes until they answer.</p>' +
      '<div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">Send</button></div></form>';
  }
  function completeForm(id, title) {
    return '<form data-form="complete-lesson"><h2 id="modal-title">Lesson report</h2><input type="hidden" name="id" value="' + esc(id) + '">' +
      "<p>" + esc(title || "") + ". The student and their linked parents see this report.</p>" +
      '<fieldset class="rating"><legend>Progress in this lesson</legend>' + [1, 2, 3, 4, 5].map(function (n) {
        return '<label><input type="radio" name="progress" value="' + n + '"' + (n === 3 ? " checked" : "") + "><span>" + n + "</span></label>";
      }).join("") + '<span class="hint">1 = struggling, 5 = mastered</span></fieldset>' +
      '<div class="field"><label for="cl-fb">What went well, what to work on</label><textarea class="input" id="cl-fb" name="feedback" maxlength="2000" rows="4"></textarea></div>' +
      '<div class="field"><label for="cl-rec">Recommendation for next steps</label><textarea class="input" id="cl-rec" name="recommendation" maxlength="1000" rows="2"></textarea></div>' +
      '<div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">Complete lesson</button></div></form>';
  }
  sections["student.calendar"] = calendarView;
  sections["parent.calendar"] = calendarView;
  sections["tutor.calendar"] = calendarView;

  // ---------------- ASSIGNMENTS ----------------
  sections["student.assignments"] = async function () {
    const [list, hw] = await Promise.all([
      DB.select("assignments", "select=*&order=due_at.asc.nullslast"),
      DB.select("homework", "select=id,assignment_id,feedback,created_at&student_id=eq." + state.me.id + "&assignment_id=not.is.null")
    ]);
    const n = await names(list.map(function (a) { return a.tutor_id; }));
    const sub = {}; hw.forEach(function (h) { sub[h.assignment_id] = h; });
    const now = new Date();
    const row = function (a) {
      const h = sub[a.id], late = !h && a.due_at && new Date(a.due_at) < now;
      return '<div class="item"><div><div class="t">' + esc(a.title) + (a.subject ? ' <span class="pill">' + esc(a.subject) + "</span>" : "") + " " +
        (h ? (h.feedback ? '<span class="pill ok">reviewed</span>' : '<span class="pill ok">submitted</span>') : late ? '<span class="pill bad">overdue</span>' : '<span class="pill warn">to do</span>') + "</div>" +
        '<div class="s">' + esc(n[a.tutor_id] || "Professional") + " · " + (a.due_at ? "due " + esc(fmt(a.due_at)) : "no due date") + "</div>" +
        (a.instructions ? '<div class="d">' + esc(a.instructions) + "</div>" : "") + (h && h.feedback ? '<div class="d"><strong>Feedback:</strong> ' + esc(h.feedback) + "</div>" : "") + "</div>" +
        (h ? "" : '<div class="actions"><button class="btn btn-primary btn-sm" type="button" data-action="submit-assignment" data-id="' + esc(a.id) + '" data-tutor="' + esc(a.tutor_id) + '" data-title="' + esc(a.title) + '">Submit work</button></div>') + "</div>";
    };
    const open = list.filter(function (a) { return !sub[a.id]; }), done = list.filter(function (a) { return sub[a.id]; });
    return head("Assignments", "Work your professionals set for you. Submitted files are private to you and that professional.") + '<div class="stack">' +
      card("To do", open.length ? open.map(row).join("") : empty("Nothing to do. Nice!")) + card("Submitted", done.length ? done.map(row).join("") : empty("Nothing submitted yet.")) + "</div>";
  };
  sections["tutor.assignments"] = async function () {
    const [list, lessons, circs, hw] = await Promise.all([
      DB.select("assignments", "select=*&tutor_id=eq." + state.me.id + "&order=created_at.desc"),
      DB.select("lessons", "select=student_id&tutor_id=eq." + state.me.id),
      circles(),
      DB.select("homework", "select=id,assignment_id,student_id,feedback&tutor_id=eq." + state.me.id + "&assignment_id=not.is.null")
    ]);
    const mine = circs.filter(function (c) { return c.tutor_id === state.me.id; });
    const studentIds = Array.from(new Set(lessons.map(function (l) { return l.student_id; }).concat([].concat.apply([], mine.map(function (c) { return c.members.filter(function (m) { return m.status === "active"; }).map(function (m) { return m.student_id; }); })))));
    const n = await names(studentIds.concat(list.map(function (a) { return a.student_id; })));
    const cname = {}; mine.forEach(function (c) { cname[c.id] = c.name; });
    const count = {}; hw.forEach(function (h) { count[h.assignment_id] = (count[h.assignment_id] || 0) + 1; });
    const targets = studentIds.map(function (id) { return '<option value="s:' + esc(id) + '">' + esc(n[id] || "Student") + "</option>"; }).join("") +
      (mine.length ? '<optgroup label="Study Circles">' + mine.map(function (c) { return '<option value="c:' + esc(c.id) + '">' + esc(c.name) + " (whole circle)</option>"; }).join("") + "</optgroup>" : "");
    return head("Assignments", "Set work for a student or a whole Study Circle. Students and their parents are notified.") + '<div class="stack">' +
      card("New assignment", targets ? '<form data-form="assignment" class="form-grid">' +
        '<div class="field"><label for="as-title">Title</label><input class="input" id="as-title" name="title" maxlength="120" required></div>' +
        '<div class="field"><label for="as-target">For</label><select class="input" id="as-target" name="target" required>' + targets + "</select></div>" +
        '<div class="field"><label for="as-subject">Subject</label><input class="input" id="as-subject" name="subject" maxlength="80"></div>' +
        '<div class="field"><label for="as-due">Due (optional)</label><input class="input" id="as-due" name="due" type="datetime-local"></div>' +
        '<div class="field full"><label for="as-ins">Instructions</label><textarea class="input" id="as-ins" name="instructions" maxlength="4000" rows="3"></textarea></div>' +
        '<div class="full"><button class="btn btn-primary" type="submit">Assign</button></div></form>' : empty("You can assign work once you have students in lessons or Study Circles.")) +
      card("Your assignments", list.length ? list.map(function (a) {
        return '<div class="item"><div><div class="t">' + esc(a.title) + (a.subject ? ' <span class="pill">' + esc(a.subject) + "</span>" : "") + '</div><div class="s">' +
          esc(a.circle_id ? "Circle: " + (cname[a.circle_id] || "Study Circle") : n[a.student_id] || "Student") + " · " + (a.due_at ? "due " + esc(fmt(a.due_at)) : "no due date") + " · " + (count[a.id] || 0) + " submitted</div></div>" +
          '<div class="actions"><a class="btn btn-outline btn-sm" href="#tutor/homework">Review</a><button class="btn btn-outline btn-sm" type="button" data-action="delete-assignment" data-id="' + esc(a.id) + '">Delete</button></div></div>';
      }).join("") : empty("No assignments yet.")) + "</div>";
  };
  function submitForm(d) {
    return '<form data-form="homework"><h2 id="modal-title">Submit “' + esc(d.title) + '”</h2>' +
      '<input type="hidden" name="assignment_id" value="' + esc(d.id) + '"><input type="hidden" name="tutor_id" value="' + esc(d.tutor) + '"><input type="hidden" name="title" value="' + esc(d.title) + '">' +
      '<div class="field"><label for="sa-note">Note (optional)</label><textarea class="input" id="sa-note" name="note" maxlength="2000" rows="2"></textarea></div>' +
      '<div class="field"><label for="sa-file">File</label><input class="input" id="sa-file" name="file" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.docx" required><span class="hint">PDF, image, text or Word file up to 10 MB.</span></div>' +
      '<div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">Submit</button></div></form>';
  }

  // ---------------- ADMIN & SUPER ADMIN ----------------
  function staffGuard(fn) {
    return async function () {
      if (A.aal() !== "aal2") return head(ROLE_INFO[state.role].label) + mfaGate();
      return fn();
    };
  }
  const privacyNote = '<div class="notice notice-info privacy-note mb-20">🔒 <span>By design, administrators can\'t open private meetings, lessons, homework files or recordings. You see accounts, roles and activity counts only.</span></div>';

  const adminHome = staffGuard(async function () {
    const o = await DB.rpc("admin_overview", {});
    const r = o.by_role || {};
    return head(ROLE_INFO[state.role].label + " dashboard", "Platform health at a glance.") + privacyNote +
      '<div class="grid grid-4 mb-20">' + stat(o.users, "Users") + stat(o.pending_tutors, "Professionals awaiting approval") + stat(o.open_requests, "Open tutoring requests") + stat(o.meetings_total, "Meetings") + "</div>" +
      '<div class="grid grid-2">' +
      card("People by role", ["student", "parent", "tutor", "admin", "super_admin"].map(function (k) {
        return '<div class="item"><span>' + esc(ROLE_INFO[k].label) + "</span><strong>" + esc(r[k] || 0) + "</strong></div>";
      }).join("") + '<div class="item"><span>Suspended accounts</span><strong>' + esc(o.suspended) + "</strong></div>") +
      card("Attention", '<div class="item"><span>Professional applications to review</span>' + (o.pending_tutors ? '<a class="btn btn-primary btn-sm" href="#' + state.role + '/approvals">Review ' + esc(o.pending_tutors) + "</a>" : "<strong>0</strong>") + "</div>" +
        '<div class="item"><span>Admins without two-factor</span><strong>' + esc(o.no_mfa_staff) + "</strong></div>" +
        '<div class="item"><span>Upcoming lessons</span><strong>' + esc(o.lessons_upcoming) + "</strong></div>") + "</div>";
  });
  sections["admin.home"] = adminHome;
  sections["super_admin.home"] = adminHome;

  const usersView = staffGuard(async function () {
    return head("Users", isSuper() ? "Manage every account and role." : "Manage students, parents and professionals (tutors). Admin accounts are managed by super admins.",
        '<button class="btn btn-outline" type="button" data-action="export-users">Export CSV</button>') + privacyNote +
      '<form data-form="user-search" class="row mb-20" role="search"><label for="us-q">Search users</label><input class="input" id="us-q" name="q" type="search" placeholder="Search by name or email" value="' + esc(state.userQuery || "") + '"><button class="btn btn-primary" type="submit">Search</button></form>' +
      '<div id="users-table">' + (await usersTable()) + "</div>";
  });
  async function usersTable() {
    const rows = await DB.rpc("admin_list_users", { _search: state.userQuery || "" });
    state.lastUsers = rows;
    const editable = isSuper() ? ["student", "parent", "tutor", "admin", "super_admin"] : ["student", "parent", "tutor"];
    return '<div class="table-wrap users-wrap"><table class="users-table"><caption class="sr-only">Users</caption><thead><tr><th scope="col">User</th><th scope="col">Roles</th><th scope="col">Account</th><th scope="col">Security</th></tr></thead><tbody>' +
      rows.map(function (u) {
        const self = u.id === state.me.id;
        const staffTarget = (u.roles || []).some(function (r) { return r === "admin" || r === "super_admin"; });
        const locked = self ? "You can't change your own account" : (staffTarget && !isSuper() ? "Only a super admin can change administrators" : "");
        return '<tr class="' + (u.status === "suspended" ? "suspended" : "") + '"><td><div class="u-who"><span class="u-av" aria-hidden="true">' + esc(initials(u.full_name || u.email)) + '</span><div><span class="u-name">' + esc(u.full_name || "—") + '</span><span class="u-email">' + esc(u.email) + "</span></div></div>" + (u.pending_tutor ? '<br><span class="pill warn">professional application</span>' : "") + "</td>" +
          "<td>" + editable.map(function (r) {
            const on = (u.roles || []).indexOf(r) >= 0;
            const why = locked || (r === "tutor" && !on && !u.pending_tutor ? "Professionals are added by approving an application" : "") || (r === "tutor" && !on && u.pending_tutor ? "Approve the application in Professional approvals" : "");
            return '<label class="rt" title="' + esc(why) + '"><input type="checkbox" data-role-toggle="' + r + '" data-id="' + esc(u.id) + '"' + (on ? " checked" : "") + (why ? " disabled" : "") + ' aria-label="' + esc(ROLE_INFO[r].label + " role for " + (u.full_name || u.email)) + '"><span>' + esc(ROLE_INFO[r].label) + "</span></label>";
          }).join("") + (!isSuper() ? (u.roles || []).filter(function (r) { return editable.indexOf(r) < 0 && ROLE_INFO[r]; }).map(function (r) { return '<span class="role-chip ' + r + '">' + esc(ROLE_INFO[r].label) + "</span>"; }).join("") : "") + "</td>" +
          "<td>" + pill(u.status) + "<br>" + (locked ? '<span class="hint">' + esc(locked) + "</span>"
            : '<button class="btn btn-outline btn-sm mt-8" type="button" data-action="user-status" data-id="' + esc(u.id) + '" data-status="' + (u.status === "active" ? "suspended" : "active") + '" data-name="' + esc(u.full_name || u.email) + '">' + (u.status === "active" ? "Suspend" : "Reactivate") + "</button>") + "</td>" +
          '<td><span class="pill ' + (u.mfa_enabled ? "ok" : "warn") + '">2FA ' + (u.mfa_enabled ? "on" : "off") + '</span><br><span class="hint">Last sign-in: ' + esc(u.last_sign_in_at ? fmtDay(u.last_sign_in_at) : "never") + "</span></td></tr>";
      }).join("") + "</tbody></table></div>" + (rows.length ? "" : empty("No users match."));
  }
  sections["admin.users"] = usersView;
  sections["super_admin.users"] = usersView;

  sections["super_admin.admins"] = staffGuard(async function () {
    const rows = (await DB.rpc("admin_list_users", { _search: "" })).filter(function (u) { return (u.roles || []).some(function (r) { return r === "admin" || r === "super_admin"; }); });
    return head("Admins", "Only super admins can add or remove admins. You can't change your own access.") +
      '<div class="stack">' +
      card("Add an admin", '<form data-form="promote" class="form-grid"><div class="field"><label for="pr-email">User\'s email</label><input class="input" id="pr-email" name="email" type="email" required></div>' +
        '<div class="field"><label for="pr-role">Access level</label><select class="input" id="pr-role" name="role"><option value="admin">Admin</option><option value="super_admin">Super Admin</option></select></div>' +
        '<div class="full"><button class="btn btn-primary" type="submit">Grant access</button> <span class="hint">They must already have an account. Ask them to turn on two-factor authentication.</span></div></form>') +
      card("Current admins", rows.map(function (u) {
        const self = u.id === state.me.id;
        return '<div class="item"><div><div class="t">' + esc(u.full_name || u.email) + " " + (u.roles || []).filter(function (r) { return r === "admin" || r === "super_admin"; }).map(function (r) { return '<span class="role-chip ' + r + '">' + esc(ROLE_INFO[r].label) + "</span>"; }).join("") + '</div><div class="s">' + esc(u.email) + " · 2FA " + (u.mfa_enabled ? "on" : '<strong>off</strong>') + "</div></div>" +
          (self ? '<span class="hint">This is you</span>' : '<div class="actions">' + (u.roles || []).filter(function (r) { return r === "admin" || r === "super_admin"; }).map(function (r) {
            return '<button class="btn btn-outline btn-sm" type="button" data-action="revoke-staff" data-id="' + esc(u.id) + '" data-role="' + r + '" data-name="' + esc(u.full_name || u.email) + '">Remove ' + esc(ROLE_INFO[r].label) + "</button>";
          }).join("") + "</div>") + "</div>";
      }).join("") || empty("No admins.")) + "</div>";
  });

  const approvalsView = staffGuard(async function () {
    const apps = await DB.select("tutor_applications", "select=*,profiles!tutor_applications_user_id_fkey(full_name,email)&order=created_at.desc&limit=200");
    const pending = apps.filter(function (a) { return a.status === "pending"; });
    const done = apps.filter(function (a) { return a.status !== "pending"; });
    const item = function (a, actions) {
      const p = a.profiles || {};
      return '<div class="item"><div><div class="t">' + esc(p.full_name || "Applicant") + " " + pill(a.status) + '</div><div class="s">' + esc(p.email || "") + " · applied " + esc(fmtDay(a.created_at)) + '</div><div class="d"><strong>Subjects:</strong> ' + esc((a.subjects || []).join(", ") || "—") + "</div>" +
        (a.qualifications ? '<div class="d"><strong>Qualifications:</strong> ' + esc(a.qualifications) + "</div>" : "") + (a.review_note ? '<div class="d"><strong>Note:</strong> ' + esc(a.review_note) + "</div>" : "") + "</div>" + actions + "</div>";
    };
    return head("Professional approvals", "Check qualifications before approving. Approval gives the Professional (Tutor) role; you can't approve yourself.") + '<div class="stack">' +
      card("Waiting for review", pending.length ? pending.map(function (a) {
        return item(a, a.user_id === state.me.id ? '<span class="hint">Your own application</span>' : '<div class="actions"><button class="btn btn-primary btn-sm" type="button" data-action="review" data-approve="1" data-id="' + esc(a.id) + '">Approve</button><button class="btn btn-outline btn-sm" type="button" data-action="review" data-approve="0" data-id="' + esc(a.id) + '">Reject</button></div>');
      }).join("") : empty("No applications waiting.")) +
      card("Reviewed", done.length ? done.slice(0, 30).map(function (a) { return item(a, ""); }).join("") : empty("Nothing reviewed yet.")) + "</div>";
  });
  sections["admin.approvals"] = approvalsView;
  sections["super_admin.approvals"] = approvalsView;

  const operationsView = staffGuard(async function () {
    const [o, reqs] = await Promise.all([
      DB.rpc("admin_overview", {}),
      DB.select("tutoring_requests", "select=id,subject,status,created_at&order=created_at.desc&limit=50")
    ]);
    const k = o.meetings_by_kind || {};
    return head("Operations", "Activity across the platform, without private content.") + privacyNote + '<div class="grid grid-2">' +
      card("Meetings", ["lesson", "meeting", "presentation"].map(function (x) { return '<div class="item"><span>' + esc(x.charAt(0).toUpperCase() + x.slice(1)) + "s</span><strong>" + esc(k[x] || 0) + "</strong></div>"; }).join("") +
        '<p class="hint mb-0">Titles, participants and content of meetings stay private.</p>') +
      card("Tutoring requests", reqs.length ? reqs.slice(0, 12).map(function (r) {
        return '<div class="item"><div><div class="t">' + esc(r.subject) + '</div><div class="s">' + esc(fmtDay(r.created_at)) + "</div></div>" + pill(r.status) + "</div>";
      }).join("") : empty("No requests yet.")) + "</div>";
  });
  sections["admin.operations"] = operationsView;
  sections["super_admin.operations"] = operationsView;

  const auditView = staffGuard(async function () {
    const rows = await DB.select("audit_log", "select=*&order=created_at.desc&limit=200");
    const ids = []; rows.forEach(function (r) { ids.push(r.actor_id, r.target_id); });
    const n = await names(ids);
    const LABEL = { "role.grant": "granted role", "role.revoke": "removed role", "user.suspended": "suspended", "user.active": "reactivated", "tutor.approve": "approved professional", "tutor.reject": "rejected professional", "bootstrap.super_admin": "made first super admin",
      "family.request_link": "asked to link with", "family.link": "linked a parent with", "family.admin_unlink": "removed a family link for",
      "family.settings": "changed parental settings for", "circle.create": "created a Study Circle", "circle.delete": "deleted a Study Circle", "circle.approve": "approved a Study Circle for", "circle.decline": "declined a Study Circle for", "user.birth_date": "corrected the birth date of", "family.unlink": "removed a family link with", "family.request": "requested tutoring for" };
    return head("Audit log", "Every administrator action is recorded and can't be edited.") +
      card("Recent actions", rows.length ? rows.map(function (r) {
        return '<div class="item"><div><div class="t">' + esc(r.actor_id ? (n[r.actor_id] || "Administrator") : "System") + " " + esc(LABEL[r.action] || r.action) + " " + esc(r.details && r.details.role && ROLE_INFO[r.details.role] ? ROLE_INFO[r.details.role].label + " for " : "") + esc(n[r.target_id] || "a user") + '</div><div class="s">' + esc(fmt(r.created_at)) + "</div></div></div>";
      }).join("") : empty("No actions yet."));
  });
  sections["admin.audit"] = auditView;
  sections["super_admin.audit"] = auditView;

  // ---------------- NOTIFICATIONS (everyone) ----------------
  const KINDS = {
    session_started: { label: "Child joined a live session", roles: ["parent"] },
    session_ended: { label: "Child's session ended", roles: ["parent"] },
    session_missed: { label: "Missed sessions", roles: ["parent", "student", "tutor"] },
    lesson_reminder: { label: "Reminders 30 minutes before lessons", roles: ["parent", "student", "tutor"] },
    homework_submitted: { label: "Homework submitted", roles: ["parent", "tutor"] },
    homework_reviewed: { label: "Homework feedback and progress", roles: ["parent", "student"] },
    approval_needed: { label: "Study Circle approvals", roles: ["parent"] },
    circle_invite: { label: "Study Circle invitations", roles: ["student"] },
    link_request: { label: "Parent link requests", roles: ["student"] },
    parent_observing: { label: "A parent is watching a session", roles: ["student", "tutor"] },
    quiz: { label: "New quizzes", roles: ["student"] },
    grade: { label: "Quiz results", roles: ["student", "parent"] },
    quiz_submitted: { label: "Students submitted a quiz", roles: ["tutor"] },
    circle_message: { label: "Study Circle messages", roles: ["tutor"] },
    payment: { label: "Invoices and payments", roles: ["parent", "student", "tutor"] },
    support: { label: "Help & support replies", roles: ["parent", "student", "tutor", "admin", "super_admin"] },
    account: { label: "Account updates", roles: ["parent", "student", "tutor", "admin", "super_admin"] }
  };
  const KIND_ICON = { session_started: "🟢", session_ended: "🔵", session_missed: "🔴", lesson_reminder: "🟡", homework_submitted: "📘", homework_reviewed: "✅", approval_needed: "🛡️", circle_invite: "👥", link_request: "🔗", parent_observing: "👀", circle_message: "💬", payment: "💳", quiz: "📝", grade: "🏅", quiz_submitted: "📥", support: "🛟", account: "ℹ️" };
  const timeAgo = function (d) {
    const s = Math.max(0, (Date.now() - new Date(d)) / 1000);
    if (s < 60) return "just now"; if (s < 3600) return Math.floor(s / 60) + " min ago"; if (s < 86400) return Math.floor(s / 3600) + " h ago";
    return fmtDay(d);
  };
  function noteItem(n) {
    return '<li class="note' + (n.read_at ? "" : " unread") + '"><button type="button" class="note-btn" data-note="' + esc(n.id) + '" data-link="' + esc(n.link) + '">' +
      '<span class="note-icon" aria-hidden="true">' + (KIND_ICON[n.kind] || "🔔") + '</span><span class="note-text"><span class="note-title">' + esc(n.title) + "</span>" +
      (n.body ? '<span class="note-body">' + esc(n.body) + "</span>" : "") + '<span class="note-time">' + esc(timeAgo(n.created_at)) + (n.read_at ? "" : ' · <span class="note-new">new</span>') + "</span></span></button></li>";
  }
  async function refreshBell() {
    if (!state.me) return;
    try {
      const n = await DB.rpc("unread_count", {});
      $("bell-count").hidden = !n;
      $("bell-count").textContent = n > 99 ? "99+" : String(n);
      $("bell-label").textContent = n ? "Notifications, " + n + " unread" : "Notifications";
    } catch (e) {}
  }
  async function openBell() {
    const panel = $("bell-panel");
    panel.hidden = false; $("bell").setAttribute("aria-expanded", "true");
    panel.innerHTML = '<p class="app-loading">Loading…</p>';
    try {
      const rows = await DB.select("notifications", "select=*&order=created_at.desc&limit=8");
      panel.innerHTML = '<div class="bell-head"><strong>Notifications</strong><button type="button" class="link-btn" data-bell="read-all">Mark all read</button></div>' +
        (rows.length ? '<ul class="notes">' + rows.map(noteItem).join("") + "</ul>" : '<p class="empty">You\'re all caught up.</p>') +
        '<a class="bell-all" href="#notifications">Open Notification Center</a>';
    } catch (e) { panel.innerHTML = '<p class="empty">' + esc(e.message) + "</p>"; }
  }
  function closeBell() { $("bell-panel").hidden = true; $("bell").setAttribute("aria-expanded", "false"); }
  $("bell").addEventListener("click", function (e) { e.stopPropagation(); if ($("bell-panel").hidden) openBell(); else closeBell(); });
  document.addEventListener("click", function (e) { if (!e.target.closest(".bell-wrap")) closeBell(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !$("bell-panel").hidden) { closeBell(); $("bell").focus(); } });
  async function openNote(btn) {
    const id = btn.dataset.note, link = btn.dataset.link;
    try { await DB.update("notifications", "id=eq." + q(id) + "&read_at=is.null", { read_at: new Date().toISOString() }); } catch (e) {}
    closeBell(); refreshBell();
    if (link) { location.hash = link; if (location.hash === link) route(); } else if (state.section === "notifications") rerender();
  }
  document.addEventListener("click", async function (e) {
    const nb = e.target.closest(".note-btn");
    if (nb) { openNote(nb); return; }
    const rb = e.target.closest('[data-bell="read-all"]');
    if (rb) { await DB.rpc("mark_all_read", {}).catch(function () {}); refreshBell(); if (!$("bell-panel").hidden) openBell(); if (state.section === "notifications") rerender(); }
  });
  setInterval(function () { if (!document.hidden) refreshBell(); }, 30000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) refreshBell(); });

  // Browser push
  function b64uBytes(s) {
    const pad = "=".repeat((4 - (s.length % 4)) % 4);
    const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, function (c) { return c.charCodeAt(0); });
  }
  const pushSupported = function () { return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window; };
  async function currentPush() {
    if (!pushSupported()) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? reg.pushManager.getSubscription() : null;
  }
  async function enablePush() {
    if (!pushSupported()) throw new Error("This browser doesn't support push notifications. On iPhone, add SmartShare to your Home Screen first.");
    const perm = await Notification.requestPermission();
    if (perm !== "granted") throw new Error("Notifications are blocked for this site. Allow them in your browser's site settings, then try again.");
    const reg = await navigator.serviceWorker.register("sw.js");
    await navigator.serviceWorker.ready;
    let key = await DB.rpc("push_public_key", {});
    if (!key) {
      const r = await fetch(window.SSC_CONFIG.supabaseUrl + "/functions/v1/notify-dispatch?init=1");
      key = (await r.json()).publicKey;
    }
    let sub = await reg.pushManager.getSubscription();
    if (sub) {
      const mine = await DB.select("push_subscriptions", "select=id&endpoint=eq." + q(sub.endpoint));
      if (mine.length) return;           // already on for this account
      await sub.unsubscribe();           // left over from someone else on this browser
    }
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(key) });
    const j = sub.toJSON();
    await DB.insert("push_subscriptions", { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, user_agent: navigator.userAgent.slice(0, 300) });
  }
  async function disablePush() {
    const sub = await currentPush();
    if (!sub) return;
    await DB.remove("push_subscriptions", "endpoint=eq." + q(sub.endpoint)).catch(function () {});
    await sub.unsubscribe();
  }

  sections.notifications = async function () {
    const [rows, prefs, mySubs, sub] = await Promise.all([
      DB.select("notifications", "select=*&order=created_at.desc&limit=60"),
      DB.select("notification_prefs", "select=*"),
      DB.select("push_subscriptions", "select=id"),
      currentPush().catch(function () { return null; })
    ]);
    let pushOnHere = false;
    if (sub) { const m = await DB.select("push_subscriptions", "select=id&endpoint=eq." + q(sub.endpoint)).catch(function () { return []; }); pushOnHere = m.length > 0; }
    const roles = state.roles.length ? state.roles : ["student"];
    const kinds = Object.keys(KINDS).filter(function (k) { return KINDS[k].roles.some(function (r) { return roles.indexOf(r) >= 0; }); });
    const pref = {}; prefs.forEach(function (p) { pref[p.kind] = p; });
    const phone = state.profile.phone || "";
    const unread = rows.filter(function (n) { return !n.read_at; }).length;
    const cell = function (k, ch, dflt) {
      const v = pref[k] ? pref[k][ch] : dflt;
      return '<td><input type="checkbox" name="' + k + "." + ch + '"' + (v ? " checked" : "") + (ch === "sms" && !phone ? " disabled" : "") + ' aria-label="' + esc(KINDS[k].label + ", " + { in_app: "in-app", email: "email", push: "browser push", sms: "text message" }[ch]) + '"></td>';
    };
    return head("Notification Center", unread ? unread + " unread" : "You're all caught up.", unread ? '<button class="btn btn-outline" type="button" data-bell="read-all">Mark all read</button>' : "") + '<div class="stack">' +
      card("History", rows.length ? '<ul class="notes notes-page">' + rows.map(noteItem).join("") + "</ul>" : empty("No notifications yet.")) +
      card("What you get, and where", '<form data-form="prefs"><div class="table-wrap"><table class="prefs-table"><caption class="sr-only">Notification settings</caption><thead><tr><th scope="col">Notification</th><th scope="col">In app</th><th scope="col">Email</th><th scope="col">Browser</th><th scope="col">Text (SMS)</th></tr></thead><tbody>' +
        kinds.map(function (k) { return '<tr><th scope="row">' + esc(KINDS[k].label) + "</th>" + cell(k, "in_app", true) + cell(k, "email", true) + cell(k, "push", true) + cell(k, "sms", false) + "</tr>"; }).join("") +
        '</tbody></table></div><button class="btn btn-primary mt-20" type="submit">Save settings</button></form>') +
      '<div class="grid grid-2">' +
      card("Browser notifications", (!pushSupported() ? "<p>This browser doesn't support push notifications.</p>"
        : pushOnHere ? '<p><span class="pill ok">On for this browser</span></p><button class="btn btn-outline" type="button" data-action="push-off">Turn off on this browser</button>'
        : "<p>Get alerts on this device even when SmartShare isn't open. Your browser will ask for permission.</p>" + '<button class="btn btn-primary" type="button" data-action="push-on">Turn on browser notifications</button>') +
        (mySubs.length ? '<p class="hint mt-8">' + mySubs.length + " device" + (mySubs.length === 1 ? "" : "s") + " signed up for push.</p>" : "")) +
      card("Text messages (optional)", '<form data-form="phone"><div class="field"><label for="ph">Mobile number</label><input class="input" id="ph" name="phone" type="tel" autocomplete="tel" placeholder="+12125551234" value="' + esc(phone) + '"><span class="hint">Include the country code. Message and data rates may apply. Remove the number to stop all texts.</span></div><button class="btn btn-primary" type="submit">' + (phone ? "Update number" : "Save number") + "</button></form>") +
      "</div></div>";
  };

  // ---------------- ACCOUNT & SECURITY (everyone) ----------------
  sections.account = async function () {
    const p = state.profile, u = A.user || {};
    const factor = A.verifiedFactor();
    const roles = state.roles.map(function (r) { return '<span class="role-chip ' + r + '">' + esc(ROLE_INFO[r].label) + "</span>"; }).join("") || '<span class="hint">No active role</span>';
    return head("Account & security", u.email || "") + '<div class="stack">' +
      card("Profile", '<form data-form="profile" class="form-grid">' +
        '<div class="field"><label for="ac-name">Full name</label><input class="input" id="ac-name" name="full_name" maxlength="80" value="' + esc(p.full_name) + '" required></div>' +
        '<div class="field"><label for="ac-school">School or organization</label><input class="input" id="ac-school" name="school" maxlength="120" value="' + esc(p.school) + '"></div>' +
        '<div class="field full"><label for="ac-bio">About you</label><textarea class="input" id="ac-bio" name="bio" maxlength="1000" rows="3">' + esc(p.bio) + "</textarea></div>" +
        '<div class="full"><button class="btn btn-primary" type="submit">Save profile</button></div></form>') +
      levelSelfCard() +
      card("Your roles", '<p>' + roles + "</p>" +
        '<div class="row">' + (!has("student") ? '<button class="btn btn-outline btn-sm" type="button" data-action="add-role" data-role="student">Add Student role</button>' : "") +
        (!has("parent") ? '<button class="btn btn-outline btn-sm" type="button" data-action="add-role" data-role="parent">Add Parent role</button>' : "") +
        (!has("tutor") && !state.pendingApp && has("student") ? '<a class="btn btn-outline btn-sm" href="#student/apply">Apply to be a Professional (Tutor)</a>' : "") +
        '</div><p class="hint mb-0">Professionals (tutors) are approved by an admin. Admin access can only be granted by a super admin.</p>') +
      card("Two-factor authentication", factor
        ? '<p><span class="pill ok">On</span> Each sign-in asks for the 6-digit code from Microsoft Authenticator.</p>' +
          (isStaff() ? '<p class="hint">Administrators must keep two-factor authentication on.</p>' : "") +
          '<button class="btn btn-outline" type="button" data-action="mfa-disable" data-id="' + esc(factor.id) + '">Turn off two-factor</button>'
        : "<p>Add a second step to sign-in with <strong>Microsoft Authenticator</strong>. Other authenticator apps that show 6-digit codes work too." + (isStaff() ? " <strong>Required for administrators.</strong>" : "") + "</p>" +
          '<button class="btn btn-primary" type="button" data-action="mfa-enroll">Set up two-factor</button>') +
      card("Password", '<form data-form="password" class="form-grid">' +
        '<div class="field"><label for="pw-new">New password</label><input class="input" id="pw-new" name="password" type="password" autocomplete="new-password" minlength="10" required></div>' +
        '<div class="field"><label for="pw-confirm">Confirm</label><input class="input" id="pw-confirm" name="confirm" type="password" autocomplete="new-password" required></div>' +
        '<div class="full"><button class="btn btn-primary" type="submit">Change password</button> <span class="hint">At least 10 characters with letters and numbers.</span></div></form>') +
      card("Email", '<form data-form="email" class="row"><label for="em-new">New email</label><input class="input" id="em-new" name="email" type="email" placeholder="New email address" required><button class="btn btn-primary" type="submit">Change email</button></form><p class="hint mb-0">We\'ll send confirmation links before the change takes effect.</p>') +
      card("Sessions", '<p>Signed in on a shared or lost device? Sign out everywhere.</p><button class="btn btn-danger" type="button" data-action="signout-all">Sign out of all devices</button>') +
      "</div>";
  };

  // =====================================================================
  // Actions (buttons)
  // =====================================================================
  view.addEventListener("click", async function (e) {
    const b = e.target.closest("[data-action]");
    if (!b) return;
    const d = b.dataset;
    switch (d.action) {
      case "request-tutor": openModal(requestForm(d.id, d.name)); break;
      case "cancel-request":
        if (await ask("Cancel this request?") && await act(function () { return DB.rpc("cancel_request", { _request: d.id }); }, "Request cancelled")) rerender();
        break;
      case "respond":
        if (await act(function () { return DB.rpc("respond_to_request", { _request: d.id, _accept: d.accept === "1" }); }, d.accept === "1" ? "Request accepted. Schedule the lesson next." : "Request declined")) rerender();
        break;
      case "schedule":
        openModal('<form data-form="schedule"><h2 id="modal-title">Schedule a lesson</h2><input type="hidden" name="request" value="' + esc(d.id) + '">' +
          '<div class="field"><label for="sl-title">Lesson title</label><input class="input" id="sl-title" name="title" maxlength="120" value="' + esc(d.subject) + '" required></div>' +
          '<div class="field"><label for="sl-when">Date and time</label><input class="input" id="sl-when" name="starts_at" type="datetime-local" required></div>' +
          '<div class="field"><label for="sl-min">Length</label><select class="input" id="sl-min" name="minutes"><option value="30">30 minutes</option><option value="45">45 minutes</option><option value="60" selected>1 hour</option><option value="90">1.5 hours</option><option value="120">2 hours</option></select></div>' +
          '<p class="hint">A private meeting is created for you and the student. For students under 18, a parent approves the time first.</p><div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">Schedule</button></div></form>');
        break;
      case "lesson-status":
        if (d.status === "cancelled" && !await ask("Cancel this lesson? The student and their parents are told.")) return;
        if (await act(function () { return DB.rpc("set_lesson_status", { _lesson: d.id, _status: d.status }); }, "Lesson updated")) rerender();
        break;
      case "lesson-report": openModal(completeForm(d.id, d.title)); break;
      case "lesson-propose": openModal(proposeForm(d.id)); break;
      case "cal-move": {
        const m = state.calMonth || new Date();
        state.calMonth = d.step === "0" ? (function () { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), 1); })() : new Date(m.getFullYear(), m.getMonth() + Number(d.step), 1);
        rerender();
        break;
      }
      case "cal-open": { const e = state.calEvents && state.calEvents[d.key]; if (e) openModal(evModal(e)); break; }
      case "report-csv": if (state.report) reportCsv(state.report); break;
      case "report-print": window.print(); break;
      case "submit-assignment": openModal(submitForm(d)); break;
      case "delete-assignment":
        if (await ask("Delete this assignment? Submitted homework stays with the student.") && await act(function () { return DB.remove("assignments", "id=eq." + q(d.id)); }, "Assignment deleted")) rerender();
        break;
      case "circle-session":
        openModal('<form data-form="circle-session"><h2 id="modal-title">Schedule a session</h2><input type="hidden" name="circle" value="' + esc(d.id) + '">' +
          '<div class="field"><label for="cs-title">Title</label><input class="input" id="cs-title" name="title" maxlength="120" value="' + esc(d.name) + '" required></div>' +
          '<div class="field"><label for="cs-when">Date and time</label><input class="input" id="cs-when" name="starts_at" type="datetime-local" required></div>' +
          '<div class="field"><label for="cs-min">Length</label><select class="input" id="cs-min" name="minutes"><option value="30">30 minutes</option><option value="45">45 minutes</option><option value="60" selected>1 hour</option><option value="90">1.5 hours</option><option value="120">2 hours</option></select></div>' +
          '<p class="hint">Members and their parents get a reminder 30 minutes before.</p><div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">Schedule</button></div></form>');
        break;
      case "lesson-notes":
        openModal('<form data-form="lesson-notes"><h2 id="modal-title">Lesson notes</h2><input type="hidden" name="id" value="' + esc(d.id) + '"><div class="field"><label for="ln">Notes (shared with the student)</label><textarea class="input" id="ln" name="notes" maxlength="4000" rows="6">' + esc(d.notes) + '</textarea></div><div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">Save</button></div></form>');
        break;
      case "feedback":
        openModal('<form data-form="feedback"><h2 id="modal-title">Feedback</h2><input type="hidden" name="id" value="' + esc(d.id) + '"><div class="field"><label for="fb">Feedback for the student</label><textarea class="input" id="fb" name="feedback" maxlength="4000" rows="6">' + esc(d.feedback) + '</textarea></div><div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">Save feedback</button></div></form>');
        break;
      case "open-file":
        await act(async function () {
          // A 60-second link; files a browser could run or render oddly are downloaded instead of opened.
          const viewable = /\.(pdf|png|jpe?g|webp|mp4|webm|mp3)$/i.test(d.path);
          const url = await ST.signedUrl(d.bucket, d.path, 60, !viewable);
          window.open(url, "_blank", "noopener");
        });
        break;
      case "delete-homework":
        if (!await ask("Delete this homework and its file?")) return;
        if (await act(async function () { await ST.remove("homework", d.path); await DB.remove("homework", "id=eq." + q(d.id)); }, "Deleted")) rerender();
        break;
      case "delete-recording":
        if (!await ask("Delete this recording for everyone?")) return;
        if (await act(async function () { await ST.remove("recordings", d.path); await DB.remove("recordings", "id=eq." + q(d.id)); }, "Recording deleted")) rerender();
        break;
      case "invite":
        openModal('<form data-form="invite"><h2 id="modal-title">Invite to “' + esc(d.title) + '”</h2><input type="hidden" name="id" value="' + esc(d.id) + '"><div class="field"><label for="iv">Their email</label><input class="input" id="iv" name="email" type="email" required><span class="hint">They need a SmartShare account. Only invited people can join a private meeting.</span></div><div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Done</button><button class="btn btn-primary" type="submit">Invite</button></div></form>');
        break;
      case "copy-link": {
        const link = new URL("meeting.html?room=" + d.code, location.href).href;
        try { await navigator.clipboard.writeText(link); toast("Link copied"); } catch (err) { toast(link); }
        break;
      }
      case "delete-meeting":
        if (await ask("Delete this meeting? Its recordings are deleted too.") && await act(function () { return DB.remove("meetings", "id=eq." + q(d.id)); }, "Meeting deleted")) rerender();
        break;
      case "add-role":
        if (await act(function () { return DB.rpc("add_self_role", { _role: d.role }); }, "Role added")) { await loadIdentity(); location.hash = "#" + d.role + "/home"; route(); }
        break;
      case "user-status":
        if (d.status === "suspended" && !await ask("Suspend " + d.name + "? They lose access to everything until reactivated.")) return;
        if (await act(function () { return DB.rpc("set_user_status", { _target: d.id, _status: d.status }); }, d.status === "suspended" ? "Account suspended" : "Account reactivated")) refreshUsers();
        break;
      case "revoke-staff":
        if (!await ask("Remove " + ROLE_INFO[d.role].label + " access from " + d.name + "?")) return;
        if (await act(function () { return DB.rpc("set_user_role", { _target: d.id, _role: d.role, _enabled: false }); }, "Access removed")) rerender();
        break;
      case "review":
        openModal('<form data-form="review"><h2 id="modal-title">' + (d.approve === "1" ? "Approve tutor" : "Reject application") + '</h2><input type="hidden" name="id" value="' + esc(d.id) + '"><input type="hidden" name="approve" value="' + esc(d.approve) + '">' +
          '<div class="field"><label for="rv">Note to the applicant (optional)</label><textarea class="input" id="rv" name="note" maxlength="500" rows="3"></textarea></div><div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Cancel</button><button class="btn ' + (d.approve === "1" ? "btn-primary" : "btn-danger") + '" type="submit">' + (d.approve === "1" ? "Approve" : "Reject") + "</button></div></form>");
        break;
      case "export-users": exportUsers(); break;
      case "mfa-enroll": enrollMfa(); break;
      case "mfa-verify":
        openModal('<form data-form="mfa-verify"><h2 id="modal-title">Verify it\'s you</h2><div class="field"><label for="mv">6-digit code from Microsoft Authenticator</label><input class="input otp" id="mv" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></div><div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">Verify</button></div></form>');
        break;
      case "mfa-disable":
        if (isStaff() && !await ask("Administrators must use two-factor. Turning it off blocks your admin tools. Continue?")) return;
        if (A.aal() !== "aal2") { toast("Verify with your current code first."); b.dataset.action = "mfa-verify"; b.click(); b.dataset.action = "mfa-disable"; return; }
        if (await act(function () { return A.unenroll(d.id); }, "Two-factor turned off")) rerender();
        break;
      case "pick-child":
        state.childId = d.id; SSC.store("child", d.id);
        break;
      case "unlink":
        if (!await ask("Remove the link with " + d.name + "?")) return;
        if (await act(function () { return DB.rpc("unlink_family", { _other: d.id }); }, "Link removed")) { await loadIdentity(); rerender(); }
        break;
      case "link-respond":
        if (await act(function () { return DB.rpc("respond_link_request", { _request: d.id, _accept: d.accept === "1" }); }, d.accept === "1" ? "Parent linked" : "Request closed")) { await loadIdentity(); route(); }
        break;
      case "new-circle": openModal(circleForm(null)); break;
      case "circle-edit": openModal(circleForm({ id: d.id, name: d.name, subject: d.subject, description: d.description })); break;
      case "circle-delete":
        if (await ask("Delete this Study Circle for everyone in it?") && await act(function () { return DB.rpc("delete_circle", { _circle: d.id }); }, "Circle deleted")) rerender();
        break;
      case "circle-respond":
        if (await act(function () { return DB.rpc("respond_circle_invite", { _circle: d.circle, _student: d.student, _accept: d.accept === "1" }); }, d.accept === "1" ? "Approved" : "Declined")) rerender();
        break;
      case "circle-remove":
        if (await ask("Remove " + d.name + " from this circle?") && await act(function () { return DB.rpc("remove_circle_member", { _circle: d.circle, _student: d.student }); }, "Removed")) rerender();
        break;
      case "circle-add-child":
        openModal('<form data-form="circle-add-child"><h2 id="modal-title">Add a child</h2><input type="hidden" name="circle" value="' + esc(d.circle) + '"><div class="field"><label for="ac-child">Child</label><select class="input" id="ac-child" name="child">' +
          children().map(function (k) { return '<option value="' + esc(k.id) + '">' + esc(k.full_name || "My child") + "</option>"; }).join("") + '</select></div><div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">Add</button></div></form>');
        break;
      case "push-on":
        if (await act(enablePush, "Browser notifications are on")) rerender();
        break;
      case "push-off":
        if (await act(disablePush, "Browser notifications are off for this browser")) rerender();
        break;
      case "signout-all":
        if (!await ask("Sign out of every device, including this one?")) return;
        await A.signOut("global"); location.replace("auth.html");
        break;
    }
  });

  view.addEventListener("change", async function (e) {
    if (e.target.matches("[data-child-pick]")) { state.childId = e.target.value; SSC.store("child", state.childId); rerender(); return; }
    const t = e.target.closest("[data-role-toggle]");
    if (!t) return;
    const role = t.dataset.roleToggle, on = t.checked;
    if ((role === "admin" || role === "super_admin") && on && !await ask("Give " + ROLE_INFO[role].label + " access to this user?")) { t.checked = false; return; }
    t.disabled = true;
    const ok = await act(function () { return DB.rpc("set_user_role", { _target: t.dataset.id, _role: role, _enabled: on }); }, (on ? "Added " : "Removed ") + ROLE_INFO[role].label);
    if (!ok) t.checked = !on;
    refreshUsers();
  });
  async function refreshUsers() {
    const box = $("users-table");
    if (box) { try { box.innerHTML = await usersTable(); } catch (err) { toast(err.message); } }
    else rerender();
  }

  function exportUsers() {
    const rows = state.lastUsers || [];
    const cell = function (x) { let s = String(x == null ? "" : x); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
    const lines = [["Name", "Email", "Roles", "Status", "2FA", "Created", "Last sign-in"].map(cell).join(",")].concat(rows.map(function (u) {
      return [u.full_name, u.email, (u.roles || []).join(" "), u.status, u.mfa_enabled ? "on" : "off", fmtDay(u.created_at), u.last_sign_in_at ? fmtDay(u.last_sign_in_at) : "never"].map(cell).join(",");
    }));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
    a.download = "smartshare-users-" + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  async function enrollMfa() {
    let f;
    try { f = await A.enrollTotp(); } catch (err) { toast(err.message); return; }
    openModal('<form data-form="mfa-confirm"><h2 id="modal-title">Set up two-factor</h2><input type="hidden" name="id" value="' + esc(f.id) + '">' +
      "<p>We recommend <strong>Microsoft Authenticator</strong> (free for iPhone and Android).</p>" +
      "<ol class=\"step-list\"><li>Open Microsoft Authenticator and tap <strong>+</strong> (Add account).</li>" +
      "<li>Choose <strong>Other account (Google, Facebook, etc.)</strong>.</li>" +
      "<li>Scan this QR code. \u201cSmartShare Classroom\u201d appears in the app.</li>" +
      "<li>Type the 6-digit code it shows below.</li></ol>" +
      '<img class="qr mt-20" alt="QR code for Microsoft Authenticator" src="' + esc(f.totp.qr_code) + '">' +
      (f.totp.uri ? '<p class="mt-20"><a class="btn btn-outline btn-sm" href="' + esc(f.totp.uri) + '">On this phone? Open in Microsoft Authenticator</a></p>' : "") +
      '<p class="hint mt-20">Can\'t scan? In Microsoft Authenticator, choose <strong>Enter code manually</strong> and type this key:</p><p class="secret">' + esc(f.totp.secret) + "</p>" +
      '<div class="field"><label for="mc">6-digit code</label><input class="input otp" id="mc" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></div>' +
      '<div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">Turn on</button></div></form>');
  }

  // =====================================================================
  // Forms
  // =====================================================================
  async function onSubmit(e) {
    const form = e.target.closest("form[data-form]");
    if (!form) return;
    e.preventDefault();
    const invalid = Array.from(form.elements).filter(function (el) { return el.willValidate && !el.checkValidity(); });
    if (invalid.length) { showErrors(form, invalid); return; }
    clearErrors(form);
    const f = Object.fromEntries(new FormData(form).entries());
    const btn = form.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    try { await FORMS[form.dataset.form](f, form); }
    catch (err) {
      // Server or rule errors are announced at the top of the form (and stay visible), not only in a pop-up.
      if (document.contains(form)) showErrors(form, [], err.message || "Something went wrong.");
      else toast(err.message || "Something went wrong.");
    }
    finally { if (btn) btn.disabled = false; }
  }
  view.addEventListener("submit", onSubmit);
  $("modal-body").addEventListener("submit", onSubmit);
  view.addEventListener("input", onFieldInput); view.addEventListener("change", onFieldInput);
  $("modal-body").addEventListener("input", onFieldInput); $("modal-body").addEventListener("change", onFieldInput);

  const subjectsList = function (s) { return String(s || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 15); };
  const FORMS = {
    request: async function (f) {
      if (!f.subject.trim()) throw new Error("Please enter a subject.");
      const row = { subject: f.subject.trim().slice(0, 80), details: (f.details || "").trim().slice(0, 2000), preferred_time: (f.preferred_time || "").trim().slice(0, 120) };
      if (f.child) {
        await DB.rpc("request_tutoring_for_child", { _child: f.child, _subject: row.subject, _details: row.details, _preferred_time: row.preferred_time, _tutor: f.tutor_id || null });
        state.childId = f.child; SSC.store("child", f.child);
        closeModal(); toast("Request sent. Your child can see it too.");
        location.hash = "#parent/requests"; route(); return;
      }
      if (f.tutor_id) row.tutor_id = f.tutor_id;
      await DB.insert("tutoring_requests", row);
      closeModal(); toast("Request sent");
      location.hash = "#student/requests"; route();
    },
    schedule: async function (f) {
      const l = await DB.rpc("schedule_lesson", { _request: f.request, _title: f.title, _starts_at: new Date(f.starts_at).toISOString(), _minutes: Number(f.minutes) || 60 });
      closeModal(); toast(l && l.status === "pending_parent" ? "Sent to the parent for approval." : "Lesson scheduled. The student can now see it.");
      location.hash = "#tutor/lessons"; route();
    },
    "lesson-notes": async function (f) {
      await DB.update("lessons", "id=eq." + q(f.id), { notes: f.notes.slice(0, 4000) });
      closeModal(); toast("Notes saved"); rerender();
    },
    feedback: async function (f) {
      await DB.rpc("give_feedback", { _homework: f.id, _feedback: f.feedback });
      closeModal(); toast("Feedback saved"); rerender();
    },
    homework: async function (f, form) {
      const file = form.querySelector('input[type="file"]').files[0];
      if (!file) throw new Error("Choose a file.");
      if (file.size > 10 * 1024 * 1024) throw new Error("Files must be 10 MB or smaller.");
      const path = state.me.id + "/" + uuid() + "-" + safeFileName(file.name);
      const upRes = await ST.upload("homework", path, file);
      try {
        const row = { title: f.title.trim().slice(0, 120), note: (f.note || "").slice(0, 2000), file_path: path, file_name: file.name.slice(0, 200) };
        if (f.tutor_id) row.tutor_id = f.tutor_id;
        if (f.assignment_id) row.assignment_id = f.assignment_id;
        await DB.insert("homework", row);
      } catch (err) { await ST.remove("homework", path).catch(function () {}); throw err; }
      if (f.assignment_id) closeModal();
      toast((f.assignment_id ? "Submitted" : "Homework uploaded") + (upRes.status === "clean" ? ". Virus check passed." : ".")); rerender();
    },
    propose: async function (f) {
      await DB.rpc("propose_reschedule", { _lesson: f.id, _starts_at: new Date(f.starts_at).toISOString() });
      closeModal(); toast("New time sent. Nothing changes until it's accepted."); rerender();
    },
    "complete-lesson": async function (f) {
      await DB.rpc("complete_lesson", { _lesson: f.id, _feedback: f.feedback || "", _recommendation: f.recommendation || "", _progress: Number(f.progress) || null });
      closeModal(); toast("Lesson completed. The report was shared."); rerender();
    },
    assignment: async function (f, form) {
      const t = String(f.target || "");
      await DB.rpc("create_assignment", { _title: f.title, _subject: f.subject || "", _instructions: f.instructions || "", _due: f.due ? new Date(f.due).toISOString() : null,
        _student: t.indexOf("s:") === 0 ? t.slice(2) : null, _circle: t.indexOf("c:") === 0 ? t.slice(2) : null });
      form.reset(); toast("Assigned"); rerender();
    },
    "circle-session": async function (f) {
      await DB.rpc("schedule_circle_session", { _circle: f.circle, _title: f.title, _starts_at: new Date(f.starts_at).toISOString(), _minutes: Number(f.minutes) || 60 });
      closeModal(); toast("Session scheduled"); rerender();
    },
    "link-request": async function (f, form) {
      const msg = await DB.rpc("request_child_link", { _email: f.email });
      form.reset(); toast(msg); rerender();
    },
    "birth-date": async function (f) {
      await DB.rpc("set_birth_date", { _d: f.birth_date });
      toast("Saved"); await loadIdentity(); route();
    },
    "child-settings": async function (f, form) {
      const box = function (k) { return !!form.querySelector('input[name="' + k + '"]').checked; };
      await DB.rpc("set_child_settings", { _child: f.child, _s: {
        circle_mode: f.circle_mode, allowed_subjects: subjectsList(f.allowed_subjects).slice(0, 20),
        allow_meetings: box("allow_meetings"), allow_camera: box("allow_camera"), allow_microphone: box("allow_microphone"),
        allow_screen_share: box("allow_screen_share"), allow_chat: box("allow_chat"), allow_files: box("allow_files") } });
      toast("Settings saved");
    },
    circle: async function (f) {
      if (f.id) await DB.rpc("update_circle", { _circle: f.id, _name: f.name, _subject: f.subject, _description: f.description || "" });
      else await DB.rpc("create_circle", { _name: f.name, _subject: f.subject, _description: f.description || "", _tutor: f.tutor || null, _child: f.child || null });
      closeModal(); toast(f.id ? "Circle saved" : "Circle created"); rerender();
    },
    "circle-invite": async function (f, form) {
      const msg = await DB.rpc("invite_to_circle", { _circle: f.circle, _email: f.email });
      form.reset(); toast(msg); rerender();
    },
    "circle-add-child": async function (f) {
      await DB.rpc("add_child_to_circle", { _circle: f.circle, _child: f.child });
      closeModal(); toast("Added"); rerender();
    },
    prefs: async function (f, form) {
      const rows = {};
      form.querySelectorAll('input[type="checkbox"]').forEach(function (c) {
        const parts = c.name.split("."), k = parts[0];
        rows[k] = rows[k] || { user_id: state.me.id, kind: k, in_app: false, email: false, push: false, sms: false };
        rows[k][parts[1]] = c.checked && !c.disabled;
      });
      await DB.upsert("notification_prefs", Object.keys(rows).map(function (k) { return rows[k]; }));
      toast("Notification settings saved");
    },
    phone: async function (f) {
      await DB.rpc("set_phone", { _phone: f.phone || "" });
      toast(f.phone ? "Number saved. Turn on Text (SMS) for the alerts you want." : "Number removed. Texts are off.");
      await loadIdentity(); rerender();
    },
    "join-code": async function (f) {
      const c = SSC.cleanRoomCode(f.code);
      if (!c) throw new Error("Enter a code like abc-defg-hij.");
      location.href = "meeting.html?room=" + c;
    },
    apply: async function (f) {
      const subjects = subjectsList(f.subjects);
      if (!subjects.length) throw new Error("List at least one subject.");
      await DB.rpc("apply_as_tutor", { _subjects: subjects, _qualifications: f.qualifications });
      toast("Application submitted. An admin will review it.");
      await loadIdentity(); rerender();
    },
    profile: async function (f) {
      const vals = { full_name: (f.full_name || "").trim().slice(0, 80) };
      if ("bio" in f) vals.bio = f.bio.slice(0, 1000);
      if ("school" in f) vals.school = f.school.slice(0, 120);
      if ("subjects" in f) vals.subjects = subjectsList(f.subjects);
      await DB.update("profiles", "id=eq." + state.me.id, vals);
      toast("Profile saved"); await loadIdentity();
    },
    meeting: async function (f) {
      await DB.rpc("create_meeting", { _title: f.title, _kind: f.kind, _access: f.access, _scheduled_at: f.scheduled_at ? new Date(f.scheduled_at).toISOString() : null });
      toast("Meeting created. Invite people, then press Start."); rerender();
    },
    invite: async function (f, form) {
      const ok = await DB.rpc("invite_to_meeting", { _meeting: f.id, _email: f.email });
      toast(ok ? "Invited " + f.email : "No SmartShare account uses that email. Ask them to sign up first.");
      if (ok) form.querySelector('input[name="email"]').value = "";
    },
    recording: async function (f, form) {
      const file = form.querySelector('input[type="file"]').files[0];
      if (!file) throw new Error("Choose a file.");
      if (file.size > 50 * 1024 * 1024) throw new Error("Recordings must be 50 MB or smaller.");
      const path = f.meeting_id + "/" + uuid() + "-" + safeFileName(file.name);
      await ST.upload("recordings", path, file);
      try { await DB.insert("recordings", { meeting_id: f.meeting_id, title: f.title.slice(0, 120), file_path: path }); }
      catch (err) { await ST.remove("recordings", path).catch(function () {}); throw err; }
      toast("Recording uploaded"); rerender();
    },
    "user-search": async function (f) { state.userQuery = (f.q || "").trim().slice(0, 80); await refreshUsers(); },
    promote: async function (f) {
      const rows = await DB.rpc("admin_list_users", { _search: f.email.trim() });
      const u = rows.find(function (x) { return x.email.toLowerCase() === f.email.trim().toLowerCase(); });
      if (!u) throw new Error("No account uses that email.");
      if (!await ask("Give " + ROLE_INFO[f.role].label + " access to " + (u.full_name || u.email) + "?")) return;
      await DB.rpc("set_user_role", { _target: u.id, _role: f.role, _enabled: true });
      toast("Access granted"); rerender();
    },
    review: async function (f) {
      await DB.rpc("review_tutor_application", { _application: f.id, _approve: f.approve === "1", _note: f.note || "" });
      closeModal(); toast(f.approve === "1" ? "Professional approved" : "Application rejected"); rerender();
    },
    password: async function (f, form) {
      if (f.password.length < 10 || !/[a-z]/i.test(f.password) || !/\d/.test(f.password)) throw new Error("Use at least 10 characters with letters and numbers.");
      if (f.password !== f.confirm) throw new Error("The passwords don't match.");
      await A.updateUser({ password: f.password });
      form.reset(); toast("Password changed");
    },
    email: async function (f, form) {
      await A.updateUser({ email: f.email.trim() }, "app.html");
      form.reset(); toast("Check both inboxes to confirm the change.");
    },
    "mfa-confirm": async function (f) {
      await A.verifyTotp(f.id, f.code);
      closeModal(); toast("Two-factor authentication is on"); rerender();
    },
    "mfa-verify": async function (f) {
      const factor = A.verifiedFactor();
      if (!factor) throw new Error("Set up two-factor first.");
      await A.verifyTotp(factor.id, f.code);
      closeModal(); toast("Verified"); rerender();
    }
  };

  // =====================================================================
  // STAGE 5: AI tutor, payments, Study Circle messages, support, reports,
  // plans & subscriptions, security and platform settings.
  // =====================================================================
  function money(cents, cur) {
    try { return new Intl.NumberFormat([], { style: "currency", currency: cur || "USD" }).format((cents || 0) / 100); }
    catch (e) { return (cur || "") + " " + ((cents || 0) / 100).toFixed(2); }
  }
  const toCents = function (v) {
    const n = Number(String(v || "").replace(/[^0-9.]/g, ""));
    if (!isFinite(n) || n <= 0) throw new Error("Enter an amount greater than zero.");
    return Math.round(n * 100);
  };
  const settings = function () { return state.settings || {}; };
  const supportSection = function () { return "#" + state.role + "/support"; };
  const csvCell = function (x) { let v = String(x == null ? "" : x); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
  function downloadCsv(name, rows) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + rows.map(function (r) { return r.map(csvCell).join(","); }).join("\r\n")], { type: "text/csv;charset=utf-8" }));
    a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  const statusPill = function (s, map) { const m = map[s] || [s, ""]; return '<span class="pill ' + m[1] + '">' + esc(m[0]) + "</span>"; };
  const INVOICE_STATUS = { due: ["Due", "warn"], reported: ["Paid · waiting for confirmation", ""], paid: ["Paid", "ok"], void: ["Cancelled", "bad"] };
  const TICKET_STATUS = { open: ["Open", "warn"], waiting: ["Waiting for you", ""], resolved: ["Resolved", "ok"] };
  const TICKET_STATUS_STAFF = { open: ["Needs answer", "warn"], waiting: ["Waiting for user", ""], resolved: ["Resolved", "ok"] };
  const CATEGORY = { account: "Account and sign-in", billing: "Payments and invoices", technical: "Technical problem", safety: "Safety concern", other: "Something else" };

  // ---------------- AI tutor ----------------
  async function aiView() {
    const s = settings(), today = new Date().toISOString().slice(0, 10);
    const [use, cs] = await Promise.all([
      DB.select("ai_usage", "select=count&day=eq." + today + "&user_id=eq." + state.me.id).catch(function () { return []; }),
      isMinor() ? DB.select("child_settings", "select=allow_ai&student_id=eq." + state.me.id).catch(function () { return []; }) : Promise.resolve([])
    ]);
    const used = use[0] ? use[0].count : 0, limit = s.ai_daily_limit || 0;
    const parentOff = isMinor() && cs[0] && cs[0].allow_ai === false;
    let body;
    if (!s.ai_tutor_enabled) body = '<div class="notice notice-info">The AI tutor is turned off on this platform right now.</div>';
    else if (parentOff) body = '<div class="notice notice-info">Your parent has turned off the AI tutor for your account. You can still use the Math step solver and ask your professional.</div>';
    else body = '<p>Get step-by-step explanations, a single hint, or a check of your own answer. The AI tutor helps you learn the method. It doesn\'t do your homework for you.</p>' +
      '<progress class="meter mb-8" max="' + esc(Math.max(1, limit)) + '" value="' + esc(Math.min(used, limit)) + '" aria-label="Questions used today"></progress>' +
      '<p class="hint">' + esc(Math.max(0, limit - used) + " of " + limit + " questions left today.") + "</p>" +
      '<a class="btn btn-primary" href="homework.html">Open the AI tutor</a>';
    return head("AI tutor", "Homework help that explains each step.") + '<div class="grid grid-2">' +
      card("Ask a question", body) +
      card("Good to know", '<ul class="plain-list"><li>Questions and answers aren\'t saved. Only the number of questions you ask each day is counted.</li>' +
        "<li>Don't type your name, address or other personal details.</li><li>AI can make mistakes. Check each step, and ask your professional when something doesn't make sense.</li>" +
        (isMinor() ? "<li>Your parent can turn the AI tutor on or off.</li>" : "") + "<li>Follow your school's rules about AI tools.</li></ul>") + "</div>";
  }
  sections["student.ai"] = aiView;

  // ---------------- Payments ----------------
  async function invoiceList(isTutor) {
    const rows = await DB.rpc("my_invoices", {});
    return isTutor ? rows.filter(function (i) { return i.is_tutor; }) : rows.filter(function (i) { return !i.is_tutor; });
  }
  function invoiceItem(i, isTutor) {
    const who = isTutor ? "For " + (i.student_name || "student") : "From " + (i.tutor_name || "professional") + (state.role === "parent" ? " · for " + (i.student_name || "your child") : "");
    let actions = "";
    if (isTutor) {
      if (i.status === "due" || i.status === "reported") actions += '<button class="btn btn-primary btn-sm" type="button" data-action="invoice" data-do="paid" data-id="' + esc(i.id) + '">Mark paid</button>';
      if (i.status === "reported") actions += '<button class="btn btn-outline btn-sm" type="button" data-action="invoice" data-do="not_received" data-id="' + esc(i.id) + '">Not received</button>';
      if (i.status === "due") actions += '<button class="btn btn-outline btn-sm" type="button" data-action="invoice" data-do="void" data-id="' + esc(i.id) + '">Cancel</button>';
    } else if (i.can_report) {
      actions = '<button class="btn btn-primary btn-sm" type="button" data-action="invoice-paid" data-id="' + esc(i.id) + '">I\'ve paid</button>';
    }
    return '<div class="item"><div><div class="t">' + esc(money(i.amount_cents, i.currency)) + " " + statusPill(i.status, INVOICE_STATUS) + '</div>' +
      '<div class="s">' + esc(who) + " · " + esc(i.description) + (i.lesson_title ? " · lesson: " + esc(i.lesson_title) : "") + "</div>" +
      '<div class="s">Sent ' + esc(fmtDay(i.created_at)) + (i.due_on ? " · due " + esc(fmtDay(i.due_on + "T12:00:00")) : "") + (i.paid_at ? " · paid " + esc(fmtDay(i.paid_at)) : "") + "</div></div>" +
      (actions ? '<div class="actions">' + actions + "</div>" : "") + "</div>";
  }
  sections["tutor.payments"] = async function () {
    const s = settings();
    const [rows, lessons, circs] = await Promise.all([
      invoiceList(true),
      DB.select("lessons", "select=id,title,starts_at,student_id,status&tutor_id=eq." + state.me.id + "&status=neq.cancelled&order=starts_at.desc&limit=100"),
      circles()
    ]);
    const studentIds = Array.from(new Set(lessons.map(function (l) { return l.student_id; }).concat([].concat.apply([], circs.filter(function (c) { return c.tutor_id === state.me.id; })
      .map(function (c) { return c.members.filter(function (m) { return m.status === "active"; }).map(function (m) { return m.student_id; }); })))));
    const n = await names(studentIds);
    const invoiced = {}; rows.forEach(function (i) { if (i.lesson_id && i.status !== "void") invoiced[i.lesson_id] = true; });
    const due = rows.filter(function (i) { return i.status === "due" || i.status === "reported"; }).reduce(function (a, i) { return a + i.amount_cents; }, 0);
    const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
    const paid = rows.filter(function (i) { return i.status === "paid" && new Date(i.paid_at) >= monthStart; }).reduce(function (a, i) { return a + i.amount_cents; }, 0);
    const form = !s.payments_enabled ? '<div class="notice notice-info">Invoices are turned off on this platform right now.</div>'
      : studentIds.length ? '<form data-form="invoice" class="form-grid">' +
        '<div class="field"><label for="iv-student">Student</label><select class="input" id="iv-student" name="student" required>' +
          studentIds.map(function (id) { return '<option value="' + esc(id) + '">' + esc(n[id] || "Student") + "</option>"; }).join("") + "</select></div>" +
        '<div class="field"><label for="iv-lesson">Lesson (optional)</label><select class="input" id="iv-lesson" name="lesson"><option value="">Not for one lesson</option>' +
          lessons.filter(function (l) { return !invoiced[l.id]; }).map(function (l) { return '<option value="' + esc(l.id) + '" data-student="' + esc(l.student_id) + '">' + esc((n[l.student_id] || "Student") + " · " + l.title + " · " + fmtDay(l.starts_at)) + "</option>"; }).join("") + "</select></div>" +
        '<div class="field"><label for="iv-desc">Description</label><input class="input" id="iv-desc" name="description" maxlength="200" required placeholder="e.g. Math lesson, 1 hour"></div>' +
        '<div class="field"><label for="iv-amt">Amount (' + esc(s.currency || "USD") + ')</label><input class="input" id="iv-amt" name="amount" inputmode="decimal" required placeholder="40.00"></div>' +
        '<div class="field"><label for="iv-due">Due date (optional)</label><input class="input" id="iv-due" name="due" type="date"></div>' +
        '<div class="full"><button class="btn btn-primary" type="submit">Send invoice</button> <span class="hint">For students under 18, their parents get the invoice.</span></div></form>'
      : empty("You can send invoices once you have students in lessons or Study Circles.");
    return head("Invoices & payments", "Bill your students or their parents. They pay you directly, mark it as paid, and you confirm when it arrives.") +
      '<div class="grid grid-2 mb-20">' + stat(money(due, s.currency), "Waiting to be paid") + stat(money(paid, s.currency), "Received this month") + "</div>" +
      '<div class="stack">' + card("New invoice", form) +
      card("Your invoices", rows.length ? rows.map(function (i) { return invoiceItem(i, true); }).join("") : empty("No invoices yet.")) +
      planSection((await DB.select("subscriptions", "select=*&user_id=eq." + state.me.id).catch(function () { return []; }))[0]) + "</div>";
  };
  async function payerPayments() {
    const s = settings();
    const [rows, sub] = await Promise.all([invoiceList(false), DB.select("subscriptions", "select=*&user_id=eq." + state.me.id).catch(function () { return []; })]);
    const due = rows.filter(function (i) { return i.status === "due"; });
    const total = due.reduce(function (a, i) { return a + i.amount_cents; }, 0);
    return head("Payments", state.role === "parent" ? "Invoices from your children's professionals." : "Invoices from your professionals.") +
      '<div class="notice notice-info mb-20">💳 <span>Pay your professional\'s invoices directly, in the way you agree with them (for example cash or bank transfer). Then press “I\'ve paid” and they confirm it.' + (state.role === "parent" ? " Your SmartShare family plan is paid separately, below." : "") + "</span></div>" +
      '<div class="grid grid-2 mb-20">' + stat(money(total, s.currency), "To pay") + stat(due.length, "Invoices waiting") + "</div>" +
      '<div class="stack">' + card("Invoices", rows.length ? rows.map(function (i) { return invoiceItem(i, false); }).join("") : empty("No invoices yet.")) +
      (state.role === "parent" && window.SSCBilling ? await window.SSCBilling.parentSection() : planSection(sub[0])) + "</div>";
  }
  sections["parent.payments"] = payerPayments;
  sections["student.payments"] = payerPayments;

  // ---------------- Study Circle messages ----------------
  async function messagesView() {
    const list = (await circles()).filter(function (c) {
      return c.tutor_id === state.me.id || c.created_by === state.me.id || c.members.some(function (m) { return m.status === "active"; });
    });
    const intro = state.role === "tutor" ? "Talk with the parents and students in your Study Circles." : state.role === "parent" ? "Talk with your children's professionals inside their Study Circles." : "Messages in your Study Circles. Your parents can read them too.";
    if (!list.length) return head("Messages", intro) + card("No Study Circles yet", empty("Messages happen inside Study Circles. Once you're in an active circle, you can talk here."));
    if (!list.some(function (c) { return c.id === state.circleId; })) state.circleId = list[0].id;
    const t = await DB.rpc("circle_thread", { _circle: state.circleId });
    const c = list.find(function (x) { return x.id === state.circleId; });
    return head("Messages", intro) +
      (list.length > 1 ? '<div class="field mb-20 picker"><label for="msg-circle">Study Circle</label><select class="input" id="msg-circle" data-circle-pick>' +
        list.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === state.circleId ? " selected" : "") + ">" + esc(x.name + " · " + x.subject) + "</option>"; }).join("") + "</select></div>" : "") +
      card(c.name, '<div class="thread" id="thread" aria-live="polite">' + (t.messages.length ? t.messages.map(function (m) {
          return '<div class="msg' + (m.mine ? " mine" : "") + '"><div class="msg-meta"><strong>' + esc(m.mine ? "You" : m.author) + '</strong> <span class="pill">' + esc(m.role) + "</span> · " + esc(timeAgo(m.created_at)) + '</div><div class="msg-body">' + esc(m.body) + "</div></div>";
        }).join("") : empty("No messages yet. Say hello.")) + "</div>" +
        (t.can_post ? '<form data-form="circle-message" class="msg-form"><input type="hidden" name="circle" value="' + esc(c.id) + '"><label class="sr-only" for="msg-body">Message</label><textarea class="input" id="msg-body" name="body" rows="2" maxlength="2000" required placeholder="Write a message"></textarea><button class="btn btn-primary" type="submit">Send</button></form>'
          : '<p class="hint mb-0">' + (isMinor() ? "Your parent has turned off messages for you. You can still read this conversation." : "You can read this conversation.") + "</p>"),
        '<span class="hint">Only this circle\'s professional, students and their parents can see these messages.</span>');
  }
  sections["parent.messages"] = messagesView;
  sections["tutor.messages"] = messagesView;
  sections["student.messages"] = messagesView;

  // ---------------- Help & support (everyone) ----------------
  sections["support"] = async function () {
    const rows = await DB.select("support_tickets", "select=*&user_id=eq." + state.me.id + "&order=updated_at.desc");
    const s = settings();
    return head("Help & support", "Ask the SmartShare team for help. Only administrators can read your request.") + '<div class="stack">' +
      card("New request", '<form data-form="ticket" class="form-grid">' +
        '<div class="field"><label for="tk-subject">Subject</label><input class="input" id="tk-subject" name="subject" minlength="3" maxlength="120" required></div>' +
        '<div class="field"><label for="tk-cat">Topic</label><select class="input" id="tk-cat" name="category">' + Object.keys(CATEGORY).map(function (k) { return '<option value="' + k + '">' + esc(CATEGORY[k]) + "</option>"; }).join("") + "</select></div>" +
        '<div class="field full"><label for="tk-body">What happened?</label><textarea class="input" id="tk-body" name="body" rows="4" maxlength="4000" required></textarea><span class="hint">Don\'t include passwords or card numbers. For a safety concern about a child, choose “Safety concern” so it\'s handled first. In an emergency, call your local emergency number.</span></div>' +
        '<div class="full"><button class="btn btn-primary" type="submit">Send request</button>' + (s.support_email ? ' <span class="hint">Or email <a href="mailto:' + esc(s.support_email) + '">' + esc(s.support_email) + "</a></span>" : "") + "</div></form>") +
      card("Your requests", rows.length ? rows.map(function (t) {
        return '<div class="item"><div><div class="t">' + esc(t.subject) + " " + statusPill(t.status, TICKET_STATUS) + '</div><div class="s">' + esc(CATEGORY[t.category]) + " · updated " + esc(timeAgo(t.updated_at)) + "</div></div>" +
          '<div class="actions"><button class="btn btn-outline btn-sm" type="button" data-action="ticket-open" data-id="' + esc(t.id) + '">Open</button></div></div>';
      }).join("") : empty("No requests yet.")) + "</div>";
  };
  function threadHtml(t, staff) {
    const tk = t.ticket;
    const closed = tk.status === "resolved";
    return '<div class="ticket-view"><h2 id="modal-title">' + esc(tk.subject) + "</h2>" +
      '<p class="hint">' + esc(CATEGORY[tk.category]) + (staff ? " · from " + esc(tk.user_name || "user") : "") + " · " + statusPill(tk.status, staff ? TICKET_STATUS_STAFF : TICKET_STATUS) + (tk.priority === "high" ? ' <span class="pill bad">High priority</span>' : "") + "</p>" +
      '<div class="thread">' + t.messages.map(function (m) {
        return '<div class="msg' + (m.from_staff ? " staff" : "") + (m.mine ? " mine" : "") + '"><div class="msg-meta"><strong>' + esc(m.mine ? "You" : m.author) + "</strong> · " + esc(fmt(m.created_at)) + '</div><div class="msg-body">' + esc(m.body) + "</div></div>";
      }).join("") + "</div>" +
      '<form data-form="ticket-reply"><input type="hidden" name="id" value="' + esc(tk.id) + '"><input type="hidden" name="staff" value="' + (staff ? "1" : "") + '">' +
      '<div class="field"><label for="tr-body">' + (closed ? "Reply to reopen" : "Reply") + '</label><textarea class="input" id="tr-body" name="body" rows="3" maxlength="4000" required></textarea></div>' +
      '<div class="dialog-actions">' +
        (staff && !tk.assigned_to ? '<button class="btn btn-outline" type="button" data-ticket="assign" data-id="' + esc(tk.id) + '">Assign to me</button>' : "") +
        (!closed ? '<button class="btn btn-outline" type="button" data-ticket="resolved" data-id="' + esc(tk.id) + '">Mark resolved</button>' : (staff ? '<button class="btn btn-outline" type="button" data-ticket="open" data-id="' + esc(tk.id) + '">Reopen</button>' : "")) +
        '<button class="btn btn-outline" type="button" data-close>Close</button><button class="btn btn-primary" type="submit">Send</button></div></form></div>';
  }
  async function openTicket(id, staff) {
    const t = await DB.rpc("ticket_thread", { _ticket: id });
    openModal(threadHtml(t, staff));
    const th = $("modal-body").querySelector(".thread"); if (th) th.scrollTop = th.scrollHeight;
  }

  // Staff inbox
  const inboxView = staffGuard(async function () {
    const f = state.ticketFilter || "";
    const rows = await DB.rpc("support_inbox", { _status: f || null });
    const counts = { open: 0, waiting: 0, high: 0 };
    rows.forEach(function (t) { if (t.status === "open") counts.open++; if (t.status === "waiting") counts.waiting++; if (t.priority === "high" && t.status !== "resolved") counts.high++; });
    return head("Support", "Requests users sent to the team. You only see what they wrote to you; their lessons and files stay private.") +
      '<div class="grid grid-3 mb-20">' + (f ? "" : stat(counts.open, "Need an answer") + stat(counts.waiting, "Waiting for the user") + stat(counts.high, "High priority (safety)")) + "</div>" +
      '<div class="row mb-20"><label for="tk-filter">Show</label><select class="input input-inline" id="tk-filter" data-ticket-filter>' +
        [["", "All requests"], ["open", "Need an answer"], ["waiting", "Waiting for the user"], ["resolved", "Resolved"]].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === f ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") + "</select></div>" +
      card("Requests", rows.length ? '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Support requests</caption><thead><tr><th scope="col">Request</th><th scope="col">From</th><th scope="col">Status</th><th scope="col">Assigned</th><th scope="col">Updated</th><th scope="col"><span class="sr-only">Open</span></th></tr></thead><tbody>' +
        rows.map(function (t) {
          return "<tr><td><strong>" + esc(t.subject) + "</strong>" + (t.priority === "high" ? ' <span class="pill bad">Safety</span>' : "") + '<br><span class="hint">' + esc(CATEGORY[t.category]) + " · " + esc(t.messages) + " messages</span></td>" +
            "<td>" + esc(t.user_name || "—") + '<br><span class="hint">' + esc(t.user_email) + "</span></td><td>" + statusPill(t.status, TICKET_STATUS_STAFF) + "</td><td>" + esc(t.assigned_name || "—") + "</td><td>" + esc(timeAgo(t.updated_at)) + "</td>" +
            '<td><button class="btn btn-outline btn-sm" type="button" data-action="ticket-open" data-staff="1" data-id="' + esc(t.id) + '">Open</button></td></tr>';
        }).join("") + "</tbody></table></div>" : empty("No requests here."));
  });
  sections["admin.support"] = inboxView;
  sections["super_admin.support"] = inboxView;

  // ---------------- Reports ----------------
  const reportsView = staffGuard(async function () {
    const days = state.reportDays || 90;
    const r = await DB.rpc("admin_reports", { _days: days });
    state.adminReport = r;
    const wk = r.weeks || [], every = Math.ceil(wk.length / 9);
    const lbl = function (w, i) { return i % every === 0 ? new Date(w.week + "T12:00:00").toLocaleDateString([], { month: "short", day: "numeric" }) : ""; };
    const col = function (key, title, unit) {
      return colChart(wk.map(function (w, i) { return { label: lbl(w, i), value: w[key], tip: "Week of " + new Date(w.week + "T12:00:00").toLocaleDateString([], { dateStyle: "medium" }) + ": " + w[key] + " " + unit }; }), title);
    };
    const L = r.lessons, H = r.homework, S = r.support, P = r.payments;
    const doneRate = pct(L.completed, L.completed + L.cancelled);
    return head("Reports", "Platform activity without private content: counts only, no lesson or homework contents.",
        '<div class="row"><label class="sr-only" for="rp-days">Period</label><select class="input input-inline" id="rp-days" data-report-days>' +
        [[30, "Last 30 days"], [90, "Last 90 days"], [180, "Last 6 months"], [365, "Last 12 months"]].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === days ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") +
        '</select><button class="btn btn-outline" type="button" data-action="reports-csv">Download CSV</button></div>') +
      '<div class="grid grid-4 mb-20">' + stat(L.completed, "Lessons completed") + stat(doneRate == null ? "—" : doneRate + "%", "Lessons held (not cancelled)") +
        stat(H.submissions, "Homework submitted") + stat(S.open + S.waiting, "Open support requests") + "</div>" +
      '<div class="grid grid-2 mb-20">' +
        card("Lessons completed per week", col("lessons_completed", "Lessons completed per week", "lessons")) +
        card("New accounts per week", col("signups", "New accounts per week", "new accounts")) +
        card("Support requests per week", col("tickets", "Support requests per week", "requests")) +
        card("AI tutor questions per week", col("ai", "AI tutor questions per week", "questions")) + "</div>" +
      '<div class="grid grid-2">' +
        card("Lessons and homework", '<div class="item"><span>Scheduled from today</span><strong>' + esc(L.scheduled) + '</strong></div><div class="item"><span>Cancelled in period</span><strong>' + esc(L.cancelled) + "</strong></div>" +
          '<div class="item"><span>Past lessons not marked complete</span><strong>' + esc(L.overdue) + '</strong></div><div class="item"><span>Assignments set</span><strong>' + esc(H.assignments) + "</strong></div>" +
          '<div class="item"><span>Homework reviewed</span><strong>' + esc(H.reviewed + " of " + H.submissions) + '</strong></div><div class="item"><span>Study Circles</span><strong>' + esc(r.circles) + "</strong></div>") +
        card("Money and support", '<div class="item"><span>Invoices paid in period</span><strong>' + esc(money(P.paid_cents, P.currency)) + '</strong></div><div class="item"><span>Invoices waiting to be paid</span><strong>' + esc(money(P.due_cents, P.currency)) + "</strong></div>" +
          '<div class="item"><span>Invoices sent in period</span><strong>' + esc(P.invoices) + '</strong></div><div class="item"><span>Support requests resolved</span><strong>' + esc(S.resolved) + "</strong></div>" +
          '<div class="item"><span>Open safety reports</span><strong>' + esc(S.high) + '</strong></div><div class="item"><span>AI tutor: questions · people</span><strong>' + esc(r.ai.requests + " · " + r.ai.users) + "</strong></div>") + "</div>" +
      card("Weekly numbers", '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Weekly numbers</caption><thead><tr><th scope="col">Week of</th><th scope="col">New accounts</th><th scope="col">Lessons completed</th><th scope="col">Lessons cancelled</th><th scope="col">Support requests</th><th scope="col">AI questions</th></tr></thead><tbody>' +
        wk.slice().reverse().map(function (w) { return "<tr><td>" + esc(new Date(w.week + "T12:00:00").toLocaleDateString([], { dateStyle: "medium" })) + "</td><td>" + w.signups + "</td><td>" + w.lessons_completed + "</td><td>" + w.lessons_cancelled + "</td><td>" + w.tickets + "</td><td>" + w.ai + "</td></tr>"; }).join("") + "</tbody></table></div>");
  });
  sections["admin.reports"] = reportsView;
  sections["super_admin.reports"] = reportsView;
  function reportsCsv() {
    const r = state.adminReport; if (!r) return;
    downloadCsv("smartshare-report-" + new Date().toISOString().slice(0, 10) + ".csv",
      [["SmartShare Classroom report"], ["Period (days)", r.days], ["Generated", new Date().toLocaleString()], [],
       ["Lessons completed", r.lessons.completed], ["Lessons cancelled", r.lessons.cancelled], ["Scheduled from today", r.lessons.scheduled], ["Past lessons not marked complete", r.lessons.overdue],
       ["Assignments set", r.homework.assignments], ["Homework submitted", r.homework.submissions], ["Homework reviewed", r.homework.reviewed],
       ["Support open", r.support.open], ["Support waiting", r.support.waiting], ["Support resolved", r.support.resolved],
       ["Invoices paid (" + r.payments.currency + ")", (r.payments.paid_cents / 100).toFixed(2)], ["Invoices due (" + r.payments.currency + ")", (r.payments.due_cents / 100).toFixed(2)],
       ["AI questions", r.ai.requests], ["AI users", r.ai.users], [],
       ["Week of", "New accounts", "Lessons completed", "Lessons cancelled", "Support requests", "AI questions"]]
      .concat(r.weeks.map(function (w) { return [w.week, w.signups, w.lessons_completed, w.lessons_cancelled, w.tickets, w.ai]; })));
  }

  // ---------------- Plans & subscriptions (super admin) ----------------
  sections["super_admin.subscriptions"] = staffGuard(async function () {
    const s = settings();
    const [subs, fam] = await Promise.all([DB.rpc("admin_subscriptions", {}), DB.select("billing_plans", "select=id,name,monthly_cents&monthly_cents=gt.0&order=sort").catch(function () { return []; })]);
    const planName = {}; (s.plans || []).concat(fam).forEach(function (p) { planName[p.id] = p.name; });
    return head("Plans & subscriptions", "Give people a plan by hand (for example paid by bank transfer). Family plans paid by card are managed by Stripe: see Billing & pricing.") + '<div class="stack">' +
      '<div class="grid grid-3">' + (s.plans || []).map(function (p) {
        return '<section class="card plan"><h2 class="h3">' + esc(p.name) + '</h2><div class="plan-price">' + esc(p.price_cents ? money(p.price_cents, s.currency) : "Free") + (p.price_cents ? '<span class="hint"> / ' + esc(p.interval) + "</span>" : "") + "</div>" +
          '<ul class="plain-list">' + (p.features || []).map(function (f) { return "<li>" + esc(f) + "</li>"; }).join("") + "</ul></section>";
      }).join("") + "</div>" +
      card("Set someone's plan", '<form data-form="subscription" class="form-grid">' +
        '<div class="field"><label for="sb-email">User\'s email</label><input class="input" id="sb-email" name="email" type="email" required></div>' +
        '<div class="field"><label for="sb-plan">Plan</label><select class="input" id="sb-plan" name="plan"><option value="">No plan (remove)</option>' + (s.plans || []).concat(fam).map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + "</option>"; }).join("") + "</select></div>" +
        '<div class="field"><label for="sb-status">Status</label><select class="input" id="sb-status" name="status"><option value="active">Active</option><option value="trial">Trial</option><option value="cancelled">Cancelled</option></select></div>' +
        '<div class="field"><label for="sb-seats">Children covered (family plans)</label><input class="input" id="sb-seats" name="seats" type="number" min="1" max="20"></div>' +
        '<div class="field"><label for="sb-renew">Renews on (optional)</label><input class="input" id="sb-renew" name="renews_on" type="date"></div>' +
        '<div class="field full"><label for="sb-note">Note (optional)</label><input class="input" id="sb-note" name="note" maxlength="300" placeholder="e.g. Paid by bank transfer, receipt 1042"></div>' +
        '<div class="full"><button class="btn btn-primary" type="submit">Save plan</button> <span class="hint">The user is told. Edit plans and prices in Platform settings.</span></div></form>') +
      card("Subscriptions", subs.length ? '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Subscriptions</caption><thead><tr><th scope="col">User</th><th scope="col">Plan</th><th scope="col">Children</th><th scope="col">Status</th><th scope="col">Renews</th><th scope="col">Note</th></tr></thead><tbody>' +
        subs.map(function (x) { return "<tr><td>" + esc(x.full_name || "—") + '<br><span class="hint">' + esc(x.email) + "</span></td><td>" + esc(planName[x.plan] || x.plan) + "</td><td>" + esc(x.seats || "—") + "</td><td>" + esc(x.status) + "</td><td>" + esc(x.renews_on ? fmtDay(x.renews_on + "T12:00:00") : "—") + "</td><td>" + esc(x.note || "") + "</td></tr>"; }).join("") +
        "</tbody></table></div>" : empty("No one has a paid plan yet.")) + "</div>";
  });

  // ---------------- Security (super admin) ----------------
  sections["super_admin.security"] = staffGuard(async function () {
    const o = await DB.rpc("security_overview", {});
    const noMfa = o.staff.filter(function (x) { return !x.mfa; });
    const check = function (ok, text, fix) { return '<div class="item"><div><div class="t">' + (ok ? "✅ " : "⚠️ ") + esc(text) + "</div>" + (!ok && fix ? '<div class="s">' + fix + "</div>" : "") + "</div></div>"; };
    return head("Security", "How well the platform and its administrators are protected.") +
      '<div class="grid grid-4 mb-20">' + stat(o.staff.length, "Administrators") + stat(noMfa.length, "Administrators without 2FA") + stat(o.users_mfa + " of " + o.users, "Accounts using 2FA") + stat(o.staff_actions_7d, "Admin actions (7 days)") + "</div>" +
      '<div class="grid grid-2 mb-20">' +
        card("Checklist", check(!noMfa.length, "Every administrator uses two-factor authentication", "Ask " + esc(noMfa.map(function (x) { return x.name || x.email; }).join(", ")) + " to turn it on in Account &amp; security. Their admin tools stay locked until they do.") +
          check(o.minors_unlinked === 0, "Every student under 18 is linked to a parent", esc(o.minors_unlinked) + " student(s) under 18 have no linked parent. They can only see their parent page until a parent links.") +
          check(true, "Private lessons, homework files and recordings are closed to administrators") +
          check(true, "Every administrator action is written to the audit log") +
          check(o.suspended === 0, "No suspended accounts", esc(o.suspended) + " account(s) are suspended. Review them in Users.")) +
        card("Always on", '<ul class="plain-list"><li>Row Level Security on every table. People only see their own records, their children\'s, or their students\'.</li>' +
          "<li>Administrator tools need two-factor authentication in the current session.</li><li>Students under 18 need parent approval for Study Circles and lessons.</li>" +
          "<li>Meeting access is checked on the server for every join; Watch Live tokens are made for one session.</li><li>Sign-in tokens refresh automatically; you can sign out of all devices from Account &amp; security.</li>" +
          "<li>Recording is off. It needs everyone's consent and a recording service first.</li></ul>") + "</div>" +
      card("Administrators", '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Administrators</caption><thead><tr><th scope="col">Name</th><th scope="col">Access</th><th scope="col">2FA</th><th scope="col">Last sign-in</th><th scope="col">Account</th></tr></thead><tbody>' +
        o.staff.map(function (x) {
          return "<tr><td>" + esc(x.name || "—") + '<br><span class="hint">' + esc(x.email) + "</span></td><td>" + (x.roles || []).map(function (r) { return '<span class="role-chip ' + r + '">' + esc(ROLE_INFO[r].label) + "</span>"; }).join(" ") + "</td>" +
            "<td>" + (x.mfa ? '<span class="pill ok">On</span>' : '<span class="pill bad">Off</span>') + "</td><td>" + esc(x.last_sign_in ? fmt(x.last_sign_in) : "Never") + "</td><td>" + pill(x.status) + "</td></tr>";
        }).join("") + "</tbody></table></div>", '<a class="btn btn-outline btn-sm" href="#super_admin/admins">Manage admins</a>');
  });

  // ---------------- Platform settings (super admin) ----------------
  sections["super_admin.settings"] = staffGuard(async function () {
    const s = settings();
    let cfg = {}; try { cfg = await (await fetch("api/config", { cache: "no-store" })).json(); } catch (e) {}
    const tog = function (key, label, hint) { return '<label class="toggle-row"><input type="checkbox" name="' + key + '"' + (s[key] ? " checked" : "") + "><span><strong>" + esc(label) + "</strong><small>" + esc(hint) + "</small></span></label>"; };
    const plans = (s.plans || []).slice();
    while (plans.length < 4) plans.push({ id: "", name: "", price_cents: 0, interval: "month", features: [] });
    const cur = ["USD", "EUR", "GBP", "CAD", "XOF", "GNF", "NGN", "GHS", "KES", "ZAR"];
    if (cur.indexOf(s.currency) < 0) cur.unshift(s.currency);
    const intg = function (ok, name, how) { return '<div class="item"><div><div class="t">' + esc(name) + '</div><div class="s">' + how + "</div></div>" + (ok === null ? '<span class="pill">Check in Supabase</span>' : ok ? '<span class="pill ok">Connected</span>' : '<span class="pill warn">Not set up</span>') + "</div>"; };
    return head("Platform settings", "Changes apply to everyone right away and are written to the audit log.") +
      '<form data-form="settings" class="stack">' +
      card("Announcement", '<div class="field"><label for="st-ann">Banner shown at the top of every dashboard</label><input class="input" id="st-ann" name="announcement" maxlength="300" value="' + esc(s.announcement || "") + '" placeholder="e.g. Maintenance on Sunday 9–10 AM"><span class="hint">Leave empty for no banner.</span></div>') +
      card("Appearance", '<p class="hint">Applies to everyone. "Let each person choose" keeps the current behaviour.</p><div class="form-grid">' +
        '<div class="field"><label for="st-sidebar">Sidebar</label><select class="input" id="st-sidebar" name="sidebar_style">' +
          [["choice", "Let each person choose"], ["full", "Full sidebar"], ["rail", "Icon rail"], ["compact", "Compact dark"]].map(function (o) { return '<option value="' + o[0] + '"' + ((s.sidebar_style || "choice") === o[0] ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") + "</select></div>" +
        '<div class="field"><label for="st-theme">Colour theme</label><select class="input" id="st-theme" name="site_theme">' +
          [["choice", "Let each person choose"], ["light", "Light"], ["dark", "Dark"]].map(function (o) { return '<option value="' + o[0] + '"' + ((s.site_theme || "choice") === o[0] ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") + "</select></div></div>") +
      card("Sidebar menus", '<p class="hint">Tick the pages each role sees in the sidebar. Unticked pages are hidden from the sidebar for everyone in that role.</p>' +
        [["student", "Students"], ["tutor", "Tutors"], ["parent", "Parents"]].map(function (r) {
          const hid = hiddenNav(r[0]);
          return '<fieldset class="nav-set"><legend>' + r[1] + "</legend><div class=\"toggle-list\">" + (MENUS[r[0]] || []).map(function (m) {
            return '<label class="check"><input type="checkbox" name="nav_' + r[0] + "_" + m[0] + '"' + (hid.indexOf(m[0]) < 0 ? " checked" : "") + "> " + esc(m[1]) + "</label>";
          }).join("") + "</div></fieldset>";
        }).join("")) +
      card("Features", '<div class="toggle-list">' +
        tog("tutor_applications_open", "New professional applications", "Let people apply to become professionals (tutors).") +
        tog("ai_tutor_enabled", "AI tutor", "Homework help with AI. Parents can still switch it off for their children.") +
        tog("payments_enabled", "Invoices", "Let professionals send invoices to students and parents.") + "</div>" +
        '<div class="form-grid mt-20"><div class="field"><label for="st-ai">AI questions per person per day</label><input class="input" id="st-ai" name="ai_daily_limit" type="number" min="0" max="500" value="' + esc(s.ai_daily_limit) + '"></div>' +
        '<div class="field"><label for="st-cur">Currency</label><select class="input" id="st-cur" name="currency">' + cur.map(function (c) { return '<option' + (c === s.currency ? " selected" : "") + ">" + esc(c) + "</option>"; }).join("") + "</select></div>" +
        '<div class="field full"><label for="st-mail">Support email (optional)</label><input class="input" id="st-mail" name="support_email" type="email" maxlength="120" value="' + esc(s.support_email || "") + '"></div></div>') +
      card("Plans", '<p class="hint">Up to 4 plans here. Leave a row\'s name empty to remove it. Prices are per month or per year.</p>' + plans.slice(0, 4).map(function (p, i) {
        return '<fieldset class="plan-row"><legend>Plan ' + (i + 1) + "</legend><div class=\"form-grid\">" +
          '<div class="field"><label for="pl-name-' + i + '">Name</label><input class="input" id="pl-name-' + i + '" name="plan_name_' + i + '" maxlength="40" value="' + esc(p.name) + '"></div>' +
          '<div class="field"><label for="pl-id-' + i + '">Short id</label><input class="input" id="pl-id-' + i + '" name="plan_id_' + i + '" maxlength="20" pattern="[a-z0-9_-]{1,20}" value="' + esc(p.id) + '"><span class="hint">Lowercase, no spaces. Don\'t change it once people have the plan.</span></div>' +
          '<div class="field"><label for="pl-price-' + i + '">Price (' + esc(s.currency) + ')</label><input class="input" id="pl-price-' + i + '" name="plan_price_' + i + '" inputmode="decimal" value="' + esc((p.price_cents / 100).toFixed(2)) + '"></div>' +
          '<div class="field"><label for="pl-int-' + i + '">Per</label><select class="input" id="pl-int-' + i + '" name="plan_interval_' + i + '"><option value="month"' + (p.interval === "month" ? " selected" : "") + '>Month</option><option value="year"' + (p.interval === "year" ? " selected" : "") + ">Year</option></select></div>" +
          '<div class="field"><label for="pl-aud-' + i + '">For</label><select class="input" id="pl-aud-' + i + '" name="plan_audience_' + i + '">' +
            [["any", "Everyone"], ["family", "Families (parents)"], ["student", "Adult students"], ["professional", "Professionals"]].map(function (o) { return '<option value="' + o[0] + '"' + ((p.audience || "any") === o[0] ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") + "</select></div>" +
          '<div class="field"><label for="pl-inc-' + i + '">Children included (families)</label><input class="input" id="pl-inc-' + i + '" name="plan_included_' + i + '" type="number" min="1" max="20" value="' + esc(p.included_children || "") + '"></div>' +
          '<div class="field"><label for="pl-extra-' + i + '">Price per extra child (' + esc(s.currency) + ')</label><input class="input" id="pl-extra-' + i + '" name="plan_extra_' + i + '" inputmode="decimal" value="' + esc(p.extra_child_cents ? (p.extra_child_cents / 100).toFixed(2) : "") + '"></div>' +
          '<div class="field"><label for="pl-max-' + i + '">Most children</label><input class="input" id="pl-max-' + i + '" name="plan_max_' + i + '" type="number" min="1" max="20" value="' + esc(p.max_children || "") + '"></div>' +
          '<div class="field full"><label for="pl-feat-' + i + '">Features</label><input class="input" id="pl-feat-' + i + '" name="plan_features_' + i + '" maxlength="700" value="' + esc((p.features || []).join(", ")) + '"><span class="hint">Separate with commas, up to 8.</span></div></div></fieldset>';
      }).join("")) +
      '<div><button class="btn btn-primary" type="submit">Save settings</button></div></form>' +
      card("Integrations", '<p class="hint">Keys are never entered here. Add them in your hosting dashboards, then redeploy.</p>' +
        intg(!!cfg.livekit, "LiveKit video (Watch Live)", "Render → Environment: LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET") +
        intg(!!cfg.ai, "AI tutor (Anthropic)", "Render → Environment: ANTHROPIC_API_KEY (optional AI_MODEL)") +
        intg(!!cfg.relay, "Relay server for strict networks (TURN)", "Render → Environment: CF_TURN_KEY_ID and CF_TURN_API_TOKEN, or TURN_URLS with credentials") +
        intg(null, "Email (Resend) and SMS (Twilio)", "Supabase → Edge Functions → Secrets: RESEND_API_KEY, RESEND_FROM, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM"));
  });

  // ---------------- Stage 5 events ----------------
  view.addEventListener("click", async function (e) {
    const b = e.target.closest("[data-action]");
    if (!b) return;
    const d = b.dataset;
    if (d.action === "ticket-open") { try { await openTicket(d.id, d.staff === "1"); } catch (err) { toast(err.message); } }
    else if (d.action === "invoice-paid") {
      if (await ask("Tell the professional you've paid this invoice? Only do this after you've paid them.") && await act(function () { return DB.rpc("report_invoice_paid", { _invoice: d.id }); }, "The professional has been told")) rerender();
    } else if (d.action === "invoice") {
      const msg = { paid: "Marked as paid", not_received: "Sent back as not received", void: "Invoice cancelled" }[d.do];
      if (d.do === "void" && !await ask("Cancel this invoice?")) return;
      if (await act(function () { return DB.rpc("invoice_action", { _invoice: d.id, _action: d.do }); }, msg)) rerender();
    } else if (d.action === "reports-csv") reportsCsv();
  });
  view.addEventListener("change", function (e) {
    if (e.target.matches("[data-circle-pick]")) { state.circleId = e.target.value; rerender(); }
    else if (e.target.matches("[data-ticket-filter]")) { state.ticketFilter = e.target.value; rerender(); }
    else if (e.target.matches("[data-report-days]")) { state.reportDays = Number(e.target.value) || 90; rerender(); }
    else if (e.target.id === "iv-lesson") {
      const o = e.target.selectedOptions[0];
      if (o && o.dataset.student) $("iv-student").value = o.dataset.student;
    }
  });
  $("modal-body").addEventListener("click", async function (e) {
    const b = e.target.closest("[data-ticket]");
    if (!b) return;
    const id = b.dataset.id, a = b.dataset.ticket, staff = !!$("modal-body").querySelector('input[name="staff"][value="1"]');
    b.disabled = true;
    const ok = await act(function () { return a === "assign" ? DB.rpc("assign_ticket", { _ticket: id }) : DB.rpc("set_ticket_status", { _ticket: id, _status: a }); },
      a === "assign" ? "Assigned to you" : a === "resolved" ? "Marked resolved" : "Reopened");
    if (ok) { await openTicket(id, staff).catch(function () { closeModal(); }); rerender(); } else b.disabled = false;
  });

  Object.assign(FORMS, {
    invoice: async function (f, form) {
      await DB.rpc("create_invoice", { _student: f.student, _lesson: f.lesson || null, _description: f.description, _amount_cents: toCents(f.amount), _due_on: f.due || null });
      form.reset(); toast("Invoice sent"); rerender();
    },
    "circle-message": async function (f) {
      if (!String(f.body || "").trim()) throw new Error("Write a message first.");
      await DB.rpc("post_circle_message", { _circle: f.circle, _body: f.body });
      rerender();
    },
    ticket: async function (f, form) {
      await DB.rpc("open_ticket", { _subject: f.subject, _category: f.category, _body: f.body });
      form.reset(); toast("Request sent. You'll get a notification when the team answers."); rerender();
    },
    "ticket-reply": async function (f) {
      await DB.rpc("reply_ticket", { _ticket: f.id, _body: f.body });
      toast("Reply sent");
      await openTicket(f.id, f.staff === "1"); rerender();
    },
    subscription: async function (f, form) {
      const email = f.email.trim().toLowerCase();
      const users = await DB.rpc("admin_list_users", { _search: email });
      const u = users.find(function (x) { return String(x.email).toLowerCase() === email; });
      if (!u) throw new Error("No account uses that email.");
      await DB.rpc("admin_set_subscription", { _user: u.id, _plan: f.plan || null, _status: f.status, _renews_on: f.renews_on || null, _note: f.note || "", _seats: parseInt(f.seats, 10) || null });
      form.reset(); toast(f.plan ? "Plan saved" : "Plan removed"); rerender();
    },
    settings: async function (f, form) {
      const box = function (k) { return !!form.querySelector('input[name="' + k + '"]').checked; };
      const plans = [];
      for (let i = 0; i < 4; i++) {
        const name = String(f["plan_name_" + i] || "").trim();
        if (!name) continue;
        const price = Number(String(f["plan_price_" + i] || "0").replace(/[^0-9.]/g, ""));
        if (!isFinite(price) || price < 0) throw new Error("Check the price of " + name + ".");
        plans.push({ id: String(f["plan_id_" + i] || "").trim() || name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 20),
          name: name, price_cents: Math.round(price * 100), interval: f["plan_interval_" + i] === "year" ? "year" : "month",
          features: String(f["plan_features_" + i] || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 8),
          audience: f["plan_audience_" + i] || "any" });
        const pl = plans[plans.length - 1], inc = parseInt(f["plan_included_" + i], 10), mx = parseInt(f["plan_max_" + i], 10);
        const extra = Number(String(f["plan_extra_" + i] || "").replace(/[^0-9.]/g, ""));
        if (inc > 0) { pl.included_children = inc; pl.extra_child_cents = Math.round((extra || 0) * 100); if (mx > 0) pl.max_children = mx; }
      }
      const wantSidebar = f.sidebar_style || "choice", wantTheme = f.site_theme || "choice";
      if (wantSidebar !== (state.settings.sidebar_style || "choice") || wantTheme !== (state.settings.site_theme || "choice")) {
        await DB.rpc("set_site_appearance", { _sidebar: wantSidebar, _theme: wantTheme });
      }
      const navHidden = {};
      ["student", "tutor", "parent"].forEach(function (r) {
        const off = (MENUS[r] || []).map(function (m) { return m[0]; }).filter(function (k) { return !f["nav_" + r + "_" + k]; });
        if (off.length) navHidden[r] = off;
      });
      if (JSON.stringify(navHidden) !== JSON.stringify((state.settings && state.settings.nav_hidden) || {})) {
        await DB.rpc("set_nav_hidden", { _hidden: navHidden });
      }
      await DB.rpc("update_platform_settings", { _s: {
        announcement: f.announcement || "", tutor_applications_open: box("tutor_applications_open"), ai_tutor_enabled: box("ai_tutor_enabled"),
        payments_enabled: box("payments_enabled"), ai_daily_limit: Math.max(0, Math.min(500, parseInt(f.ai_daily_limit, 10) || 0)),
        currency: f.currency, support_email: (f.support_email || "").trim(), plans: plans } });
      await loadSettings();
      toast("Settings saved"); rerender();
    }
  });
  // Parents' AI switch is saved with the other child settings.
  const saveChildSettings = FORMS["child-settings"];
  FORMS["child-settings"] = async function (f, form) {
    await saveChildSettings(f, form);
    const ai = form.querySelector('input[name="allow_ai"]');
    if (ai) await DB.rpc("set_child_ai", { _student: f.child, _allow: ai.checked });
  };

  // =====================================================================
  // STAGE 6: school levels, parental consent (under 13), family plans
  // =====================================================================
  const CONSENT_VERSION = "2026-12";
  function consentNotice() {
    const waiting = (state.privacy || []).filter(function (x) { return x.relation === "child" && x.needs_consent && !x.consented; });
    if (!waiting.length) return "";
    return '<div class="notice notice-warn mb-20">🛡️ <span>' + esc(waiting.map(function (x) { return firstName(x.full_name); }).join(", ")) +
      (waiting.length > 1 ? " need" : " needs") + ' your permission before using SmartShare (children under 13). <a href="#parent/children" data-action="pick-child" data-id="' + esc(waiting[0].id) + '">Review and give permission</a></span></div>';
  }
  function consentCard(id, nm) {
    const pv = privacyOf(id), first = firstName(nm);
    if (!pv.needs_consent) return "";
    if (pv.consented) {
      return card("Parental permission", '<p>You gave permission for ' + esc(first) + ' on ' + esc(fmtDay(pv.consented_at)) + '. You can withdraw it at any time; ' + esc(first) + "'s lessons, Study Circles and homework helper pause until you give it again.</p>" +
        '<button class="btn btn-outline btn-sm" type="button" data-action="consent-withdraw" data-id="' + esc(id) + '" data-name="' + esc(first) + '">Withdraw permission</button>');
    }
    return card("Give permission for " + first, '<p>Children under 13 need a parent or guardian\'s permission before using SmartShare. Here is what that means:</p>' +
      '<ul class="plain-list mb-20"><li><strong>What we keep:</strong> ' + esc(first) + "'s name, email, date of birth, school level, lesson and Study Circle records, homework they upload and professionals' feedback.</li>" +
      "<li><strong>Who sees it:</strong> you, and the approved professionals in lessons and circles you approve. Administrators can't open lessons, homework or recordings.</li>" +
      "<li><strong>What's off until you turn it on:</strong> the AI homework helper and chat in sessions and circles. Phone numbers are never collected for children under 13.</li>" +
      "<li><strong>No ads, no selling data,</strong> and no public profile for students.</li>" +
      "<li><strong>Your choices:</strong> you can withdraw permission, change settings, download progress reports or ask us to delete " + esc(first) + "'s account from Help &amp; support.</li></ul>" +
      '<form data-form="consent"><input type="hidden" name="child" value="' + esc(id) + '"><label class="toggle-row consent-check"><input type="checkbox" name="agree" required><span><strong>I am ' + esc(first) + '\'s parent or legal guardian, and I give permission.</strong><small>Version ' + CONSENT_VERSION + '. You can withdraw it any time.</small></span></label>' +
      '<button class="btn btn-primary mt-8" type="submit">Give permission</button></form>');
  }
  function levelSelect(name, current, idAttr) {
    return '<select class="input input-inline" id="' + idAttr + '" name="' + name + '">' + Object.keys(LEVELS).map(function (k) {
      return '<option value="' + k + '"' + (k === current ? " selected" : "") + ">" + esc(LEVELS[k].label) + "</option>"; }).join("") + "</select>";
  }
  function levelCard(id, nm) {
    const pv = privacyOf(id);
    return card("School level", '<form data-form="child-level" class="row"><input type="hidden" name="child" value="' + esc(id) + '"><label class="sr-only" for="cl-level">School level</label>' +
      levelSelect("level", pv.grade_level || "", "cl-level") + '<button class="btn btn-outline" type="submit">Save</button></form>' +
      '<p class="hint mb-0">' + esc(firstName(nm)) + '\'s dashboard and the AI helper adjust to this level. Safety rules always follow the date of birth.</p>');
  }
  function levelSelfCard() {
    if (!has("student")) return "";
    return card("School level", '<form data-form="my-level" class="row"><label class="sr-only" for="ml-level">School level</label>' + levelSelect("level", levelFor(state.profile), "ml-level") +
      '<button class="btn btn-outline" type="submit">Save</button></form><p class="hint mb-0">Your dashboard and the AI tutor adjust to your level.</p>');
  }

  // Plans: family plans price each extra child.
  function planPrice(p, n) { return (p.price_cents || 0) + Math.max(0, (n || 1) - (p.included_children || 1)) * (p.extra_child_cents || 0); }
  function planAudience() { return state.role === "parent" ? "family" : state.role === "tutor" ? "professional" : "student"; }
  function planSection(sub) {
    const s = settings(), aud = planAudience();
    const plans = (s.plans || []).filter(function (p) { return (p.audience || "any") === aud || (p.audience || "any") === "any"; });
    const cur = sub && (s.plans || []).find(function (p) { return p.id === sub.plan; });
    const kids = Math.max(1, children().length);
    return card("Plans", (cur ? '<div class="notice notice-info mb-20">✅ <span>Your plan: <strong>' + esc(cur.name) + "</strong>" + (sub.seats ? " for " + sub.seats + " child" + (sub.seats > 1 ? "ren" : "") : "") + " · " + esc(sub.status) +
        (sub.renews_on ? " · renews " + esc(fmtDay(sub.renews_on + "T12:00:00")) : "") + "</span></div>" : "") +
      '<div class="plan-grid">' + plans.map(function (p) {
        const fam = !!p.included_children, n = fam ? Math.min(kids, p.max_children || 20) : 1;
        const price = planPrice(p, n);
        return '<section class="plan-card' + (cur && cur.id === p.id ? " current" : "") + '"><h3 class="h4">' + esc(p.name) + "</h3>" +
          '<div class="plan-price" data-plan-price="' + esc(p.id) + '">' + esc(money(price, s.currency)) + (price ? '<span class="hint"> / ' + esc(p.interval) + "</span>" : "") + "</div>" +
          (fam ? '<p class="hint">' + esc(money(p.price_cents, s.currency)) + " includes " + p.included_children + " child" + (p.included_children > 1 ? "ren" : "") + (p.extra_child_cents ? ", then " + esc(money(p.extra_child_cents, s.currency)) + " for each extra child" : "") + (p.max_children ? " (up to " + p.max_children + ")" : "") + ".</p>" +
            '<div class="field"><label for="pc-' + esc(p.id) + '">Children</label><select class="input" id="pc-' + esc(p.id) + '" data-plan-count="' + esc(p.id) + '">' +
            Array.from({ length: p.max_children || 6 }, function (_, i) { return '<option value="' + (i + 1) + '"' + (i + 1 === n ? " selected" : "") + ">" + (i + 1) + "</option>"; }).join("") + "</select></div>" : "") +
          '<ul class="plain-list">' + (p.features || []).map(function (f) { return "<li>" + esc(f) + "</li>"; }).join("") + "</ul>" +
          (p.price_cents ? '<button class="btn ' + (cur && cur.id === p.id ? "btn-outline" : "btn-primary") + ' btn-sm mt-8" type="button" data-action="request-plan" data-plan="' + esc(p.id) + '">' + (cur && cur.id === p.id ? "Change number of children" : "Request this plan") + "</button>" : "") + "</section>";
      }).join("") + "</div>" +
      '<p class="hint mt-8 mb-0">Card payments aren\'t connected yet. When you request a plan, the SmartShare team replies in Help &amp; support with how to pay, then turns the plan on.</p>');
  }

  view.addEventListener("change", function (e) {
    const sel = e.target.closest("[data-plan-count]");
    if (!sel) return;
    const p = (settings().plans || []).find(function (x) { return x.id === sel.dataset.planCount; });
    const out = view.querySelector('[data-plan-price="' + sel.dataset.planCount + '"]');
    if (p && out) { const v = planPrice(p, Number(sel.value)); out.textContent = money(v, settings().currency) + " "; const per = document.createElement("span"); per.className = "hint"; per.textContent = "/ " + p.interval; out.appendChild(per); }
  });
  view.addEventListener("click", async function (e) {
    const b = e.target.closest("[data-action]");
    if (!b) return;
    const d = b.dataset;
    if (d.action === "consent-withdraw") {
      if (!await ask("Withdraw permission for " + d.name + "? Their lessons, Study Circles and homework helper pause until you give permission again.")) return;
      if (await act(function () { return DB.rpc("withdraw_consent", { _student: d.id }); }, "Permission withdrawn")) { await reloadPrivacy(); rerender(); }
    } else if (d.action === "request-plan") {
      const sel = view.querySelector('[data-plan-count="' + d.plan + '"]');
      const n = sel ? Number(sel.value) : null;
      if (await act(function () { return DB.rpc("request_plan", { _plan: d.plan, _children: n }); }, "Request sent. The team will reply in Help & support.")) location.hash = "#" + state.role + "/support";
    }
  });
  async function reloadPrivacy() { state.privacy = await DB.rpc("family_privacy", {}).catch(function () { return state.privacy; }); }

  Object.assign(FORMS, {
    consent: async function (f, form) {
      if (!form.querySelector('input[name="agree"]').checked) throw new Error("Tick the box to confirm you're the parent or guardian.");
      await DB.rpc("give_consent", { _student: f.child, _version: CONSENT_VERSION });
      await reloadPrivacy();
      toast("Permission given. You can turn on the AI helper and chat below if you want."); rerender();
    },
    "child-level": async function (f) {
      await DB.rpc("set_grade_level", { _level: f.level, _student: f.child });
      await reloadPrivacy(); toast("School level saved");
    },
    "my-level": async function (f) {
      await DB.rpc("set_grade_level", { _level: f.level });
      state.profile.grade_level = f.level; toast("School level saved"); renderNav();
    }
  });

  // =====================================================================
  // STAGE 7: quizzes, automatic grading, gradebooks, analytics, question bank
  // =====================================================================
  const QZ_STATUS = { draft: ["Draft", ""], scheduled: ["Scheduled", "warn"], live: ["Live", "ok"], closed: ["Closed", ""] };
  const VIS_LABEL = { immediate: "Right after submitting", after_due: "After the deadline", manual: "When I release them" };
  const pctTxt = function (v) { return v == null ? "—" : (Math.round(Number(v) * 10) / 10) + "%"; };
  function qzState(q) {
    if (q.status === "draft") return "draft";
    if (q.status === "closed") return "closed";
    return q.publish_at && new Date(q.publish_at) > new Date() ? "scheduled" : "live";
  }
  function localInput(d) { if (!d) return ""; const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); }
  function aiBadge() { return '<span class="pill ai-pill" title="Written by AI, checked by the professional">AI</span>'; }

  const ADD_WAYS = [
    ["upload", "📁", "Upload File", "Word, PDF, Excel or CSV", "Bring in questions and answers from a Word, PDF, Excel or CSV file."],
    ["paste", "📋", "Paste Questions", "Many at once", "Paste a whole list of questions. SmartShare finds the choices and answers."],
    ["ai", "🤖", "Generate with AI", "From a lesson", "Upload or paste a lesson and get questions to review."],
    ["manual", "✍️", "Add Manually", "One at a time", "Write multiple-choice and true/false questions yourself."]];
  // ---------- Quiz Management Center ----------
  sections["tutor.quizzes"] = async function () {
    const rows = await DB.rpc("quiz_overview", {});
    const cnt = { draft: 0, live: 0, scheduled: 0, closed: 0 };
    rows.forEach(function (q) { cnt[qzState(q)]++; });
    const waiting = rows.filter(function (q) { return q.results_visibility === "manual" && !q.released && q.submitted > 0; });
    const avgs = rows.filter(function (q) { return q.avg_percent != null; });
    const overall = avgs.length ? avgs.reduce(function (a, q) { return a + Number(q.avg_percent); }, 0) / avgs.length : null;
    return head("Quiz Management Center", "Build quizzes, publish them to your Study Circles and let SmartShare grade them.") +
      '<div class="qz-create mb-20">' +
        ADD_WAYS.map(function (w) { return '<button class="qz-big" type="button" data-action="qz-new" data-mode="' + w[0] + '"><span aria-hidden="true">' + w[1] + "</span><strong>" + w[2] + "</strong><small>" + w[4] + "</small></button>"; }).join("") +
      "</div>" +
      '<div class="grid grid-4 mb-20">' + stat(cnt.live + cnt.scheduled, "Live or scheduled") + stat(cnt.draft, "Drafts") + stat(waiting.length, "Waiting for you to release results") + stat(pctTxt(overall), "Average score") + "</div>" +
      card("Your quizzes", rows.length ? '<div class="table-wrap"><table class="data-table qz-table"><caption class="sr-only">Your quizzes</caption><thead><tr><th scope="col">Quiz</th><th scope="col">Status</th><th scope="col">Study Circle</th><th scope="col">Due</th><th scope="col">Submitted</th><th scope="col">Average</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>' +
        rows.map(function (q) {
          const st = qzState(q);
          const acts = [];
          if (st === "draft") acts.push('<button class="btn btn-primary btn-sm" type="button" data-action="qz-edit" data-id="' + esc(q.id) + '">Edit</button>');
          else acts.push('<button class="btn btn-primary btn-sm" type="button" data-action="qz-results" data-id="' + esc(q.id) + '">Results</button>');
          if (q.results_visibility === "manual" && !q.released && q.submitted > 0) acts.push('<button class="btn btn-outline btn-sm" type="button" data-action="qz-release" data-id="' + esc(q.id) + '">Release results</button>');
          if (st === "live" || st === "scheduled") acts.push('<button class="btn btn-outline btn-sm" type="button" data-action="qz-close" data-id="' + esc(q.id) + '">Close</button>');
          if ((st === "live" || st === "scheduled") && !q.submitted) acts.push('<button class="btn btn-outline btn-sm" type="button" data-action="qz-unpublish" data-id="' + esc(q.id) + '">Unpublish</button>');
          acts.push('<button class="btn btn-outline btn-sm" type="button" data-action="qz-copy" data-id="' + esc(q.id) + '">Duplicate</button>');
          if (!q.submitted) acts.push('<button class="btn btn-outline btn-sm" type="button" data-action="qz-delete" data-id="' + esc(q.id) + '" data-name="' + esc(q.title) + '">Delete</button>');
          return "<tr><td><strong>" + esc(q.title) + "</strong>" + (q.source !== "manual" ? " " + aiBadge() : "") + '<br><span class="hint">' + esc((q.subject ? q.subject + " · " : "") + q.questions + " question" + (q.questions === 1 ? "" : "s")) +
            (q.ai_unreviewed ? ' · <span class="text-warn">' + q.ai_unreviewed + " to check</span>" : "") + "</span></td>" +
            "<td>" + statusPill(st, QZ_STATUS) + (st === "scheduled" ? '<br><span class="hint">opens ' + esc(fmt(q.publish_at)) + "</span>" : "") + "</td>" +
            "<td>" + esc(q.circle || "—") + "</td><td>" + esc(q.due_at ? fmt(q.due_at) : "No deadline") + "</td><td>" + esc(q.status === "draft" ? "—" : q.submitted + " of " + q.assigned) + "</td>" +
            "<td>" + esc(pctTxt(q.avg_percent)) + (q.results_visibility === "manual" && !q.released && q.submitted ? '<br><span class="hint">not released</span>' : "") + "</td>" +
            '<td><div class="actions">' + acts.join("") + "</div></td></tr>";
        }).join("") + "</tbody></table></div>" : empty("No quizzes yet. Choose one of the four ways above to create your first quiz. You can mix them in one quiz."));
  };

  // ---------- Quiz editor ----------
  function blankQuestion(kind) { return { kind: kind, prompt: "", options: kind === "tf" ? ["True", "False"] : ["", "", "", ""], correct_index: kind === "tf" ? 0 : -1, points: 1, explanation: "", ai_generated: false, reviewed: true }; }
  async function openEditor(mode, id, copy) {
    let qz = { id: null, title: "", subject: "", level: "", instructions: "", source: mode === "ai" ? "ai" : "manual", circle_id: "", due_at: "", time_limit_minutes: "", max_attempts: 1, pass_percent: 60,
      shuffle_questions: false, show_explanations: true, show_answers: true, results_visibility: "immediate", assign_all: true, assignees: [], questions: [], publish_mode: "now", publish_at: "" };
    if (id) {
      const [qr, qs, as] = await Promise.all([
        DB.select("quizzes", "select=*&id=eq." + q(id)),
        DB.select("quiz_questions", "select=*&quiz_id=eq." + q(id) + "&order=position.asc"),
        DB.select("quiz_assignees", "select=student_id&quiz_id=eq." + q(id))
      ]);
      if (!qr[0]) throw new Error("Quiz not found.");
      Object.assign(qz, qr[0], { due_at: qr[0].due_at || "", time_limit_minutes: qr[0].time_limit_minutes || "", circle_id: qr[0].circle_id || "", level: qr[0].level || "",
        assignees: as.map(function (a) { return a.student_id; }),
        questions: qs.map(function (x) { return { kind: x.kind, prompt: x.prompt, options: x.options, correct_index: x.correct_index, points: Number(x.points), explanation: x.explanation, ai_generated: x.ai_generated, reviewed: copy ? x.reviewed : x.reviewed }; }),
        publish_mode: "now", publish_at: "" });
      if (copy) { qz.id = null; qz.title = "Copy of " + qz.title; qz.status = "draft"; qz.due_at = ""; }
      mode = qz.source;
    }
    if (!qz.questions.length && mode === "manual") qz.questions.push(blankQuestion("mcq"));
    state.qz = qz; state.qzMode = mode; state.qzImport = null; state.qzTried = false;
    state.qzPanel = id ? null : ({ upload: "upload", paste: "paste", ai: "ai" }[mode] || null);
    location.hash = "#tutor/quizedit";
  }
  sections["tutor.quizedit"] = async function () {
    if (!state.qz) { location.hash = "#tutor/quizzes"; return ""; }
    const qz = state.qz;
    const list = (await circles()).filter(function (c) { return c.tutor_id === state.me.id; });
    state.qzCircles = list;
    return '<div id="qz-editor">' + editorHtml(qz, list) + "</div>";
  };
  function editorHtml(qz, list) {
    const circle = list.find(function (c) { return c.id === qz.circle_id; });
    const members = circle ? circle.members.filter(function (m) { return m.status === "active"; }) : [];
    const total = qz.questions.reduce(function (a, x) { return a + (Number(x.points) || 0); }, 0);
    const unchecked = qz.questions.filter(function (x) { return x.ai_generated && !x.reviewed; }).length;
    const problems = editorProblems(qz);
    const nAi = qz.questions.filter(function (x) { return x.ai_generated; }).length;
    const modeName = !qz.questions.length ? "New quiz" : !nAi ? "✍️ Your questions" : nAi === qz.questions.length ? "🤖 AI quiz" : "🔄 Hybrid quiz (AI and your questions)";
    return head(qz.id ? "Edit quiz" : "New quiz", modeName + " · " + qz.questions.length + " question" + (qz.questions.length === 1 ? "" : "s") + " · " + total + " points",
        '<div class="row"><button class="btn btn-outline" type="button" data-action="qz-back">Back</button><button class="btn btn-outline" type="button" data-action="qz-preview">Preview</button><button class="btn btn-outline" type="button" data-action="qz-save">Save draft</button><button class="btn btn-primary" type="button" data-action="qz-publish">Publish</button></div>') +
      (unchecked ? '<div class="notice notice-warn mb-20">🤖 <span>' + unchecked + " AI-written question" + (unchecked > 1 ? "s need" : " needs") + " your check before you can publish. Read each one, fix anything wrong and tick “I checked this question”.</span></div>" : "") +
      '<div id="qz-problems">' + problemsBanner(problems) + "</div>" +
      '<div class="stack">' +
      card("Quiz details", '<div class="form-grid">' +
        '<div class="field full"><label for="qz-title">Title</label><input class="input" id="qz-title" data-s="title" maxlength="120" value="' + esc(qz.title) + '" placeholder="For example: Fractions check" required></div>' +
        '<div class="field"><label for="qz-subject">Subject</label><input class="input" id="qz-subject" data-s="subject" maxlength="80" value="' + esc(qz.subject) + '"></div>' +
        '<div class="field"><label for="qz-level">Level</label><select class="input" id="qz-level" data-s="level"><option value="">Any level</option>' + Object.keys(LEVELS).map(function (k) { return '<option value="' + k + '"' + (qz.level === k ? " selected" : "") + ">" + esc(LEVELS[k].label) + "</option>"; }).join("") + "</select></div>" +
        "</div>") +
      '<section class="card qz-addbar" aria-labelledby="qz-add-h"><div class="card-head"><h2 class="h3" id="qz-add-h">Add questions</h2><span class="hint">Use any mix of these in one quiz.</span></div><div class="qz-add4">' +
        ADD_WAYS.map(function (w) { return '<button class="qz-tile' + (state.qzPanel === w[0] ? " on" : "") + '" type="button" data-action="qz-panel" data-panel="' + w[0] + '"' + (w[0] !== "manual" ? ' aria-expanded="' + (state.qzPanel === w[0]) + '"' : "") + '><span aria-hidden="true">' + w[1] + "</span><strong>" + w[2] + "</strong><small>" + w[3] + "</small></button>"; }).join("") +
      "</div></section>" +
      (state.qzPanel === "upload" ? uploadPanel() : state.qzPanel === "paste" ? pastePanel() : state.qzPanel === "ai" ? aiPanel(qz) : "") +
      (state.qzImport ? importReviewHtml(state.qzImport) : "") +
      '<section class="card" id="qz-qsec"><div class="card-head"><h2 class="h3">Questions</h2><div class="row"><span class="hint">' + total + " points in total</span>" +
        (qz.questions.length > 1 ? '<button class="btn btn-ghost btn-sm" type="button" data-action="qz-bank-all">☆ Save all to question bank</button>' : "") + "</div></div>" +
        (qz.questions.length > 1 ? '<p class="hint mb-8">Drag ⠿ to change the order, or use the arrow buttons.</p>' : "") +
        '<div class="stack" id="qz-questions">' + (qz.questions.length ? qz.questions.map(function (x, i) { return questionHtml(x, i, problems.byIndex[i]); }).join("") : empty("No questions yet. Use one of the four buttons above.")) + "</div>" +
        '<div class="row mt-20"><button class="btn btn-outline" type="button" data-action="qz-add" data-kind="mcq">+ Multiple choice</button><button class="btn btn-outline" type="button" data-action="qz-add" data-kind="tf">+ True/false</button>' +
        '<button class="btn btn-outline" type="button" data-action="qz-bank-pick">+ From question bank</button></div></section>' +
      card("Publishing", '<div class="form-grid">' +
        '<div class="field"><label for="qz-circle">Study Circle</label><select class="input" id="qz-circle" data-s="circle_id" data-restructure><option value="">Choose a circle</option>' + list.map(function (c) { return '<option value="' + esc(c.id) + '"' + (qz.circle_id === c.id ? " selected" : "") + ">" + esc(c.name) + "</option>"; }).join("") + "</select>" +
          (list.length ? '<span class="hint">Only your own circles are listed.</span>' : '<span class="hint">Create a Study Circle first. Quizzes go to circle members only.</span>') + "</div>" +
        (circle ? '<div class="field full"><span class="label">Who takes it</span><div class="row">' +
          '<label class="radio"><input type="radio" name="qz-assign" value="all" data-s="assign_all" data-restructure' + (qz.assign_all ? " checked" : "") + "> Everyone in the circle (" + members.length + ")</label>" +
          '<label class="radio"><input type="radio" name="qz-assign" value="some" data-s="assign_all" data-restructure' + (!qz.assign_all ? " checked" : "") + "> Selected students</label></div>" +
          (!qz.assign_all ? '<div class="chip-checks">' + (members.length ? members.map(function (m) { return '<label class="chip-check"><input type="checkbox" data-assignee="' + esc(m.student_id) + '"' + (qz.assignees.indexOf(m.student_id) >= 0 ? " checked" : "") + "> " + esc(m.name || "Student") + "</label>"; }).join("") : '<span class="hint">No active students in this circle yet.</span>') + "</div>" : "") + "</div>" : "") +
        '<div class="field full"><label for="qz-ins">Instructions for students (optional)</label><textarea class="input" id="qz-ins" data-s="instructions" rows="2" maxlength="2000">' + esc(qz.instructions) + "</textarea></div>" +
        '<div class="field"><label for="qz-due">Deadline (optional)</label><input class="input" id="qz-due" type="datetime-local" data-s="due_at" value="' + esc(localInput(qz.due_at)) + '"></div>' +
        '<div class="field"><label for="qz-time">Time limit in minutes (optional)</label><input class="input" id="qz-time" type="number" min="1" max="300" data-s="time_limit_minutes" value="' + esc(qz.time_limit_minutes) + '"></div>' +
        '<div class="field"><label for="qz-att">Attempts allowed</label><input class="input" id="qz-att" type="number" min="1" max="10" data-s="max_attempts" value="' + esc(qz.max_attempts) + '"></div>' +
        '<div class="field"><label for="qz-pass">Passing score (%)</label><input class="input" id="qz-pass" type="number" min="0" max="100" data-s="pass_percent" value="' + esc(qz.pass_percent) + '"></div>' +
        '<div class="field"><label for="qz-vis">Students see their score</label><select class="input" id="qz-vis" data-s="results_visibility">' + Object.keys(VIS_LABEL).map(function (k) { return '<option value="' + k + '"' + (qz.results_visibility === k ? " selected" : "") + ">" + VIS_LABEL[k] + "</option>"; }).join("") + "</select></div>" +
        '<div class="field full toggle-list">' +
          '<label class="toggle-row"><input type="checkbox" data-s="shuffle_questions"' + (qz.shuffle_questions ? " checked" : "") + '><span><strong>Shuffle question order</strong><small>Each student gets the questions in a different order.</small></span></label>' +
          '<label class="toggle-row"><input type="checkbox" data-s="show_answers"' + (qz.show_answers ? " checked" : "") + '><span><strong>Show correct answers with the score</strong><small>Answers are never shown before the student submits and the score is released.</small></span></label>' +
          '<label class="toggle-row"><input type="checkbox" data-s="show_explanations"' + (qz.show_explanations ? " checked" : "") + '><span><strong>Show explanations</strong><small>Your explanation for each question appears with the correct answer.</small></span></label></div>' +
        '<div class="field full"><span class="label">When</span><div class="row">' +
          '<label class="radio"><input type="radio" name="qz-pub" value="now" data-s="publish_mode" data-restructure' + (qz.publish_mode !== "later" ? " checked" : "") + "> Publish now</label>" +
          '<label class="radio"><input type="radio" name="qz-pub" value="later" data-s="publish_mode" data-restructure' + (qz.publish_mode === "later" ? " checked" : "") + "> Schedule</label>" +
          (qz.publish_mode === "later" ? '<label class="sr-only" for="qz-pubat">Publish at</label><input class="input input-inline" id="qz-pubat" type="datetime-local" data-s="publish_at" value="' + esc(localInput(qz.publish_at)) + '">' : "") + "</div>" +
          '<span class="hint">Students get a notification when the quiz opens, and so do the parents linked to them.</span></div>' +
        "</div>") +
      '<div class="row"><button class="btn btn-outline" type="button" data-action="qz-preview">Preview</button><button class="btn btn-outline" type="button" data-action="qz-save">Save draft</button><button class="btn btn-primary" type="button" data-action="qz-publish">Publish</button></div>' +
      "</div>";
  }
  // Empty choices are dropped on save, so leave them out (keeping the correct answer on the same text).
  function compactChoices(x) {
    if (x.kind !== "mcq") return { options: ["True", "False"], correct_index: x.correct_index };
    const keep = []; let ci = -1;
    x.options.forEach(function (o, k) { if (String(o).trim()) { if (k === x.correct_index) ci = keep.length; keep.push(String(o).trim()); } });
    return { options: keep, correct_index: ci };
  }
  function problemsBanner(problems) {
    return problems.shown ? '<div class="notice notice-error mb-20">✕ <span>' + problems.shown + " question" + (problems.shown > 1 ? "s need" : " needs") + ' a fix before you can publish. They are marked in red below. <button class="link-btn" type="button" data-action="qz-next-problem">Go to the first one</button></span></div>' : "";
  }
  function refreshEditorIssues() {
    if (!state.qz || !$("qz-editor") || !$("qz-problems")) return;
    syncEditor();
    const pr = editorProblems(state.qz);
    $("qz-problems").innerHTML = problemsBanner(pr);
    view.querySelectorAll(".q-card").forEach(function (cardEl) {
      const i = Number(cardEl.dataset.q), list = (pr.byIndex[i] || []).filter(function (t) { return t.level === "error" || /Same question/.test(t.text); });
      cardEl.classList.toggle("has-error", list.some(function (t) { return t.level === "error"; }));
      let ul = cardEl.querySelector(".rv-issues");
      if (!list.length) { if (ul) ul.remove(); return; }
      if (!ul) { ul = document.createElement("ul"); ul.className = "rv-issues"; cardEl.querySelector(".q-head").after(ul); }
      ul.innerHTML = issuesHtml(list);
    });
  }
  // Problems in the editor's own questions (shown once a question has content, or after a save/publish attempt).
  function editorProblems(qz) {
    const copy = qz.questions.map(function (x) { const c = compactChoices(x); return { kind: x.kind, prompt: x.prompt, options: c.options, correct_index: c.correct_index, points: x.points, explanation: x.explanation }; });
    window.SSCImport.check(copy, []);
    const byIndex = {}; let shown = 0, first = -1;
    copy.forEach(function (c, i) {
      const x = qz.questions[i];
      const started = state.qzTried || x.prompt.trim() || (x.kind === "mcq" && x.options.some(function (o) { return o.trim(); }));
      if (!started) return;
      byIndex[i] = c.issues;
      if (c.status === "error") { shown++; if (first < 0) first = i; }
    });
    return { byIndex: byIndex, shown: shown, first: first };
  }
  const FORMAT_HELP = '<details class="fmt-help"><summary>How should my questions look?</summary><div>' +
    "<p>Most layouts work. For example:</p>" +
    '<pre>1. What is 3 + 4?\nA. 6\nB. 7\nC. 8\nAnswer: B\nExplanation: 3 + 4 = 7\n\n2. The sun is a star. (T/F)\nAnswer: True</pre>' +
    "<ul><li>Number the questions (1. 2. 3.) and letter the choices (A. B. C. or a) b) c)).</li>" +
    "<li>Show the right answer with an <strong>Answer: B</strong> line, a <strong>*</strong> next to the choice, an <strong>answer key</strong> at the end (1. B, 2. True), or bold or highlight it in Word.</li>" +
    "<li>For true/false, write True and False as the choices, or add (T/F) after the question.</li>" +
    "<li>Add <strong>(2 points)</strong> after a question to change its points.</li>" +
    "<li>In Excel or CSV, use columns: Question, Type, Option A, Option B, Option C, Option D, Answer, Points, Explanation. Download the template to start.</li></ul>" +
    "<p>Up to 6 choices and one correct answer per question. You can fix anything before adding the questions.</p></div></details>";
  function uploadPanel() {
    return '<section class="card imp-panel" aria-labelledby="imp-up-h"><div class="card-head"><h2 class="h3" id="imp-up-h">📁 Upload a file</h2><button class="icon-btn" type="button" data-action="qz-panel" data-panel="" aria-label="Close upload">✕</button></div>' +
      '<div class="drop"><input id="imp-file" type="file" accept=".docx,.pdf,.xlsx,.csv,.txt" aria-describedby="imp-file-hint"><span class="drop-icon" aria-hidden="true">📄</span><strong>Choose a file or drag it here</strong>' +
        '<span id="imp-file-hint">Word (.docx), PDF, Excel (.xlsx), CSV or text · up to 10 MB</span></div>' +
      '<p class="hint mt-8" id="imp-status" role="status"></p>' +
      '<div class="notice notice-info mt-8">🔒 <span>The file is read on this device and isn\'t uploaded. Only the questions you add are saved. Don\'t include student names or grades in quiz files.</span></div>' +
      '<div class="row mt-20"><button class="btn btn-outline btn-sm" type="button" data-action="imp-template">⬇ Download Excel/CSV template</button></div>' + FORMAT_HELP + "</section>";
  }
  function pastePanel() {
    return '<section class="card imp-panel" aria-labelledby="imp-pa-h"><div class="card-head"><h2 class="h3" id="imp-pa-h">📋 Paste questions</h2><button class="icon-btn" type="button" data-action="qz-panel" data-panel="" aria-label="Close paste">✕</button></div>' +
      '<label class="sr-only" for="imp-text">Questions</label><textarea class="input mono-ish" id="imp-text" rows="10" maxlength="200000" placeholder="1. What is 3 + 4?\nA. 6\nB. 7\nC. 8\nAnswer: B\n\n2. The sun is a star. (T/F)\nAnswer: True">' + esc(state.qzPaste || "") + "</textarea>" +
      '<p class="hint">You can also paste rows copied from Excel or Google Sheets.</p>' +
      '<div class="row mt-8"><button class="btn btn-primary" type="button" data-action="imp-paste">Find questions</button><span class="hint" id="imp-status" role="status"></span></div>' + FORMAT_HELP + "</section>";
  }
  const RV_STATUS = { error: ["✕", "Needs a fix"], warn: ["⚠", "Check this"], ok: ["✓", "Ready"] };
  function importReviewHtml(imp) {
    if (imp.failed) {
      return '<section class="card imp-review" id="qz-import" aria-labelledby="imp-rv-h"><div class="card-head"><h2 class="h3" id="imp-rv-h">' + esc(imp.title) + "</h2>" +
        '<button class="icon-btn" type="button" data-action="imp-cancel" aria-label="Close">✕</button></div><p>' + esc(imp.message) + "</p>" +
        '<div class="row mt-8">' + (imp.canAi ? '<button class="btn btn-primary" type="button" data-action="imp-ai-read">🤖 Read it with AI</button>' : "") +
        '<button class="btn btn-outline" type="button" data-action="qz-panel" data-panel="paste">📋 Paste the questions instead</button></div>' +
        (imp.canAi ? '<p class="hint mt-8">The AI copies the questions and answers it finds. It never guesses an answer, and you check every question before publishing. Only the file is sent, not student information.</p>' : "") + "</section>";
    }
    const items = imp.items, inc = items.filter(function (x) { return x.include; });
    const cnt = { error: 0, warn: 0, ok: 0 };
    inc.forEach(function (x) { cnt[x.status]++; });
    return '<section class="card imp-review" id="qz-import" aria-labelledby="imp-rv-h"><div class="card-head"><div><h2 class="h3" id="imp-rv-h">Review ' + items.length + " question" + (items.length === 1 ? "" : "s") + "</h2>" +
        '<p class="hint">From ' + esc(imp.label) + ". Fix anything marked ✕, then add them to the quiz.</p></div>" +
        '<button class="icon-btn" type="button" data-action="imp-cancel" aria-label="Cancel import">✕</button></div>' +
      '<div class="rv-summary" id="rv-summary">' + rvSummary(cnt, inc.length) + "</div>" +
      (imp.dropped ? '<div class="notice notice-warn mb-8">⚠ <span>Only the first 100 questions were kept (' + imp.dropped + " more were in the file). Make a second quiz for the rest.</span></div>" : "") +
      (imp.ai ? '<div class="notice notice-info mb-8">🤖 <span>These questions were read by AI. Check each question and answer, and tick “I checked this question”.</span></div>' : "") +
      '<div class="stack">' + items.map(reviewCardHtml).join("") + "</div>" +
      (imp.unplaced && imp.unplaced.length ? '<details class="fmt-help mt-20"><summary>' + imp.unplaced.length + " line" + (imp.unplaced.length > 1 ? "s weren't" : " wasn't") + " used</summary><div><p class=\"hint\">Titles and instructions usually end up here. If a question is missing, add it by hand or fix the file.</p><ul class=\"unplaced\">" +
        imp.unplaced.slice(0, 60).map(function (l) { return "<li>" + esc(l.slice(0, 200)) + "</li>"; }).join("") + (imp.unplaced.length > 60 ? "<li>…</li>" : "") + "</ul></div></details>" : "") +
      '<div class="rv-foot"><button class="btn btn-primary" type="button" data-action="imp-add" id="rv-add">' + rvAddLabel(inc.length) + '</button><button class="btn btn-outline" type="button" data-action="imp-cancel">Cancel</button></div></section>';
  }
  function rvSummary(cnt, n) {
    return '<span class="pill ok">✓ ' + cnt.ok + " ready</span>" + (cnt.warn ? '<span class="pill warn">⚠ ' + cnt.warn + " to check</span>" : "") + (cnt.error ? '<span class="pill bad">✕ ' + cnt.error + " to fix</span>" : "") +
      (cnt.error || cnt.warn ? '<button class="link-btn" type="button" data-action="rv-next">Go to the next one</button>' : "") + (n === 0 ? '<span class="hint">No questions selected.</span>' : "");
  }
  function rvAddLabel(n) { return "Add " + n + " question" + (n === 1 ? "" : "s") + " to the quiz"; }
  function reviewCardHtml(x, i) {
    const opts = x.kind === "tf" ? ["True", "False"] : x.options;
    const st = x.include ? x.status : "off";
    return '<section class="rv-card st-' + st + '" data-r="' + i + '" aria-label="Imported question ' + (i + 1) + '">' +
      '<div class="q-head"><label class="chip-check"><input type="checkbox" data-rf="include"' + (x.include ? " checked" : "") + "> Include</label><strong>Question " + (i + 1) + "</strong>" +
        '<span class="rv-status" data-rv-status>' + (x.include ? RV_STATUS[x.status][0] + " " + RV_STATUS[x.status][1] : "Not included") + "</span>" + (x.ai_generated ? " " + aiBadge() : "") +
        '<label class="sr-only" for="rk-' + i + '">Type</label><select class="input input-sm" id="rk-' + i + '" data-rf="kind" data-rv-restructure><option value="mcq"' + (x.kind === "mcq" ? " selected" : "") + '>Multiple choice</option><option value="tf"' + (x.kind === "tf" ? " selected" : "") + ">True/false</option></select>" +
        '<label class="q-points">Points <input class="input input-sm" type="number" min="0.5" max="100" step="0.5" data-rf="points" value="' + esc(x.points) + '"></label></div>' +
      '<ul class="rv-issues" data-rv-issues>' + issuesHtml(x.issues) + "</ul>" +
      '<label class="sr-only" for="rp-' + i + '">Question</label><textarea class="input" id="rp-' + i + '" data-rf="prompt" rows="2" maxlength="1000">' + esc(x.prompt) + "</textarea>" +
      '<fieldset class="q-options"><legend class="sr-only">Answer choices. Select the correct one.</legend>' +
        opts.map(function (o, k) {
          return '<div class="q-opt' + (x.correct_index === k ? " correct" : "") + '"><input type="radio" name="rc-' + i + '" value="' + k + '" data-rcorrect aria-label="Choice ' + (k + 1) + ' is correct"' + (x.correct_index === k ? " checked" : "") + ">" +
            (x.kind === "tf" ? '<span class="q-tf">' + esc(o) + "</span>" : '<input class="input" data-ropt="' + k + '" maxlength="300" value="' + esc(o) + '" aria-label="Choice ' + (k + 1) + '">' +
              '<button class="icon-btn" type="button" data-action="rv-opt-remove" data-i="' + i + '" data-k="' + k + '" aria-label="Remove choice ' + (k + 1) + '">✕</button>') + "</div>";
        }).join("") +
        (x.kind === "mcq" && opts.length < 6 ? '<button class="btn btn-ghost btn-sm" type="button" data-action="rv-opt-add" data-i="' + i + '">+ Add choice</button>' : "") +
        (x.answerFrom ? '<span class="hint">Correct answer found in: ' + esc(x.answerFrom) + "." + (x.answerFrom === "bold or highlighted text" && !x.answerConfirmed ? ' <button class="link-btn" type="button" data-action="rv-confirm" data-i="' + i + '">It\'s right</button>' : "") + "</span>" : '<span class="hint">Select the circle next to the correct answer.</span>') +
      "</fieldset>" +
      '<label class="sr-only" for="rx-' + i + '">Explanation</label><textarea class="input" id="rx-' + i + '" data-rf="explanation" rows="1" maxlength="1000" placeholder="Explanation (optional)">' + esc(x.explanation) + "</textarea>" +
      (x.ai_generated ? '<label class="toggle-row check-row"><input type="checkbox" data-rf="reviewed"' + (x.reviewed ? " checked" : "") + '><span><strong>I checked this question and its answer</strong><small>Read by AI. Make sure the question, choices and correct answer are right.</small></span></label>' : "") +
      "</section>";
  }
  function issuesHtml(list) { return (list || []).map(function (t) { return '<li class="' + (t.level === "error" ? "is-error" : "is-warn") + '">' + (t.level === "error" ? "✕ " : "⚠ ") + esc(t.text) + "</li>"; }).join(""); }
  function startReview(r, label, ai) {
    const items = r.questions.map(function (x) {
      return { include: true, kind: x.kind, prompt: x.prompt, options: x.kind === "tf" ? ["True", "False"] : x.options.slice(), correct_index: x.correct_index, points: x.points || 1, explanation: x.explanation || "",
        answerFrom: x.answerFrom || null, answerError: x.answerError || null, ai_generated: !!ai, reviewed: false };
    });
    state.qzImport = { label: label, items: items, unplaced: r.unplaced || [], dropped: r.dropped || 0, ai: !!ai, text: r.text || "" };
    recheckImport();
  }
  function recheckImport() {
    const imp = state.qzImport; if (!imp || !imp.items) return;
    window.SSCImport.check(imp.items, state.qz.questions.map(function (x) { return x.prompt; }));
  }
  function syncReview() {
    const imp = state.qzImport, root = $("qz-import");
    if (!imp || !imp.items || !root) return;
    root.querySelectorAll(".rv-card").forEach(function (cardEl) {
      const x = imp.items[Number(cardEl.dataset.r)]; if (!x) return;
      x.include = cardEl.querySelector('[data-rf="include"]').checked;
      const prompt = cardEl.querySelector('[data-rf="prompt"]').value, kind = cardEl.querySelector('[data-rf="kind"]').value;
      x.prompt = prompt;
      x.points = Number(cardEl.querySelector('[data-rf="points"]').value) || 0;
      x.explanation = cardEl.querySelector('[data-rf="explanation"]').value;
      const rv = cardEl.querySelector('[data-rf="reviewed"]'); if (rv) x.reviewed = rv.checked;
      if (x.kind === "mcq") x.options = Array.from(cardEl.querySelectorAll("[data-ropt]")).map(function (el) { return el.value; });
      const c = cardEl.querySelector("[data-rcorrect]:checked");
      const ci = c ? Number(c.value) : -1;
      if (ci !== x.correct_index) { x.correct_index = ci; x.answerError = null; x.answerConfirmed = true; }
      if (kind !== x.kind) { x.kind = kind; x.answerError = null; if (kind === "tf") { x.options = ["True", "False"]; x.correct_index = -1; } else { x.options = ["", "", "", ""]; x.correct_index = -1; } }
    });
  }
  // Update issue lists and counts without redrawing, so typing isn't interrupted.
  function refreshReview() {
    const imp = state.qzImport, root = $("qz-import");
    if (!imp || !imp.items || !root) return;
    recheckImport();
    root.querySelectorAll(".rv-card").forEach(function (cardEl) {
      const x = imp.items[Number(cardEl.dataset.r)];
      cardEl.className = "rv-card st-" + (x.include ? x.status : "off");
      cardEl.querySelector("[data-rv-status]").textContent = x.include ? RV_STATUS[x.status][0] + " " + RV_STATUS[x.status][1] : "Not included";
      cardEl.querySelector("[data-rv-issues]").innerHTML = issuesHtml(x.issues);
    });
    const inc = imp.items.filter(function (x) { return x.include; }), cnt = { error: 0, warn: 0, ok: 0 };
    inc.forEach(function (x) { cnt[x.status]++; });
    $("rv-summary").innerHTML = rvSummary(cnt, inc.length);
    $("rv-add").textContent = rvAddLabel(inc.length);
  }
  async function importFile(file) {
    const status = $("imp-status");
    if (status) status.textContent = "Reading " + file.name + "…";
    let r;
    try { r = await window.SSCImport.readFile(file); }
    catch (e) {
      if (status) status.textContent = "";
      if (e.code === "pdf_unreadable") {
        state.qzImport = { failed: true, title: "This PDF has no readable text", message: "It may be a scanned page or a photo. You can let the AI read it (PDFs up to 3 MB), or paste the questions.", canAi: file.size <= 3.3 * 1024 * 1024, file: file };
        state.qzPanel = null; redrawEditor(); scrollToId("qz-import"); return;
      }
      throw e;
    }
    if (!r.questions.length) {
      state.qzImport = { failed: true, title: "No questions found in " + file.name, message: "SmartShare looks for numbered questions with lettered choices, or a table with Question and Option columns. Open “How should my questions look?” for examples." + (r.text ? " You can also let the AI find the questions." : ""),
        canAi: !!(r.text && r.text.length > 20) || (r.kind === "pdf" && file.size <= 3.3 * 1024 * 1024), file: r.kind === "pdf" ? file : null, text: r.text };
      state.qzPanel = "upload"; redrawEditor(); scrollToId("qz-import"); return;
    }
    startReview(r, file.name + " (" + r.kindName + ")");
    state.qzPanel = null; redrawEditor(); scrollToId("qz-import");
  }
  function scrollToId(id) { const el = $(id); if (el) { el.scrollIntoView({ block: "start" }); const h = el.querySelector("h2"); if (h) { h.setAttribute("tabindex", "-1"); h.focus({ preventScroll: true }); } } }
  async function aiReadImport(btn) {
    const imp = state.qzImport; if (!imp) return;
    const body = { mode: "extract", level: state.qz.level || "middle", subject: state.qz.subject || "" };
    if (imp.file) Object.assign(body, await readLessonFile(imp.file)); else if (imp.text) body.text = imp.text; else throw new Error("Nothing to read.");
    btn.disabled = true; btn.textContent = "Reading… this can take a minute";
    try {
      try { await A.getUser(); } catch (e) {}
      const r = await fetch("api/ai/quiz", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + A.session.access_token }, body: JSON.stringify(body) });
      let data = {}; try { data = await r.json(); } catch (e) {}
      if (!r.ok) throw new Error(data.error || "The AI couldn't read this file right now.");
      startReview({ questions: data.questions.map(function (x) { return Object.assign({}, x, { answerFrom: x.correct_index >= 0 ? "the file (read by AI)" : null }); }), unplaced: [] }, (imp.file ? imp.file.name : "the file") + " (read by AI)", true);
      redrawEditor(); scrollToId("qz-import");
    } finally { if (document.body.contains(btn)) { btn.disabled = false; btn.textContent = "🤖 Read it with AI"; } }
  }
  function addImported() {
    syncEditor();
    const imp = state.qzImport;
    recheckImport();
    const inc = imp.items.filter(function (x) { return x.include; });
    if (!inc.length) throw new Error("Tick “Include” on at least one question.");
    const bad = inc.filter(function (x) { return x.status === "error"; });
    if (bad.length) { const el = view.querySelector(".rv-card.st-error"); if (el) { el.scrollIntoView({ block: "center" }); const f = el.querySelector("textarea, input"); if (f) f.focus({ preventScroll: true }); } throw new Error(bad.length + " question" + (bad.length > 1 ? "s still need" : " still needs") + " a fix (✕). Fix " + (bad.length > 1 ? "them" : "it") + " or untick Include."); }
    if (state.qz.questions.length + inc.length > 100) throw new Error("A quiz can have up to 100 questions. Untick some, or make a second quiz.");
    state.qz.questions = state.qz.questions.filter(function (x) { return x.prompt.trim() || (x.kind === "mcq" && x.options.some(function (o) { return o.trim(); })); });
    inc.forEach(function (x) {
      const c = compactChoices(x);
      state.qz.questions.push({ kind: x.kind, prompt: x.prompt.trim(), options: c.options, correct_index: c.correct_index, points: Number(x.points) || 1, explanation: x.explanation.trim(), ai_generated: !!x.ai_generated, reviewed: x.ai_generated ? !!x.reviewed : true });
    });
    state.qzImport = null;
    redrawEditor(); scrollToId("qz-qsec");
    toast(inc.length + " question" + (inc.length > 1 ? "s" : "") + " added");
  }
  function aiPanel(qz) {
    const g = state.qzGen || {};
    return '<section class="card ai-panel"><div class="card-head"><h2 class="h3">🤖 Generate with AI</h2>' + aiBadge() + "</div>" +
      '<div class="form-grid">' +
      '<div class="field full"><label for="ai-file">Lesson file (PDF, Word or text)</label><input class="input" id="ai-file" type="file" accept=".pdf,.docx,.txt,.md"><span class="hint">PDF up to 3 MB.</span></div>' +
      '<div class="field full"><label for="ai-text">Or paste lesson text</label><textarea class="input" id="ai-text" rows="4" maxlength="60000" placeholder="Paste the part of the lesson the quiz should cover.">' + esc(g.text || "") + "</textarea></div>" +
      '<div class="field"><label for="ai-lvl">Level</label><select class="input" id="ai-lvl">' + Object.keys(LEVELS).map(function (k) { return '<option value="' + k + '"' + ((g.level || qz.level || "middle") === k ? " selected" : "") + ">" + esc(LEVELS[k].label) + "</option>"; }).join("") + "</select></div>" +
      '<div class="field"><label for="ai-subj">Subject</label><input class="input" id="ai-subj" maxlength="80" value="' + esc(g.subject || qz.subject || "") + '"></div>' +
      '<div class="field"><label for="ai-diff">Difficulty</label><select class="input" id="ai-diff">' + [["easy", "Easy"], ["medium", "Medium"], ["hard", "Hard"]].map(function (o) { return '<option value="' + o[0] + '"' + ((g.difficulty || "medium") === o[0] ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") + "</select></div>" +
      '<div class="field"><label for="ai-count">Number of questions</label><input class="input" id="ai-count" type="number" min="1" max="20" value="' + esc(g.count || 5) + '"></div>' +
      '<div class="field full"><span class="label">Question types</span><div class="row"><label class="chip-check"><input type="checkbox" id="ai-mcq" checked> Multiple choice</label><label class="chip-check"><input type="checkbox" id="ai-tf" checked> True/false</label></div></div>' +
      "</div>" +
      '<div class="notice notice-info mt-8">🔒 <span>Only the lesson material is sent to the AI service. Don\'t upload student work, names or grades. Every AI question must be checked by you before publishing.</span></div>' +
      '<div class="row mt-20"><button class="btn btn-primary" type="button" data-action="qz-generate">Generate questions</button><span class="hint" id="ai-status" role="status"></span></div></section>';
  }
  function questionHtml(x, i, issues) {
    const opts = x.kind === "tf" ? ["True", "False"] : x.options;
    const hasErr = (issues || []).some(function (t) { return t.level === "error"; });
    return '<section class="q-card' + (x.ai_generated && !x.reviewed ? " needs-check" : "") + (hasErr ? " has-error" : "") + '" data-q="' + i + '">' +
      '<div class="q-head"><button class="drag-handle" type="button" data-drag="' + i + '" aria-label="Move question ' + (i + 1) + '. Drag, or press the up and down arrow keys." title="Drag to reorder">⠿</button><strong>Question ' + (i + 1) + "</strong>" + (x.ai_generated ? " " + aiBadge() : "") +
        '<label class="sr-only" for="qk-' + i + '">Type</label><select class="input input-sm" id="qk-' + i + '" data-f="kind" data-restructure><option value="mcq"' + (x.kind === "mcq" ? " selected" : "") + '>Multiple choice</option><option value="tf"' + (x.kind === "tf" ? " selected" : "") + ">True/false</option></select>" +
        '<label class="q-points">Points <input class="input input-sm" type="number" min="0.5" max="100" step="0.5" data-f="points" value="' + esc(x.points) + '"></label>' +
        '<span class="q-tools"><button class="icon-btn" type="button" data-action="qz-move" data-dir="-1" data-i="' + i + '" aria-label="Move question ' + (i + 1) + ' up"' + (i === 0 ? " disabled" : "") + '>↑</button>' +
        '<button class="icon-btn" type="button" data-action="qz-move" data-dir="1" data-i="' + i + '" aria-label="Move question ' + (i + 1) + ' down">↓</button>' +
        '<button class="icon-btn" type="button" data-action="qz-dup" data-i="' + i + '" aria-label="Duplicate question ' + (i + 1) + '" title="Duplicate">⧉</button>' +
        '<button class="icon-btn" type="button" data-action="qz-to-bank" data-i="' + i + '" aria-label="Save question ' + (i + 1) + ' to question bank" title="Save to question bank">☆</button>' +
        '<button class="icon-btn" type="button" data-action="qz-remove" data-i="' + i + '" aria-label="Delete question ' + (i + 1) + '" title="Delete">🗑</button></span></div>' +
      (issues && issues.length ? '<ul class="rv-issues">' + issuesHtml(issues.filter(function (t) { return t.level === "error" || /Same question/.test(t.text); })) + "</ul>" : "") +
      '<label class="sr-only" for="qp-' + i + '">Question ' + (i + 1) + '</label><textarea class="input" id="qp-' + i + '" data-f="prompt" rows="2" maxlength="1000" placeholder="Type the question">' + esc(x.prompt) + "</textarea>" +
      '<fieldset class="q-options"><legend class="sr-only">Answer options. Select the correct one.</legend>' +
        opts.map(function (o, k) {
          return '<div class="q-opt' + (x.correct_index === k ? " correct" : "") + '"><input type="radio" name="qc-' + i + '" value="' + k + '" data-correct aria-label="Mark option ' + (k + 1) + ' as correct"' + (x.correct_index === k ? " checked" : "") + ">" +
            (x.kind === "tf" ? '<span class="q-tf">' + esc(o) + "</span>" : '<input class="input" data-opt="' + k + '" maxlength="300" value="' + esc(o) + '" placeholder="Option ' + (k + 1) + '" aria-label="Option ' + (k + 1) + '">' +
              (opts.length > 2 ? '<button class="icon-btn" type="button" data-action="qz-opt-remove" data-i="' + i + '" data-k="' + k + '" aria-label="Remove option ' + (k + 1) + '">✕</button>' : "")) + "</div>";
        }).join("") +
        (x.kind === "mcq" && opts.length < 6 ? '<button class="btn btn-ghost btn-sm" type="button" data-action="qz-opt-add" data-i="' + i + '">+ Add option</button>' : "") +
        '<span class="hint">Select the circle next to the correct answer.</span></fieldset>' +
      '<label class="sr-only" for="qe-' + i + '">Explanation</label><textarea class="input" id="qe-' + i + '" data-f="explanation" rows="2" maxlength="1000" placeholder="Explanation shown with the correct answer (optional)">' + esc(x.explanation) + "</textarea>" +
      (x.ai_generated ? '<label class="toggle-row check-row"><input type="checkbox" data-f="reviewed"' + (x.reviewed ? " checked" : "") + '><span><strong>I checked this question and its answer</strong><small>Written by AI. Make sure the question, options and correct answer are right.</small></span></label>' : "") +
      "</section>";
  }
  // Read the editor's fields back into state.qz.
  function syncEditor() {
    const root = $("qz-editor"), qz = state.qz;
    if (!root || !qz) return;
    syncReview();
    const pt = $("imp-text"); if (pt) state.qzPaste = pt.value;
    root.querySelectorAll("[data-s]").forEach(function (el) {
      const k = el.dataset.s;
      if (el.type === "checkbox") qz[k] = el.checked;
      else if (el.type === "radio") { if (el.checked) qz[k] = k === "assign_all" ? el.value === "all" : el.value; }
      else if (el.type === "datetime-local") qz[k] = el.value ? new Date(el.value).toISOString() : "";
      else qz[k] = el.value;
    });
    if (!qz.assign_all) qz.assignees = Array.from(root.querySelectorAll("[data-assignee]:checked")).map(function (el) { return el.dataset.assignee; });
    root.querySelectorAll(".q-card").forEach(function (card) {
      const x = qz.questions[Number(card.dataset.q)];
      if (!x) return;
      const kind = card.querySelector('[data-f="kind"]').value;
      x.prompt = card.querySelector('[data-f="prompt"]').value;
      x.points = Number(card.querySelector('[data-f="points"]').value) || 1;
      x.explanation = card.querySelector('[data-f="explanation"]').value;
      const rv = card.querySelector('[data-f="reviewed"]'); if (rv) x.reviewed = rv.checked;
      if (x.kind === "mcq") x.options = Array.from(card.querySelectorAll("[data-opt]")).map(function (el) { return el.value; });
      const c = card.querySelector("[data-correct]:checked"); x.correct_index = c ? Number(c.value) : -1;
      if (kind !== x.kind) { x.kind = kind; x.options = kind === "tf" ? ["True", "False"] : ["", "", "", ""]; x.correct_index = kind === "tf" ? 0 : -1; }
    });
  }
  function redrawEditor() {
    const root = $("qz-editor");
    if (!root) return;
    const y = window.scrollY;
    root.innerHTML = editorHtml(state.qz, state.qzCircles || []);
    window.scrollTo(0, y);
  }
  function quizPayload() {
    const qz = state.qz;
    const nAi = qz.questions.filter(function (x) { return x.ai_generated; }).length;
    qz.source = !nAi ? "manual" : nAi === qz.questions.length ? "ai" : "hybrid";
    return { id: qz.id, title: qz.title, subject: qz.subject, level: qz.level, instructions: qz.instructions, source: qz.source, circle_id: qz.circle_id,
      due_at: qz.due_at || "", time_limit_minutes: qz.time_limit_minutes || "", max_attempts: qz.max_attempts, pass_percent: qz.pass_percent,
      shuffle_questions: qz.shuffle_questions, show_explanations: qz.show_explanations, show_answers: qz.show_answers, results_visibility: qz.results_visibility,
      assign_all: qz.assign_all, assignees: qz.assign_all ? [] : qz.assignees,
      questions: qz.questions.map(function (x) { return { kind: x.kind, prompt: x.prompt, options: x.kind === "tf" ? ["True", "False"] : x.options.map(function (o) { return o.trim(); }).filter(Boolean), correct_index: x.correct_index, points: x.points, explanation: x.explanation, ai_generated: x.ai_generated, reviewed: x.reviewed }; }) };
  }
  // Shows problems and returns false when a question can't be saved yet.
  function blockOnProblems() {
    state.qzTried = true;
    const pr = editorProblems(state.qz);
    if (!pr.shown) return true;
    redrawEditor();
    const el = view.querySelector(".q-card.has-error"); if (el) el.scrollIntoView({ block: "center" });
    toast(pr.shown + " question" + (pr.shown > 1 ? "s need" : " needs") + " a fix first. Look for the red ✕ notes.");
    return false;
  }
  async function saveQuiz() {
    syncEditor();
    // Drop empty options but keep the correct answer pointing at the same text.
    state.qz.questions.forEach(function (x) {
      if (x.kind !== "mcq") return;
      const keep = []; let ci = -1;
      x.options.forEach(function (o, k) { if (o.trim()) { if (k === x.correct_index) ci = keep.length; keep.push(o); } });
      x.options = keep; x.correct_index = ci;
    });
    state.qz.id = await DB.rpc("save_quiz", { _quiz: quizPayload() });
    return state.qz.id;
  }
  function previewHtml(qz, withAnswers) {
    return '<div class="quiz-preview"><h2 id="modal-title">' + esc(qz.title || "Untitled quiz") + "</h2>" +
      '<p class="hint">Preview: this is what students see.' + (qz.time_limit_minutes ? " Time limit " + esc(qz.time_limit_minutes) + " minutes." : "") + "</p>" +
      (qz.instructions ? "<p>" + esc(qz.instructions) + "</p>" : "") +
      '<label class="toggle-row"><input type="checkbox" data-preview-answers' + (withAnswers ? " checked" : "") + '><span><strong>Show correct answers</strong><small>Only you see this switch.</small></span></label>' +
      '<ol class="take-list">' + qz.questions.map(function (x, i) {
        const opts = x.kind === "tf" ? ["True", "False"] : x.options.filter(function (o) { return o.trim(); });
        return '<li class="take-q"><div class="take-prompt">' + esc(x.prompt || "(empty question)") + ' <span class="hint">· ' + esc(x.points) + " pt" + (x.points == 1 ? "" : "s") + "</span>" + (x.ai_generated ? " " + aiBadge() : "") + "</div>" +
          opts.map(function (o, k) { return '<div class="take-opt' + (withAnswers && k === x.correct_index ? " correct" : "") + '"><span class="take-dot" aria-hidden="true"></span>' + esc(o) + (withAnswers && k === x.correct_index ? " ✓" : "") + "</div>"; }).join("") +
          (withAnswers && x.explanation ? '<div class="take-expl">' + esc(x.explanation) + "</div>" : "") + "</li>";
      }).join("") + "</ol>" +
      '<div class="dialog-actions"><button class="btn btn-primary" type="button" data-close>Close preview</button></div></div>';
  }
  async function readLessonFile(file) {
    if (!file) return {};
    const name = file.name.toLowerCase();
    if (name.endsWith(".pdf")) {
      if (file.size > 3.3 * 1024 * 1024) throw new Error("That PDF is larger than 3 MB. Upload a shorter section or paste the text.");
      const b64 = await new Promise(function (ok, bad) { const r = new FileReader(); r.onload = function () { ok(String(r.result).split(",")[1] || ""); }; r.onerror = bad; r.readAsDataURL(file); });
      return { pdf_base64: b64 };
    }
    if (name.endsWith(".docx")) return { text: (await window.SSCDocText.docx(await file.arrayBuffer())).slice(0, 60000) };
    if (/\.(txt|md)$/.test(name)) return { text: (await file.text()).slice(0, 60000) };
    throw new Error("Upload a PDF, Word (.docx) or text file.");
  }
  async function generateQuestions(btn) {
    syncEditor();
    const status = $("ai-status");
    const g = state.qzGen = { text: $("ai-text").value, level: $("ai-lvl").value, subject: $("ai-subj").value, difficulty: $("ai-diff").value, count: Number($("ai-count").value) || 5 };
    const types = []; if ($("ai-mcq").checked) types.push("mcq"); if ($("ai-tf").checked) types.push("tf");
    if (!types.length) throw new Error("Choose at least one question type.");
    const fileData = await readLessonFile($("ai-file").files[0]);
    const body = Object.assign({ level: g.level, subject: g.subject, difficulty: g.difficulty, count: Math.min(20, Math.max(1, g.count)), types: types },
      fileData.text ? { text: (g.text ? g.text + "\n\n" : "") + fileData.text } : { text: g.text }, fileData.pdf_base64 ? { pdf_base64: fileData.pdf_base64 } : {});
    btn.disabled = true; status.textContent = "Writing questions… this can take up to a minute.";
    try {
      try { await A.getUser(); } catch (e) {}
      const r = await fetch("api/ai/quiz", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + A.session.access_token }, body: JSON.stringify(body) });
      let data = {}; try { data = await r.json(); } catch (e) {}
      if (!r.ok) throw new Error(data.error || "The AI generator couldn't answer right now.");
      const manual = state.qz.questions.filter(function (x) { return !x.ai_generated && x.prompt.trim(); }).length;
      state.qz.questions = state.qz.questions.filter(function (x) { return x.prompt.trim() || x.ai_generated; }).concat(data.questions);
      state.qz.source = manual ? "hybrid" : "ai";
      if (!state.qz.subject && g.subject) state.qz.subject = g.subject;
      if (!state.qz.level) state.qz.level = g.level;
      redrawEditor();
      toast(data.questions.length + " AI questions added. Check each one before publishing.");
    } finally { btn.disabled = false; const s2 = $("ai-status"); if (s2) s2.textContent = ""; }
  }
  async function bankPicker() {
    const rows = await DB.select("question_bank", "select=*&order=created_at.desc&limit=300");
    state.bankRows = rows;
    openModal('<form data-form="bank-pick"><h2 id="modal-title">Add from question bank</h2>' +
      (rows.length ? '<label class="sr-only" for="bk-q">Search</label><input class="input mb-8" id="bk-q" type="search" placeholder="Search questions" data-bank-search>' +
        '<div class="bank-list">' + rows.map(function (b, k) {
          return '<label class="bank-item" data-bank-text="' + esc((b.prompt + " " + b.subject).toLowerCase()) + '"><input type="checkbox" name="b' + k + '" value="' + k + '"><span><strong>' + esc(b.prompt) + "</strong>" +
            '<small>' + esc((b.kind === "tf" ? "True/false" : "Multiple choice") + (b.subject ? " · " + b.subject : "") + " · " + Number(b.points) + " pt") + (b.ai_generated ? " · AI" : "") + "</small></span></label>";
        }).join("") + "</div>" : empty("Your question bank is empty. Use ☆ on any question to save it here.")) +
      '<div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Cancel</button>' + (rows.length ? '<button class="btn btn-primary" type="submit">Add selected</button>' : "") + "</div></form>");
  }

  // ---------- Results and analytics ----------
  sections["tutor.quizresults"] = async function () {
    if (!state.qzResults) { location.hash = "#tutor/quizzes"; return ""; }
    const a = await DB.rpc("quiz_analytics", { _quiz: state.qzResults });
    state.qzAnalytics = a;
    const done = a.students.filter(function (s) { return s.best != null; });
    const scores = done.map(function (s) { return Number(s.best); });
    const avg = scores.length ? scores.reduce(function (x, y) { return x + y; }, 0) / scores.length : null;
    const passRate = done.length ? Math.round(100 * done.filter(function (s) { return s.passed; }).length / done.length) : null;
    const qs = a.questions.map(function (x) { return Object.assign({}, x, { rate: x.attempts ? Math.round(100 * x.correct / x.attempts) : null }); });
    const missed = qs.filter(function (x) { return x.rate != null; }).sort(function (p, r) { return p.rate - r.rate; });
    const buckets = [["0–49", 0, 50], ["50–59", 50, 60], ["60–69", 60, 70], ["70–79", 70, 80], ["80–89", 80, 90], ["90–100", 90, 101]].map(function (b) {
      const n = scores.filter(function (v) { return v >= b[1] && v < b[2]; }).length; return { label: b[0], value: n, tip: b[0] + "%: " + n + " student" + (n === 1 ? "" : "s") }; });
    const Q = a.quiz;
    return head(Q.title, (Q.subject ? Q.subject + " · " : "") + "Passing score " + Q.pass_percent + "% · results " + (Q.released ? "visible to students" : "not released yet"),
        '<div class="row"><button class="btn btn-outline" type="button" data-action="qz-back">Back</button>' + (!Q.released ? '<button class="btn btn-primary" type="button" data-action="qz-release" data-id="' + esc(Q.id) + '">Release results</button>' : "") +
        '<button class="btn btn-outline" type="button" data-action="qz-csv">Download CSV</button></div>') +
      '<div class="grid grid-4 mb-20">' + stat(done.length + " of " + a.students.length, "Students submitted") + stat(pctTxt(avg), "Average score") +
        stat(scores.length ? pctTxt(Math.max.apply(null, scores)) + " / " + pctTxt(Math.min.apply(null, scores)) : "—", "Highest / lowest") + stat(passRate == null ? "—" : passRate + "%", "Pass rate") + "</div>" +
      '<div class="grid grid-2 mb-20">' +
        card("Correct answers by question", qs.length && done.length ? hbarChart(qs.map(function (x) { return { label: "Q" + x.position, value: x.rate || 0, text: x.rate == null ? "—" : x.rate + "%", tip: "Question " + x.position + ": " + (x.rate == null ? "no answers" : x.rate + "% correct") }; }), "Percent of attempts that got each question right") : empty("No submissions yet.")) +
        card("Score distribution", done.length ? colChart(buckets, "Number of students in each score range") : empty("No submissions yet.")) + "</div>" +
      '<div class="grid grid-2">' +
        card("Most often missed", missed.length ? missed.slice(0, 5).map(function (x) { return '<div class="item"><div><div class="t">Q' + x.position + ". " + esc(x.prompt.length > 110 ? x.prompt.slice(0, 108) + "…" : x.prompt) + '</div><div class="s">' + x.correct + " of " + x.attempts + " attempts correct</div></div><strong>" + x.rate + "%</strong></div>"; }).join("") : empty("Shows up after students submit.")) +
        card("Students", a.students.length ? '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Student results</caption><thead><tr><th scope="col">Student</th><th scope="col">Best score</th><th scope="col">Attempts</th><th scope="col">Result</th><th scope="col"><span class="sr-only">Review</span></th></tr></thead><tbody>' +
          a.students.map(function (s) {
            return "<tr><td>" + esc(s.name || "Student") + "</td><td>" + esc(pctTxt(s.best)) + "</td><td>" + esc(s.attempts) + "</td><td>" + (s.best == null ? '<span class="pill">Not submitted</span>' : s.passed ? '<span class="pill ok">Passed</span>' : '<span class="pill bad">Not passed</span>') + "</td>" +
              "<td>" + (s.last_attempt ? '<button class="btn btn-outline btn-sm" type="button" data-action="qz-review" data-id="' + esc(s.last_attempt) + '">Review</button>' : "") + "</td></tr>";
          }).join("") + "</tbody></table></div>" : empty("No students assigned.")) + "</div>";
  };
  function resultHtml(r, forWho) {
    let body;
    if (!r.submitted_at) body = '<p>This attempt hasn\'t been submitted yet.</p>';
    else if (!r.released) body = '<div class="result-wait">⏳ <div><strong>Submitted ' + esc(fmt(r.submitted_at)) + '</strong><p class="mb-0">' + (forWho === "parent" ? "The professional hasn't released results yet." : "Your professional will release the results. You'll get a notification.") + "</p></div></div>";
    else {
      body = '<div class="result-score ' + (r.passed ? "pass" : "fail") + '"><div class="big">' + esc(pctTxt(r.percent)) + '</div><div><strong>' + (r.passed ? "Passed" : "Not passed yet") + "</strong><br>" + esc(Number(r.score) + " of " + Number(r.max_score) + " points · passing score " + r.pass_percent + "%") + (r.auto_submitted ? '<br><span class="hint">Submitted automatically when time ran out.</span>' : "") + "</div></div>";
      if (r.show_answers && r.questions) {
        body += '<ol class="take-list review">' + r.questions.map(function (x) {
          return '<li class="take-q ' + (x.is_correct ? "right" : "wrong") + '"><div class="take-prompt">' + (x.is_correct ? "✅ " : "❌ ") + esc(x.prompt) + ' <span class="hint">· ' + Number(x.points) + " pt</span>" + (x.ai_generated ? " " + aiBadge() : "") + "</div>" +
            x.options.map(function (o, k) {
              const cls = k === x.correct_index ? " correct" : (k === x.chosen ? " chosen-wrong" : "");
              return '<div class="take-opt' + cls + '"><span class="take-dot" aria-hidden="true"></span>' + esc(o) + (k === x.correct_index ? ' <span class="sr-only">(correct answer)</span> ✓' : "") + (k === x.chosen ? ' <span class="hint">· ' + (forWho === "self" ? "your answer" : "answer given") + "</span>" : "") + "</div>";
            }).join("") + (x.chosen == null ? '<div class="hint">No answer given.</div>' : "") +
            (x.explanation ? '<div class="take-expl">' + esc(x.explanation) + "</div>" : "") + "</li>";
        }).join("") + "</ol>";
      } else body += '<p class="hint">Your professional chose not to show the correct answers for this quiz.</p>';
    }
    return '<div class="quiz-result"><h2 id="modal-title">' + esc(r.title) + "</h2><p class=\"hint\">" + esc((r.student ? r.student + " · " : "") + "Attempt " + r.attempt_no) + "</p>" + body + "</div>";
  }
  async function reviewModal(id, forWho) {
    const r = await DB.rpc("quiz_result", { _attempt: id });
    openModal(resultHtml(r, forWho) + '<div class="dialog-actions"><button class="btn btn-primary" type="button" data-close>Close</button></div>');
  }

  // ---------- Professional gradebook ----------
  sections["tutor.gradebook"] = async function () {
    const rows = await DB.rpc("tutor_gradebook", {});
    state.tutorGrades = rows;
    if (!rows.length) return head("Gradebook", "Every quiz result from your Study Circles.") + card("No results yet", empty("Results appear here as students submit quizzes."));
    const quizzes = []; const qSeen = {}; const students = {};
    rows.slice().sort(function (a, b) { return new Date(a.submitted_at) - new Date(b.submitted_at); }).forEach(function (r) {
      if (!qSeen[r.quiz_id]) { qSeen[r.quiz_id] = true; quizzes.push({ id: r.quiz_id, title: r.title }); }
      const s = students[r.student_id] = students[r.student_id] || { name: r.student, scores: {}, list: [] };
      s.scores[r.quiz_id] = r; s.list.push(Number(r.best_percent));
    });
    const sList = Object.keys(students).map(function (k) { return students[k]; }).sort(function (a, b) { return String(a.name).localeCompare(b.name); });
    const quizAvg = function (qid) { const v = sList.map(function (s) { return s.scores[qid]; }).filter(Boolean).map(function (r) { return Number(r.best_percent); }); return v.length ? v.reduce(function (a, b) { return a + b; }, 0) / v.length : null; };
    return head("Gradebook", "Best score per student and quiz. Students and parents see a score only once you release it.", '<button class="btn btn-outline" type="button" data-action="gb-csv">Download CSV</button>') + '<div class="stack">' +
      card("Scores", '<div class="table-wrap"><table class="data-table gradebook"><caption class="sr-only">Gradebook</caption><thead><tr><th scope="col">Student</th>' + quizzes.map(function (q) { return '<th scope="col">' + esc(q.title) + "</th>"; }).join("") + '<th scope="col">Average</th></tr></thead><tbody>' +
        sList.map(function (s) {
          const avg = s.list.reduce(function (a, b) { return a + b; }, 0) / s.list.length;
          return '<tr><th scope="row">' + esc(s.name || "Student") + "</th>" + quizzes.map(function (q) { const r = s.scores[q.id]; return "<td>" + (r ? '<span class="grade ' + (r.passed ? "pass" : "fail") + '">' + esc(pctTxt(r.best_percent)) + "</span>" : '<span class="hint">—</span>') + "</td>"; }).join("") + "<td><strong>" + esc(pctTxt(avg)) + "</strong></td></tr>";
        }).join("") + '<tr class="avg-row"><th scope="row">Quiz average</th>' + quizzes.map(function (q) { return "<td>" + esc(pctTxt(quizAvg(q.id))) + "</td>"; }).join("") + "<td></td></tr></tbody></table></div>") +
      card("Improvement over time", '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Improvement over time</caption><thead><tr><th scope="col">Student</th><th scope="col">Quizzes</th><th scope="col">First score</th><th scope="col">Latest score</th><th scope="col">Change</th></tr></thead><tbody>' +
        sList.map(function (s) {
          const first = s.list[0], last = s.list[s.list.length - 1], d = last - first;
          return "<tr><td>" + esc(s.name || "Student") + "</td><td>" + s.list.length + "</td><td>" + esc(pctTxt(first)) + "</td><td>" + esc(pctTxt(last)) + "</td><td>" +
            (s.list.length < 2 ? '<span class="hint">needs 2 quizzes</span>' : '<span class="trend ' + (d > 0 ? "up" : d < 0 ? "down" : "") + '">' + (d > 0 ? "▲ +" : d < 0 ? "▼ " : "■ ") + esc(Math.round(d * 10) / 10) + " pts</span>") + "</td></tr>";
        }).join("") + "</tbody></table></div>") + "</div>";
  };

  // ---------- Question bank ----------
  sections["tutor.bank"] = async function () {
    const rows = await DB.select("question_bank", "select=*&order=created_at.desc&limit=500");
    state.bankRows = rows;
    return head("Question bank", "Save questions once and reuse them in any quiz.", '<button class="btn btn-primary" type="button" data-action="bank-new">New question</button>') +
      card(rows.length + " saved question" + (rows.length === 1 ? "" : "s"), rows.length ? '<input class="input mb-20" type="search" placeholder="Search by question or subject" aria-label="Search the question bank" data-bank-search>' +
        '<div class="bank-list wide">' + rows.map(function (b, k) {
          return '<div class="bank-item" data-bank-text="' + esc((b.prompt + " " + b.subject).toLowerCase()) + '"><label class="bank-pick"><input type="checkbox" data-bank-use="' + k + '" aria-label="Select for a new quiz"></label><span><strong>' + esc(b.prompt) + "</strong>" +
            '<small>' + esc((b.kind === "tf" ? "True/false" : "Multiple choice") + (b.subject ? " · " + b.subject : "") + (b.level && LEVELS[b.level] ? " · " + LEVELS[b.level].short : "") + " · " + Number(b.points) + " pt · answer: " + (b.options[b.correct_index] || "")) + (b.ai_generated ? " · AI" : "") + "</small></span>" +
            '<button class="btn btn-outline btn-sm" type="button" data-action="bank-delete" data-id="' + esc(b.id) + '">Delete</button></div>';
        }).join("") + '</div><div class="row mt-20"><button class="btn btn-outline" type="button" data-action="bank-use">Start a quiz with selected</button></div>' : empty("Nothing saved yet. Use ☆ on a question in the quiz editor, or add one here."));
  };
  function bankForm() {
    return '<form data-form="bank-new"><h2 id="modal-title">New bank question</h2>' +
      '<div class="field"><label for="bn-kind">Type</label><select class="input" id="bn-kind" name="kind"><option value="mcq">Multiple choice</option><option value="tf">True/false</option></select></div>' +
      '<div class="field"><label for="bn-prompt">Question</label><textarea class="input" id="bn-prompt" name="prompt" rows="2" maxlength="1000" required></textarea></div>' +
      '<div class="field"><label for="bn-opts">Options, one per line (multiple choice)</label><textarea class="input" id="bn-opts" name="options" rows="4" placeholder="First line, second line…"></textarea></div>' +
      '<div class="field"><label for="bn-correct">Correct option number (1 = first; for true/false 1 = True, 2 = False)</label><input class="input" id="bn-correct" name="correct" type="number" min="1" max="6" value="1" required></div>' +
      '<div class="form-grid"><div class="field"><label for="bn-subj">Subject</label><input class="input" id="bn-subj" name="subject" maxlength="80"></div><div class="field"><label for="bn-pts">Points</label><input class="input" id="bn-pts" name="points" type="number" min="0.5" max="100" step="0.5" value="1"></div></div>' +
      '<div class="field"><label for="bn-exp">Explanation (optional)</label><textarea class="input" id="bn-exp" name="explanation" rows="2" maxlength="1000"></textarea></div>' +
      '<div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">Save</button></div></form>';
  }

  // ---------- Students ----------
  const ST_LABEL = { available: ["To do", "warn"], in_progress: ["In progress", "warn"], retake: ["Can retake", ""], submitted: ["Submitted", "ok"], missed: ["Missed", "bad"] };
  async function quizListView(sid, forParent) {
    const rows = await DB.rpc("student_quizzes", sid ? { _student: sid } : {});
    const todo = rows.filter(function (r) { return r.state === "available" || r.state === "in_progress" || r.state === "retake"; });
    const done = rows.filter(function (r) { return r.state === "submitted" || (r.state === "retake" && r.attempts_used); });
    const missed = rows.filter(function (r) { return r.state === "missed"; });
    const item = function (r, act) {
      return '<div class="item"><div><div class="t">' + esc(r.title) + " " + statusPill(r.state, ST_LABEL) + '</div><div class="s">' + esc([r.subject, r.circle, r.tutor].filter(Boolean).join(" · ")) + '</div><div class="s">' +
        esc(r.question_count + " questions" + (r.time_limit_minutes ? " · " + r.time_limit_minutes + " min" : "") + " · " + r.attempts_used + " of " + r.max_attempts + " attempts" + (r.due_at ? " · due " + fmt(r.due_at) : "")) + "</div>" +
        (r.attempts_used && r.state !== "in_progress" ? '<div class="s">' + (r.released ? "Best score: <strong>" + esc(pctTxt(r.best_percent)) + "</strong> " + (r.passed ? '<span class="pill ok">Passed</span>' : '<span class="pill bad">Not passed</span>') : "⏳ Waiting for results") + "</div>" : "") + "</div>" + (act || "") + "</div>";
    };
    if (forParent) return { rows: rows, html: card("Quizzes", rows.length ? rows.map(function (r) { return item(r, r.last_attempt && r.released ? '<button class="btn btn-outline btn-sm" type="button" data-action="qz-review" data-for="parent" data-id="' + esc(r.last_attempt) + '">Review</button>' : ""); }).join("") : empty("No quizzes assigned yet.")) };
    return head(levelFor(state.profile) === "elementary" ? "My quizzes" : "Quizzes", "Quizzes from your Study Circles. Your score shows when your professional releases it.") + '<div class="stack">' +
      card("To do", todo.length ? todo.map(function (r) {
        return item(r, '<div class="actions"><button class="btn btn-primary btn-sm" type="button" data-action="quiz-start" data-id="' + esc(r.quiz_id) + '">' + (r.state === "in_progress" ? "Continue" : r.state === "retake" ? "Try again" : "Start") + "</button></div>");
      }).join("") : empty("Nothing to do right now. 🎉")) +
      card("Finished", done.length ? done.map(function (r) { return item(r, r.last_attempt ? '<button class="btn btn-outline btn-sm" type="button" data-action="qz-review" data-for="self" data-id="' + esc(r.last_attempt) + '">' + (r.released ? "See results" : "Details") + "</button>" : ""); }).join("") : empty("Finished quizzes appear here.")) +
      (missed.length ? card("Missed or closed", missed.map(function (r) { return item(r, ""); }).join("")) : "") + "</div>";
  }
  sections["student.quizzes"] = function () { return quizListView(null, false); };
  async function startQuizConfirm(id) {
    const rows = await DB.rpc("student_quizzes", {});
    const r = rows.find(function (x) { return x.quiz_id === id; });
    if (!r) throw new Error("Quiz not found.");
    if (r.state === "in_progress") return beginQuiz(id);
    openModal('<div><h2 id="modal-title">' + esc(r.title) + '</h2><ul class="plain-list mb-20"><li>' + esc(r.question_count) + " questions</li>" +
      (r.time_limit_minutes ? "<li>Time limit: " + esc(r.time_limit_minutes) + " minutes. The timer starts when you press Start and doesn't stop.</li>" : "<li>No time limit.</li>") +
      "<li>Attempt " + (r.attempts_used + 1) + " of " + r.max_attempts + ".</li>" + (r.due_at ? "<li>Due " + esc(fmt(r.due_at)) + ".</li>" : "") +
      "<li>Your answers save automatically.</li></ul>" +
      '<div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Not now</button><button class="btn btn-primary" type="button" data-quiz-go="' + esc(id) + '">Start</button></div></div>');
  }
  async function beginQuiz(id) {
    state.attempt = await DB.rpc("start_quiz", { _quiz: id });
    state.attemptAnswers = Object.assign({}, state.attempt.answers || {});
    state.lastResult = null;
    closeModal();
    location.hash = "#student/takequiz";
    if (state.section === "takequiz") rerender();
  }
  /* SmartMemory (flashcards with spaced review). Scheduling runs in the database; the page only shows cards and sends the answer. */
  const SM_LEVELS = [["kindergarten", "Kindergarten"], ["elementary", "Elementary"], ["middle", "Middle school"], ["high", "High school"], ["college", "College"], ["adult", "Adult education"]];
  const SM_RATINGS = [["again", "Again"], ["hard", "Hard"], ["good", "Good"], ["easy", "Easy"]];
  function smStat(label, value) { return '<div class="sm-stat"><strong>' + esc(String(value == null ? 0 : value)) + "</strong><span>" + esc(label) + "</span></div>"; }
  function smStudentHtml(dash, queue, shown) {
    const stats = '<div class="sm-stats">' + smStat("Due today", dash.due_today) + smStat("New", dash.new_cards) + smStat("Mastered", dash.mastered) + smStat("Needs practice", dash.needs_practice) + smStat("Day streak", dash.streak_days) + "</div>";
    if (!queue.length) {
      return head("SmartMemory", "Flashcards that come back at the right time.") + stats +
        card("All caught up", '<p class="hint">No cards are due right now. Come back tomorrow, or ask your tutor for new cards.</p>');
    }
    const c = queue[0];
    const body = '<div class="sm-card sm-kind-' + esc(c.kind) + '"><div class="sm-face">' + esc(c.front) + "</div>" +
      (c.hint && !shown ? '<p class="hint sm-hint">Hint: ' + esc(c.hint) + "</p>" : "") +
      (shown ? '<div class="sm-back" role="region" aria-label="Answer">' + esc(c.back) + "</div>" : "") + "</div>";
    const actions = !shown
      ? '<div class="row mt-20"><button class="btn btn-primary btn-lg" type="button" data-action="sm-show">Show answer</button></div>'
      : '<p class="hint mt-20">How well did you remember it?</p><div class="sm-rate">' + SM_RATINGS.map(function (r) {
          return '<button class="btn sm-rate-' + r[0] + '" type="button" data-action="sm-rate" data-id="' + esc(c.card_id) + '" data-rating="' + r[0] + '">' + r[1] + "</button>";
        }).join("") + "</div>";
    return head("SmartMemory", queue.length + " card" + (queue.length === 1 ? "" : "s") + " to review") + stats +
      card("Review", '<p class="hint">' + esc(c.subject) + " · card " + (c.is_new ? "new" : "due") + "</p>" + body + actions);
  }
  sections["student.memory"] = async function () {
    const [dash, due] = await Promise.all([DB.rpc("sm_dashboard", {}), DB.rpc("sm_due_cards", { _limit: 30 })]);
    return smStudentHtml(dash || {}, due || [], !!state.smShown);
  };
  function smFormHtml(circle) {
    return '<h3>New flashcard</h3><p class="hint">Saved as a draft. Approve it before students see it.</p>' +
      '<label>Subject<input id="sm-subject" maxlength="80" value="' + esc(circle.subject || "") + '"></label>' +
      '<label>Level<select id="sm-level">' + SM_LEVELS.map(function (l) { return '<option value="' + l[0] + '">' + l[1] + "</option>"; }).join("") + "</select></label>" +
      '<label>Type<select id="sm-kind"><option value="qa">Question and answer</option><option value="vocabulary">Vocabulary</option><option value="formula">Formula</option><option value="fill_blank">Fill in the blank</option></select></label>' +
      '<label>Front (question or term)<textarea id="sm-front" maxlength="500" rows="3"></textarea></label>' +
      '<label>Back (answer)<textarea id="sm-back" maxlength="800" rows="3"></textarea></label>' +
      '<label>Hint (optional)<input id="sm-hint" maxlength="200"></label>' +
      '<label>Language<input id="sm-lang" maxlength="8" value="en"></label>' +
      '<div class="row mt-20"><button class="btn btn-primary" type="button" data-action="sm-save">Save draft</button></div>';
  }
  sections["tutor.memory"] = async function () {
    const circles = await DB.select("study_circles", "select=id,name,subject&tutor_id=eq." + state.me.id + "&order=name.asc");
    if (!circles.length) return head("SmartMemory", "Flashcards for your Study Circles.") + card("No Study Circles", '<p class="hint">Create a Study Circle first, then add flashcards for it.</p>');
    if (!state.smCircle || !circles.some(function (c) { return c.id === state.smCircle; })) state.smCircle = circles[0].id;
    const cur = circles.find(function (c) { return c.id === state.smCircle; });
    const cards = await DB.rpc("sm_tutor_cards", { _circle: state.smCircle }) || [];
    const picker = '<div class="row" role="group" aria-label="Study Circle">' + circles.map(function (c) {
      return '<button class="btn btn-sm ' + (c.id === state.smCircle ? "btn-primary" : "btn-outline") + '" type="button" data-action="sm-circle" data-id="' + esc(c.id) + '" aria-pressed="' + (c.id === state.smCircle) + '">' + esc(c.name) + "</button>";
    }).join("") + "</div>";
    const rows = cards.length ? cards.map(function (c) {
      const act = c.status === "draft"
        ? '<button class="btn btn-sm btn-primary" type="button" data-action="sm-status" data-id="' + esc(c.id) + '" data-status="approved">Approve</button>'
        : c.status === "approved" ? '<button class="btn btn-sm btn-outline" type="button" data-action="sm-status" data-id="' + esc(c.id) + '" data-status="archived">Archive</button>' : "";
      return '<li class="sm-row"><div><strong>' + esc(c.front) + "</strong><div class=\"hint\">" + esc(c.subject) + " · " + esc(c.level) + " · " + esc(c.kind) + " · " + esc(c.status) + "</div></div>" + act + "</li>";
    }).join("") : '<p class="hint">No flashcards yet.</p>';
    return head("SmartMemory", "Write flashcards. Students only see cards you approve.") +
      card("Flashcards for " + esc(cur.name), picker + '<div class="row mt-20"><button class="btn btn-primary" type="button" data-action="sm-new">New flashcard</button></div>' + '<ul class="sm-list">' + rows + "</ul>");
  };

  sections["student.takequiz"] = async function () {
    if (state.lastResult) {
      const r = state.lastResult;
      return head("Quiz submitted", r.title) + card(r.released ? "Your result" : "Thanks!", resultHtml(r, "self")) +
        '<div class="row mt-20"><a class="btn btn-primary" href="#student/quizzes">Back to quizzes</a><a class="btn btn-outline" href="#student/grades">My grades</a></div>';
    }
    const t = state.attempt;
    if (!t) { location.hash = "#student/quizzes"; return ""; }
    const kid = levelFor(state.profile) === "elementary";
    setTimeout(startQuizTimers, 0);
    const total = t.questions.length || 1, done = answeredCount();
    return '<div class="take qz-look' + (kid ? " take-kid" : "") + '">' +
      '<div class="qz-top"><a class="qz-back" href="#student/quizzes" aria-label="Back to quizzes"><span aria-hidden="true">&#8249;</span></a>' +
        '<div class="qz-top-title">' + esc(t.title) + '</div><span class="hint" id="take-saved" role="status"></span></div>' +
      '<div class="qz-prog"><div><div class="qz-prog-t"><strong id="take-progress">' + done + " of " + total + ' answered</strong></div><div class="hint">Attempt ' + t.attempt_no + " of " + t.max_attempts + '</div></div>' +
        '<div class="qz-ring" id="take-ring" style="--p:' + Math.round(100 * done / total) + '" aria-hidden="true"><span>' + Math.round(100 * done / total) + '%</span></div></div>' +
      (t.expires_at ? '<div class="qz-time"><span>Time</span><div class="qz-track"><i id="take-fill"></i></div><span class="timer" id="take-timer" role="timer" aria-live="off">--:--</span></div>' : "") +
      (t.instructions ? '<p class="take-ins">' + esc(t.instructions) + "</p>" : "") +
      (t.has_ai ? '<p class="hint">Some questions were drafted with AI and checked by your professional.</p>' : "") +
      '<ol class="take-list">' + t.questions.map(function (x, i) {
        return '<li class="take-q"><fieldset><legend class="take-prompt">' + esc(x.prompt) + ' <span class="hint">· ' + Number(x.points) + " pt" + (Number(x.points) === 1 ? "" : "s") + "</span></legend>" +
          x.options.map(function (o, k) {
            return '<label class="take-opt choice"><input type="radio" name="tq-' + i + '" value="' + k + '" data-answer="' + esc(x.id) + '"' + (state.attemptAnswers[x.id] === k ? " checked" : "") + '><span class="take-letter" aria-hidden="true">' + String.fromCharCode(65 + k) + '</span><span>' + esc(o) + '</span><span class="take-radio" aria-hidden="true"></span></label>';
          }).join("") + "</fieldset></li>";
      }).join("") + "</ol>" +
      '<div class="row take-submit"><button class="btn btn-primary btn-lg" type="button" data-action="quiz-submit">Submit answers</button><span class="hint">You can\'t change answers after submitting.</span></div></div>';
  };
  function answeredCount() { return Object.keys(state.attemptAnswers || {}).length; }
  function startQuizTimers() {
    const t = state.attempt; if (!t || state.section !== "takequiz") return;
    let dirty = false;
    const save = async function () {
      if (!dirty || !state.attempt) return; dirty = false;
      try { await DB.rpc("save_answers", { _attempt: t.attempt_id, _answers: state.attemptAnswers }); const s = $("take-saved"); if (s) s.textContent = "Saved"; }
      catch (e) { const s = $("take-saved"); if (s) s.textContent = "Couldn't save. Check your connection."; }
    };
    const onPick = function (e) {
      const el = e.target.closest("[data-answer]"); if (!el) return;
      state.attemptAnswers[el.dataset.answer] = Number(el.value); dirty = true;
      const p = $("take-progress"); if (p) p.textContent = answeredCount() + " of " + t.questions.length + " answered";
      const rg = $("take-ring"); if (rg) { const pc = Math.round(100 * answeredCount() / (t.questions.length || 1)); rg.style.setProperty("--p", pc); rg.firstElementChild.textContent = pc + "%"; }
      const s = $("take-saved"); if (s) s.textContent = "Saving…";
    };
    view.addEventListener("change", onPick);
    const saver = setInterval(save, 4000);
    let tick = null;
    if (t.expires_at) {
      const end = new Date(t.expires_at).getTime();
      const total0 = Math.max(1, Math.round((end - Date.now()) / 1000));
      const draw = function () {
        const left = Math.max(0, Math.round((end - Date.now()) / 1000));
        const fill = $("take-fill"); if (fill) fill.style.width = Math.max(0, Math.min(100, 100 * left / total0)) + "%";
        const el = $("take-timer");
        if (el) { el.textContent = Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0"); el.classList.toggle("low", left <= 60); el.setAttribute("aria-label", Math.ceil(left / 60) + " minutes left"); }
        if (left === 60) toast("1 minute left");
        if (left <= 0) { clearInterval(tick); submitQuiz(true); }
      };
      draw(); tick = setInterval(draw, 1000);
    }
    state.cleanup = function () { view.removeEventListener("change", onPick); clearInterval(saver); if (tick) clearInterval(tick); save(); };
  }
  async function submitQuiz(auto) {
    const t = state.attempt; if (!t) return;
    if (!auto) {
      const missing = t.questions.length - answeredCount();
      if (!await ask(missing ? missing + " question" + (missing > 1 ? "s are" : " is") + " unanswered. Submit anyway?" : "Submit your answers? You can't change them afterwards.")) return;
    }
    const r = await DB.rpc("submit_quiz", { _attempt: t.attempt_id, _answers: state.attemptAnswers });
    if (state.cleanup) { const c = state.cleanup; state.cleanup = null; try { c(); } catch (e) {} }
    state.attempt = null; state.lastResult = r;
    toast(auto ? "Time's up. Your answers were submitted." : "Submitted");
    rerender();
  }

  // ---------- Grades (students and parents) ----------
  function gradesHtml(rows, who) {
    if (!rows.length) return card("No grades yet", empty(who === "parent" ? "Released quiz results appear here." : "Your released quiz results appear here."));
    const best = {}; rows.forEach(function (r) { if (!best[r.quiz_id] || Number(r.percent) > Number(best[r.quiz_id].percent)) best[r.quiz_id] = r; });
    const list = Object.keys(best).map(function (k) { return best[k]; }).sort(function (a, b) { return new Date(a.submitted_at) - new Date(b.submitted_at); });
    const avg = list.reduce(function (a, r) { return a + Number(r.percent); }, 0) / list.length;
    const passRate = Math.round(100 * list.filter(function (r) { return r.passed; }).length / list.length);
    const subj = {}; list.forEach(function (r) { const k = r.subject || "General"; (subj[k] = subj[k] || []).push(Number(r.percent)); });
    const recent = list.slice(-10);
    return '<div class="grid grid-3 mb-20">' + stat(pctTxt(avg), "Average quiz score") + stat(list.length, "Quizzes with results") + stat(passRate + "%", "Passed") + "</div>" +
      '<div class="grid grid-2 mb-20">' +
        card("Scores over time", colChart(recent.map(function (r, i) { return { label: new Date(r.submitted_at).toLocaleDateString([], { month: "short", day: "numeric" }), value: Math.round(Number(r.percent)), tip: r.title + ": " + pctTxt(r.percent) }; }), "Quiz scores over time, oldest first")) +
        card("By subject", hbarChart(Object.keys(subj).map(function (k) { const v = subj[k].reduce(function (a, b) { return a + b; }, 0) / subj[k].length; return { label: k, value: v, text: pctTxt(v), tip: k + ": average " + pctTxt(v) + " over " + subj[k].length + " quiz" + (subj[k].length > 1 ? "zes" : "") }; }), "Average quiz score by subject")) + "</div>" +
      card("All results", '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Quiz results</caption><thead><tr><th scope="col">Date</th><th scope="col">Quiz</th><th scope="col">Subject</th><th scope="col">Professional</th><th scope="col">Score</th><th scope="col">Result</th><th scope="col"><span class="sr-only">Review</span></th></tr></thead><tbody>' +
        rows.map(function (r) {
          return "<tr><td>" + esc(fmtDay(r.submitted_at)) + "</td><td>" + esc(r.title) + (r.attempt_no > 1 ? ' <span class="hint">(attempt ' + r.attempt_no + ")</span>" : "") + "</td><td>" + esc(r.subject || "—") + "</td><td>" + esc(r.tutor || "—") + "</td><td><strong>" + esc(pctTxt(r.percent)) + "</strong></td><td>" +
            (r.passed ? '<span class="pill ok">Passed</span>' : '<span class="pill bad">Not passed</span>') + '</td><td><button class="btn btn-outline btn-sm" type="button" data-action="qz-review" data-for="' + who + '" data-id="' + esc(r.attempt_id) + '">Review</button></td></tr>';
        }).join("") + "</tbody></table></div>");
  }
  sections["student.grades"] = async function () {
    const rows = await DB.rpc("gradebook", {});
    return head(levelFor(state.profile) === "elementary" ? "My grades ⭐" : "Grades", "Your quiz results, once your professional releases them.") + gradesHtml(rows, "self");
  };
  sections["parent.grades"] = async function () {
    const id = currentChild();
    if (!id) return head("Grades") + linkFirst();
    const [rows, quiz] = await Promise.all([DB.rpc("gradebook", { _student: id }), quizListView(id, true)]);
    const nm = (children().find(function (k) { return k.id === id; }) || {}).full_name || "Your child";
    const pending = quiz.rows.filter(function (r) { return r.state === "available" || r.state === "in_progress"; }).length;
    return head(nm + "'s grades", "Quiz results released by " + firstName(nm) + "'s professionals. You get a notification each time a result is released.") + childPicker() +
      (pending ? '<div class="notice notice-info mb-20">📝 <span>' + esc(firstName(nm)) + " has " + pending + " quiz" + (pending > 1 ? "zes" : "") + " to do.</span></div>" : "") +
      gradesHtml(rows, "parent") + '<div class="mt-20">' + quiz.html + "</div>" +
      '<p class="hint mt-20">Lesson feedback and attendance are in <a href="#parent/progress">Progress</a>.</p>';
  };

  // ---------- events ----------
  view.addEventListener("click", async function (e) {
    const b = e.target.closest("[data-action]");
    if (!b) return;
    const d = b.dataset;
    const run = async function (fn) { try { await fn(); } catch (err) { toast(err.message || "Something went wrong."); } };
    switch (d.action) {
      case "qz-new": run(function () { return openEditor(d.mode); }); break;
      case "qz-edit": run(function () { return openEditor(null, d.id); }); break;
      case "qz-copy": run(function () { return openEditor(null, d.id, true); }); break;
      case "qz-results": state.qzResults = d.id; location.hash = "#tutor/quizresults"; if (state.section === "quizresults") rerender(); break;
      case "qz-back": if (state.section === "quizedit" && !await ask("Leave the editor? Unsaved changes are lost. Use Save draft to keep them.")) return; state.qz = null; location.hash = "#tutor/quizzes"; break;
      case "qz-release":
        if (await ask("Release results? Students and their parents can see scores" + " now, and parents get a notification.") && await act(function () { return DB.rpc("release_results", { _quiz: d.id }); }, "Results released")) rerender();
        break;
      case "qz-close": if (await ask("Close this quiz? Students can't start new attempts.") && await act(function () { return DB.rpc("close_quiz", { _quiz: d.id }); }, "Quiz closed")) rerender(); break;
      case "qz-unpublish": if (await act(function () { return DB.rpc("unpublish_quiz", { _quiz: d.id }); }, "Back to draft")) rerender(); break;
      case "qz-delete": if (await ask("Delete “" + d.name + "”?") && await act(function () { return DB.rpc("delete_quiz", { _quiz: d.id }); }, "Quiz deleted")) rerender(); break;
      case "qz-add": syncEditor(); state.qz.questions.push(blankQuestion(d.kind)); redrawEditor(); { const cards = view.querySelectorAll(".q-card"); const last = cards[cards.length - 1]; if (last) last.querySelector("textarea").focus(); } break;
      case "qz-remove": syncEditor(); if (state.qz.questions[Number(d.i)].prompt && !await ask("Remove this question?")) return; state.qz.questions.splice(Number(d.i), 1); redrawEditor(); break;
      case "qz-move": { syncEditor(); const i = Number(d.i), j = i + Number(d.dir), qs = state.qz.questions; if (j < 0 || j >= qs.length) return; const t = qs[i]; qs[i] = qs[j]; qs[j] = t; redrawEditor(); break; }
      case "qz-opt-add": syncEditor(); state.qz.questions[Number(d.i)].options.push(""); redrawEditor(); break;
      case "qz-opt-remove": { syncEditor(); const x = state.qz.questions[Number(d.i)], k = Number(d.k); x.options.splice(k, 1); if (x.correct_index === k) x.correct_index = -1; else if (x.correct_index > k) x.correct_index--; redrawEditor(); break; }
      case "qz-panel": {
        syncEditor();
        const pnl = d.panel;
        if (pnl === "manual") { state.qzPanel = null; state.qz.questions.push(blankQuestion("mcq")); redrawEditor(); const cards = view.querySelectorAll(".q-card"); const last = cards[cards.length - 1]; if (last) { last.scrollIntoView({ block: "center" }); last.querySelector("textarea").focus({ preventScroll: true }); } break; }
        state.qzPanel = state.qzPanel === pnl || !pnl ? null : pnl;
        if (pnl === "paste" && state.qzImport && state.qzImport.failed) state.qzImport = null;
        redrawEditor();
        { const p = view.querySelector(".imp-panel, .ai-panel"); if (p) { p.scrollIntoView({ block: "start" }); const f = p.querySelector("#imp-file, #imp-text, #ai-text"); if (f) f.focus({ preventScroll: true }); } }
        break;
      }
      case "imp-template": downloadCsv("smartshare-quiz-template.csv", window.SSCImport.TEMPLATE); break;
      case "imp-paste": run(async function () {
        syncEditor();
        const text = ($("imp-text").value || "").trim();
        if (!text) throw new Error("Paste your questions first.");
        const r = window.SSCImport.parseText(text);
        if (!r.questions.length) throw new Error("No questions found. Number each question and put each choice on its own line. See “How should my questions look?”.");
        startReview(r, "pasted text"); state.qzPanel = null; state.qzPaste = "";
        redrawEditor(); scrollToId("qz-import");
      }); break;
      case "imp-cancel": if (state.qzImport && state.qzImport.items && !await ask("Cancel this import? The questions found won't be added.")) return; syncEditor(); state.qzImport = null; redrawEditor(); break;
      case "imp-add": run(async function () { addImported(); }); break;
      case "imp-ai-read": run(function () { return aiReadImport(b); }); break;
      case "rv-opt-add": syncEditor(); state.qzImport.items[Number(d.i)].options.push(""); recheckImport(); redrawEditor(); { const c = view.querySelector('.rv-card[data-r="' + d.i + '"]'); if (c) { const ins = c.querySelectorAll("[data-ropt]"); ins[ins.length - 1].focus(); } } break;
      case "rv-opt-remove": { syncEditor(); const x = state.qzImport.items[Number(d.i)], k = Number(d.k); x.options.splice(k, 1); if (x.correct_index === k) x.correct_index = -1; else if (x.correct_index > k) x.correct_index--; recheckImport(); redrawEditor(); break; }
      case "rv-confirm": syncEditor(); state.qzImport.items[Number(d.i)].answerConfirmed = true; recheckImport(); redrawEditor(); break;
      case "rv-next": { const el = view.querySelector(".rv-card.st-error") || view.querySelector(".rv-card.st-warn"); if (el) { el.scrollIntoView({ block: "center" }); const f = el.querySelector("textarea"); if (f) f.focus({ preventScroll: true }); } break; }
      case "qz-next-problem": { const el = view.querySelector(".q-card.has-error"); if (el) { el.scrollIntoView({ block: "center" }); const f = el.querySelector("textarea"); if (f) f.focus({ preventScroll: true }); } break; }
      case "qz-dup": { syncEditor(); const i = Number(d.i), x = state.qz.questions[i]; state.qz.questions.splice(i + 1, 0, JSON.parse(JSON.stringify(x))); redrawEditor(); toast("Question duplicated"); break; }
      case "qz-bank-all": syncEditor(); run(async function () {
        const existing = await DB.select("question_bank", "select=prompt&limit=2000");
        const have = {}; existing.forEach(function (b2) { have[b2.prompt.trim().toLowerCase()] = 1; });
        const rows = [], skipped = { done: 0, dup: 0 };
        state.qz.questions.forEach(function (x) {
          const opts = x.kind === "tf" ? ["True", "False"] : x.options.map(function (o) { return o.trim(); }).filter(Boolean);
          if (!x.prompt.trim() || x.correct_index < 0 || x.correct_index >= opts.length || opts.length < 2 || (x.ai_generated && !x.reviewed)) { skipped.done++; return; }
          const k = x.prompt.trim().toLowerCase(); if (have[k]) { skipped.dup++; return; } have[k] = 1;
          rows.push({ subject: state.qz.subject || "", level: state.qz.level || null, kind: x.kind, prompt: x.prompt.trim(), options: opts, correct_index: x.correct_index, points: x.points, explanation: x.explanation || "", ai_generated: !!x.ai_generated });
        });
        if (rows.length) await DB.insert("question_bank", rows);
        toast("Saved " + rows.length + " to your question bank" + (skipped.dup ? " · " + skipped.dup + " already there" : "") + (skipped.done ? " · " + skipped.done + " unfinished or unchecked skipped" : ""));
      }); break;
      case "qz-generate": run(function () { return generateQuestions(b); }); break;
      case "qz-bank-pick": syncEditor(); run(bankPicker); break;
      case "qz-to-bank": syncEditor(); run(async function () {
        const x = state.qz.questions[Number(d.i)];
        const opts = x.kind === "tf" ? ["True", "False"] : x.options.map(function (o) { return o.trim(); }).filter(Boolean);
        if (!x.prompt.trim() || x.correct_index < 0 || opts.length < 2) throw new Error("Finish the question and mark the correct answer first.");
        if (x.ai_generated && !x.reviewed) throw new Error("Check this AI question before saving it to your bank.");
        await DB.insert("question_bank", { subject: state.qz.subject || "", level: state.qz.level || null, kind: x.kind, prompt: x.prompt.trim(), options: opts, correct_index: Math.min(x.correct_index, opts.length - 1), points: x.points, explanation: x.explanation || "", ai_generated: !!x.ai_generated });
        toast("Saved to your question bank");
      }); break;
      case "qz-preview": syncEditor(); state.qzPreviewAns = false; openModal(previewHtml(state.qz, false)); break;
      case "qz-save": run(async function () { syncEditor(); if (!blockOnProblems()) return; await saveQuiz(); toast("Draft saved"); redrawEditor(); }); break;
      case "qz-publish": run(async function () {
        syncEditor();
        const qz = state.qz;
        if (!qz.circle_id) throw new Error("Choose a Study Circle first.");
        if (qz.publish_mode === "later" && !qz.publish_at) throw new Error("Choose when to publish.");
        if (!qz.questions.length) throw new Error("Add at least one question.");
        if (state.qzImport && state.qzImport.items) throw new Error("Finish the import first: add the questions or cancel it.");
        if (!blockOnProblems()) return;
        const unchecked = qz.questions.filter(function (x) { return x.ai_generated && !x.reviewed; }).length;
        if (unchecked) throw new Error("Check every AI-generated question first (" + unchecked + " left).");
        const id = await saveQuiz();
        // Final check (answer key, reviewed AI questions, recipients, deadline), quiz or exam, then publish.
        if (window.SSCPublish) { if (!(await window.SSCPublish.reviewQuiz(id, qz))) return; }
        else if (!await ask(qz.publish_mode === "later" ? "Schedule this quiz for " + fmt(qz.publish_at) + "?" : "Publish now? Students are notified and you can't edit questions after someone starts.")) return;
        await DB.rpc("publish_quiz", { _quiz: id, _publish_at: qz.publish_mode === "later" ? qz.publish_at : null });
        state.qz = null; toast(qz.publish_mode === "later" ? "Quiz scheduled" : "Quiz published"); location.hash = "#tutor/quizzes";
      }); break;
      case "qz-review": run(function () { return reviewModal(d.id, d.for || "tutor"); }); break;
      case "qz-csv": {
        const a = state.qzAnalytics; if (!a) return;
        downloadCsv("quiz-" + String(a.quiz.title).replace(/[^A-Za-z0-9]+/g, "-").toLowerCase() + ".csv",
          [["Quiz", a.quiz.title], ["Passing score", a.quiz.pass_percent + "%"], [], ["Student", "Best score", "Attempts", "Passed"]]
            .concat(a.students.map(function (s) { return [s.name, s.best == null ? "" : s.best, s.attempts, s.best == null ? "" : (s.passed ? "yes" : "no")]; }))
            .concat([[], ["Question", "Prompt", "Correct", "Attempts", "Percent correct"]])
            .concat(a.questions.map(function (x) { return ["Q" + x.position, x.prompt, x.correct, x.attempts, x.attempts ? Math.round(100 * x.correct / x.attempts) : ""]; })));
        break;
      }
      case "gb-csv": {
        const rows = state.tutorGrades || [];
        downloadCsv("gradebook-" + new Date().toISOString().slice(0, 10) + ".csv", [["Student", "Quiz", "Subject", "Best score", "Passed", "Attempts", "Last submitted"]]
          .concat(rows.map(function (r) { return [r.student, r.title, r.subject, r.best_percent, r.passed ? "yes" : "no", r.attempts, new Date(r.submitted_at).toLocaleString()]; })));
        break;
      }
      case "sm-show": state.smShown = true; rerender(); break;
      case "sm-rate": {
        const ok = await act(function () { return DB.rpc("sm_rate_card", { _card: d.id, _rating: d.rating }); }, "Saved");
        state.smShown = false;
        if (ok) rerender();
        break;
      }
      case "sm-circle": state.smCircle = d.id; rerender(); break;
      case "sm-new": openModal(smFormHtml({ subject: "" })); break;
      case "sm-save": {
        const ok = await act(function () {
          return DB.rpc("sm_create_card", { _circle: state.smCircle, _subject: $("sm-subject").value, _level: $("sm-level").value, _kind: $("sm-kind").value,
            _front: $("sm-front").value, _back: $("sm-back").value, _hint: $("sm-hint").value, _lang: $("sm-lang").value || "en" });
        }, "Saved as a draft");
        if (ok) { closeModal(); rerender(); }
        break;
      }
      case "sm-status": if (await act(function () { return DB.rpc("sm_set_card_status", { _card: d.id, _status: d.status }); }, d.status === "approved" ? "Approved" : "Archived")) rerender(); break;
      case "bank-new": openModal(bankForm()); break;
      case "bank-delete": if (await ask("Delete this question from your bank?") && await act(function () { return DB.remove("question_bank", "id=eq." + q(d.id)); }, "Deleted")) rerender(); break;
      case "bank-use": {
        const picked = Array.from(view.querySelectorAll("[data-bank-use]:checked")).map(function (el) { return state.bankRows[Number(el.dataset.bankUse)]; });
        if (!picked.length) { toast("Select questions first."); return; }
        await openEditor("bank");
        state.qz.source = "manual";
        state.qz.questions = picked.map(function (b) { return { kind: b.kind, prompt: b.prompt, options: b.options.slice(), correct_index: b.correct_index, points: Number(b.points), explanation: b.explanation, ai_generated: b.ai_generated, reviewed: true }; });
        state.qzPanel = null;
        break;
      }
      case "quiz-start": run(function () { return startQuizConfirm(d.id); }); break;
      case "quiz-submit": run(function () { return submitQuiz(false); }); break;
    }
  });
  view.addEventListener("input", function (e) {
    if (e.target.matches("[data-bank-search]")) {
      const v = e.target.value.toLowerCase();
      e.target.closest(".card, form").querySelectorAll("[data-bank-text]").forEach(function (el) { el.hidden = v && el.dataset.bankText.indexOf(v) < 0; });
    }
  });
  let issueTimer = null;
  view.addEventListener("input", function (e) {
    if (state.section !== "quizedit") return;
    if (e.target.closest(".rv-card")) { syncReview(); refreshReview(); return; }
    if (e.target.closest(".q-card")) { clearTimeout(issueTimer); issueTimer = setTimeout(refreshEditorIssues, 250); }
  });
  view.addEventListener("change", function (e) {
    if (state.section !== "quizedit") return;
    if (e.target.id === "imp-file") {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      syncEditor();
      importFile(f).catch(function (err) { const st = $("imp-status"); if (st) st.textContent = ""; toast(err.message || "That file couldn't be read."); });
      e.target.value = "";
      return;
    }
    if (e.target.closest(".rv-card")) {
      if (e.target.matches("[data-rcorrect]")) { const c = e.target.closest(".rv-card"); c.querySelectorAll(".q-opt").forEach(function (o) { o.classList.toggle("correct", o.contains(e.target)); }); }
      if (e.target.matches("[data-rv-restructure]")) { syncEditor(); recheckImport(); redrawEditor(); return; }
      syncReview(); refreshReview(); return;
    }
    if (e.target.matches("[data-correct]")) { const card = e.target.closest(".q-card"); card.querySelectorAll(".q-opt").forEach(function (o) { o.classList.toggle("correct", o.contains(e.target)); }); refreshEditorIssues(); }
    if (e.target.matches("[data-f='reviewed']")) e.target.closest(".q-card").classList.toggle("needs-check", !e.target.checked);
    if (e.target.matches("[data-restructure]")) { syncEditor(); redrawEditor(); }
  });
  // Drag ⠿ to reorder questions: pointer events work with a mouse, a pen and touch.
  let drag = null;
  function moveQuestion(from, to) {
    const qs = state.qz.questions;
    if (to < 0 || to > qs.length || to === from || to === from + 1) return false;
    const item = qs.splice(from, 1)[0];
    qs.splice(to > from ? to - 1 : to, 0, item);
    return true;
  }
  view.addEventListener("pointerdown", function (e) {
    const h = e.target.closest("[data-drag]");
    if (!h || state.section !== "quizedit" || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    syncEditor();
    drag = { from: Number(h.dataset.drag), to: null, id: e.pointerId, card: h.closest(".q-card"), y: e.clientY, moved: false };
    try { h.setPointerCapture(e.pointerId); } catch (err) {}
    drag.card.classList.add("dragging");
    document.body.classList.add("is-dragging");
  });
  view.addEventListener("pointermove", function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (Math.abs(e.clientY - drag.y) > 4) drag.moved = true;
    const cards = Array.from(view.querySelectorAll("#qz-questions > .q-card"));
    let to = cards.length;
    for (let k = 0; k < cards.length; k++) { const r = cards[k].getBoundingClientRect(); if (e.clientY < r.top + r.height / 2) { to = k; break; } }
    drag.to = to;
    cards.forEach(function (c, k) { c.classList.toggle("drop-before", k === to && to !== drag.from && to !== drag.from + 1); c.classList.toggle("drop-after", to === cards.length && k === cards.length - 1 && drag.from !== cards.length - 1); });
    if (e.clientY < 70) window.scrollBy(0, -14); else if (e.clientY > window.innerHeight - 70) window.scrollBy(0, 14);
  });
  function endDrag(e) {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    const d = drag; drag = null;
    document.body.classList.remove("is-dragging");
    view.querySelectorAll(".q-card").forEach(function (c) { c.classList.remove("dragging", "drop-before", "drop-after"); });
    if (d.moved && d.to != null && e && e.type === "pointerup" && moveQuestion(d.from, d.to)) {
      redrawEditor();
      const n = d.to > d.from ? d.to : d.to + 1;
      const h = view.querySelector('[data-drag="' + (n - 1) + '"]'); if (h) h.focus({ preventScroll: true });
      toast("Moved to position " + n);
    }
  }
  view.addEventListener("pointerup", endDrag);
  view.addEventListener("pointercancel", endDrag);
  view.addEventListener("keydown", function (e) {
    const h = e.target.closest && e.target.closest("[data-drag]");
    if (!h || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    e.preventDefault(); syncEditor();
    const i = Number(h.dataset.drag), j = e.key === "ArrowUp" ? i - 1 : i + 1, qs = state.qz.questions;
    if (j < 0 || j >= qs.length) return;
    const t = qs[i]; qs[i] = qs[j]; qs[j] = t;
    redrawEditor();
    const nh = view.querySelector('[data-drag="' + j + '"]'); if (nh) nh.focus();
    toast("Moved to position " + (j + 1));
  });
  $("modal-body").addEventListener("change", function (e) {
    if (e.target.matches("[data-preview-answers]")) { $("modal-body").innerHTML = previewHtml(state.qz, e.target.checked); }
  });
  $("modal-body").addEventListener("input", function (e) {
    if (e.target.matches("[data-bank-search]")) { const v = e.target.value.toLowerCase(); $("modal-body").querySelectorAll("[data-bank-text]").forEach(function (el) { el.hidden = v && el.dataset.bankText.indexOf(v) < 0; }); }
  });
  $("modal-body").addEventListener("click", function (e) {
    const go = e.target.closest("[data-quiz-go]");
    if (go) { go.disabled = true; beginQuiz(go.dataset.quizGo).catch(function (err) { go.disabled = false; toast(err.message); }); }
  });
  Object.assign(FORMS, {
    "bank-pick": async function (f) {
      const picked = Object.keys(f).filter(function (k) { return /^b\d+$/.test(k); }).map(function (k) { return state.bankRows[Number(f[k])]; });
      if (!picked.length) throw new Error("Select at least one question.");
      picked.forEach(function (b) { state.qz.questions.push({ kind: b.kind, prompt: b.prompt, options: b.options.slice(), correct_index: b.correct_index, points: Number(b.points), explanation: b.explanation, ai_generated: b.ai_generated, reviewed: true }); });
      if (state.qz.source === "manual" && picked.some(function (b) { return b.ai_generated; })) state.qz.source = "hybrid";
      closeModal(); redrawEditor(); toast(picked.length + " question" + (picked.length > 1 ? "s" : "") + " added");
    },
    "bank-new": async function (f) {
      const kind = f.kind === "tf" ? "tf" : "mcq";
      const opts = kind === "tf" ? ["True", "False"] : String(f.options || "").split("\n").map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 6);
      if (opts.length < 2) throw new Error("Add at least two options, one per line.");
      const ci = (parseInt(f.correct, 10) || 1) - 1;
      if (ci < 0 || ci >= opts.length) throw new Error("The correct option number doesn't match the options.");
      await DB.insert("question_bank", { kind: kind, prompt: f.prompt.trim(), options: opts, correct_index: ci, subject: (f.subject || "").trim(), points: Number(f.points) || 1, explanation: f.explanation || "" });
      closeModal(); toast("Saved to your question bank"); rerender();
    }
  });

  view.addEventListener("click", function (e) {
    if (e.target.closest("[data-help]") && window.SSCShell) window.SSCShell.help();
  });

  // Other scripts (navigation, security, publishing) add sections, actions and forms here before the first render.
  const hooks = { afterRender: [], afterNav: [], actions: {} };
  view.addEventListener("click", function (e) {
    const b = e.target.closest("[data-action]");
    if (b && hooks.actions[b.dataset.action]) hooks.actions[b.dataset.action](b, b.dataset);
  });
  $("modal-body").addEventListener("click", function (e) {
    const b = e.target.closest("[data-action]");
    if (b && hooks.actions[b.dataset.action]) hooks.actions[b.dataset.action](b, b.dataset);
  });
  window.SSCApp = {
    sections: sections, FORMS: FORMS, hooks: hooks, state: state, ROLE_INFO: ROLE_INFO, LEVELS: LEVELS,
    menuFor: menuFor, navFor: navFor, navVariant: navVariant, renderNav: function () { renderNav(); }, icon: icon, initials: initials, has: has, isStaff: isStaff, isSuper: isSuper, canHost: canHost, isMinor: isMinor,
    head: head, card: card, empty: empty, pill: pill, stat: stat, fmt: fmt, fmtDay: fmtDay, names: names, esc: esc,
    openModal: openModal, closeModal: closeModal, ask: ask, enhanceForms: enhanceForms, rerender: rerender, route: route, toast: toast, act: act,
    staffGuard: staffGuard, circles: circles, uuid: uuid, safeFileName: safeFileName, sectionLabel: sectionLabel,
    reloadSecurity: async function () { state.sec = await DB.rpc("my_security_state", {}).catch(function () { return {}; }) || {}; }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();

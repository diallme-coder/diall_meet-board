/* SmartShare Classroom — roles and permissions.
 *
 * Levels:   user (simple user) < admin < super admin
 * Roles a simple user can hold (any combination): student, tutor, professional
 * A user can do something when ALL of these are true:
 *   1. their account is enabled,
 *   2. they hold at least one role that is switched on for them,
 *   3. that role is switched on platform-wide,
 *   4. that role has the permission switched on.
 *
 * WHO CAN CHANGE WHAT
 *   Admin:        simple users' accounts and roles; permissions of student/tutor/professional.
 *   Super admin:  everything an admin can, plus admins and super admins, platform-wide
 *                 role switches, the admin permission set, and reset.
 *
 * PREVIEW ONLY: the policy is stored in this browser (localStorage). Real enforcement must
 * happen on the server behind sign-in; see README "Roles and permissions".
 */
(function () {
  "use strict";
  const KEY = "ssc:policy:v2";

  const ROLES = [
    { id: "student", label: "Student" },
    { id: "tutor", label: "Tutor" },
    { id: "professional", label: "Professional" }
  ];
  const CAPS = [
    { id: "meetings.start", label: "Start meetings", group: "Meetings" },
    { id: "meetings.join", label: "Join meetings", group: "Meetings" },
    { id: "screen.share", label: "Share screen", group: "Meetings" },
    { id: "camera.use", label: "Use camera and microphone", group: "Meetings" },
    { id: "whiteboard.draw", label: "Draw on the whiteboard", group: "Meetings" },
    { id: "files.share", label: "Share files", group: "Meetings" },
    { id: "chat.send", label: "Send chat messages", group: "Meetings" },
    { id: "ai.help", label: "Use AI Homework Help", group: "Learning" },
    { id: "tutors.book", label: "Book tutors", group: "Learning" },
    { id: "tutors.list", label: "Appear in tutor search", group: "Learning" },
    { id: "recordings.view", label: "View recordings", group: "Learning" }
  ];
  const ADMIN_CAPS = [
    { id: "users.manage", label: "Enable and disable users and their roles" },
    { id: "permissions.edit", label: "Edit student, tutor and professional permissions" },
    { id: "reports.review", label: "Review safety reports" },
    { id: "tutors.verify", label: "Verify tutors" },
    { id: "reports.run", label: "Run reports and act on users from reports" }
  ];

  function defaults() {
    const all = function (v) { const o = {}; CAPS.forEach(function (c) { o[c.id] = v; }); return o; };
    const student = all(true); student["tutors.list"] = false; student["meetings.start"] = true;
    const tutor = all(true); tutor["tutors.book"] = false;
    const professional = all(true); professional["tutors.list"] = false; professional["ai.help"] = false;
    const adminCaps = {}; ADMIN_CAPS.forEach(function (c) { adminCaps[c.id] = true; });
    return {
      roles: {
        student: { enabled: true, caps: student },
        tutor: { enabled: true, caps: tutor },
        professional: { enabled: true, caps: professional }
      },
      adminCaps: adminCaps,
      users: [
        { id: "u1", name: "Jordan Park", email: "jordan.p@example.edu", level: "user", enabled: true, roles: { student: true, tutor: false, professional: false }, lastActive: 1, created: 120, mfa: false },
        { id: "u2", name: "Amara Okafor", email: "amara.o@example.edu", level: "user", enabled: true, roles: { student: false, tutor: true, professional: false }, lastActive: 0, created: 400, mfa: true },
        { id: "u3", name: "Priya Nair", email: "priya@example.com", level: "user", enabled: true, roles: { student: false, tutor: true, professional: true }, lastActive: 3, created: 220, mfa: true },
        { id: "u4", name: "Ben Ortiz", email: "ben.o@example.edu", level: "user", enabled: false, roles: { student: true, tutor: false, professional: false }, lastActive: 95, created: 300, mfa: false },
        { id: "u5", name: "Lena Moreau", email: "lena.m@example.edu", level: "user", enabled: true, roles: { student: true, tutor: false, professional: true }, lastActive: null, created: 6, mfa: false },
        { id: "u6", name: "Grace Chen", email: "grace.c@example.edu", level: "user", enabled: true, roles: { student: false, tutor: true, professional: false }, lastActive: 42, created: 510, mfa: true },
        { id: "u7", name: "Sam Rivera", email: "sam.admin@example.edu", level: "admin", enabled: true, roles: { student: false, tutor: false, professional: true }, lastActive: 2, created: 600, mfa: true },
        { id: "u8", name: "Alex Morgan", email: "owner@example.edu", level: "super", enabled: true, roles: { student: false, tutor: false, professional: true }, lastActive: 0, created: 700, mfa: true }
      ],
      actor: "admin",        // who is using the console in this preview: "admin" or "super"
      previewUserId: null,   // when set, the whole site behaves as this user
      log: [],
      schedules: []
    };
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const s = JSON.parse(raw);
        if (s && s.roles && Array.isArray(s.users)) return s;
      }
    } catch (e) {}
    return defaults();
  }
  let state = load();
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
    window.dispatchEvent(new CustomEvent("ssc:policy"));
  }
  // Keep other open tabs in sync.
  window.addEventListener("storage", function (e) {
    if (e.key === KEY) { state = load(); window.dispatchEvent(new CustomEvent("ssc:policy")); }
  });

  function user(id) { return state.users.find(function (u) { return u.id === id; }) || null; }
  function actorIsSuper() { return state.actor === "super"; }
  function actorLabel() { return actorIsSuper() ? "Super admin" : "Admin"; }

  function log(text) {
    state.log.unshift({ at: Date.now(), by: actorLabel(), text: String(text).slice(0, 200) });
    state.log = state.log.slice(0, 200);
  }

  // ---------- Who may change what ----------
  function canManageUser(u) {
    if (!u) return false;
    if (u.level === "user") return actorIsSuper() || !!state.adminCaps["users.manage"];
    return actorIsSuper(); // only a super admin may change admins and super admins
  }
  function canEditRolePermissions() { return actorIsSuper() || !!state.adminCaps["permissions.edit"]; }

  function guard(ok, msg) { if (!ok) throw new Error(msg || "You don't have permission to do that."); }

  // ---------- Effective permissions ----------
  /** Can user `u` do capability `cap`? Returns { ok, reason }. */
  function check(u, cap) {
    if (!u) return { ok: true, reason: "" };
    if (!u.enabled) return { ok: false, reason: "This account is disabled. Contact an administrator." };
    if (u.level === "admin" || u.level === "super") return { ok: true, reason: "" };
    const active = ROLES.filter(function (r) { return u.roles[r.id]; });
    if (!active.length) return { ok: false, reason: "This account has no active role. Contact an administrator." };
    const live = active.filter(function (r) { return state.roles[r.id].enabled; });
    if (!live.length) return { ok: false, reason: "Your role is turned off for the platform right now." };
    const ok = live.some(function (r) { return !!state.roles[r.id].caps[cap]; });
    const capLabel = (CAPS.find(function (c) { return c.id === cap; }) || { label: cap }).label;
    return { ok: ok, reason: ok ? "" : "An administrator turned off “" + capLabel + "” for your account." };
  }
  function previewUser() { return state.previewUserId ? user(state.previewUserId) : null; }

  const api = {
    ROLES: ROLES, CAPS: CAPS, ADMIN_CAPS: ADMIN_CAPS,
    get state() { return state; },
    user: user,
    actorIsSuper: actorIsSuper,
    actorLabel: actorLabel,
    canManageUser: canManageUser,
    canEditRolePermissions: canEditRolePermissions,

    setActor: function (level) {
      state.actor = level === "super" ? "super" : "admin";
      save();
    },
    setUserEnabled: function (id, on) {
      const u = user(id); guard(canManageUser(u));
      if (!on && u.level === "super" && state.users.filter(function (x) { return x.level === "super" && x.enabled; }).length <= 1) {
        throw new Error("You can't disable the last active super admin.");
      }
      u.enabled = !!on; log((on ? "Enabled" : "Disabled") + " account of " + u.name); save();
    },
    setUserRole: function (id, role, on) {
      const u = user(id); guard(canManageUser(u));
      if (!(role in u.roles)) return;
      u.roles[role] = !!on;
      log((on ? "Enabled" : "Disabled") + " " + role + " role for " + u.name); save();
    },
    setAllUserRoles: function (id, on) {
      const u = user(id); guard(canManageUser(u));
      ROLES.forEach(function (r) { u.roles[r.id] = !!on; });
      log((on ? "Enabled" : "Disabled") + " all roles for " + u.name); save();
    },
    setLevel: function (id, level) {
      const u = user(id); guard(actorIsSuper(), "Only a super admin can change administrators.");
      if (["user", "admin", "super"].indexOf(level) < 0) return;
      if (u.level === "super" && level !== "super" && state.users.filter(function (x) { return x.level === "super"; }).length <= 1) {
        throw new Error("There must always be at least one super admin.");
      }
      u.level = level;
      log("Changed " + u.name + " to " + (level === "user" ? "simple user" : level === "admin" ? "admin" : "super admin")); save();
    },
    setRoleEnabled: function (role, on) {
      guard(actorIsSuper(), "Only a super admin can turn a role on or off for the whole platform.");
      state.roles[role].enabled = !!on;
      log((on ? "Turned on" : "Turned off") + " the " + role + " role for everyone"); save();
    },
    setRoleCap: function (role, cap, on) {
      guard(canEditRolePermissions(), "You don't have permission to edit role permissions.");
      state.roles[role].caps[cap] = !!on;
      const label = (CAPS.find(function (c) { return c.id === cap; }) || {}).label;
      log((on ? "Allowed" : "Blocked") + " “" + label + "” for " + role + "s"); save();
    },
    setAdminCap: function (cap, on) {
      guard(actorIsSuper(), "Only a super admin can change what admins may do.");
      state.adminCaps[cap] = !!on;
      const label = (ADMIN_CAPS.find(function (c) { return c.id === cap; }) || {}).label;
      log((on ? "Allowed" : "Blocked") + " admins: “" + label + "”"); save();
    },
    reset: function () {
      guard(actorIsSuper(), "Only a super admin can reset everything.");
      const actor = state.actor;
      state = defaults(); state.actor = actor;
      log("Reset all roles and permissions to defaults"); save();
    },
    setPreview: function (id) {
      state.previewUserId = id && user(id) ? id : null;
      save();
    },
    previewUser: previewUser,
    addSchedule: function (sch) {
      if (!Array.isArray(state.schedules)) state.schedules = [];
      state.schedules.push(sch); log("Scheduled report “" + sch.name + "” " + sch.freq + " to " + sch.email); save();
    },
    removeSchedule: function (i) { state.schedules.splice(i, 1); save(); },
    canRunReports: function () { return actorIsSuper() || !!state.adminCaps["reports.run"]; },
    check: check,
    /** Permission check for whoever is using the site now (the preview user, if any). */
    can: function (cap) { return check(previewUser(), cap); }
  };
  window.SSCPolicy = api;

  // ---------- Preview banner on every page ----------
  function banner() {
    let el = document.getElementById("preview-banner");
    const u = previewUser();
    if (!u) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement("div");
      el.id = "preview-banner";
      el.className = "preview-banner";
      el.setAttribute("role", "status");
      document.body.insertBefore(el, document.body.firstChild.nextSibling);
    }
    const roles = ROLES.filter(function (r) { return u.roles[r.id]; }).map(function (r) { return r.label; }).join(", ") || "no active role";
    el.textContent = "";
    const t = document.createElement("span");
    t.textContent = "Previewing the site as " + u.name + " (" + (u.enabled ? roles : "account disabled") + "). ";
    const b = document.createElement("button");
    b.type = "button"; b.className = "btn btn-sm btn-outline"; b.textContent = "Exit preview";
    b.addEventListener("click", function () { api.setPreview(null); location.reload(); });
    el.append(t, b);
  }
  document.addEventListener("DOMContentLoaded", banner);
  window.addEventListener("ssc:policy", banner);
})();

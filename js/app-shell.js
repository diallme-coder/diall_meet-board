/* Navigation helpers for the signed-in app: collapsible menu, search (Ctrl+K or /), help on each page,
 * a short first-visit tour per role and shortcuts on each dashboard. Only pages the person's role
 * can open are listed; the server still checks every request. */
(function () {
  "use strict";
  const APP = window.SSCApp, esc = SSC.esc, DB = window.SSCDB;
  if (!APP) return;
  const $ = function (id) { return document.getElementById(id); };

  // ---------------- collapsible menu ----------------
  const wide = window.matchMedia("(min-width: 900px)");
  const side = $("app-side");
  const toggle = document.createElement("button");
  toggle.type = "button"; toggle.className = "side-collapse"; toggle.id = "side-collapse";
  toggle.setAttribute("aria-controls", "app-side");
  side.insertBefore(toggle, side.firstChild);
  function setHidden(h) {
    document.body.classList.toggle("side-hidden", h);
    toggle.setAttribute("aria-expanded", String(!h));
    toggle.innerHTML = '<span aria-hidden="true">«</span> Hide menu';
    $("menu-btn").setAttribute("aria-expanded", String(!h));
    SSC.store("sideHidden", h ? "1" : "");
  }
  toggle.addEventListener("click", function () { setHidden(true); $("menu-btn").focus(); });
  $("menu-btn").addEventListener("click", function () { if (wide.matches) { setHidden(!document.body.classList.contains("side-hidden")); } });
  setHidden(wide.matches && SSC.store("sideHidden") === "1");

  // ---------------- search palette ----------------
  const ACCOUNT = [["account", "Account & security", "Profile, password, email"], ["account/sessions", "Signed-in devices", "See and sign out sessions"], ["account/mfa", "Two-factor authentication", "Authenticator app"],
    ["account/passkeys", "Passkeys", "Phishing-resistant sign-in check"], ["notifications", "Notifications", "Alerts and delivery"]];
  const ACTIONS = {
    tutor: [["tutor/assignments", "New assignment", "Draft, preview and publish work"], ["tutor/quizzes", "New quiz or exam", "Quiz center"], ["tutor/announcements", "New announcement", "Tell a Study Circle"], ["tutor/host", "Start a meeting", "Meetings & presentations"]],
    parent: [["parent/children", "Approve requests", "Study Circles and tutors for your child"], ["parent/family", "Link a child", "Send a link request"]],
    student: [["student/assignments", "Hand in work", "Assignments to do"], ["student/ai", "Ask the AI tutor", "Homework help"]],
    admin: [["admin/users", "Find a user", "Users"], ["admin/security", "Security incidents", "Security Center"]],
    super_admin: [["super_admin/security", "Security incidents", "Security Center"], ["super_admin/admins", "Manage admins", "Admins and scopes"], ["super_admin/settings", "Platform settings", "Plans, features, integrations"]]
  };
  function entries() {
    const st = APP.state, out = [];
    st.available.forEach(function (r) {
      if (!APP.ROLE_INFO[r] || !APP.menuFor(r)) return;
      (APP.menuFor(r) || []).forEach(function (m) { out.push({ href: "#" + r + "/" + m[0], label: m[1], where: APP.ROLE_INFO[r].label }); });
      (ACTIONS[r] || []).forEach(function (a) { out.push({ href: "#" + a[0], label: a[1], where: a[2] }); });
    });
    ACCOUNT.forEach(function (a) { out.push({ href: "#" + a[0], label: a[1], where: a[2] }); });
    out.push({ href: "#" + st.role + "/support", label: "Help & support", where: "Ask a question or report a problem" });
    return out;
  }
  const searchBtn = document.createElement("button");
  searchBtn.type = "button"; searchBtn.className = "search-btn"; searchBtn.id = "search-btn";
  searchBtn.setAttribute("aria-haspopup", "dialog");
  searchBtn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><span class="search-label">Search</span><kbd aria-hidden="true">Ctrl K</kbd>';
  document.querySelector(".app-top-right").insertBefore(searchBtn, document.querySelector(".app-top-right").firstChild);
  const pal = document.createElement("dialog");
  pal.className = "palette"; pal.setAttribute("aria-label", "Go to a page");
  pal.innerHTML = '<div class="palette-box"><label class="sr-only" for="pal-q">Go to a page</label>' +
    '<input id="pal-q" class="input" type="search" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list" autocomplete="off" placeholder="Go to… (type a page or task)">' +
    '<ul id="pal-list" role="listbox" aria-label="Pages"></ul><p class="hint mb-0"><kbd>↑</kbd> <kbd>↓</kbd> to move, <kbd>Enter</kbd> to open, <kbd>Esc</kbd> to close.</p></div>';
  document.body.appendChild(pal);
  let items = [], sel = 0;
  function draw() {
    const q = $("pal-q").value.trim().toLowerCase();
    const all = entries();
    items = !q ? all.slice(0, 12) : all.filter(function (e) { return (e.label + " " + e.where).toLowerCase().indexOf(q) >= 0; }).slice(0, 15);
    sel = Math.min(sel, Math.max(0, items.length - 1));
    $("pal-list").innerHTML = items.length ? items.map(function (e, i) {
      return '<li role="option" id="pal-' + i + '" aria-selected="' + (i === sel) + '" data-i="' + i + '"><span class="t">' + esc(e.label) + '</span><span class="s">' + esc(e.where) + "</span></li>";
    }).join("") : '<li class="none" role="option" aria-disabled="true">No page matches. Try other words, or open Help &amp; support.</li>';
    $("pal-q").setAttribute("aria-activedescendant", items.length ? "pal-" + sel : "");
  }
  function openPalette() { $("pal-q").value = ""; sel = 0; draw(); pal.showModal(); $("pal-q").focus(); }
  function go(i) { const e = items[i]; if (!e) return; pal.close(); location.hash = e.href; }
  searchBtn.addEventListener("click", openPalette);
  $("pal-q").addEventListener("input", function () { sel = 0; draw(); });
  $("pal-q").addEventListener("keydown", function (e) {
    if (e.key === "ArrowDown") { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); draw(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); sel = Math.max(0, sel - 1); draw(); }
    else if (e.key === "Enter") { e.preventDefault(); go(sel); }
  });
  $("pal-list").addEventListener("click", function (e) { const li = e.target.closest("[data-i]"); if (li) go(Number(li.dataset.i)); });
  pal.addEventListener("click", function (e) { if (e.target === pal) pal.close(); });
  document.addEventListener("keydown", function (e) {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) || document.activeElement.isContentEditable;
    if ((e.key === "k" && (e.ctrlKey || e.metaKey)) || (e.key === "/" && !typing && !document.querySelector("dialog[open]"))) { e.preventDefault(); openPalette(); }
  });

  // ---------------- help on each page ----------------
  const HELP = {
    home: "Your dashboard shows what needs your attention first. Use the shortcuts below the title for common tasks, or press Ctrl K to jump to any page.",
    assignments: "Professionals: write the assignment, save it as a draft, then preview it. The preview checks the title, instructions, due date, attachments (each file is scanned for malware) and that every recipient is in your lessons or Study Circles. Students only see it after you publish.",
    asgedit: "This is a draft. Students can't see it. Attach files, then press Preview and publish to check it the way students will see it.",
    quizzes: "Build a quiz or exam, preview it with or without answers, then publish. Before publishing we check the answer key, that AI-written questions were reviewed, the deadline and who will receive it. Answer keys are never sent to students' browsers.",
    quizedit: "Every question needs a correct answer. Use Preview to see the student view. Publishing shows a final check with any problems to fix.",
    announcements: "Write an announcement for one Study Circle, preview it, then publish now or schedule it. Only active members of that circle and their parents receive it.",
    circles: "Study Circles are small groups led by one professional. Students under 18 join only after a parent approves.",
    children: "See each linked child, approve Study Circles and professionals, and choose what they can use.",
    security: "The Security Center lists sign-in failures, blocked requests, lockouts, file alerts and incidents. Open an incident to investigate, assign it and record what you did. Closing an incident needs a note. Personal details and passwords are never stored in these records.",
    audit: "Every administrator action is recorded in a chain of fingerprints. Anyone with Security Center access can check that no record was changed or removed.",
    users: "Find accounts, change roles and suspend or reactivate accounts. Privileged changes may ask you to confirm with your passkey.",
    account: "Manage your profile, password, two-factor authentication and passkeys, and see every device that is signed in. Sign out any device you don't recognize.",
    notifications: "Choose which alerts you get and how: in the app, by email, text or browser notification.",
    meetings: "Meetings are private: only invited people can join. Hosts can keep a waiting room, limit screen sharing and record only after everyone agrees.",
    host: "Create private meetings and choose a waiting room, who can share their screen, and whether recording needs consent. Parents who observe are always shown to everyone.",
    support: "Ask for help or report a problem. Safety concerns go straight to the team."
  };
  function help() {
    const st = APP.state;
    const key = st.section === "account" || st.section === "notifications" ? st.section : st.section;
    const text = HELP[key] || "This page shows only what your role is allowed to see. Use the menu or press Ctrl K to find another page. For anything else, open Help & support.";
    APP.openModal('<h2 id="modal-title">Help: ' + esc(APP.sectionLabel()) + "</h2><p>" + esc(text) + "</p>" +
      '<ul class="plain-list"><li><kbd>Ctrl</kbd> <kbd>K</kbd> or <kbd>/</kbd>: go to any page</li><li>The bell shows notifications for you and your family.</li></ul>' +
      '<div class="dialog-actions"><button class="btn btn-outline" type="button" data-tour-restart>Show the tour again</button><a class="btn btn-outline" href="#' + st.role + '/support" data-close>Contact support</a><button class="btn btn-primary" type="button" data-close>Close</button></div>');
  }
  $("modal-body").addEventListener("click", function (e) { if (e.target.closest("[data-tour-restart]")) { APP.closeModal(); tour(true); } });

  // ---------------- first-visit tour ----------------
  const TOUR = {
    student: [["#side-nav", "Your menu", "Everything you can use is here: lessons, assignments, quizzes and your Study Circles."], ["#search-btn", "Find anything", "Press Ctrl K (or /) and type to jump to a page."], ["#bell", "Notifications", "New assignments, grades and lesson reminders appear here."]],
    parent: [["#side-nav", "Your menu", "See each child's progress, approve Study Circles and professionals, and message tutors."], ["#bell", "Alerts", "You're told when your child joins or misses a session, gets work or a grade."], ["#search-btn", "Find anything", "Press Ctrl K to jump to any page."]],
    tutor: [["#side-nav", "Your tools", "Study Circles, lessons, quizzes, assignments and announcements."], ["[data-help]", "Preview before publishing", "Assignments, quizzes and announcements start as drafts. Preview shows exactly what students will see and lists anything to fix."], ["#search-btn", "Find anything", "Press Ctrl K to jump to any page."]],
    admin: [["#side-nav", "Your tools", "You see only the administrator tools assigned to you."], ["[data-help]", "Help on every page", "Open help on any page for what it does and what is recorded."], ["#search-btn", "Find anything", "Press Ctrl K to jump to any page."]],
    super_admin: [["#side-nav", "Platform tools", "Users, admins and their scopes, the Security Center and platform settings."], ["#search-btn", "Find anything", "Press Ctrl K to jump to any page."], ["[data-help]", "Privileged actions", "Changes to roles, scopes and security settings ask you to confirm with your passkey."]]
  };
  let tourOn = false;
  function tour(force) {
    const st = APP.state, steps = TOUR[st.role];
    if (!steps || tourOn) return;
    const seen = st.profile && st.profile.onboarding && st.profile.onboarding[st.role];
    if (seen && !force) return;
    tourOn = true;
    let i = 0;
    const box = document.createElement("dialog");
    box.className = "tour"; box.setAttribute("aria-labelledby", "tour-t");
    document.body.appendChild(box);
    function show() {
      document.querySelectorAll(".tour-focus").forEach(function (el) { el.classList.remove("tour-focus"); });
      const s = steps[i], el = document.querySelector(s[0]);
      if (el) { el.classList.add("tour-focus"); if (!wide.matches && s[0] === "#side-nav") side.classList.add("open"); }
      box.innerHTML = '<div class="dialog-body"><p class="hint mb-0">Step ' + (i + 1) + " of " + steps.length + '</p><h2 id="tour-t">' + esc(s[1]) + "</h2><p>" + esc(s[2]) + "</p>" +
        '<div class="dialog-actions"><button class="btn btn-ghost" type="button" data-t="skip">Skip tour</button>' + (i ? '<button class="btn btn-outline" type="button" data-t="back">Back</button>' : "") +
        '<button class="btn btn-primary" type="button" data-t="next">' + (i === steps.length - 1 ? "Finish" : "Next") + "</button></div></div>";
      box.querySelector('[data-t="next"]').focus();
    }
    function end() {
      document.querySelectorAll(".tour-focus").forEach(function (el) { el.classList.remove("tour-focus"); });
      side.classList.remove("open");
      box.close(); box.remove(); tourOn = false;
      st.profile.onboarding = Object.assign({}, st.profile.onboarding || {}, { [st.role]: true });
      DB.rpc("set_onboarding", { _key: st.role, _done: true }).catch(function () {});
    }
    box.addEventListener("cancel", function (e) { e.preventDefault(); end(); });
    box.addEventListener("click", function (e) {
      const b = e.target.closest("[data-t]"); if (!b) return;
      if (b.dataset.t === "skip") end();
      else if (b.dataset.t === "back") { i--; show(); }
      else if (i === steps.length - 1) end(); else { i++; show(); }
    });
    box.show(); // not modal, so the highlighted part of the page stays visible
    show();
  }

  // ---------------- dashboard shortcuts ----------------
  const SHORT = {
    student: [["assignments", "Assignments"], ["quizzes", "Quizzes"], ["calendar", "Calendar"], ["ai", "AI tutor"]],
    parent: [["children", "My children"], ["progress", "Progress"], ["calendar", "Calendar"], ["messages", "Messages"]],
    tutor: [["assignments", "New assignment"], ["quizzes", "New quiz or exam"], ["announcements", "Announcement"], ["host", "Start a meeting"]],
    admin: [["users", "Users"], ["support", "Support"], ["security", "Security Center"], ["reports", "Reports"]],
    super_admin: [["security", "Security Center"], ["users", "Users"], ["admins", "Admins"], ["settings", "Settings"]]
  };
  APP.hooks.afterRender.push(function (view, st) {
    if (st.section === "home" && SHORT[st.role]) {
      const allowed = (APP.menuFor(st.role) || []).map(function (m) { return m[0]; });
      const list = SHORT[st.role].filter(function (s) { return allowed.indexOf(s[0]) >= 0; });
      const h = view.querySelector(".view-head");
      if (h && list.length) h.insertAdjacentHTML("afterend", '<nav class="shortcuts mb-20" aria-label="Shortcuts">' + list.map(function (s) {
        return '<a class="shortcut" href="#' + st.role + "/" + s[0] + '">' + esc(s[1]) + "</a>"; }).join("") + "</nav>");
      setTimeout(function () { tour(false); }, 300);
    }
  });

  window.SSCShell = { help: help, tour: tour, palette: openPalette };
})();

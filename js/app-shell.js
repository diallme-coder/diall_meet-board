/* Navigation helpers for the signed-in app: collapsible menu, search (Ctrl+K or /), help on each page,
 * a short first-visit tour per role and shortcuts on each dashboard. Only pages the person's role
 * can open are listed; the server still checks every request. */
(function () {
  "use strict";
  const APP = window.SSCApp, esc = SSC.esc, DB = window.SSCDB;
  if (!APP) return;
  const $ = function (id) { return document.getElementById(id); };

  // ---------------- sidebar: icon rail (desktop and tablet) and slide-out drawer (phones) ----------------
  // Wide screens: full sidebar, or an icon rail the person chooses (remembered). Tablets start as a rail.
  // Phones: the menu button opens a drawer over the page, with a scrim; Escape, the scrim or a link close it.
  const wide = window.matchMedia("(min-width: 900px)"), tablet = window.matchMedia("(min-width: 900px) and (max-width: 1199px)");
  const side = $("app-side"), menuBtn = $("menu-btn");
  const toggle = document.createElement("button");
  toggle.type = "button"; toggle.className = "side-collapse"; toggle.id = "side-collapse";
  toggle.setAttribute("aria-controls", "app-side");
  (side.querySelector(".side-head") || side).appendChild(toggle);
  function setRail(on, remember) {
    document.body.classList.toggle("side-rail", on);
    toggle.setAttribute("aria-expanded", String(!on));
    toggle.setAttribute("aria-label", on ? "Expand sidebar" : "Collapse sidebar to icons");
    toggle.title = on ? "Expand sidebar" : "Collapse sidebar";
    toggle.innerHTML = APP.icon(on ? "expand" : "collapse");
    if (remember) SSC.store("sideRail", on ? "1" : "0");
  }
  function initialRail() { const s = SSC.store("sideRail"); return s === "1" || (s !== "0" && tablet.matches); }
  // Site-wide appearance (set by a super admin in Platform settings). Null means the person chooses.
  let siteSidebar = null;
  function applySite(sidebar, theme) {
    siteSidebar = sidebar && sidebar !== "choice" ? sidebar : null;
    document.body.classList.toggle("sidebar-locked", !!siteSidebar);
    document.body.classList.toggle("sidebar-compact", siteSidebar === "compact");
    if (siteSidebar === "rail") setRail(true, false);
    else if (siteSidebar) setRail(false, false);
    const forced = theme === "light" || theme === "dark";
    document.body.classList.toggle("theme-locked", forced);
    if (forced) document.documentElement.setAttribute("data-theme", theme);
  }
  window.SSCShell = { applySite: applySite };
  toggle.addEventListener("click", function () { setRail(!document.body.classList.contains("side-rail"), true); });
  setRail(wide.matches && initialRail(), false);
  tablet.addEventListener("change", function () { if (wide.matches && !siteSidebar) setRail(initialRail(), false); });
  wide.addEventListener("change", function () { closeDrawer(false); setRail(wide.matches && initialRail(), false); });
  // In the rail, labels show as a tooltip on hover and keyboard focus; the link's name stays its label.
  const tip = document.createElement("div"); tip.className = "nav-tip"; tip.setAttribute("aria-hidden", "true"); tip.hidden = true; document.body.appendChild(tip);
  function showTip(a) {
    if (!document.body.classList.contains("side-rail") || !a || !a.dataset.tip) return;
    const r = a.getBoundingClientRect();
    tip.textContent = a.dataset.tip; tip.hidden = false;
    tip.style.top = Math.round(r.top + r.height / 2) + "px"; tip.style.left = Math.round(r.right + 10) + "px";
  }
  side.addEventListener("mouseover", function (e) { showTip(e.target.closest("a[data-tip]")); });
  side.addEventListener("focusin", function (e) { showTip(e.target.closest("a[data-tip]")); });
  side.addEventListener("mouseout", function () { tip.hidden = true; });
  side.addEventListener("focusout", function () { tip.hidden = true; });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") tip.hidden = true; });

  const scrim = document.createElement("div"); scrim.className = "side-scrim"; scrim.hidden = true; document.body.appendChild(scrim);
  const main = document.querySelector(".app-col");
  function openDrawer() {
    side.classList.add("open"); scrim.hidden = false; menuBtn.setAttribute("aria-expanded", "true");
    if (main) main.inert = true;
    const f = side.querySelector('[aria-current="page"]') || side.querySelector("a, button"); if (f) f.focus();
  }
  function closeDrawer(focusBtn) {
    if (!side.classList.contains("open") && scrim.hidden) return;
    side.classList.remove("open"); scrim.hidden = true; menuBtn.setAttribute("aria-expanded", "false");
    if (main) main.inert = false;
    if (focusBtn) menuBtn.focus();
  }
  // Replaces the older toggle: on phones the button opens the drawer; on wide screens it switches the rail.
  menuBtn.replaceWith(menuBtn.cloneNode(true));
  const mb = $("menu-btn");
  mb.setAttribute("aria-label", "Open menu");
  mb.addEventListener("click", function () {
    if (wide.matches) { setRail(!document.body.classList.contains("side-rail"), true); return; }
    if (side.classList.contains("open")) closeDrawer(true); else openDrawer();
  });
  scrim.addEventListener("click", function () { closeDrawer(true); });
  side.addEventListener("keydown", function (e) {
    if (wide.matches || !side.classList.contains("open")) return;
    if (e.key === "Escape") { e.preventDefault(); closeDrawer(true); return; }
    if (e.key === "Tab") {  // keep focus inside the open drawer
      const f = Array.from(side.querySelectorAll("a[href], button:not([disabled]), input")).filter(function (x) { return x.offsetParent !== null; });
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  });
  side.addEventListener("click", function (e) { if (!wide.matches && e.target.closest("a[href^='#']")) closeDrawer(false); });
  APP.hooks.afterNav.push(function () { if (!wide.matches) closeDrawer(false); });
  Object.defineProperty(window, "SSCDrawer", { value: { open: openDrawer, close: closeDrawer } });

  // ---------------- sidebar search (filters the menu; Enter opens the first match) ----------------
  const filterBox = document.createElement("div");
  filterBox.className = "nav-search";
  filterBox.innerHTML = '<label class="sr-only" for="nav-filter">Search the menu</label>' + APP.icon("search") +
    '<input id="nav-filter" type="search" placeholder="Search menu" autocomplete="off" spellcheck="false" aria-describedby="nav-filter-status">' +
    '<span class="sr-only" id="nav-filter-status" role="status" aria-live="polite"></span>';
  side.insertBefore(filterBox, $("side-role"));
  const filter = $("nav-filter");
  function applyFilter() {
    const q = filter.value.trim().toLowerCase();
    let shown = 0;
    side.querySelectorAll("#side-nav .nav-group").forEach(function (g) {
      let any = false;
      g.querySelectorAll(".nav-items > li").forEach(function (li) {
        const hit = !q || li.textContent.toLowerCase().indexOf(q) >= 0;
        li.hidden = !hit; if (hit) { any = true; shown++; }
      });
      g.hidden = !any;
      const ul = g.querySelector(".nav-items");
      if (q) ul.hidden = false; else ul.hidden = g.querySelector(".nav-group-btn").getAttribute("aria-expanded") !== "true";
    });
    side.querySelectorAll("#side-nav .nav-quick").forEach(function (x) { x.hidden = !!q; });
    $("nav-filter-status").textContent = q ? (shown ? shown + " matching page" + (shown > 1 ? "s" : "") : "No matching pages. Press Enter to search everything.") : "";
  }
  filter.addEventListener("input", applyFilter);
  filter.addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      e.preventDefault();
      const first = side.querySelector("#side-nav .nav-items > li:not([hidden]) a");
      if (first) { location.hash = first.getAttribute("href"); filter.value = ""; applyFilter(); }
      else { const q = filter.value; filter.value = ""; applyFilter(); $("search-btn").click(); const pq = $("pal-q"); if (pq) { pq.value = q; pq.dispatchEvent(new Event("input")); } }
    } else if (e.key === "Escape" && filter.value) { e.stopPropagation(); filter.value = ""; applyFilter(); }
  });
  APP.hooks.afterNav.push(function () { if (filter.value) applyFilter(); });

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
  searchBtn.setAttribute("aria-keyshortcuts", "Control+K"); // name comes from the visible word "Search" (kept for screen readers on small screens)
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

  // ---------------- account menu ----------------
  // The card at the bottom of the menu shows who is signed in; it opens a menu to switch between the
  // person's roles and reach their profile, security, devices, notifications, theme and sign-out.
  const acctBtn = $("acct-btn"), acctMenu = $("acct-menu");
  const ROLE_SUB = { student: "Lessons, work and quizzes", parent: "Your children and approvals", tutor: "Teaching tools", admin: "Platform administration", super_admin: "Full platform management", applicant: "Application in review", none: "No role yet" };
  function email() { return (APP.state.me && APP.state.me.email) || ""; }
  function fillCard() {
    const st = APP.state, name = (st.profile && st.profile.full_name) || email() || "Your account";
    $("acct-avatar").textContent = APP.initials(name);
    $("acct-name").textContent = name;
    $("acct-sub").textContent = email() || (APP.ROLE_INFO[st.role] || {}).label || "";
    // The visible name and email are the button's label; "account menu" is added for screen readers.
  }
  APP.hooks.afterNav.push(fillCard);
  function theme() { return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark"; }
  function menuHtml() {
    const st = APP.state, name = (st.profile && st.profile.full_name) || email();
    const roles = (st.available || []).filter(function (r) { return APP.ROLE_INFO[r]; });
    const item = function (href, key, label, extra) { return '<a role="menuitem" tabindex="-1" class="am-item" href="' + href + '">' + APP.icon(key) + "<span>" + label + "</span>" + (extra || "") + "</a>"; };
    return '<div class="am-group am-roles" role="group" aria-label="Switch dashboard">' + roles.map(function (r) {
        const on = r === st.role;
        return '<button type="button" role="menuitemradio" tabindex="-1" aria-checked="' + on + '" class="am-role" data-role="' + esc(r) + '">' +
          '<span class="avatar am-av" aria-hidden="true">' + esc(APP.initials(name)) + '</span><span class="am-who"><span class="am-t">' + esc(APP.ROLE_INFO[r].label) + '</span><span class="am-s">' + esc(ROLE_SUB[r] || "") + "</span></span>" +
          '<span class="am-radio" aria-hidden="true"></span></button>';
      }).join("") + "</div>" +
      '<div class="am-group" role="group" aria-label="Account">' +
      item("#account", "profile", "My profile", email() ? ' <span class="am-meta">' + esc(email().split("@")[0]) + "</span>" : "") +
      item("#account/mfa", "settings", "Account &amp; security") +
      item("#account/sessions", "devices", "Signed-in devices") +
      item("#notifications", "notifications", "Notifications") +
      '<button type="button" role="menuitemcheckbox" tabindex="-1" class="am-item" data-theme-toggle aria-checked="' + (theme() === "dark") + '">' + APP.icon("theme") + '<span>Dark theme</span><span class="am-switch" aria-hidden="true"></span></button>' +
      item("index.html", "site", "Public site") + "</div>" +
      '<div class="am-group" role="group" aria-label="Session"><button type="button" role="menuitem" tabindex="-1" class="am-item" data-signout>' + APP.icon("signout") + "<span>Sign out</span></button></div>";
  }
  function menuItems() { return Array.from(acctMenu.querySelectorAll('[role^="menuitem"]')); }
  function openMenu(focusLast) {
    acctMenu.innerHTML = menuHtml();
    acctMenu.hidden = false;
    acctBtn.setAttribute("aria-expanded", "true");
    const list = menuItems(), cur = acctMenu.querySelector('[aria-checked="true"].am-role');
    (focusLast ? list[list.length - 1] : cur || list[0]).focus();
  }
  function closeMenu(refocus) {
    if (acctMenu.hidden) return;
    acctMenu.hidden = true;
    acctBtn.setAttribute("aria-expanded", "false");
    if (refocus) acctBtn.focus();
  }
  acctBtn.addEventListener("click", function () { if (acctMenu.hidden) openMenu(); else closeMenu(true); });
  acctBtn.addEventListener("keydown", function (e) {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); openMenu(e.key === "ArrowUp"); }
  });
  acctMenu.addEventListener("keydown", function (e) {
    const list = menuItems(), i = list.indexOf(document.activeElement);
    if (e.key === "ArrowDown") { e.preventDefault(); list[(i + 1) % list.length].focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); list[(i - 1 + list.length) % list.length].focus(); }
    else if (e.key === "Home") { e.preventDefault(); list[0].focus(); }
    else if (e.key === "End") { e.preventDefault(); list[list.length - 1].focus(); }
    else if (e.key === "Escape") { e.preventDefault(); closeMenu(true); }
    else if (e.key === "Tab") closeMenu(false);
  });
  acctMenu.addEventListener("click", function (e) {
    const t = e.target.closest('[role^="menuitem"]'); if (!t) return;
    if (t.dataset.role) { closeMenu(true); if (t.dataset.role !== APP.state.role) location.hash = "#" + t.dataset.role + "/home"; return; }
    if (t.hasAttribute("data-theme-toggle")) {
      const next = theme() === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      try { localStorage.setItem("ssc.theme", next); } catch (err) {}
      t.setAttribute("aria-checked", String(next === "dark"));
      return; // stays open so the change can be seen
    }
    if (t.hasAttribute("data-signout")) { closeMenu(false); $("sign-out").click(); return; }
    closeMenu(false);
    side.classList.remove("open");
  });
  document.addEventListener("click", function (e) { if (!acctMenu.hidden && !e.target.closest("#side-foot")) closeMenu(false); });

  // Wide data tables scroll inside their own box: make each box reachable and named for keyboard users (WCAG 2.1.1).
  APP.hooks.afterRender.push(function (view) {
    view.querySelectorAll(".table-wrap").forEach(function (w, i) {
      if (w.hasAttribute("tabindex")) return;
      const cap = w.querySelector("caption");
      w.setAttribute("tabindex", "0");
      w.setAttribute("role", "region");
      w.setAttribute("aria-label", (cap && cap.textContent.trim()) || "Table " + (i + 1));
    });
  });

  Object.assign(window.SSCShell, { help: help, tour: tour, palette: openPalette, openAccountMenu: openMenu });
})();

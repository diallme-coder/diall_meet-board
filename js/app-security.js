/* Account security (devices, passkeys) and the Security Center for administrators with the security scope.
 * Every list and change goes through database functions that check the role, the scope, two-factor and,
 * for privileged changes, a fresh passkey check. Records never hold passwords, tokens or full IP addresses. */
(function () {
  "use strict";
  const APP = window.SSCApp, DB = window.SSCDB, A = window.SSCAuth, PK = window.SSCPasskeys;
  if (!APP) return;
  const S = APP.sections, esc = SSC.esc, card = APP.card, head = APP.head, empty = APP.empty, fmt = APP.fmt, stat = APP.stat;
  const st = APP.state;

  // ===================================================== account: devices and passkeys
  function device(ua) {
    ua = String(ua || "");
    const b = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
    const o = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iPhone or iPad" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
    return b + (o ? " on " + o : "");
  }
  const baseAccount = S.account;
  S.account = async function () {
    const [html, sessions, keys] = await Promise.all([
      baseAccount(),
      DB.rpc("my_sessions", {}).catch(function () { return null; }),
      DB.rpc("my_passkeys", {}).catch(function () { return null; })
    ]);
    const sec = st.sec || {};
    const devices = sessions ? card("Signed-in devices", '<p>Each row is a device or browser signed in to your account. Sign out any you don\'t recognize, then change your password.</p>' +
      (sessions.length ? '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Signed-in devices</caption><thead><tr><th scope="col">Device</th><th scope="col">Network</th><th scope="col">Last active</th><th scope="col">Two-factor</th><th scope="col"><span class="sr-only">Action</span></th></tr></thead><tbody>' +
        sessions.map(function (x) {
          return "<tr><td>" + esc(device(x.user_agent)) + (x.current ? ' <span class="pill ok">This device</span>' : "") + "</td><td>" + esc(x.ip || "—") + "</td><td>" + esc(fmt(x.last_active)) + "</td><td>" +
            (x.aal === "aal2" ? '<span class="pill ok">Verified</span>' : '<span class="pill">Password only</span>') + "</td><td>" +
            (x.current ? "" : '<button class="btn btn-outline btn-sm" type="button" data-action="sess-revoke" data-id="' + esc(x.id) + '">Sign out</button>') + "</td></tr>";
        }).join("") + "</tbody></table></div>" : empty("No sessions found.")) +
      '<div class="row mt-20"><button class="btn btn-outline" type="button" data-action="sess-others"' + (sessions.length < 2 ? " disabled" : "") + '>Sign out all other devices</button><button class="btn btn-danger" type="button" data-action="signout-all">Sign out everywhere</button></div>' +
      '<p class="hint mb-0">Network addresses are shortened to protect privacy.</p>') : "";
    const aal2 = A.aal() === "aal2";
    const passkeys = keys ? card("Passkeys", "<p>A passkey uses this device's fingerprint, face, PIN or a security key. It can't be phished: it only works on SmartShare's own address." +
      (APP.isSuper() ? " <strong>Super Admins confirm privileged changes with a passkey.</strong>" : "") + "</p>" +
      (keys.length ? keys.map(function (k) {
        return '<div class="item"><div><div class="t">🔑 ' + esc(k.name) + '</div><div class="s">Added ' + esc(APP.fmtDay(k.created_at)) + " · " + esc(k.rp_id) + " · " + (k.last_used_at ? "last used " + esc(fmt(k.last_used_at)) : "not used yet") + "</div></div>" +
          '<div class="actions"><button class="btn btn-outline btn-sm" type="button" data-action="pk-remove" data-id="' + esc(k.id) + '" data-name="' + esc(k.name) + '">Remove</button></div></div>';
      }).join("") : empty("No passkeys yet.")) +
      (!PK || !PK.supported() ? '<p class="notice notice-warn mb-0">This browser can\'t make passkeys. Use an up-to-date Chrome, Edge, Safari or Firefox.</p>' :
        !aal2 ? '<p class="hint">To add a passkey, first sign in with two-factor authentication.</p>' :
        '<button class="btn btn-primary" type="button" data-action="pk-add">Add a passkey</button>') +
      (sec.stepup_until ? '<p class="hint mb-0">Privileged actions are confirmed until ' + esc(fmt(sec.stepup_until)) + ".</p>" : "")) : "";
    return html.replace(/<\/div>\s*$/, "") + '<div id="sec-sessions">' + devices + '</div><div id="sec-passkeys">' + passkeys + "</div></div>";
  };
  APP.hooks.afterRender.push(function (view, s) {
    if (s.section !== "account") return;
    const mfa = view.querySelector('[data-action="mfa-enroll"], [data-action="mfa-disable"]');
    if (mfa) { const c = mfa.closest(".card"); if (c) c.id = "sec-mfa"; }
    // The old "Sessions" card is replaced by the device list.
    view.querySelectorAll('.card [data-action="signout-all"]').forEach(function (b) { const c = b.closest(".card"); if (c && !c.closest("#sec-sessions")) c.remove(); });
  });
  Object.assign(APP.hooks.actions, {
    "sess-revoke": async function (b, d) {
      if (await APP.act(function () { return DB.rpc("revoke_my_sessions", { _id: d.id, _others: false }); }, "That device is signed out")) APP.rerender();
    },
    "sess-others": async function () {
      if (!await APP.ask("Sign out every other device? This device stays signed in.")) return;
      if (await APP.act(function () { return DB.rpc("revoke_my_sessions", { _id: null, _others: true }); }, "Other devices are signed out")) APP.rerender();
    },
    "pk-add": function () {
      APP.openModal('<form data-form="pk-add"><h2 id="modal-title">Add a passkey</h2><div class="field"><label for="pk-name">Name it so you recognize it</label><input class="input" id="pk-name" name="name" maxlength="60" value="' + esc(device(navigator.userAgent)) + '" required></div>' +
        '<p class="hint">Your browser will ask for your fingerprint, face, PIN or security key.</p><div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">Continue</button></div></form>');
    },
    "pk-remove": async function (b, d) {
      if (!await APP.ask("Remove the passkey “" + d.name + "”?")) return;
      if (await APP.act(function () { return DB.rpc("remove_my_passkey", { _id: d.id }); }, "Passkey removed")) { await APP.reloadSecurity(); APP.rerender(); }
    }
  });
  APP.FORMS["pk-add"] = async function (f) {
    await PK.register(f.name);
    APP.closeModal(); APP.toast("Passkey added"); await APP.reloadSecurity(); APP.rerender();
  };

  // ===================================================== Security Center
  const KIND = {
    login_failed: "Failed sign-in", login_success: "Sign-in", login_blocked: "Sign-in refused (locked)", account_locked: "Account locked", ip_blocked: "Network blocked",
    new_device: "Sign-in from a new device", suspicious_login: "Suspicious sign-in", rate_limited: "Too many requests", blocked_origin: "Request from another website",
    unknown_api: "Unknown API call", unauthorized_api: "Unauthorized API call", access_denied: "Access refused", privilege_change: "Privilege change",
    malware_detected: "Malware blocked", file_rejected: "File refused", file_scan_error: "Virus scanner error", csp_violation: "Blocked script or resource",
    passkey_added: "Passkey added", passkey_removed: "Passkey removed", stepup_granted: "Passkey check passed", stepup_failed: "Passkey check failed",
    session_revoked: "Session signed out", settings_changed: "Security settings changed", audit_chain_broken: "Audit log check failed"
  };
  const SEV = { critical: "bad", high: "bad", medium: "warn", low: "", info: "" };
  const sevPill = function (s) { return '<span class="pill sev-' + esc(s) + " " + (SEV[s] || "") + '">' + esc(s) + "</span>"; };
  const STATUS = { open: "Open", investigating: "Investigating", contained: "Contained", resolved: "Resolved", false_positive: "False positive" };
  const TABS = [["overview", "Overview"], ["incidents", "Incidents"], ["events", "Events"], ["lockouts", "Lockouts"], ["audit", "Audit trail"], ["settings", "Settings", true], ["scopes", "Admin scopes", true]];
  function tabs(cur) {
    return '<nav class="tabs mb-20" aria-label="Security Center">' + TABS.filter(function (t) { return !t[2] || APP.isSuper(); }).map(function (t) {
      return '<a class="tab" href="#' + st.role + "/security/" + t[0] + '"' + (t[0] === cur ? ' aria-current="page"' : "") + ">" + esc(t[1]) + "</a>";
    }).join("") + "</nav>";
  }
  function details(d) {
    if (!d || typeof d !== "object") return "";
    return Object.keys(d).filter(function (k) { return d[k] !== null && d[k] !== "" && k !== "email_hash"; }).map(function (k) {
      const v = typeof d[k] === "object" ? JSON.stringify(d[k]) : String(d[k]);
      return esc(k.replace(/_/g, " ")) + ": " + esc(v.length > 80 ? v.slice(0, 80) + "…" : v);
    }).join(" · ");
  }
  const posture = S["super_admin.security"];

  async function overview() {
    const [o, srv] = await Promise.all([DB.rpc("security_summary", { _days: 7 }), fetch("api/security/status", { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; })]);
    const c = o.counts || {}, inc = o.open_incidents || {};
    const sum = function (keys) { return keys.reduce(function (a, k) { return a + (c[k] || 0); }, 0); };
    const nInc = Object.keys(inc).reduce(function (a, k) { return a + inc[k]; }, 0);
    const days = o.by_day || [];
    const max = Math.max(1, Math.max.apply(null, days.map(function (x) { return Math.max(x.failed, x.blocked, x.denied); }).concat([0])));
    // Widths are set from data-w after render (the page's security policy forbids inline styles).
    const bar = function (n, cls) { return '<span class="sbar ' + cls + '" data-w="' + Math.round(100 * n / max) + '" aria-hidden="true"></span>'; };
    const feat = o.features || {};
    const FEAT = { session_check: "Revoked sessions stop working at once", email_verified: "Confirmed email required", mfa_tutors: "Two-factor required for professionals",
      admin_scopes: "Administrators limited to their scopes", priv_stepup: "Passkey check for privileged actions", file_scan: "Only virus-checked files can be opened", recording_consent: "Recording needs everyone's consent" };
    const integ = function (state, label, ok, how) { return '<div class="item"><div><div class="t">' + esc(label) + '</div><div class="s">' + esc(how) + "</div></div>" + (ok ? '<span class="pill ok">' + esc(state) + "</span>" : '<span class="pill warn">' + esc(state) + "</span>") + "</div>"; };
    return '<div class="grid grid-4 mb-20">' + stat(sum(["login_failed"]), "Failed sign-ins (7 days)") + stat(sum(["rate_limited", "blocked_origin", "ip_blocked", "unauthorized_api", "csp_violation"]), "Blocked requests") +
      stat(sum(["access_denied"]), "Access refused") + stat(nInc, "Open incidents") + "</div>" +
      '<div class="grid grid-2 mb-20">' +
      card("Last 7 days", days.length ? '<div class="table-wrap"><table class="data-table sec-days"><caption class="sr-only">Security events per day</caption><thead><tr><th scope="col">Day</th><th scope="col">Failed sign-ins</th><th scope="col">Blocked</th><th scope="col">Refused</th></tr></thead><tbody>' +
        days.map(function (x) { return "<tr><th scope=\"row\">" + esc(APP.fmtDay(x.day + "T12:00:00")) + "</th><td>" + bar(x.failed, "f") + esc(x.failed) + "</td><td>" + bar(x.blocked, "b") + esc(x.blocked) + "</td><td>" + bar(x.denied, "d") + esc(x.denied) + "</td></tr>"; }).join("") +
        "</tbody></table></div>" : empty("No security events in the last 7 days.")) +
      card("Status", '<div class="item"><div><div class="t">Audit log integrity</div><div class="s">Checked every 2 minutes</div></div>' + (o.audit_ok ? '<span class="pill ok">Intact</span>' : '<span class="pill bad">Problem found</span>') + "</div>" +
        '<div class="item"><div><div class="t">Accounts locked now</div><div class="s">After repeated wrong passwords</div></div><strong>' + esc(o.active_lockouts) + "</strong></div>" +
        integ(srv.scanner === "ready" ? "Ready" : srv.scanner === "starting" ? "Starting" : "Not set up", "Virus scanner (ClamAV)", srv.scanner === "ready", "Every upload through SmartShare is scanned") +
        integ(srv.events ? "Connected" : "Not set up", "Server event recording", !!srv.events, "Sign-ins, blocked requests and file alerts") +
        integ(srv.feed ? "Available" : "Not set up", "SIEM export feed", !!srv.feed, "Pull events into Microsoft Sentinel or another SIEM") +
        integ(({ ready: "Ready", checking: "Checking", not_configured: "Not set up", key_rejected: "Key rejected", model_not_found: "Model not found", unreachable: "Can't reach Anthropic", provider_error: "Provider error" })[srv.ai] || "Unknown",
          "AI tutor (Anthropic)", srv.ai === "ready", srv.ai === "key_rejected" ? "Replace ANTHROPIC_API_KEY in Render" : srv.ai === "model_not_found" ? "Fix or remove AI_MODEL in Render" : "Homework help and the quiz generator")) + "</div>" +
      card("Protections", Object.keys(FEAT).map(function (k) {
        const v = feat[k] || "off";
        return '<div class="item"><span>' + esc(FEAT[k]) + "</span>" + (v === "on" ? '<span class="pill ok">On</span>' : v === "pilot" ? '<span class="pill warn">Pilot users</span>' : '<span class="pill">Off</span>') + "</div>";
      }).join("") + (APP.isSuper() ? '<p class="hint mb-0">Change these in <a href="#super_admin/security/settings">Settings</a>. Try each on pilot users first.</p>' : "")) +
      ((o.top_failed_networks || []).length ? '<div class="mt-20">' + card("Networks with the most failed sign-ins", o.top_failed_networks.map(function (n) {
        return '<div class="item"><span>' + esc(n.ip_prefix) + "</span><span>" + esc(n.failures) + " failures on " + esc(n.accounts) + " account(s)</span></div>"; }).join("")) + "</div>" : "");
  }

  async function events() {
    const f = st.secFilter || (st.secFilter = { kind: "", severity: "" });
    const rows = await DB.rpc("security_events_list", { _kind: f.kind || null, _severity: f.severity || null, _before: null, _limit: 100 });
    st.secEvents = rows;
    return card("Events", '<form data-form="sec-filter" class="row mb-20"><label class="sr-only" for="sf-kind">Kind</label><select class="input" id="sf-kind" name="kind"><option value="">All kinds</option>' +
      Object.keys(KIND).map(function (k) { return '<option value="' + k + '"' + (f.kind === k ? " selected" : "") + ">" + esc(KIND[k]) + "</option>"; }).join("") + "</select>" +
      '<label class="sr-only" for="sf-sev">Lowest severity</label><select class="input" id="sf-sev" name="severity"><option value="">Any severity</option>' +
      ["low", "medium", "high", "critical"].map(function (s) { return '<option value="' + s + '"' + (f.severity === s ? " selected" : "") + ">" + s + " or higher</option>"; }).join("") + "</select>" +
      '<button class="btn btn-outline" type="submit">Filter</button><button class="btn btn-outline" type="button" data-action="sec-csv"' + (rows.length ? "" : " disabled") + ">Download CSV</button></form>" +
      (rows.length ? '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Security events</caption><thead><tr><th scope="col">Time</th><th scope="col">Severity</th><th scope="col">What</th><th scope="col">Who</th><th scope="col">Network</th><th scope="col">Details</th></tr></thead><tbody>' +
        rows.map(function (e) {
          return "<tr><td>" + esc(fmt(e.created_at)) + "</td><td>" + sevPill(e.severity) + "</td><td>" + esc(KIND[e.kind] || e.kind) + (e.route ? '<br><span class="hint">' + esc(e.route) + "</span>" : "") +
            (e.incident_id ? '<br><button class="link-btn" type="button" data-action="inc-open" data-id="' + esc(e.incident_id) + '">Incident #' + esc(e.incident_id) + "</button>" : "") + "</td><td>" +
            esc(e.actor || (e.target ? "" : "—")) + (e.target && e.target !== e.actor ? (e.actor ? " → " : "") + esc(e.target) : "") + "</td><td>" + esc(e.ip_prefix || "—") + (e.user_agent ? '<br><span class="hint">' + esc(e.user_agent) + "</span>" : "") + '</td><td class="sec-details">' + details(e.details) + "</td></tr>";
        }).join("") + "</tbody></table></div><p class=\"hint mb-0\">Showing the newest 100. Network addresses are shortened; email addresses and passwords are never recorded.</p>" : empty("No events match.")));
  }

  async function incidents() {
    const show = st.secIncShow || "active";
    const rows = await DB.rpc("security_incidents_list", { _status: show });
    return card("Incidents", '<div class="row mb-20"><a class="btn btn-outline btn-sm" href="#' + st.role + '/security/incidents" data-action="inc-show" data-v="active"' + (show === "active" ? ' aria-current="true"' : "") + ">Active</a>" +
      '<button class="btn btn-outline btn-sm" type="button" data-action="inc-show" data-v="all"' + (show === "all" ? ' aria-current="true"' : "") + ">All</button>" +
      '<button class="btn btn-primary btn-sm" type="button" data-action="inc-new">Open an incident</button></div>' +
      (rows.length ? '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Incidents</caption><thead><tr><th scope="col">#</th><th scope="col">Incident</th><th scope="col">Severity</th><th scope="col">Status</th><th scope="col">Assigned to</th><th scope="col">Events</th><th scope="col">Last seen</th></tr></thead><tbody>' +
        rows.map(function (i) {
          return "<tr><td>" + esc(i.id) + '</td><td><button class="link-btn" type="button" data-action="inc-open" data-id="' + esc(i.id) + '">' + esc(i.title) + "</button></td><td>" + sevPill(i.severity) + "</td><td>" + esc(STATUS[i.status] || i.status) + "</td><td>" + esc(i.assignee || "Nobody yet") + "</td><td>" + esc(i.event_count) + "</td><td>" + esc(fmt(i.last_seen)) + "</td></tr>";
        }).join("") + "</tbody></table></div>" : empty(show === "active" ? "No active incidents." : "No incidents yet.")) +
      '<p class="hint mb-0">Incidents open automatically for malware, account lockouts, suspicious sign-ins, privilege changes, brute force, credential stuffing and audit log problems. Security staff are notified.</p>');
  }
  async function incidentModal(id) {
    const r = await DB.rpc("security_incident", { _id: Number(id) });
    const i = r.incident;
    APP.openModal('<h2 id="modal-title">Incident #' + esc(i.id) + ": " + esc(i.title) + "</h2>" +
      '<p>' + sevPill(i.severity) + " " + esc(STATUS[i.status] || i.status) + " · opened " + esc(fmt(i.created_at)) + " · " + esc(i.event_count) + " event(s) · assigned to " + esc(i.assignee_name || "nobody") + "</p>" +
      '<h3 class="h3">Timeline</h3><ul class="timeline">' + (r.notes.length ? r.notes.map(function (n) { return "<li><strong>" + esc(n.author || "System") + "</strong> <span class=\"hint\">" + esc(fmt(n.at)) + "</span><br>" + esc(n.body) + "</li>"; }).join("") : "<li>No notes yet.</li>") + "</ul>" +
      (r.events.length ? '<h3 class="h3">Related events</h3><ul class="plain-list sec-ev">' + r.events.slice(0, 20).map(function (e) { return "<li>" + esc(fmt(e.at)) + " · " + esc(KIND[e.kind] || e.kind) + (e.ip_prefix ? " · " + esc(e.ip_prefix) : "") + (details(e.details) ? '<br><span class="hint">' + details(e.details) + "</span>" : "") + "</li>"; }).join("") + "</ul>" : "") +
      '<form data-form="inc-update"><input type="hidden" name="id" value="' + esc(i.id) + '"><div class="form-grid">' +
      '<div class="field"><label for="iu-status">Status</label><select class="input" id="iu-status" name="status">' + Object.keys(STATUS).map(function (k) { return '<option value="' + k + '"' + (i.status === k ? " selected" : "") + ">" + esc(STATUS[k]) + "</option>"; }).join("") + "</select></div>" +
      '<div class="field"><label for="iu-who">Assigned to</label><select class="input" id="iu-who" name="assignee"><option value="">Keep as is</option>' + (r.staff || []).map(function (p) { return '<option value="' + esc(p.id) + '"' + (p.id === i.assignee ? " selected" : "") + ">" + esc(p.name || "Administrator") + "</option>"; }).join("") + "</select></div>" +
      '<div class="field full"><label for="iu-note">Note</label><textarea class="input" id="iu-note" name="note" rows="3" maxlength="4000" placeholder="What did you check or do? Needed to close the incident."></textarea><span class="hint">Don\'t paste passwords, tokens or children\'s personal details.</span></div></div>' +
      '<div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Close</button><button class="btn btn-primary" type="submit">Save</button></div></form>');
  }

  async function lockouts() {
    const rows = await DB.rpc("security_lockouts", {});
    return card("Locked accounts and networks", (rows.length ? rows.map(function (l) {
      return '<div class="item"><div><div class="t">' + (l.kind === "account" ? "Account" : "Network") + ' <span class="hint">' + esc(l.key.slice(0, 12)) + '…</span></div><div class="s">' + esc(l.failures) + " failures · locked until " + esc(fmt(l.locked_until)) + "</div></div>" +
        (l.kind === "account" ? '<div class="actions"><button class="btn btn-outline btn-sm" type="button" data-action="sec-unlock" data-key="' + esc(l.key) + '">Unlock</button></div>' : "") + "</div>";
    }).join("") : empty("Nothing is locked right now.")) +
      '<p class="hint mb-0">Accounts are shown by a fingerprint of the email address, not the address itself. Locks end on their own; unlock early only after checking with the account owner.</p>');
  }

  async function audit() {
    const [v, rows] = await Promise.all([DB.rpc("verify_audit_chain", {}), DB.rpc("audit_log_list", { _before: null, _limit: 100 })]);
    return card("Integrity check", v.ok ? '<p><span class="pill ok">Intact</span> All ' + esc(v.rows) + " records are present and unchanged. Latest fingerprint <code>" + esc(String(v.head || "").slice(0, 16)) + "</code>.</p>"
        : '<p><span class="pill bad">Problem found</span> The record #' + esc(v.first_bad_id) + " (or one before it) was changed or removed. An incident was opened.</p>",
        '<button class="btn btn-outline btn-sm" type="button" data-action="sec-reload">Check again</button>') +
      '<div class="mt-20">' + card("Administrator actions", rows.length ? '<div class="table-wrap"><table class="data-table"><caption class="sr-only">Audit trail</caption><thead><tr><th scope="col">#</th><th scope="col">Time</th><th scope="col">Who</th><th scope="col">Action</th><th scope="col">Affected</th><th scope="col">Fingerprint</th></tr></thead><tbody>' +
        rows.map(function (r) { return "<tr><td>" + esc(r.id) + "</td><td>" + esc(fmt(r.created_at)) + "</td><td>" + esc(r.actor || "System") + "</td><td>" + esc(r.action) + '<br><span class="hint">' + details(r.details) + "</span></td><td>" + esc(r.target || "—") + "</td><td><code>" + esc(r.row_hash || "") + "</code></td></tr>"; }).join("") +
        "</tbody></table></div>" : empty("No actions yet.")) + "</div>";
  }

  const FEAT_HELP = {
    session_check: ["Revoked sessions stop at once", "Signing out a device (or a stolen session) blocks it immediately instead of when its token expires."],
    email_verified: ["Confirmed email required", "Accounts must confirm their email before using SmartShare."],
    mfa_tutors: ["Two-factor for professionals", "Professionals must sign in with two-factor to use their tools."],
    admin_scopes: ["Administrator scopes", "Each administrator only uses the tools assigned to them below in Admin scopes."],
    priv_stepup: ["Passkey for privileged actions", "Role, scope, settings and session changes by administrators need a fresh passkey check."],
    file_scan: ["Only scanned files open", "Files that haven't passed the virus scan can't be opened by others."],
    recording_consent: ["Recording consent", "Recordings can be saved only for meetings set to ask everyone's consent."]
  };
  async function settings() {
    if (!APP.isSuper()) return empty("Only a Super Admin can change security settings.");
    const s = await DB.rpc("security_settings_get", {});
    const f = s.features || {};
    const num = function (k, label, min, max, hint) { return '<div class="field"><label for="ss-' + k + '">' + esc(label) + '</label><input class="input" id="ss-' + k + '" name="' + k + '" type="number" min="' + min + '" max="' + max + '" value="' + esc(s[k]) + '" required><span class="hint">' + esc(hint) + "</span></div>"; };
    return '<form data-form="sec-settings" class="stack">' + card("Protections", '<p>Turn each protection on for <strong>pilot users</strong> first, check that they can still work, then turn it on for everyone.</p>' +
      Object.keys(FEAT_HELP).map(function (k) {
        const v = f[k] || "off";
        return '<fieldset class="switch3"><legend><strong>' + esc(FEAT_HELP[k][0]) + "</strong><small>" + esc(FEAT_HELP[k][1]) + "</small></legend>" +
          ["off", "pilot", "on"].map(function (o) { return '<label><input type="radio" name="f_' + k + '" value="' + o + '"' + (v === o ? " checked" : "") + "> " + ({ off: "Off", pilot: "Pilot users", on: "Everyone" })[o] + "</label>"; }).join("") + "</fieldset>";
      }).join("")) +
      card("Pilot users", '<ul class="plain-list" id="pilot-list">' + (s.pilot || []).map(function (p) { return '<li data-pilot="' + esc(p.id) + '">' + esc(p.name || "User") + ' <button class="link-btn" type="button" data-action="pilot-remove">Remove</button></li>'; }).join("") + "</ul>" +
        '<div class="row"><label for="pilot-email">Email of a pilot user</label><input class="input" id="pilot-email" type="email" placeholder="Email of a pilot user"><button class="btn btn-outline" type="button" data-action="pilot-add">Add</button></div>') +
      card("Sign-in limits", '<div class="form-grid">' + num("lockout_threshold", "Wrong passwords before a lock", 3, 20, "Per account, within the window.") + num("lockout_minutes", "Lock length (minutes)", 5, 1440, "Sign-in is paused this long.") +
        num("ip_threshold", "Failures from one network before blocking it", 10, 500, "Across all accounts.") + num("window_minutes", "Window (minutes)", 5, 120, "Failures are counted over this time.") +
        num("stepup_minutes", "Passkey check lasts (minutes)", 2, 60, "After this, privileged actions ask again.") + num("retention_days", "Keep security events (days)", 30, 730, "Older events are deleted automatically.") + "</div>") +
      '<div><button class="btn btn-primary" type="submit">Save security settings</button> <span class="hint">You\'ll confirm with your passkey. Every change is written to the audit trail.</span></div></form>';
  }

  async function scopes() {
    if (!APP.isSuper()) return empty("Only a Super Admin can change administrator scopes.");
    const rows = await DB.rpc("admin_scope_list", {});
    const SC = { users: "Users & approvals", families: "Family links", support: "Support", reports: "Reports", security: "Security Center" };
    return card("Administrator scopes", "<p>Each administrator uses only the tools ticked here once <strong>Administrator scopes</strong> is on in Settings. No administrator can open private lessons, messages, homework or recordings.</p>" +
      (rows.length ? rows.map(function (r) {
        return '<form data-form="scopes" class="scope-row"><input type="hidden" name="user" value="' + esc(r.user_id) + '"><strong>' + esc(r.name || "Administrator") + '</strong><span class="scope-boxes">' +
          Object.keys(SC).map(function (k) { return '<label><input type="checkbox" name="s_' + k + '"' + ((r.scopes || []).indexOf(k) >= 0 ? " checked" : "") + "> " + esc(SC[k]) + "</label>"; }).join("") +
          '</span><button class="btn btn-outline btn-sm" type="submit">Save</button></form>';
      }).join("") : empty("There are no administrators besides Super Admins.")));
  }

  const views = { overview: overview, events: events, incidents: incidents, lockouts: lockouts, audit: audit, settings: settings, scopes: scopes };
  async function center() {
    const tab = views[st.sub] ? st.sub : "overview";
    const body = await views[tab]();
    return head("Security Center", "Sign-ins, blocked requests, file alerts and incidents. Personal details and passwords are never stored here.") + tabs(tab) +
      (tab === "overview" && APP.isSuper() && posture ? body + '<div class="mt-20 posture">' + (await posture()).replace(/<div class="view-head">[\s\S]*?<\/div><\/div>/, "") + "</div>" : body);
  }
  S["super_admin.security"] = APP.staffGuard(center);
  S["admin.security"] = APP.staffGuard(center);
  // Roles & Permissions: who holds which administrator scopes (Super Admins change them; the list is read-only for others).
  S["super_admin.roles"] = APP.staffGuard(async function () {
    return head("Roles & Permissions", "Which tools each administrator can use. Changes are written to the audit trail.") + (await scopes());
  });
  // Clicking a tab shouldn't jump the page to an element with the same name.
  APP.hooks.afterRender.push(function (view, s) {
    if (s.section !== "security") return;
    window.scrollTo(0, 0);
    view.querySelectorAll(".sbar[data-w]").forEach(function (el) { el.style.width = Math.max(2, Math.round(0.8 * (Number(el.dataset.w) || 0))) + "px"; }); // up to 80px
  });

  Object.assign(APP.hooks.actions, {
    "inc-open": function (b, d) { incidentModal(d.id).catch(function (e) { APP.toast(e.message); }); },
    "inc-show": function (b, d) { st.secIncShow = d.v; APP.rerender(); },
    "inc-new": function () {
      APP.openModal('<form data-form="inc-new"><h2 id="modal-title">Open an incident</h2><div class="field"><label for="in-t">Title</label><input class="input" id="in-t" name="title" maxlength="200" required></div>' +
        '<div class="field"><label for="in-s">Severity</label><select class="input" id="in-s" name="severity"><option value="low">Low</option><option value="medium" selected>Medium</option><option value="high">High</option><option value="critical">Critical</option></select></div>' +
        '<div class="field"><label for="in-n">What happened?</label><textarea class="input" id="in-n" name="note" rows="4" maxlength="4000"></textarea></div><div class="dialog-actions"><button class="btn btn-outline" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">Open incident</button></div></form>');
    },
    "sec-unlock": async function (b, d) { if (await APP.ask("Unlock this account now?") && await APP.act(function () { return DB.rpc("security_unlock", { _email_hash: d.key }); }, "Unlocked")) APP.rerender(); },
    "sec-reload": function () { APP.rerender(); },
    "sec-csv": function () {
      const rows = st.secEvents || [];
      const cell = function (x) { let s = String(x == null ? "" : x); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
      const lines = [["Time", "Severity", "Kind", "Source", "Who", "Affected", "Network", "Route", "Details", "Incident"].map(cell).join(",")].concat(rows.map(function (e) {
        return [e.created_at, e.severity, e.kind, e.source, e.actor, e.target, e.ip_prefix, e.route, JSON.stringify(e.details || {}), e.incident_id].map(cell).join(",");
      }));
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
      a.download = "smartshare-security-events-" + new Date().toISOString().slice(0, 10) + ".csv";
      document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    },
    "pilot-add": async function () {
      const inp = document.getElementById("pilot-email"), email = inp.value.trim();
      if (!email) return;
      try {
        const rows = await DB.rpc("admin_list_users", { _search: email });
        const u = rows.find(function (x) { return String(x.email).toLowerCase() === email.toLowerCase(); });
        if (!u) throw new Error("No account uses that email.");
        if (document.querySelector('[data-pilot="' + u.id + '"]')) return;
        document.getElementById("pilot-list").insertAdjacentHTML("beforeend", '<li data-pilot="' + esc(u.id) + '">' + esc(u.full_name || email) + ' <button class="link-btn" type="button" data-action="pilot-remove">Remove</button></li>');
        inp.value = "";
      } catch (e) {
        if (e.hint === "stepup" && PK && await PK.stepUp(e.message)) return APP.hooks.actions["pilot-add"]();
        APP.toast(e.message);
      }
    },
    "pilot-remove": function (b) { b.closest("li").remove(); }
  });
  Object.assign(APP.FORMS, {
    "sec-filter": async function (f) { st.secFilter = { kind: f.kind || "", severity: f.severity || "" }; APP.rerender(); },
    "inc-update": async function (f) {
      await APP.act(function () { return DB.rpc("security_incident_update", { _id: Number(f.id), _status: f.status, _assignee: f.assignee || null, _note: f.note || null }); }, "Incident updated") && (APP.closeModal(), APP.rerender());
    },
    "inc-new": async function (f) {
      const id = await DB.rpc("security_incident_create", { _title: f.title, _severity: f.severity, _note: f.note || "" });
      APP.closeModal(); APP.toast("Incident #" + id + " opened"); st.secIncShow = "active"; location.hash = "#" + st.role + "/security/incidents";
    },
    "sec-settings": async function (f, form) {
      const features = {};
      Object.keys(FEAT_HELP).forEach(function (k) { if (f["f_" + k]) features[k] = f["f_" + k]; });
      const body = { features: features, pilot: Array.from(form.querySelectorAll("[data-pilot]")).map(function (li) { return li.dataset.pilot; }) };
      ["lockout_threshold", "lockout_minutes", "ip_threshold", "window_minutes", "stepup_minutes", "retention_days"].forEach(function (k) { body[k] = Number(f[k]); });
      if (features.priv_stepup === "on" && !(st.sec && st.sec.passkeys)) throw new Error("Add a passkey to your own account first (Account & security), or you'd lock yourself out.");
      if (await APP.act(function () { return DB.rpc("update_security_settings", { _s: body }); }, "Security settings saved")) { await APP.reloadSecurity(); APP.rerender(); }
    },
    scopes: async function (f) {
      const list = ["users", "families", "support", "reports", "security"].filter(function (k) { return f["s_" + k] === "on"; });
      await APP.act(function () { return DB.rpc("set_admin_scopes", { _user: f.user, _scopes: list }); }, "Scopes saved");
    }
  });
})();

/* AI Tutor inside the student dashboard, and the AI status and cost page for staff.
 * Students: POST /api/ai/tutor (the server checks sign-in, parental controls, the family plan, Study Circle
 * membership and the daily limit, then asks Anthropic). The conversation is kept only in this page's memory.
 * Staff: GET /api/ai/admin (connection status, configuration problems, costs) and POST /api/ai/admin/check. */
(function () {
  "use strict";
  const APP = window.SSCApp, DB = window.SSCDB, SV = window.SSCServer;
  if (!APP) return;
  const S = APP.sections, esc = SSC.esc, card = APP.card, head = APP.head, empty = APP.empty, stat = APP.stat, st = APP.state;
  const SUBJECTS = ["Math", "Science", "English & writing", "History & social studies", "Computer science", "Languages", "Other"];
  const LEVELS = { elementary: "Elementary", middle: "Middle school", high: "High school", college: "College" };
  const LANGS = [["", "Same as my question"], ["en", "English"], ["fr", "Français"], ["es", "Español"], ["ar", "العربية"], ["pt", "Português"], ["zh", "中文"], ["de", "Deutsch"],
    ["it", "Italiano"], ["ru", "Русский"], ["hi", "हिन्दी"], ["sw", "Kiswahili"], ["wo", "Wolof"], ["ff", "Pulaar"]];
  const MAX_TURNS = 4;
  let convo = [], busy = false, remaining = null, restore = null;

  function levelOf() {
    const p = st.profile || {};
    if (LEVELS[p.grade_level]) return p.grade_level;
    const d = p.birth_date ? new Date(p.birth_date + "T00:00:00") : null;
    const a = d && !isNaN(d) ? (Date.now() - d) / (365.25 * 864e5) : null;
    return a == null ? "middle" : a < 11 ? "elementary" : a < 14 ? "middle" : a < 18 ? "high" : "college";
  }
  const kid = function () { return APP.isMinor() && levelOf() === "elementary"; };
  const words = function () {
    return kid() ? { title: "Homework helper", ask: "Ask the helper", intro: "Stuck on homework? Ask a question and the helper explains it step by step." }
      : { title: "AI tutor", ask: "Ask the AI tutor", intro: "Step-by-step explanations, one hint at a time, or a check of your own answer. The tutor helps you learn the method. It doesn't do your homework for you." };
  };

  function answerHtml(a) {
    return '<ol class="step-list at-steps">' + (a.steps || []).map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ol>" +
      (a.hint ? '<p class="at-hint"><strong>Try next:</strong> ' + esc(a.hint) + "</p>" : "") +
      (a.followUp ? '<p class="at-follow"><strong>Check yourself:</strong> ' + esc(a.followUp) + "</p>" : "");
  }
  function convoHtml() {
    if (!convo.length) return "";
    return convo.map(function (t, i) {
      return '<article class="at-turn" aria-label="Question ' + (i + 1) + '"><p class="at-q"><span class="sr-only">You asked: </span>' + esc(t.q) + "</p>" + answerHtml(t.a) + "</article>";
    }).join("") + '<div class="row at-next"><button class="btn btn-outline btn-sm" type="button" data-action="at-new">New question</button>' +
      (convo.length >= MAX_TURNS ? '<span class="hint">Start a new question to keep going.</span>' : '<span class="hint">Type a follow-up below to continue this question.</span>') + "</div>";
  }
  function meter(limit) {
    if (remaining == null || !limit) return "";
    return '<progress class="meter mb-8" max="' + esc(limit) + '" value="' + esc(Math.max(0, limit - remaining)) + '" aria-label="Questions used today"></progress>' +
      '<p class="hint" id="at-left">' + esc(remaining + " of " + limit + " questions left today.") + "</p>";
  }

  async function studentView() {
    const w = words(), s = st.settings || {}, today = new Date().toISOString().slice(0, 10);
    const [use, cs, cfg, circles] = await Promise.all([
      DB.select("ai_usage", "select=count&day=eq." + today + "&user_id=eq." + st.me.id).catch(function () { return []; }),
      APP.isMinor() ? DB.select("child_settings", "select=allow_ai&student_id=eq." + st.me.id).catch(function () { return []; }) : Promise.resolve([]),
      SV.config().catch(function () { return {}; }),
      APP.circles().catch(function () { return []; })
    ]);
    const limit = s.ai_daily_limit || 0;
    const fromDb = Math.max(0, limit - (use[0] ? use[0].count : 0));
    remaining = remaining == null ? fromDb : Math.min(remaining, fromDb);  // the server's latest count wins
    const mine = circles.filter(function (c) { return (c.members || []).some(function (m) { return m.student_id === st.me.id && m.status === "active"; }); });
    let body;
    if (!s.ai_tutor_enabled) body = '<div class="notice notice-info">The AI tutor is turned off on this platform right now.</div>';
    else if (APP.isMinor() && cs[0] && cs[0].allow_ai === false) body = '<div class="notice notice-info">Your parent has turned off the AI tutor for your account. You can still use the Math step solver and ask your professional.</div>';
    else if (cfg && cfg.ai === false) body = '<div class="notice notice-info">The AI tutor isn\'t set up on this server yet. You can still use the <a href="homework.html">Math step solver</a> and ask your professional.</div>';
    else {
      const lvl = levelOf();
      body = '<p>' + esc(w.intro) + "</p>" + meter(limit) +
        '<div id="at-convo" class="at-convo" aria-live="polite">' + convoHtml() + "</div>" +
        '<form id="at-form" class="form-grid" novalidate>' +
        '<div class="field"><label for="at-subject">Subject</label><select class="input" id="at-subject" name="subject">' + SUBJECTS.map(function (x) { return "<option>" + esc(x) + "</option>"; }).join("") + "</select></div>" +
        (APP.isMinor() ? '<div class="field"><span class="label">School level</span><p class="mb-0 at-level">' + esc(LEVELS[lvl]) + ' <span class="hint">(from your profile)</span></p><input type="hidden" name="level" value="' + esc(LEVELS[lvl]) + '"></div>'
          : '<div class="field"><label for="at-level">Level</label><select class="input" id="at-level" name="level">' + Object.keys(LEVELS).map(function (k) { return '<option value="' + esc(LEVELS[k]) + '"' + (k === lvl ? " selected" : "") + ">" + esc(LEVELS[k]) + "</option>"; }).join("") + "</select></div>") +
        '<div class="field"><label for="at-lang">Answer in</label><select class="input" id="at-lang" name="lang">' + LANGS.map(function (l) { return '<option value="' + l[0] + '"' + (l[0] ? ' lang="' + l[0] + '"' : "") + ">" + esc(l[1]) + "</option>"; }).join("") + "</select></div>" +
        (mine.length ? '<div class="field"><label for="at-circle">Study Circle (optional)</label><select class="input" id="at-circle" name="circle_id"><option value="">None</option>' +
          mine.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.name + " · " + c.subject) + "</option>"; }).join("") + "</select></div>" : "") +
        '<fieldset class="field full at-modes"><legend>What kind of help?</legend>' +
          '<label><input type="radio" name="mode" value="explain" checked> Explain step by step</label>' +
          '<label><input type="radio" name="mode" value="hint"> Just one hint</label>' +
          '<label><input type="radio" name="mode" value="check"> Check my answer</label></fieldset>' +
        '<div class="field full"><label for="at-q">' + (convo.length ? "Your follow-up" : "Your question") + '</label><textarea class="input" id="at-q" name="question" rows="5" maxlength="4000" required aria-describedby="at-q-help"></textarea>' +
          '<span class="hint" id="at-q-help">5 to 4,000 characters. For "Check my answer", include your answer.</span></div>' +
        '<div id="at-err" class="full" role="alert"></div>' +
        '<div class="full"><button class="btn btn-primary" type="submit" id="at-send">' + esc(w.ask) + "</button></div></form>";
    }
    return head(w.title, "Homework help that explains each step.") + '<div class="grid at-grid">' +
      card(convo.length ? "Your question" : "Ask a question", body) +
      card("Good to know", '<ul class="plain-list"><li>Questions and answers aren\'t saved. Only the number of questions you ask each day is counted.</li>' +
        "<li>Don't type your name, address or other personal details. Email addresses, phone numbers and links are removed before your question is sent.</li>" +
        "<li>AI can make mistakes. Check each step, and ask your professional when something doesn't make sense.</li>" +
        (APP.isMinor() ? "<li>Your parent can turn the AI tutor on or off.</li>" : "") + "<li>Follow your school's rules about AI tools.</li></ul>") + "</div>";
  }

  async function send(form) {
    if (busy) return;
    const err = document.getElementById("at-err"), btn = document.getElementById("at-send"), q = form.question.value.trim();
    err.innerHTML = "";
    if (q.length < 5) { err.innerHTML = '<p class="notice notice-error">Type your question (at least 5 characters).</p>'; form.question.focus(); return; }
    const payload = { subject: form.subject.value, level: form.level.value, mode: (form.querySelector("input[name=mode]:checked") || {}).value || "explain", question: q };
    if (form.lang.value) payload.lang = form.lang.value;
    if (form.circle_id && form.circle_id.value) payload.circle_id = form.circle_id.value;
    if (convo.length) payload.history = convo.map(function (t) { return { q: t.q, a: (t.a.steps || []).join("\n") }; });
    busy = true; btn.disabled = true; btn.textContent = "Thinking…"; btn.setAttribute("aria-busy", "true");
    try {
      const a = await SV.call("/api/ai/tutor", { json: payload });
      convo.push({ q: q, a: a });
      if (convo.length > MAX_TURNS) convo = convo.slice(-MAX_TURNS);
      if (typeof a.remaining === "number") remaining = a.remaining;
      restore = { subject: payload.subject, lang: form.lang.value, circle: form.circle_id ? form.circle_id.value : "", level: form.level.value, focus: true };
      APP.rerender();
    } catch (e) {
      err.innerHTML = '<p class="notice notice-error">' + esc(e.message || "The AI tutor couldn't answer right now. Please try again.") + "</p>";
      btn.disabled = false; btn.textContent = words().ask; btn.removeAttribute("aria-busy");
    } finally { busy = false; }
  }

  S["student.ai"] = studentView;
  APP.hooks.afterRender.push(function (view, s) {
    if (s.role !== "student" || s.section !== "ai") return;
    const f = document.getElementById("at-form");
    if (!f) return;
    f.addEventListener("submit", function (e) { e.preventDefault(); send(f); });
    if (restore) {
      f.subject.value = restore.subject; f.lang.value = restore.lang;
      if (f.circle_id) f.circle_id.value = restore.circle;
      if (f.level && f.level.tagName === "SELECT") f.level.value = restore.level;
      if (restore.focus) {  // after the page has moved focus to its heading
        setTimeout(function () { const last = view.querySelector(".at-turn:last-of-type .at-q"); if (last) { last.setAttribute("tabindex", "-1"); last.focus(); } }, 0);
      }
      restore = null;
    }
  });
  Object.assign(APP.hooks.actions, {
    "at-new": function () { convo = []; restore = null; APP.rerender(); }
  });

  // ---------------- staff: AI Tutor status and costs ----------------
  const STATUS = { ready: ["Connected", "ok"], checking: ["Checking…", ""], not_configured: ["Not set up", "warn"], sdk_missing: ["SDK not installed", "bad"], key_rejected: ["Key rejected", "bad"],
    no_credit: ["Out of credit", "bad"], model_not_found: ["Model not found", "bad"], unreachable: ["Can't reach Anthropic", "warn"], rate_limited: ["Rate-limited", "warn"],
    provider_error: ["Provider error", "warn"], budget: ["Daily budget reached", "warn"] };
  const FEATURES = { tutor: "Homework tutor", teach: "Ask AI about this page", quiz: "Quiz generator", quiz_import: "Quiz import", studio: "Lesson assistant", studio_translate: "Lesson translation", translate: "Live translation" };
  const usd = function (n) { return n == null ? "—" : n > 0 && n < 1 ? "$" + Number(n).toFixed(4) : "$" + Number(n).toFixed(2); };
  const num = function (n) { return Number(n || 0).toLocaleString(); };
  async function staffView() {
    let o;
    try { o = await SV.call("/api/ai/admin", { method: "GET" }); }
    catch (e) { return head("AI Tutor", "Connection and costs.") + '<div class="notice notice-error">' + esc(e.message) + "</div>"; }
    const s = o.server || {}, u = o.usage || {}, t = u.totals || {}, label = STATUS[s.status] || [s.status, ""];
    const rows = function (list, cost) {
      return list.length ? '<div class="table-wrap"><table class="data-table"><thead><tr><th scope="col">Feature</th><th scope="col">Requests</th><th scope="col">Errors</th><th scope="col">Input tokens</th><th scope="col">Output tokens</th><th scope="col">Estimated cost</th></tr></thead><tbody>' +
        list.map(function (r) { return "<tr><td>" + esc(FEATURES[r.feature] || r.feature) + "</td><td>" + num(r.requests) + "</td><td>" + num(r.errors) + "</td><td>" + num(r.input_tokens) + "</td><td>" + num(r.output_tokens) + "</td><td>" + esc(cost(r)) + "</td></tr>"; }).join("") +
        "</tbody></table></div>" : empty("No AI requests yet.");
    };
    return head("AI Tutor", "Connection to Anthropic, configuration problems and costs. The API key is kept on the server and never shown.") +
      '<div class="grid grid-3 mb-20">' + stat(usd(s.spent_today_usd), "Spent today (estimated)") + stat(u.questions_today == null ? "—" : num(u.questions_today), "Student questions today") + stat(usd(t.cost_usd), "Last " + (u.days || 30) + " days") + "</div>" +
      '<div class="stack">' +
      card("Connection", '<p class="ai-status"><span class="pill ' + label[1] + '">' + esc(label[0]) + "</span></p>" +
        (s.message ? '<p class="notice notice-' + (label[1] === "bad" ? "error" : "warn") + '" role="status">' + esc(s.message) + "</p>" : "") +
        '<dl class="bill-summary"><dt>Model</dt><dd>' + esc(s.model || "—") + "</dd><dt>Anthropic SDK</dt><dd>" + esc(s.sdk ? "@anthropic-ai/sdk " + (s.sdk_version || "") : "not installed") + "</dd>" +
        "<dt>Last successful check</dt><dd>" + esc(s.checked_at ? APP.fmt(s.checked_at) : "—") + "</dd>" +
        (s.last_error ? "<dt>Last problem</dt><dd>" + esc((STATUS[s.last_error] || [s.last_error])[0]) + " · " + esc(APP.fmt(s.last_error_at)) + "</dd>" : "") +
        "<dt>Daily budget</dt><dd>" + esc(s.budget_usd ? usd(s.budget_usd) + " (AI_DAILY_BUDGET_USD)" : "No cap set") + "</dd>" +
        "<dt>Price used for estimates</dt><dd>" + esc(s.pricing ? "$" + s.pricing.input_per_mtok + " in / $" + s.pricing.output_per_mtok + " out per million tokens" : "Unknown model: tokens only") + "</dd></dl>" +
        '<button class="btn btn-outline" type="button" data-action="ai-check"' + (s.configured && s.sdk ? "" : " disabled") + ">Test the connection</button>" +
        (s.configured ? "" : '<p class="hint mt-8">Add <code>ANTHROPIC_API_KEY</code> (and optionally <code>AI_MODEL</code>) in Render → Environment for this server, then redeploy.</p>')) +
      card("Today on this server", rows(s.today || [], function (r) { return usd(r.cost_usd); })) +
      card("Last " + (u.days || 30) + " days (all servers)", rows(u.by_feature || [], function (r) { return usd(r.cost_usd); }) +
        '<p class="hint mb-0">Costs are estimates from token counts. Your Claude Console invoice is the final amount. No questions, answers or student names are stored here.</p>') + "</div>";
  }
  S["super_admin.ai"] = APP.staffGuard(staffView);
  S["admin.ai"] = APP.staffGuard(staffView);
  Object.assign(APP.hooks.actions, {
    "ai-check": async function (b) {
      b.disabled = true;
      try {
        const o = await SV.call("/api/ai/admin/check", { json: {} });
        const l = STATUS[o.server.status] || [o.server.status];
        APP.toast(o.server.status === "ready" ? "Connected: Anthropic accepted the key and the model is available." : l[0] + ". " + (o.server.message || ""));
        APP.rerender();
      } catch (e) { b.disabled = false; APP.toast(e.message); }
    }
  });
})();

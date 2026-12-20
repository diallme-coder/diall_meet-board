/* AI Homework Help page.
 *
 * The step solver runs in the browser. The AI tutor calls the server:
 *   POST /api/ai/tutor { subject, level, mode, question } with the user's sign-in token.
 *   Response: { steps: [ "..." ], hint, followUp, remaining }
 * The AI provider key stays on the server; daily limits and parental controls are
 * checked in Supabase (ai_tutor_begin). Never put API keys in this file.
 */
(function () {
  "use strict";
  const HOMEWORK_API = "api/ai/tutor";

  const $ = function (id) { return document.getElementById(id); };

  // ---------- Step solver (works now) ----------
  function renderSolution(res, target) {
    target.textContent = "";
    if (!res.ok) {
      const e = document.createElement("div");
      e.className = "error-box";
      e.textContent = res.error;
      target.appendChild(e);
      return;
    }
    const box = document.createElement("div");
    box.className = "solution";
    const ol = document.createElement("ol");
    ol.className = "step-list";
    res.steps.forEach(function (s) {
      const li = document.createElement("li");
      const wrap = document.createElement("div");
      const why = document.createElement("span"); why.className = "why"; why.textContent = s.why;
      const math = document.createElement("span"); math.className = "math"; math.textContent = s.math;
      wrap.append(why, math);
      li.appendChild(wrap);
      ol.appendChild(li);
    });
    const fin = document.createElement("div");
    fin.className = "final";
    fin.textContent = "Answer: " + res.answer;
    box.append(ol, fin);
    target.appendChild(box);
  }

  $("solver-form").addEventListener("submit", function (e) {
    e.preventDefault();
    const q = $("solver-input").value;
    const res = SSCSolver.solve(q);
    renderSolution(res, $("solver-out"));
    if (res.ok) saveHistory("Solver: " + q.trim());
  });
  document.querySelectorAll("[data-example]").forEach(function (b) {
    b.addEventListener("click", function () {
      $("solver-input").value = b.dataset.example;
      $("solver-form").requestSubmit();
    });
  });

  // ---------- AI tutor (needs backend) ----------
  const qBox = $("ai-question");
  if (window.SSCAuth && SSCAuth.session && $("ai-badge")) $("ai-badge").textContent = "Daily limit applies";
  // Start at the student's school level.
  if (window.SSCAuth && SSCAuth.session && window.SSCDB && SSCAuth.user) {
    SSCDB.select("profiles", "select=grade_level&id=eq." + encodeURIComponent(SSCAuth.user.id)).then(function (rows) {
      const lvl = { elementary: "Elementary", middle: "Middle school", high: "High school", college: "College" }[(rows[0] || {}).grade_level];
      if (lvl) $("ai-level").value = lvl;
    }).catch(function () {});
  }
  qBox.addEventListener("input", function () { $("ai-count").textContent = qBox.value.length + " / 4000"; });

  $("ai-form").addEventListener("submit", async function (e) {
    e.preventDefault();
    const question = qBox.value.trim();
    const out = $("ai-out");
    $("ai-error").textContent = "";
    if (question.length < 5) { $("ai-error").textContent = "Please type your question first."; qBox.focus(); return; }
    const payload = {
      subject: $("ai-subject").value,
      level: $("ai-level").value,
      mode: document.querySelector('input[name="mode"]:checked').value,
      question: question
    };
    saveHistory(payload.subject + ": " + question.slice(0, 80));

    const A = window.SSCAuth;
    if (!A || !A.session) { renderSignIn(out); return; }
    out.textContent = "Thinking…";
    try {
      try { await A.getUser(); } catch (e2) {}
      if (!A.session) { renderSignIn(out); return; }
      const res = await fetch(HOMEWORK_API, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + A.session.access_token },
        credentials: "same-origin",
        body: JSON.stringify(payload)
      });
      let data = {}; try { data = await res.json(); } catch (e3) {}
      if (res.status === 503 && data.reason === "not_configured") { renderNotConnected(out, payload); return; }
      if (data.reason === "signin") { renderSignIn(out); return; }
      if (!res.ok) throw new Error(data.error || "The AI tutor is unavailable right now. Please try again later.");
      const steps = Array.isArray(data.steps) ? data.steps.map(String) : [];
      renderSolution({ ok: true, steps: steps.map(function (s) { return { why: "", math: s }; }),
        answer: data.hint || data.followUp || "Try the next step yourself, then check it here." }, out);
      if (typeof data.remaining === "number") {
        const left = document.createElement("p");
        left.className = "hint mt-8";
        left.textContent = data.remaining + " AI question" + (data.remaining === 1 ? "" : "s") + " left today. AI can make mistakes, so check each step.";
        out.appendChild(left);
      }
    } catch (err) {
      out.textContent = "";
      const box = document.createElement("div");
      box.className = "error-box";
      box.setAttribute("role", "alert");
      box.textContent = err.message || "The AI tutor is unavailable right now. Please try again later.";
      out.appendChild(box);
    }
  });

  function renderSignIn(out) {
    out.textContent = "";
    const box = document.createElement("div");
    box.className = "notice notice-info";
    const p = document.createElement("p");
    p.className = "mb-0";
    p.append("Sign in to ask the AI tutor. ");
    const a = document.createElement("a");
    a.href = "auth.html?next=" + encodeURIComponent("homework.html");
    a.textContent = "Sign in";
    p.appendChild(a);
    box.appendChild(p);
    out.appendChild(box);
  }

  function renderNotConnected(out, p) {
    out.textContent = "";
    const box = document.createElement("div");
    box.className = "notice notice-backend";
    const title = document.createElement("p");
    title.innerHTML = "<strong>The AI tutor isn't set up yet.</strong>";
    const body = document.createElement("p");
    body.textContent = "Your " + p.subject.toLowerCase() + " question was saved to your recent questions. When the platform owner adds an AI provider key, answers will appear here as numbered steps" +
      (p.mode === "hint" ? ", starting with a single hint." : p.mode === "check" ? ", with feedback on your answer." : ".");
    const tip = document.createElement("p");
    tip.className = "mb-0";
    tip.textContent = "For equations and fractions, the Math step solver above already works.";
    box.append(title, body, tip);
    out.appendChild(box);
  }

  // ---------- History (this tab only) ----------
  function saveHistory(text) {
    const h = SSC.store("homework") || [];
    h.unshift({ text: text.slice(0, 120), at: Date.now() });
    SSC.store("homework", h.slice(0, 10));
    renderHistory();
  }
  function renderHistory() {
    const h = SSC.store("homework") || [];
    const ul = $("history");
    ul.textContent = "";
    if (!h.length) {
      const li = document.createElement("li"); li.className = "muted"; li.textContent = "No questions yet.";
      ul.appendChild(li); return;
    }
    h.forEach(function (item) {
      const li = document.createElement("li");
      const t = document.createElement("span"); t.textContent = item.text;
      const w = document.createElement("span"); w.className = "sub";
      w.textContent = new Date(item.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      li.append(t, w);
      ul.appendChild(li);
    });
  }
  $("clear-history").addEventListener("click", function () { SSC.store("homework", []); renderHistory(); SSC.toast("History cleared"); });
  renderHistory();
})();

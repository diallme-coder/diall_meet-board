/* AI Homework Help page.
 *
 * The step solver works now. The AI tutor needs a backend endpoint:
 *   Set HOMEWORK_API to a same-origin path (for example "/api/homework-help").
 *   Request:  POST { subject, level, mode, question }
 *   Response: { steps: [ "..." ], hint?: "...", followUp?: "..." }
 * The AI provider key must stay on the server. Never put API keys in this file.
 */
(function () {
  "use strict";
  const HOMEWORK_API = "";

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

  // Admin permission (preview mode): "Use AI Homework Help".
  function applyPolicy() {
    const r = SSCPolicy.can("ai.help");
    ["solver-form", "ai-form"].forEach(function (id) {
      const form = $(id);
      form.querySelectorAll("input, textarea, select, button").forEach(function (el) { el.disabled = !r.ok; });
      let note = form.querySelector(".locked-note");
      if (!r.ok && !note) { note = document.createElement("p"); note.className = "locked-note"; form.prepend(note); }
      if (note) { note.textContent = r.reason; note.hidden = r.ok; }
    });
  }
  window.addEventListener("ssc:policy", applyPolicy);

  $("solver-form").addEventListener("submit", function (e) {
    e.preventDefault();
    if (!SSCPolicy.can("ai.help").ok) return;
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
  qBox.addEventListener("input", function () { $("ai-count").textContent = qBox.value.length + " / 4000"; });

  $("ai-form").addEventListener("submit", async function (e) {
    e.preventDefault();
    if (!SSCPolicy.can("ai.help").ok) return;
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

    if (!HOMEWORK_API) { renderNotConnected(out, payload); return; }

    out.textContent = "Thinking…";
    try {
      const res = await fetch(HOMEWORK_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload)
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      const steps = Array.isArray(data.steps) ? data.steps.map(String) : [];
      renderSolution({ ok: true, steps: steps.map(function (s) { return { why: "", math: s }; }), answer: data.hint || data.followUp || "Try the next step yourself, then check it here." }, out);
    } catch (err) {
      out.textContent = "";
      const box = document.createElement("div");
      box.className = "error-box";
      box.textContent = "The AI tutor is unavailable right now. Please try again later.";
      out.appendChild(box);
    }
  });

  function renderNotConnected(out, p) {
    out.textContent = "";
    const box = document.createElement("div");
    box.className = "notice notice-backend";
    const title = document.createElement("p");
    title.innerHTML = '<span class="badge badge-backend">Needs backend</span> <strong>The AI tutor isn\'t connected yet.</strong>';
    const body = document.createElement("p");
    body.textContent = "Your " + p.subject.toLowerCase() + " question was saved to your recent questions. Once a server-side AI endpoint is configured, answers will appear here as numbered steps" +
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
  applyPolicy();
  $("clear-history").addEventListener("click", function () { SSC.store("homework", []); renderHistory(); SSC.toast("History cleared"); });
  renderHistory();
})();

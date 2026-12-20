/* Homepage: Join Meeting dialog. */
(function () {
  "use strict";
  const dialog = document.getElementById("join-dialog");
  const form = document.getElementById("join-form");
  const input = document.getElementById("join-code");
  const error = document.getElementById("join-error");

  document.getElementById("join-open").addEventListener("click", function () {
    error.textContent = "";
    input.value = "";
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    input.focus();
  });
  document.getElementById("join-cancel").addEventListener("click", function () { dialog.close(); });

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    let raw = input.value.trim();
    // Accept a pasted link: take the ?room= value.
    try {
      if (/^https?:\/\//i.test(raw)) raw = new URL(raw).searchParams.get("room") || "";
    } catch (err) { raw = ""; }
    const code = SSC.cleanRoomCode(raw);
    if (!code) {
      error.textContent = "Enter a code in the format abc-defg-hij.";
      input.setAttribute("aria-invalid", "true");
      input.focus();
      return;
    }
    location.href = "meeting.html?room=" + encodeURIComponent(code);
  });
})();

/* Homepage plans: show the prices the platform owner set (falls back to the defaults in the page). */
(function () {
  "use strict";
  const cfg = window.SSC_CONFIG, grid = document.getElementById("price-grid");
  if (!cfg || !grid || !window.fetch) return;
  fetch(cfg.supabaseUrl + "/rest/v1/platform_settings?select=plans,currency", { headers: { apikey: cfg.supabaseKey } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (rows) {
      const s = rows && rows[0];
      if (!s || !Array.isArray(s.plans) || !s.plans.length) return;
      const money = function (c) {
        try { return new Intl.NumberFormat([], { style: "currency", currency: s.currency || "USD", maximumFractionDigits: c % 100 ? 2 : 0 }).format(c / 100); }
        catch (e) { return (c / 100).toFixed(2); }
      };
      grid.textContent = "";
      s.plans.forEach(function (p) {
        const a = document.createElement("article");
        a.className = "price-card" + (p.audience === "family" ? " featured" : "");
        const h = document.createElement("h3"); h.textContent = p.name; a.appendChild(h);
        const pr = document.createElement("p"); pr.className = "price"; pr.textContent = p.price_cents ? money(p.price_cents) : money(0);
        if (p.price_cents) { const sp = document.createElement("span"); sp.textContent = "/" + (p.interval === "year" ? "year" : "month"); pr.appendChild(sp); }
        a.appendChild(pr);
        if (p.included_children) {
          const n = document.createElement("p"); n.className = "price-note";
          n.textContent = "Includes " + p.included_children + " child" + (p.included_children > 1 ? "ren" : "") + (p.extra_child_cents ? ", then " + money(p.extra_child_cents) + " for each extra child" : "") + (p.max_children ? " (up to " + p.max_children + ")" : "") + ".";
          a.appendChild(n);
        }
        const ul = document.createElement("ul");
        (p.features || []).slice(0, 5).forEach(function (f) { const li = document.createElement("li"); li.textContent = f; ul.appendChild(li); });
        a.appendChild(ul);
        grid.appendChild(a);
      });
    }).catch(function () {});
})();

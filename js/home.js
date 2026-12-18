/* Homepage: Join Meeting dialog. */
(function () {
  "use strict";
  const dialog = document.getElementById("join-dialog");
  const form = document.getElementById("join-form");
  const input = document.getElementById("join-code");
  const error = document.getElementById("join-error");

  // Respect admin permissions (preview mode).
  function lockCta(el, cap) {
    const r = SSCPolicy.can(cap);
    el.setAttribute("aria-disabled", String(!r.ok));
    el.title = r.reason;
    return r;
  }
  const startCta = document.querySelector('a.cta.primary');
  function applyPolicy() { lockCta(startCta, "meetings.start"); lockCta(document.getElementById("join-open"), "meetings.join"); }
  startCta.addEventListener("click", function (e) {
    const r = SSCPolicy.can("meetings.start");
    if (!r.ok) { e.preventDefault(); SSC.toast(r.reason); }
  });
  window.addEventListener("ssc:policy", applyPolicy);
  applyPolicy();

  document.getElementById("join-open").addEventListener("click", function () {
    const r = SSCPolicy.can("meetings.join");
    if (!r.ok) { SSC.toast(r.reason); return; }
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

/* Login, registration, Google sign-in, email verification, password recovery, two-factor. */
(function () {
  "use strict";
  const A = window.SSCAuth;
  const $ = function (id) { return document.getElementById(id); };
  const VIEWS = ["signin", "signup", "sent", "forgot", "reset", "mfa"];
  let lastEmail = "";

  // Only allow redirects to our own pages.
  function nextPage() {
    const n = new URLSearchParams(location.search).get("next") || "";
    return /^(app|meeting|homework|tutors|index)\.html(\?[a-z0-9=&\-]*)?$/i.test(n) ? n : "app.html";
  }

  function show(view, focus) {
    VIEWS.forEach(function (v) { $("view-" + v).hidden = v !== view; });
    const tabbed = view === "signin" || view === "signup";
    $("auth-tabs").hidden = !tabbed;
    if (tabbed) {
      ["signin", "signup"].forEach(function (t) {
        $("tab-" + t).setAttribute("aria-selected", String(t === view));
        $("tab-" + t).tabIndex = t === view ? 0 : -1;
      });
    }
    if (focus !== false) {
      const first = $("view-" + view).querySelector("input:not([type=radio]):not([type=checkbox]), h1");
      if (first) { if (first.tagName === "H1") first.tabIndex = -1; first.focus(); }
    }
  }
  function alertMsg(text, ok) {
    const el = $("auth-alert");
    el.hidden = !text;
    el.textContent = text || "";
    el.classList.toggle("ok", !!ok);
  }
  async function busy(form, fn) {
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true; btn.setAttribute("aria-busy", "true");
    alertMsg("");
    try { await fn(); }
    catch (err) { alertMsg(err.message || "Something went wrong. Please try again."); }
    finally { btn.disabled = false; btn.removeAttribute("aria-busy"); }
  }
  function strength(pw) {
    let s = 0;
    if (pw.length >= 10) s++;
    if (/[a-z]/i.test(pw) && /\d/.test(pw)) s++;
    if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) s++;
    if (/[^A-Za-z0-9]/.test(pw) || pw.length >= 16) s++;
    return s;
  }
  function validPassword(pw) { return pw.length >= 10 && /[a-z]/i.test(pw) && /\d/.test(pw); }
  function validEmail(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e); }

  async function afterSignIn() {
    if (A.needsMfa()) { show("mfa"); return; }
    location.replace(nextPage());
  }

  // ---------- Tabs & links ----------
  ["signin", "signup"].forEach(function (t) { $("tab-" + t).addEventListener("click", function () { alertMsg(""); show(t); }); });
  $("auth-tabs").addEventListener("keydown", function (e) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const next = $("tab-signin").getAttribute("aria-selected") === "true" ? "signup" : "signin";
    show(next, false); $("tab-" + next).focus();
  });
  document.querySelectorAll("[data-view]").forEach(function (b) { b.addEventListener("click", function () { alertMsg(""); show(b.dataset.view); }); });
  document.querySelectorAll("[data-toggle]").forEach(function (b) {
    b.addEventListener("click", function () {
      const input = $(b.dataset.toggle);
      const showing = input.type === "text";
      input.type = showing ? "password" : "text";
      b.textContent = showing ? "Show" : "Hide";
      b.setAttribute("aria-pressed", String(!showing));
      b.setAttribute("aria-label", showing ? "Show password" : "Hide password");
    });
  });
  document.querySelectorAll("[data-google]").forEach(function (b) {
    b.addEventListener("click", function () { location.href = A.googleUrl("auth.html" + location.search); });
  });
  document.querySelectorAll('input[name="account_type"]').forEach(function (r) {
    r.addEventListener("change", function () {
      if (!r.checked) return;
      $("tutor-fields").hidden = r.value !== "tutor";
      $("student-fields").hidden = r.value !== "student";
      $("student-level").hidden = r.value !== "student";
    });
  });
  $("su-password").addEventListener("input", function (e) {
    const s = strength(e.target.value);
    const bar = $("pw-meter-bar");
    bar.className = e.target.value ? "s" + Math.max(1, s) + " w" + Math.max(1, s) : "";
    $("pw-meter-text").textContent = !e.target.value ? "At least 10 characters, with letters and numbers."
      : ["Too weak", "Too weak", "Okay", "Good", "Strong"][s] + (validPassword(e.target.value) ? "" : " · needs 10+ characters with letters and numbers");
  });

  // ---------- Sign in ----------
  $("signin-form").addEventListener("submit", function (e) {
    e.preventDefault();
    const form = e.target;
    busy(form, async function () {
      const email = $("si-email").value.trim(), pw = $("si-password").value;
      lastEmail = email;
      if (!validEmail(email) || !pw) throw new Error("Enter your email and password.");
      await A.signIn(email, pw);
      $("si-password").value = "";
      await afterSignIn();
    });
  });

  // Suggest a school level from the date of birth (the student can change it).
  $("su-birth").addEventListener("change", function () {
    if ($("su-level").value) return;
    const d = new Date(this.value + "T00:00:00"); if (isNaN(d)) return;
    const age = (Date.now() - d) / (365.25 * 864e5);
    $("su-level").value = age < 11 ? "elementary" : age < 14 ? "middle" : age < 18 ? "high" : "college";
  });

  // ---------- Sign up ----------
  $("signup-form").addEventListener("submit", function (e) {
    e.preventDefault();
    const form = e.target;
    busy(form, async function () {
      const type = form.querySelector('input[name="account_type"]:checked').value;
      const name = $("su-name").value.trim(), email = $("su-email").value.trim(), pw = $("su-password").value;
      if (!name) throw new Error("Please enter your full name.");
      if (!validEmail(email)) throw new Error("Please enter a valid email address.");
      if (!validPassword(pw)) throw new Error("Choose a password with at least 10 characters, including letters and numbers.");
      if (!$("su-terms").checked) throw new Error("Please accept the terms to continue.");
      const data = { full_name: name.slice(0, 80), account_type: type };
      if (type === "student") {
        const bd = $("su-birth").value;
        const d = bd ? new Date(bd + "T00:00:00") : null;
        if (!d || isNaN(d) || d > new Date(Date.now() - 4 * 365.25 * 864e5) || d.getFullYear() < 1900) throw new Error("Please enter your date of birth.");
        data.birth_date = bd;
        const lvl = $("su-level").value;
        if (!lvl) throw new Error("Please choose your school level.");
        data.grade_level = lvl;
      }
      if (type === "tutor") {
        data.subjects = $("su-subjects").value.split(",").map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 15);
        data.qualifications = $("su-qual").value.trim().slice(0, 2000);
        if (!data.subjects.length) throw new Error("List at least one subject you teach.");
      }
      lastEmail = email;
      const res = await A.signUp(email, pw, data, "auth.html");
      $("su-password").value = "";
      if (res.session) { await A.getUser(); await afterSignIn(); return; }
      $("sent-text").textContent = "We sent a confirmation link to " + email + ". Open it to verify your email, then you'll be signed in.";
      show("sent");
    });
  });
  $("resend").addEventListener("click", async function () {
    if (!lastEmail) { show("signin"); return; }
    try { await A.resendConfirmation(lastEmail, "auth.html"); alertMsg("Sent again. Check your inbox and spam folder.", true); }
    catch (err) { alertMsg(err.message); }
  });

  // ---------- Forgot / reset ----------
  $("forgot-form").addEventListener("submit", function (e) {
    e.preventDefault();
    busy(e.target, async function () {
      const email = $("fp-email").value.trim();
      if (!validEmail(email)) throw new Error("Please enter a valid email address.");
      await A.resetPassword(email, "auth.html");
      // Same message whether or not the account exists, so emails can't be discovered.
      alertMsg("If an account exists for " + email + ", a reset link is on its way.", true);
    });
  });
  $("reset-form").addEventListener("submit", function (e) {
    e.preventDefault();
    busy(e.target, async function () {
      const pw = $("np-password").value;
      if (!validPassword(pw)) throw new Error("Choose a password with at least 10 characters, including letters and numbers.");
      if (pw !== $("np-confirm").value) throw new Error("The passwords don't match.");
      await A.updateUser({ password: pw });
      $("np-password").value = $("np-confirm").value = "";
      alertMsg("Password updated. Signing you in…", true);
      setTimeout(afterSignIn, 800);
    });
  });

  // ---------- Two-factor ----------
  $("mfa-form").addEventListener("submit", function (e) {
    e.preventDefault();
    busy(e.target, async function () {
      const code = $("mfa-code").value.replace(/\D/g, "");
      if (code.length !== 6) throw new Error("Enter the 6-digit code.");
      const f = A.verifiedFactor();
      if (!f) { location.replace(nextPage()); return; }
      await A.verifyTotp(f.id, code);
      location.replace(nextPage());
    });
  });
  $("mfa-code").addEventListener("input", function (e) {
    e.target.value = e.target.value.replace(/\D/g, "").slice(0, 6);
    if (e.target.value.length === 6) $("mfa-form").requestSubmit();
  });
  $("mfa-cancel").addEventListener("click", async function () { await A.signOut(); alertMsg(""); show("signin"); });

  // ---------- Start ----------
  (async function init() {
    if (new URLSearchParams(location.search).get("mode") === "signup") show("signup", false);
    let back = null;
    try { back = await A.fromUrl(); } catch (err) { alertMsg(err.message); }
    if (back && back.error) { alertMsg(back.error); return; }
    if (back && back.type === "recovery") { show("reset"); return; }
    if (back) {
      if (back.type === "signup" || back.type === "email_change") alertMsg("Email confirmed. Welcome!", true);
      await afterSignIn();
      return;
    }
    if (A.session) {
      try { await A.getUser(); await afterSignIn(); } catch (e) { await A.signOut(); }
    }
  })();
})();

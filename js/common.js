/* SmartShare Classroom — shared helpers (no external dependencies, no tracking). */
(function () {
  "use strict";

  const ICONS = {
    logo: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/><path d="m9 10 2 2 4-4"/></svg>',
    menu: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>'
  };

  const NAV = [
    { href: "index.html", label: "Home" },
    { href: "meeting.html", label: "Meetings" },
    { href: "tutors.html", label: "Find a Tutor" },
    { href: "homework.html", label: "AI Homework Help" },
    { href: "app.html", label: "Dashboard", signedIn: true },
    { href: "auth.html", label: "Sign in", signedIn: false }
  ];

  function currentPage() {
    const p = location.pathname.split("/").pop();
    return p === "" ? "index.html" : p;
  }

  function signedIn() { try { return !!localStorage.getItem("ssc:auth"); } catch (e) { return false; } }
  function renderHeader() {
    const el = document.getElementById("site-header");
    if (!el) return;
    const here = currentPage();
    el.className = "site-header";
    el.innerHTML =
      '<div class="container">' +
        '<a class="brand" href="index.html"><span class="brand-mark">' + ICONS.logo + '</span>SmartShare Classroom</a>' +
        '<button class="nav-toggle" type="button" aria-expanded="false" aria-controls="primary-nav">' + ICONS.menu + '<span class="sr-only">Menu</span></button>' +
        '<nav class="nav" id="primary-nav" aria-label="Primary"><ul>' +
          NAV.filter(function (n) { return n.signedIn === undefined || n.signedIn === signedIn(); }).map(function (n) {
            return '<li><a href="' + n.href + '"' + (n.href === here ? ' aria-current="page"' : "") + ">" + n.label + "</a></li>";
          }).join("") +
        "</ul></nav>" +
      "</div>";
    const toggle = el.querySelector(".nav-toggle");
    const nav = el.querySelector(".nav");
    toggle.addEventListener("click", function () {
      const open = nav.classList.toggle("open");
      toggle.setAttribute("aria-expanded", String(open));
    });
  }

  function renderFooter() {
    const el = document.getElementById("site-footer");
    if (!el) return;
    el.className = "site-footer";
    el.innerHTML =
      '<div class="container footer-grid">' +
        "<div><strong class=\"footer-title\">SmartShare Classroom</strong><br>Learn, teach and present in one place.</div>" +
        "<div>Privacy first: no trackers, no third-party scripts. Camera, microphone and files stay in your browser in this version.</div>" +
        '<div><span class="badge badge-live">Works now</span> <span class="badge badge-backend">Needs backend</span> <span class="badge badge-demo">Sample data</span></div>' +
      "</div>";
  }

  /** Escape text for safe insertion into HTML strings. */
  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  let toastRegion;
  function toast(message, ms) {
    if (!toastRegion) {
      toastRegion = document.createElement("div");
      toastRegion.className = "toast-region";
      toastRegion.setAttribute("role", "status");
      toastRegion.setAttribute("aria-live", "polite");
      document.body.appendChild(toastRegion);
    }
    const t = document.createElement("div");
    t.className = "toast";
    t.textContent = message;
    toastRegion.appendChild(t);
    setTimeout(function () { t.remove(); }, ms || 3500);
  }

  /** Cryptographically random, human-friendly room code like "kqz-mfta-wpe". */
  function roomCode() {
    const letters = "abcdefghijkmnpqrstuvwxyz";
    const bytes = new Uint8Array(10);
    crypto.getRandomValues(bytes);
    const s = Array.from(bytes, function (b) { return letters[b % letters.length]; }).join("");
    return s.slice(0, 3) + "-" + s.slice(3, 7) + "-" + s.slice(7, 10);
  }

  /** Accept only well-formed room codes, so a URL can't inject arbitrary channel names. */
  function cleanRoomCode(value) {
    const v = String(value || "").trim().toLowerCase();
    return /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(v) ? v : "";
  }

  function store(key, value) {
    try {
      if (value === undefined) return JSON.parse(sessionStorage.getItem("ssc:" + key));
      sessionStorage.setItem("ssc:" + key, JSON.stringify(value));
    } catch (e) { return null; }
    return value;
  }

  document.addEventListener("DOMContentLoaded", function () {
    renderHeader();
    renderFooter();
  });

  window.SSC = { esc: esc, toast: toast, roomCode: roomCode, cleanRoomCode: cleanRoomCode, store: store };
})();

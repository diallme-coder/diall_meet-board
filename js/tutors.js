/* Find a Tutor: approved tutors from the database (public directory, no emails). */
(function () {
  "use strict";
  const esc = SSC.esc;
  const list = document.getElementById("tutor-list");
  const count = document.getElementById("result-count");
  const q = document.getElementById("q");
  let tutors = [];

  function initials(n) { const p = String(n || "?").trim().split(/\s+/); return ((p[0] || "?")[0] + (p[1] ? p[1][0] : "")).toUpperCase(); }

  function render() {
    const term = q.value.trim().toLowerCase();
    const shown = tutors.filter(function (t) {
      return !term || ((t.full_name || "") + " " + (t.subjects || []).join(" ") + " " + (t.bio || "")).toLowerCase().includes(term);
    });
    count.textContent = shown.length + (shown.length === 1 ? " tutor" : " tutors") + " found";
    list.innerHTML = shown.map(function (t) {
      return '<article class="card tutor-card"><div class="tutor-top"><span class="avatar" aria-hidden="true">' + esc(initials(t.full_name)) + "</span>" +
        '<h3 class="mb-0">' + esc(t.full_name || "Tutor") + '</h3></div><p class="mb-0">' + esc(t.bio || "This tutor hasn't written a bio yet.") + "</p>" +
        '<div class="tags" aria-label="Subjects">' + (t.subjects || []).map(function (s) { return '<span class="tag">' + esc(s) + "</span>"; }).join("") + "</div>" +
        '<div class="actions"><a class="btn btn-primary btn-sm" href="app.html#student/find">Request tutoring</a></div></article>';
    }).join("") || '<div class="card"><h3>' + (tutors.length ? "No tutors match" : "No approved tutors yet") + "</h3><p>" +
      (tutors.length ? "Try a different subject." : 'Tutors appear here after an administrator approves them. <a href="auth.html?mode=signup">Apply to teach</a>.') + "</p></div>";
  }

  q.addEventListener("input", render);
  document.getElementById("filters").addEventListener("submit", function (e) { e.preventDefault(); });
  SSCDB.rpc("list_tutors", {}, true).then(function (rows) { tutors = rows || []; render(); })
    .catch(function () { count.textContent = "Couldn't load tutors right now. Please try again later."; });
})();

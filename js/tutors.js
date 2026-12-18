/* Find a Tutor: client-side search over sample data. */
(function () {
  "use strict";
  const esc = SSC.esc;
  const tutors = window.SSC_DATA.tutors;
  const list = document.getElementById("tutor-list");
  const count = document.getElementById("result-count");
  const f = {
    q: document.getElementById("q"),
    level: document.getElementById("level"),
    price: document.getElementById("price"),
    avail: document.getElementById("avail")
  };
  const AVAIL_ORDER = { "Today": 0, "Tomorrow": 1, "This week": 2 };

  function initials(n) { const p = n.split(" "); return (p[0][0] + (p[1] ? p[1][0] : "")).toUpperCase(); }

  function render() {
    const q = f.q.value.trim().toLowerCase();
    const level = f.level.value;
    const max = Number(f.price.value) || Infinity;
    const avail = f.avail.value;
    const canBook = SSCPolicy.can("tutors.book");
    const shown = tutors.filter(function (t) {
      if (q && !(t.name + " " + t.subjects.join(" ")).toLowerCase().includes(q)) return false;
      if (level && t.levels.indexOf(level) < 0) return false;
      if (t.rate > max) return false;
      if (avail && AVAIL_ORDER[t.available] > AVAIL_ORDER[avail]) return false;
      return true;
    });
    count.textContent = shown.length + (shown.length === 1 ? " tutor" : " tutors") + " found";
    list.innerHTML = shown.map(function (t) {
      return '<article class="card tutor-card" aria-labelledby="name-' + t.id + '">' +
        '<div class="tutor-top"><span class="avatar" aria-hidden="true">' + esc(initials(t.name)) + "</span>" +
          '<div><h3 class="mb-0" id="name-' + t.id + '">' + esc(t.name) + "</h3>" +
          '<div class="meta"><span>★ ' + t.rating.toFixed(1) + " (" + t.reviews + ' reviews)</span><span>$' + t.rate + "/hr</span></div></div></div>" +
        "<p class=\"mb-0\">" + esc(t.bio) + "</p>" +
        '<div class="tags" aria-label="Subjects">' + t.subjects.map(function (s) { return '<span class="tag">' + esc(s) + "</span>"; }).join("") + "</div>" +
        '<div class="meta"><span>' + esc(t.levels.join(", ")) + "</span><span>Speaks " + esc(t.languages.join(", ")) + '</span><span><span class="pill ok">' + esc(t.available) + "</span></span></div>" +
        '<div class="actions">' +
          '<button class="btn btn-primary btn-sm" type="button" data-book="' + t.id + '"' + (canBook.ok ? "" : ' aria-disabled="true" title="' + esc(canBook.reason) + '"') + '>Book session</button>' +
          '<a class="btn btn-outline btn-sm" href="meeting.html?new=1">Free intro call</a>' +
        "</div></article>";
    }).join("") || '<div class="card"><h3>No tutors match those filters</h3><p>Try a different subject or a higher price limit.</p></div>';
  }

  Object.keys(f).forEach(function (k) { f[k].addEventListener("input", render); });
  document.getElementById("filters").addEventListener("submit", function (e) { e.preventDefault(); });

  // ---------- Booking (stored locally) ----------
  const dialog = document.getElementById("book-dialog");
  let current = null;
  list.addEventListener("click", function (e) {
    const b = e.target.closest("[data-book]");
    if (!b) return;
    const r = SSCPolicy.can("tutors.book");
    if (!r.ok) { SSC.toast(r.reason); return; }
    current = tutors.find(function (t) { return t.id === b.dataset.book; });
    document.getElementById("book-who").textContent = "with " + current.name + " · $" + current.rate + "/hr";
    document.getElementById("book-topic").value = "";
    document.getElementById("book-error").textContent = "";
    const d = new Date(); d.setDate(d.getDate() + 1);
    document.getElementById("book-date").min = new Date().toISOString().slice(0, 10);
    document.getElementById("book-date").value = d.toISOString().slice(0, 10);
    document.getElementById("book-time").value = "16:00";
    dialog.showModal();
    document.getElementById("book-topic").focus();
  });
  document.getElementById("book-cancel").addEventListener("click", function () { dialog.close(); });
  document.getElementById("book-form").addEventListener("submit", function (e) {
    e.preventDefault();
    const topic = document.getElementById("book-topic").value.trim();
    const date = document.getElementById("book-date").value;
    const time = document.getElementById("book-time").value;
    if (!topic || !date || !time) {
      document.getElementById("book-error").textContent = "Please fill in the topic, date and time.";
      return;
    }
    const all = SSC.store("bookings") || [];
    all.push({ tutor: current.name, topic: topic.slice(0, 120), date: date, time: time, status: "Pending" });
    SSC.store("bookings", all.slice(-20));
    dialog.close();
    SSC.toast("Request saved. You'll find it on your Student dashboard.");
  });

  window.addEventListener("ssc:policy", render);
  render();
})();

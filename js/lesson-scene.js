/* Homepage hero: a live lesson plays out on the shared whiteboard.
 * The handwriting is drawn with hand-made single-stroke glyphs, so each digit is written
 * the way a marker would write it. One clock drives everything, which makes Pause/Replay
 * exact; reduced-motion users see the finished board straight away.
 */
(function () {
  "use strict";
  const root = document.getElementById("lesson");
  if (!root) return;
  const svg = root.querySelector("svg.board-svg");
  const NS = "http://www.w3.org/2000/svg";
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");

  // ---------- Single-stroke glyphs (0..100 tall box, baseline ≈ 74) ----------
  const G = {
    "1": { w: 34, s: ["M8 22 L20 10 L20 74"] },
    "2": { w: 48, s: ["M8 24 C10 6 42 4 42 24 C42 40 18 54 6 74 L44 72"] },
    "3": { w: 48, s: ["M8 16 C18 4 42 6 40 22 C38 34 26 38 18 39 C34 39 44 48 42 60 C40 76 12 78 6 64"] },
    "5": { w: 48, s: ["M14 10 L10 38 C22 31 44 32 43 53 C42 74 16 78 6 65", "M14 10 L42 9"] },
    "6": { w: 48, s: ["M38 10 C22 12 9 30 8 50 C7 70 40 76 42 56 C44 38 18 36 9 52"] },
    "x": { w: 44, s: ["M6 36 L38 74", "M38 36 L6 74"] },
    "(": { w: 24, s: ["M19 4 C4 26 4 62 19 84"] },
    ")": { w: 24, s: ["M5 4 C20 26 20 62 5 84"] },
    "-": { w: 42, s: ["M6 54 L36 54"] },
    "+": { w: 42, s: ["M6 55 L36 55", "M21 39 L21 71"] },
    "=": { w: 44, s: ["M6 47 L38 46", "M6 61 L38 60"] },
    "|": { w: 22, s: ["M11 -2 L11 90"] },
    " ": { w: 16, s: [] }
  };
  const SKEW = Math.tan(-7 * Math.PI / 180);
  const INK = "#0b1f3a", BLUE = "#2563eb", RED = "#d6453d";

  // Small deterministic random so the handwriting wobbles the same way every time.
  let seed = 7;
  function rnd() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }

  const strokes = []; // { el, len, start, dur, map }
  let clock = 0;      // seconds of writing scheduled so far

  function el(name, attrs, parent) {
    const e = document.createElementNS(NS, name);
    Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    (parent || svg).appendChild(e);
    return e;
  }

  /** Writes text at (x, y) with scale s. Returns the time the line finishes. */
  function write(text, x, y, s, color, opts) {
    opts = opts || {};
    const width = opts.width || 5.2;
    const line = el("g", { transform: "translate(" + x + " " + y + ") scale(" + s + ") skewX(-7)", class: "ink" }, layer);
    let cx = 0;
    Array.from(text).forEach(function (ch) {
      const g = G[ch];
      if (!g) return;
      const dy = (rnd() - 0.5) * 4, rot = (rnd() - 0.5) * 4;
      const gx = cx;
      const glyph = el("g", { transform: "translate(" + gx + " " + dy + ") rotate(" + rot + " " + g.w / 2 + " 45)" }, line);
      g.s.forEach(function (d) {
        const p = el("path", { d: d, fill: "none", stroke: color, "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round" }, glyph);
        const len = p.getTotalLength();
        p.style.strokeDasharray = len + " " + len;
        p.style.strokeDashoffset = len;
        const dur = Math.max(0.12, (len * s) / (opts.speed || 230));
        // Map a point on this glyph to board coordinates (for the pen cursor).
        const map = function (pt) {
          const r = rot * Math.PI / 180, cxr = g.w / 2, cyr = 45;
          let px = cxr + (pt.x - cxr) * Math.cos(r) - (pt.y - cyr) * Math.sin(r);
          let py = cyr + (pt.x - cxr) * Math.sin(r) + (pt.y - cyr) * Math.cos(r);
          px += gx; py += dy;
          px += SKEW * py;
          return { x: x + px * s, y: y + py * s };
        };
        strokes.push({ el: p, len: len, start: clock, dur: dur, map: map, who: opts.who || "tutor" });
        clock += dur + 0.05;
      });
      cx += g.w;
      clock += 0.04;
    });
    return clock;
  }
  /** A free-form stroke in board coordinates (the red circle). */
  function draw(d, color, width, speed) {
    const p = el("path", { d: d, fill: "none", stroke: color, "stroke-width": width, "stroke-linecap": "round" }, layer);
    const len = p.getTotalLength();
    p.style.strokeDasharray = len + " " + len;
    p.style.strokeDashoffset = len;
    const dur = len / (speed || 320);
    strokes.push({ el: p, len: len, start: clock, dur: dur, map: function (pt) { return pt; }, who: "tutor" });
    clock += dur;
    return clock;
  }

  // ---------- Board content ----------
  const layer = el("g", { class: "board-ink" });
  clock = 0.9;
  write("3(x-2)=2x+5", 46, 34, 0.56, INK);
  clock += 0.7;
  write("3x-6=2x+5", 46, 112, 0.56, INK);
  clock += 0.25;
  const askAt = clock;
  write("|-2x", 340, 112, 0.42, BLUE, { width: 6 });
  clock += 0.7;
  write("x-6=5", 46, 190, 0.56, INK);
  clock += 0.25;
  write("|+6", 340, 190, 0.42, BLUE, { width: 6 });
  clock += 0.6;
  write("x=11", 46, 268, 0.62, INK);
  clock += 0.35;
  const circleAt = clock;
  draw("M178 300 C176 268 120 262 76 270 C34 278 28 318 64 332 C104 346 172 340 184 312 C190 296 176 282 150 276", RED, 4.2, 360);
  const endAt = clock;

  // ---------- Pen cursor + people ----------
  const pen = el("g", { class: "pen", opacity: "0" });
  el("circle", { r: "5", fill: BLUE }, pen);
  const tag = el("g", { transform: "translate(10 8)" }, pen);
  el("rect", { width: "86", height: "24", rx: "12", fill: BLUE }, tag);
  const tagText = el("text", { x: "43", y: "16.5", "text-anchor": "middle", fill: "#fff", "font-size": "12", "font-weight": "600" }, tag);
  tagText.textContent = "Ms. Okafor";

  const student = el("g", { class: "student-cursor", opacity: "0" });
  el("path", { d: "M0 0 L0 18 L5 13 L9 22 L12 21 L8 12 L15 12 Z", fill: "#fff", stroke: INK, "stroke-width": "1.5", "stroke-linejoin": "round" }, student);
  const sTag = el("g", { transform: "translate(14 18)" }, student);
  el("rect", { width: "58", height: "22", rx: "11", fill: INK }, sTag);
  const sText = el("text", { x: "29", y: "15", "text-anchor": "middle", fill: "#fff", "font-size": "11.5", "font-weight": "600" }, sTag);
  sText.textContent = "Jordan";

  const tutorTile = root.querySelector('[data-person="tutor"]');
  const studentTile = root.querySelector('[data-person="student"]');
  const hand = root.querySelector("[data-hand]");
  const chat = root.querySelector("[data-chat]");
  const clockEl = root.querySelector("[data-clock]");
  const playBtn = document.getElementById("lesson-play");
  const replayBtn = document.getElementById("lesson-replay");

  // Things that happen during the lesson. `at` in seconds; each runs once per play.
  const EVENTS = [
    { at: askAt - 1.4, run: function () { hand.hidden = false; } },
    { at: askAt - 0.6, run: function () { say("student", "Jordan", "Why does the 2x move to the left?"); } },
    { at: askAt + 0.9, run: function () { say("tutor", "Ms. Okafor", "Subtract 2x from both sides. Watch."); hand.hidden = true; } },
    { at: circleAt + 0.4, run: function () { say("student", "Jordan", "Oh! So x = 11."); } }
  ];
  function say(who, name, text) {
    const b = document.createElement("div");
    b.className = "bubble bubble-" + who;
    const n = document.createElement("strong"); n.textContent = name;
    const t = document.createElement("span"); t.textContent = text;
    b.append(n, t);
    chat.appendChild(b);
    while (chat.children.length > 2) chat.removeChild(chat.firstChild);
  }

  // Student cursor path: drifts in, then points at the "-2x" note while asking.
  function studentPos(t) {
    const a = { x: 560, y: 360 }, b = { x: 398, y: 150 }, c = { x: 300, y: 300 };
    const t0 = askAt - 2.2, t1 = askAt - 0.8, t2 = circleAt - 0.6, t3 = circleAt + 0.4;
    const ease = function (u) { return u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2; };
    const lerp = function (p, q, u) { u = ease(Math.min(1, Math.max(0, u))); return { x: p.x + (q.x - p.x) * u, y: p.y + (q.y - p.y) * u }; };
    if (t < t0) return { p: a, o: 0 };
    if (t < t1) return { p: lerp(a, b, (t - t0) / (t1 - t0)), o: Math.min(1, (t - t0) * 2) };
    if (t < t2) return { p: b, o: 1 };
    if (t < t3) return { p: lerp(b, c, (t - t2) / (t3 - t2)), o: 1 };
    return { p: c, o: 1 };
  }

  // ---------- Clock ----------
  let t = 0, playing = false, last = 0, fired = 0, raf = 0;
  function render() {
    let active = null, lastDone = null;
    for (let i = 0; i < strokes.length; i++) {
      const s = strokes[i];
      const u = Math.min(1, Math.max(0, (t - s.start) / s.dur));
      s.el.style.strokeDashoffset = s.len * (1 - u);
      if (u > 0 && u < 1) active = { s: s, u: u };
      if (u >= 1) lastDone = s;
    }
    const writing = !!active;
    let pt = null;
    if (active) pt = active.s.map(active.s.el.getPointAtLength(active.s.len * active.u));
    else if (lastDone && t < endAt + 1.2) pt = lastDone.map(lastDone.el.getPointAtLength(lastDone.len));
    if (pt) { pen.setAttribute("transform", "translate(" + pt.x.toFixed(1) + " " + pt.y.toFixed(1) + ")"); }
    pen.setAttribute("opacity", pt && t > 0.6 ? "1" : "0");
    tutorTile.classList.toggle("speaking", writing);
    const sp = studentPos(t);
    student.setAttribute("transform", "translate(" + sp.p.x.toFixed(1) + " " + sp.p.y.toFixed(1) + ")");
    student.setAttribute("opacity", String(sp.o));
    const secs = 724 + Math.floor(t);
    clockEl.textContent = Math.floor(secs / 60) + ":" + String(secs % 60).padStart(2, "0");
    while (fired < EVENTS.length && t >= EVENTS[fired].at) { EVENTS[fired].run(); fired++; }
  }
  function frame(now) {
    if (!playing) return;
    t += Math.min(0.1, (now - last) / 1000);
    last = now;
    render();
    if (t >= endAt + 1.5) { stop(true); return; }
    raf = requestAnimationFrame(frame);
  }
  function play() {
    if (t >= endAt + 1.5) reset();
    playing = true;
    last = performance.now();
    raf = requestAnimationFrame(frame);
    setButtons();
  }
  function stop(done) {
    playing = false;
    cancelAnimationFrame(raf);
    root.classList.toggle("finished", !!done);
    setButtons();
  }
  function reset() {
    t = 0; fired = 0;
    chat.textContent = "";
    hand.hidden = true;
    root.classList.remove("finished");
    render();
  }
  function finishNow() {
    reset();
    t = endAt + 1.5;
    render();
    root.classList.add("finished");
    setButtons();
  }
  function setButtons() {
    const done = t >= endAt + 1.5;
    playBtn.hidden = done;
    playBtn.textContent = playing ? "Pause lesson" : "Play lesson";
    playBtn.setAttribute("aria-pressed", String(!playing));
  }

  playBtn.addEventListener("click", function () { if (playing) stop(false); else play(); });
  replayBtn.addEventListener("click", function () { reset(); play(); });
  document.addEventListener("visibilitychange", function () { if (document.hidden && playing) { stop(false); root.dataset.autopaused = "1"; } else if (!document.hidden && root.dataset.autopaused) { delete root.dataset.autopaused; play(); } });

  // Start when the board is on screen.
  if (reduce.matches) { finishNow(); return; }
  reset();
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver(function (entries) {
      if (entries[0].isIntersecting) { io.disconnect(); setTimeout(play, 350); }
    }, { threshold: 0.35 });
    io.observe(root);
  } else play();
  setButtons();
})();

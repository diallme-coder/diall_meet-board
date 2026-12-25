/* SmartShare Classroom — shared whiteboard.
   Strokes are stored in logical coordinates (1600x900 by default; a PDF page uses its own height) so every
   screen size draws the same board.
   Tools: pen, highlighter, eraser, text, line, arrow, rect, circle, math (an equation drawn as text).
   Everything is drawn on a canvas, never as HTML, so nothing a participant sends can run in the page. */
(function () {
  "use strict";
  const MAX_STROKES = 5000;
  const MAX_POINTS = 4000;
  const TOOLS = ["pen", "highlighter", "eraser", "text", "line", "arrow", "rect", "circle", "math"];
  const SHAPES = { line: 1, arrow: 1, rect: 1, circle: 1 };
  const COLOR_RE = /^#[0-9a-f]{6}$/i;

  function newId() {
    const b = new Uint8Array(8);
    crypto.getRandomValues(b);
    return Array.from(b, function (x) { return x.toString(16).padStart(2, "0"); }).join("");
  }

  /** Validate a stroke received from another participant before drawing it. */
  function validStroke(s) {
    if (!s || typeof s !== "object" || typeof s.id !== "string" || s.id.length > 40) return false;
    if (TOOLS.indexOf(s.tool) < 0 || !COLOR_RE.test(s.color)) return false;
    if (typeof s.size !== "number" || s.size < 1 || s.size > 64) return false;
    if (s.by !== undefined && (typeof s.by !== "string" || s.by.length > 60)) return false;
    if (s.tool === "text") return typeof s.text === "string" && s.text.length <= 300 && isFinite(s.x) && isFinite(s.y);
    if (s.tool === "math") return typeof s.tex === "string" && s.tex.length <= 300 && isFinite(s.x) && isFinite(s.y);
    if (!Array.isArray(s.points) || s.points.length === 0 || s.points.length > MAX_POINTS) return false;
    if (SHAPES[s.tool] && s.points.length !== 2) return false;
    return s.points.every(function (p) { return Array.isArray(p) && p.length === 2 && isFinite(p[0]) && isFinite(p[1]) && Math.abs(p[0]) < 1e5 && Math.abs(p[1]) < 1e5; });
  }

  // A small LaTeX-to-text converter for equations drawn on the board: x^2 -> x², \frac{a}{b} -> (a)/(b),
  // \sqrt{x} -> √(x), Greek letters and common symbols. The original LaTeX is kept in the stroke.
  const SUP = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾", n: "ⁿ", i: "ⁱ", x: "ˣ", y: "ʸ" };
  const SUB = { "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉", "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎", a: "ₐ", e: "ₑ", i: "ᵢ", n: "ₙ", x: "ₓ" };
  const SYM = { alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", theta: "θ", lambda: "λ", mu: "μ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", omega: "ω",
    Delta: "Δ", Sigma: "Σ", Omega: "Ω", Pi: "Π", times: "×", div: "÷", cdot: "·", pm: "±", mp: "∓", le: "≤", leq: "≤", ge: "≥", geq: "≥", neq: "≠", ne: "≠", approx: "≈",
    infty: "∞", to: "→", rightarrow: "→", Rightarrow: "⇒", leftarrow: "←", in: "∈", sum: "∑", prod: "∏", int: "∫", partial: "∂", angle: "∠", degree: "°", circ: "°",
    perp: "⊥", parallel: "∥", therefore: "∴", ldots: "…", cdots: "⋯", quad: "  ", ",": " " };
  function texToText(tex) {
    let s = String(tex || "").slice(0, 300);
    function group(str, i) { // returns [content, nextIndex]
      if (str[i] === "{") { let d = 1, j = i + 1; while (j < str.length && d) { if (str[j] === "{") d++; else if (str[j] === "}") d--; j++; } return [str.slice(i + 1, j - 1), j]; }
      return [str[i] || "", i + 1];
    }
    function conv(str) {
      let out = "", i = 0;
      while (i < str.length) {
        const c = str[i];
        if (c === "\\") {
          const m = /^\\([a-zA-Z]+|.)/.exec(str.slice(i)); const name = m[1]; i += m[0].length;
          if (name === "frac") { const a = group(str, i); const b = group(str, a[1]); i = b[1]; const na = conv(a[0]), nb = conv(b[0]); out += (na.length > 1 ? "(" + na + ")" : na) + "⁄" + (nb.length > 1 ? "(" + nb + ")" : nb); continue; }
          if (name === "sqrt") { const a = group(str, i); i = a[1]; const v = conv(a[0]); out += "√" + (v.length > 1 ? "(" + v + ")" : v); continue; }
          if (name === "text" || name === "mathrm") { const a = group(str, i); i = a[1]; out += a[0]; continue; }
          if (name === "left" || name === "right") continue;
          out += SYM[name] != null ? SYM[name] : name; continue;
        }
        if (c === "^" || c === "_") {
          const a = group(str, i + 1); i = a[1]; const v = conv(a[0]), map = c === "^" ? SUP : SUB;
          const all = Array.from(v).every(function (ch) { return map[ch]; });
          out += all ? Array.from(v).map(function (ch) { return map[ch]; }).join("") : (c === "^" ? "^(" + v + ")" : "_(" + v + ")");
          continue;
        }
        if (c === "{" || c === "}") { i++; continue; }
        out += c === "*" ? "×" : c; i++;
      }
      return out;
    }
    return conv(s);
  }

  function drawStroke(ctx, s) {
    ctx.save();
    if (s.tool === "text" || s.tool === "math") {
      const px = Math.round(s.size * 6 + 14);
      ctx.fillStyle = s.color;
      ctx.font = (s.tool === "math" ? "italic 500 " + Math.round(px * 1.15) + "px 'Cambria Math', 'STIX Two Math', 'Times New Roman', serif" : "600 " + px + "px Inter, 'Segoe UI', system-ui, sans-serif");
      ctx.textBaseline = "top";
      const text = s.tool === "math" ? texToText(s.tex) : String(s.text);
      text.split("\n").forEach(function (line, i) { ctx.fillText(line, s.x, s.y + i * (px + 6)); });
      ctx.restore();
      return;
    }
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    let width = s.size;
    if (s.tool === "highlighter") { ctx.globalAlpha = 0.3; width = s.size * 4; }
    if (s.tool === "eraser") { ctx.globalCompositeOperation = "destination-out"; width = s.size * 6; }
    ctx.lineWidth = width;
    const pts = s.points;
    if (SHAPES[s.tool]) {
      const a = pts[0], b = pts[1];
      ctx.beginPath();
      if (s.tool === "rect") ctx.rect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
      else if (s.tool === "circle") ctx.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2 || 0.5, Math.abs(b[1] - a[1]) / 2 || 0.5, 0, 0, Math.PI * 2);
      else { ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
      ctx.stroke();
      if (s.tool === "arrow") {
        const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), head = Math.max(14, width * 4);
        ctx.beginPath();
        ctx.moveTo(b[0], b[1]); ctx.lineTo(b[0] - head * Math.cos(ang - 0.45), b[1] - head * Math.sin(ang - 0.45));
        ctx.lineTo(b[0] - head * Math.cos(ang + 0.45), b[1] - head * Math.sin(ang + 0.45)); ctx.closePath(); ctx.fill();
      }
    } else if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0][0], pts[0][1], width / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
        ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last[0], last[1]);
      ctx.stroke();
    }
    ctx.restore();
  }
  function anchor(s) { return s.points ? s.points[0] : [s.x, s.y]; }

  // opts: { author, width, height, onStroke(stroke), askText(kind) -> Promise<string|null>, labelFor(by) -> name|null }
  function create(canvas, opts) {
    opts = opts || {};
    let W = opts.width || canvas.width || 1600, H = opts.height || canvas.height || 900;
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext("2d");
    const cache = document.createElement("canvas");
    cache.width = W; cache.height = H;
    const cctx = cache.getContext("2d");
    let strokes = [];
    let redo = [];
    let current = null;
    let frame = 0;
    const settings = { tool: "pen", color: "#0b1f3a", size: 4, author: opts.author || "me", readOnly: false, labels: false };

    function rebuild() {
      cctx.clearRect(0, 0, W, H);
      strokes.forEach(function (s) { drawStroke(cctx, s); });
      render();
    }
    function render() {
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(cache, 0, 0);
      if (current) drawStroke(ctx, current);
      if (settings.labels && opts.labelFor) {
        // Who wrote what: a small name tag at the start of each stroke by someone else.
        const seen = {};
        ctx.save(); ctx.font = "600 18px Inter, system-ui, sans-serif"; ctx.textBaseline = "bottom";
        strokes.forEach(function (s) {
          const name = s.tool !== "eraser" && opts.labelFor(s.by); if (!name) return;
          const a = anchor(s), key = s.by + ":" + Math.round(a[0] / 120) + ":" + Math.round(a[1] / 60);
          if (seen[key]) return; seen[key] = 1;
          const w = ctx.measureText(name).width + 12;
          ctx.fillStyle = "rgba(255,255,255,0.92)"; ctx.fillRect(a[0], a[1] - 26, w, 24);
          ctx.strokeStyle = s.color; ctx.lineWidth = 2; ctx.strokeRect(a[0], a[1] - 26, w, 24);
          ctx.fillStyle = "#18181b"; ctx.fillText(name, a[0] + 6, a[1] - 4);
        });
        ctx.restore();
      }
    }
    function schedule() {
      if (frame) return;
      frame = requestAnimationFrame(function () { frame = 0; render(); });
    }
    function commit(s) {
      if (strokes.length >= MAX_STROKES) strokes.shift();
      strokes.push(s);
      drawStroke(cctx, s);
      render();
    }
    function local(s) { redo = []; commit(s); if (opts.onStroke) opts.onStroke(s); }
    function toLogical(e) {
      const r = canvas.getBoundingClientRect();
      return [
        Math.round(((e.clientX - r.left) / r.width) * W * 10) / 10,
        Math.round(((e.clientY - r.top) / r.height) * H * 10) / 10
      ];
    }
    function ask(kind) {
      if (opts.askText) return Promise.resolve(opts.askText(kind));
      return Promise.resolve(window.prompt(kind === "math" ? "Equation (LaTeX, for example \\frac{1}{2} or x^2):" : "Text to add to the whiteboard:"));
    }

    canvas.addEventListener("pointerdown", function (e) {
      if (e.button !== 0 || settings.readOnly) return;
      const p = toLogical(e);
      if (settings.tool === "text" || settings.tool === "math") {
        const tool = settings.tool;
        ask(tool).then(function (text) {
          if (!text || !String(text).trim()) return;
          const s = { id: newId(), by: settings.author, tool: tool, color: settings.color, size: settings.size, x: p[0], y: p[1] };
          if (tool === "math") s.tex = String(text).trim().slice(0, 300); else s.text = String(text).trim().slice(0, 300);
          local(s);
        });
        return;
      }
      canvas.setPointerCapture(e.pointerId);
      current = { id: newId(), by: settings.author, tool: settings.tool, color: settings.color, size: settings.size, points: SHAPES[settings.tool] ? [p, p] : [p] };
      schedule();
    });
    canvas.addEventListener("pointermove", function (e) {
      if (!current) return;
      if (SHAPES[current.tool]) { current.points[1] = toLogical(e); schedule(); return; }
      if (current.points.length >= MAX_POINTS) return;
      const evts = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      evts.forEach(function (ev) { current.points.push(toLogical(ev)); });
      schedule();
    });
    function finish() {
      if (!current) return;
      const s = current;
      current = null;
      if (SHAPES[s.tool] && Math.hypot(s.points[1][0] - s.points[0][0], s.points[1][1] - s.points[0][1]) < 3) { render(); return; }
      local(s);
    }
    canvas.addEventListener("pointerup", finish);
    canvas.addEventListener("pointercancel", finish);

    return {
      settings: settings,
      size: function () { return { width: W, height: H }; },
      addRemote: function (s) {
        if (!validStroke(s)) return false;
        if (strokes.some(function (x) { return x.id === s.id; })) return false;
        commit(s);
        return true;
      },
      // Adds a stroke made in code (shapes, inserted equations) as if drawn here.
      addLocal: function (s) { s.id = s.id || newId(); s.by = settings.author; if (!validStroke(s)) return null; local(s); return s; },
      remove: function (id) {
        const before = strokes.length;
        strokes = strokes.filter(function (s) { return s.id !== id; });
        if (strokes.length !== before) rebuild();
      },
      removeBy: function (by) {
        const before = strokes.length;
        strokes = strokes.filter(function (s) { return s.by !== by; });
        if (strokes.length !== before) rebuild();
      },
      undoMine: function () {
        for (let i = strokes.length - 1; i >= 0; i--) {
          if (strokes[i].by === settings.author) {
            const s = strokes.splice(i, 1)[0];
            redo.push(s);
            rebuild();
            return s.id;
          }
        }
        return null;
      },
      // Puts back the last stroke undone here; returns it so the caller can send it again.
      redoMine: function () {
        const s = redo.pop();
        if (!s) return null;
        commit(s);
        return s;
      },
      canRedo: function () { return redo.length > 0; },
      clear: function () { strokes = []; redo = []; rebuild(); },
      getState: function () { return strokes.slice(); },
      setState: function (list) {
        if (!Array.isArray(list)) return;
        strokes = list.filter(validStroke).slice(-MAX_STROKES);
        redo = [];
        rebuild();
      },
      redraw: function () { render(); },
      isEmpty: function () { return strokes.length === 0; },
      exportPNG: function (filename, background) {
        const out = document.createElement("canvas");
        out.width = W; out.height = H;
        const o = out.getContext("2d");
        o.fillStyle = "#ffffff";
        o.fillRect(0, 0, W, H);
        if (background) o.drawImage(background, 0, 0, W, H);
        o.drawImage(cache, 0, 0);
        out.toBlob(function (blob) {
          const a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          a.download = filename || "whiteboard.png";
          document.body.appendChild(a);
          a.click();
          setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        }, "image/png");
      }
    };
  }

  window.Whiteboard = { create: create, validStroke: validStroke, texToText: texToText, TOOLS: TOOLS };
})();

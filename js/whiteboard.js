/* SmartShare Classroom — shared whiteboard.
   Strokes are stored in logical 1600x900 coordinates so every screen size draws the same board. */
(function () {
  "use strict";
  const W = 1600, H = 900;
  const MAX_STROKES = 5000;
  const MAX_POINTS = 4000;
  const TOOLS = ["pen", "highlighter", "eraser", "text"];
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
    if (s.tool === "text") {
      return typeof s.text === "string" && s.text.length <= 300 && isFinite(s.x) && isFinite(s.y);
    }
    if (!Array.isArray(s.points) || s.points.length === 0 || s.points.length > MAX_POINTS) return false;
    return s.points.every(function (p) { return Array.isArray(p) && isFinite(p[0]) && isFinite(p[1]); });
  }

  function drawStroke(ctx, s) {
    ctx.save();
    if (s.tool === "text") {
      ctx.fillStyle = s.color;
      ctx.font = "600 " + Math.round(s.size * 6 + 14) + "px Inter, 'Segoe UI', system-ui, sans-serif";
      ctx.textBaseline = "top";
      String(s.text).split("\n").forEach(function (line, i) {
        ctx.fillText(line, s.x, s.y + i * (s.size * 6 + 20));
      });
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
    if (pts.length === 1) {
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

  function create(canvas, opts) {
    opts = opts || {};
    const ctx = canvas.getContext("2d");
    const cache = document.createElement("canvas");
    cache.width = W; cache.height = H;
    const cctx = cache.getContext("2d");
    let strokes = [];
    let current = null;
    let frame = 0;
    const settings = { tool: "pen", color: "#0b1f3a", size: 4, author: opts.author || "me", readOnly: false };

    function rebuild() {
      cctx.clearRect(0, 0, W, H);
      strokes.forEach(function (s) { drawStroke(cctx, s); });
      render();
    }
    function render() {
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(cache, 0, 0);
      if (current) drawStroke(ctx, current);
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
    function toLogical(e) {
      const r = canvas.getBoundingClientRect();
      return [
        Math.round(((e.clientX - r.left) / r.width) * W * 10) / 10,
        Math.round(((e.clientY - r.top) / r.height) * H * 10) / 10
      ];
    }

    canvas.addEventListener("pointerdown", function (e) {
      if (e.button !== 0 || settings.readOnly) return;
      const p = toLogical(e);
      if (settings.tool === "text") {
        const text = window.prompt("Text to add to the whiteboard:");
        if (text && text.trim()) {
          const s = { id: newId(), by: settings.author, tool: "text", color: settings.color, size: settings.size, text: text.trim().slice(0, 300), x: p[0], y: p[1] };
          commit(s);
          if (opts.onStroke) opts.onStroke(s);
        }
        return;
      }
      canvas.setPointerCapture(e.pointerId);
      current = { id: newId(), by: settings.author, tool: settings.tool, color: settings.color, size: settings.size, points: [p] };
      schedule();
    });
    canvas.addEventListener("pointermove", function (e) {
      if (!current) return;
      if (current.points.length >= MAX_POINTS) return;
      const evts = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      evts.forEach(function (ev) { current.points.push(toLogical(ev)); });
      schedule();
    });
    function finish() {
      if (!current) return;
      const s = current;
      current = null;
      commit(s);
      if (opts.onStroke) opts.onStroke(s);
    }
    canvas.addEventListener("pointerup", finish);
    canvas.addEventListener("pointercancel", finish);

    return {
      settings: settings,
      addRemote: function (s) {
        if (!validStroke(s)) return false;
        if (strokes.some(function (x) { return x.id === s.id; })) return false;
        commit(s);
        return true;
      },
      remove: function (id) {
        const before = strokes.length;
        strokes = strokes.filter(function (s) { return s.id !== id; });
        if (strokes.length !== before) rebuild();
      },
      undoMine: function () {
        for (let i = strokes.length - 1; i >= 0; i--) {
          if (strokes[i].by === settings.author) {
            const id = strokes[i].id;
            strokes.splice(i, 1);
            rebuild();
            return id;
          }
        }
        return null;
      },
      clear: function () { strokes = []; rebuild(); },
      getState: function () { return strokes.slice(); },
      setState: function (list) {
        if (!Array.isArray(list)) return;
        strokes = list.filter(validStroke).slice(-MAX_STROKES);
        rebuild();
      },
      isEmpty: function () { return strokes.length === 0; },
      exportPNG: function (filename) {
        const out = document.createElement("canvas");
        out.width = W; out.height = H;
        const o = out.getContext("2d");
        o.fillStyle = "#ffffff";
        o.fillRect(0, 0, W, H);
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

  window.Whiteboard = { create: create, validStroke: validStroke };
})();

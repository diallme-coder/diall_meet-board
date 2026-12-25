/* SmartShare Classroom — PDF teaching workspace (TeachBoard).
 * A PDF (rendered with PDF.js) with a drawing layer on every page, plus blackboard pages, in one view.
 * Used in three places: the Teaching Studio (prepare and save notes), meetings (live, synchronised by
 * meeting-teach.js) and Lesson materials (students and parents read shared notes).
 * Annotations are kept apart from the PDF: { pages: { "1": [strokes] }, boards: [{ id, title, strokes }] }.
 * Surfaces are named "p<page>" (a PDF page) or "b<id>" (a blackboard page). */
(function () {
  "use strict";
  const BASE = new URL("js/pdfjs/", document.baseURI).href;
  let pdfjsPromise = null;
  function pdfjs() {
    if (!pdfjsPromise) {
      pdfjsPromise = import(BASE + "pdf.min.mjs").then(function (lib) {
        lib.GlobalWorkerOptions.workerSrc = BASE + "pdf.worker.min.mjs";
        return lib;
      });
      pdfjsPromise.catch(function () { pdfjsPromise = null; });
    }
    return pdfjsPromise;
  }
  // Opens PDF bytes. Scripts, forms and links inside the PDF are never run or made clickable: only the
  // page image is drawn, and font programs are not evaluated as code.
  async function openPdf(buffer) {
    const lib = await pdfjs();
    return lib.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, enableXfa: false, disableAutoFetch: true,
      standardFontDataUrl: BASE + "standard_fonts/", useSystemFonts: true }).promise;
  }

  const esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  const COLORS = [["#0b1f3a", "Navy"], ["#d92d20", "Red"], ["#1d4ed8", "Blue"], ["#15803d", "Green"], ["#a16207", "Gold"], ["#7e22ce", "Purple"], ["#ffffff", "White"], ["#111111", "Black"]];
  const TOOLS = [["pen", "Pen", "✏️"], ["highlighter", "Highlighter", "🖍"], ["eraser", "Eraser", "🧽"], ["text", "Text", "T"], ["line", "Line", "／"],
    ["arrow", "Arrow", "↗"], ["rect", "Rectangle", "▭"], ["circle", "Circle", "◯"], ["math", "Equation", "∑"]];
  const MATH_KEYS = [["\\frac{a}{b}", "Fraction"], ["\\sqrt{x}", "Square root"], ["x^{2}", "Power"], ["x_{1}", "Subscript"], ["\\times", "Times"], ["\\div", "Divide"], ["\\pm", "Plus or minus"],
    ["\\le", "Less than or equal"], ["\\ge", "Greater than or equal"], ["\\neq", "Not equal"], ["\\approx", "Approximately"], ["\\pi", "Pi"], ["\\theta", "Theta"], ["\\infty", "Infinity"], ["\\sum", "Sum"], ["\\int", "Integral"], ["\\angle", "Angle"], ["\\degree", "Degree"]];
  const BOARD_W = 1600, BOARD_H = 900;
  let uidSeq = 0;
  const rid = function () { const b = new Uint8Array(6); crypto.getRandomValues(b); return Array.from(b, function (x) { return x.toString(16).padStart(2, "0"); }).join(""); };

  /* opts: {
   *   loadPdf(): Promise<ArrayBuffer> | null,  title, notes: { pages, boards, contributors },
   *   canWrite (default true), follow (students follow the host's page), author, labelFor(by),
   *   onStroke(surface, s), onRemove(surface, id), onClear(surface), onNavigate(surface), onBoardAdd(board), onChange(),
   *   extraTools: [{ id, label, onClick }], startSurface
   * } */
  function create(root, opts) {
    opts = opts || {};
    const id = "tb" + (++uidSeq);
    const T = {};
    const surfaces = {}; // key -> strokes[]
    let boards = [];      // [{ id, title }]
    let pdf = null, numPages = 0, current = null, lastPage = "p1", board = null, zoom = 1, canWrite = opts.canWrite !== false, follow = !!opts.follow;
    let renderTask = null, renderSeq = 0, labels = false, tool = "pen", color = "#0b1f3a", size = 4, boardColor = "#ffffff";
    const thumbs = {};

    root.classList.add("tb");
    root.innerHTML =
      '<aside class="tb-rail" aria-label="Pages and boards">' +
        '<h3 class="tb-rail-h" id="' + id + '-ph">PDF pages</h3><ol class="tb-thumbs" aria-labelledby="' + id + '-ph"></ol>' +
        '<h3 class="tb-rail-h" id="' + id + '-bh">Blackboards</h3><ol class="tb-boards" aria-labelledby="' + id + '-bh"></ol>' +
        '<button class="btn btn-outline btn-sm tb-addboard" type="button">+ New blackboard</button></aside>' +
      '<div class="tb-main">' +
        '<div class="tb-tools" role="toolbar" aria-label="Drawing tools">' +
          '<div class="tb-group" role="group" aria-label="Tool">' + TOOLS.map(function (t) {
            return '<button type="button" class="tb-tool" data-tool="' + t[0] + '" aria-pressed="' + (t[0] === "pen") + '" title="' + t[1] + '"><span aria-hidden="true">' + t[2] + '</span><span class="tb-tl">' + t[1] + "</span></button>"; }).join("") + "</div>" +
          '<div class="tb-group tb-colors" role="radiogroup" aria-label="Colour">' + COLORS.map(function (c, i) {
            return '<button type="button" class="tb-color" role="radio" data-color="' + c[0] + '" aria-checked="' + (i === 0) + '" aria-label="' + c[1] + '" title="' + c[1] + '"><span class="sw sw-' + c[1].toLowerCase() + '"></span></button>'; }).join("") +
            '<label class="tb-custom" title="Any colour"><span class="sr-only">Any colour</span><input type="color" value="#0b1f3a" class="tb-color-input"></label></div>' +
          '<label class="tb-size">Size <input type="range" min="1" max="24" value="4" class="tb-size-input"></label>' +
          '<div class="tb-group" role="group" aria-label="Edit">' +
            '<button type="button" class="tb-btn" data-act="undo" title="Undo (Ctrl+Z)">↶ <span class="tb-tl">Undo</span></button>' +
            '<button type="button" class="tb-btn" data-act="redo" title="Redo (Ctrl+Y)" disabled>↷ <span class="tb-tl">Redo</span></button>' +
            '<button type="button" class="tb-btn" data-act="insert-text">T+ <span class="tb-tl">Add text</span></button>' +
            '<button type="button" class="tb-btn" data-act="insert-math">∑+ <span class="tb-tl">Add equation</span></button>' +
            '<button type="button" class="tb-btn" data-act="clear">🗑 <span class="tb-tl">Clear</span></button></div>' +
          '<div class="tb-group" role="group" aria-label="Zoom"><button type="button" class="tb-btn" data-act="zoom-out" aria-label="Zoom out">−</button>' +
            '<output class="tb-zoom" aria-live="polite">100%</output><button type="button" class="tb-btn" data-act="zoom-in" aria-label="Zoom in">+</button>' +
            '<button type="button" class="tb-btn" data-act="zoom-fit">Fit</button></div>' +
          '<label class="tb-labels"><input type="checkbox" class="tb-labels-input"> Show who wrote what</label>' +
          '<span class="tb-extra"></span>' +
        '</div>' +
        '<div class="tb-stage" tabindex="0" aria-label="Page view. Use Page Up and Page Down to change page.">' +
          '<div class="tb-sheet"><canvas class="tb-pdf" aria-hidden="true"></canvas><canvas class="tb-ink"></canvas></div>' +
          '<p class="tb-loading" role="status">Loading…</p></div>' +
        '<div class="tb-nav"><button type="button" class="btn btn-ghost btn-sm" data-act="prev" aria-label="Previous page">◀</button>' +
          '<span class="tb-where" aria-live="polite"></span><button type="button" class="btn btn-ghost btn-sm" data-act="next" aria-label="Next page">▶</button>' +
          '<button type="button" class="btn btn-outline btn-sm tb-back" data-act="back" hidden></button><span class="tb-follow" hidden>Following the tutor</span></div>' +
      "</div>" +
      '<dialog class="tb-dialog" aria-labelledby="' + id + '-dt"><form method="dialog" class="tb-dform"><h2 class="h4" id="' + id + '-dt"></h2>' +
        '<label class="tb-dlabel" for="' + id + '-in"></label><textarea id="' + id + '-in" rows="2" maxlength="300" class="input"></textarea>' +
        '<div class="tb-mathkeys" role="group" aria-label="Insert a symbol" hidden>' + MATH_KEYS.map(function (k) {
          return '<button type="button" class="tb-btn" data-tex="' + esc(k[0]) + '" title="' + esc(k[1]) + '"><span aria-hidden="true">' + esc(window.Whiteboard ? Whiteboard.texToText(k[0]) : k[0]) + '</span><span class="sr-only">Insert ' + esc(k[1]) + "</span></button>"; }).join("") + "</div>" +
        '<p class="tb-mathpreview" aria-live="polite" hidden></p>' +
        '<div class="tb-dactions"><button class="btn btn-outline" value="cancel" type="submit">Cancel</button><button class="btn btn-primary tb-dok" value="ok" type="submit">Add</button></div></form></dialog>';
    const $ = function (sel) { return root.querySelector(sel); };
    const stage = $(".tb-stage"), sheet = $(".tb-sheet"), pdfCanvas = $(".tb-pdf"), loading = $(".tb-loading");
    (opts.extraTools || []).forEach(function (x) {
      const b = document.createElement("button"); b.type = "button"; b.className = "tb-btn"; b.textContent = x.label; b.addEventListener("click", x.onClick); $(".tb-extra").appendChild(b);
    });

    // ---------------- dialogs (text, equation, confirm)
    function ask(kind) {
      const dlg = $(".tb-dialog"), input = dlg.querySelector("textarea"), keys = dlg.querySelector(".tb-mathkeys"), pv = dlg.querySelector(".tb-mathpreview");
      dlg.querySelector("h2").textContent = kind === "math" ? "Add an equation" : "Add text";
      dlg.querySelector(".tb-dlabel").textContent = kind === "math" ? "Equation (LaTeX, for example x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a})" : "Text";
      input.value = ""; keys.hidden = kind !== "math"; pv.hidden = kind !== "math"; pv.textContent = "";
      input.classList.toggle("mono", kind === "math");
      dlg.querySelector(".tb-dok").textContent = "Add";
      input.hidden = false; dlg.querySelector(".tb-dlabel").hidden = false;
      return new Promise(function (resolve) {
        function onInput() { if (kind === "math") pv.textContent = input.value ? "Preview: " + Whiteboard.texToText(input.value) : ""; }
        function onKey(e) {
          const b = e.target.closest("[data-tex]"); if (!b) return;
          const p = input.selectionStart; input.value = input.value.slice(0, p) + b.dataset.tex + input.value.slice(input.selectionEnd); input.focus(); onInput();
        }
        input.addEventListener("input", onInput); keys.addEventListener("click", onKey);
        dlg.addEventListener("close", function done() {
          dlg.removeEventListener("close", done); input.removeEventListener("input", onInput); keys.removeEventListener("click", onKey);
          resolve(dlg.returnValue === "ok" && input.value.trim() ? input.value.trim().slice(0, 300) : null);
        });
        dlg.returnValue = ""; dlg.showModal(); input.focus();
      });
    }
    function confirmBox(title, okLabel) {
      const dlg = $(".tb-dialog");
      dlg.querySelector("h2").textContent = title;
      dlg.querySelector("textarea").hidden = true; dlg.querySelector(".tb-dlabel").hidden = true;
      dlg.querySelector(".tb-mathkeys").hidden = true; dlg.querySelector(".tb-mathpreview").hidden = true;
      dlg.querySelector(".tb-dok").textContent = okLabel;
      return new Promise(function (resolve) {
        dlg.addEventListener("close", function done() { dlg.removeEventListener("close", done); resolve(dlg.returnValue === "ok"); });
        dlg.returnValue = ""; dlg.showModal(); dlg.querySelector(".tb-dok").focus();
      });
    }

    // ---------------- rails
    function drawRail() {
      const ol = $(".tb-thumbs");
      $(".tb-rail-h").hidden = !numPages; ol.hidden = !numPages;
      if (ol.children.length !== numPages) {
        ol.innerHTML = Array.from({ length: numPages }, function (_, i) {
          return '<li><button type="button" class="tb-thumb" data-go="p' + (i + 1) + '"><canvas width="120" height="160" aria-hidden="true"></canvas><span>Page ' + (i + 1) + "</span></button></li>"; }).join("");
        if ("IntersectionObserver" in window) {
          const io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { io.unobserve(e.target); thumb(+e.target.dataset.go.slice(1), e.target.querySelector("canvas")); } }); }, { root: $(".tb-rail") });
          ol.querySelectorAll(".tb-thumb").forEach(function (b) { io.observe(b); });
        }
      }
      $(".tb-boards").innerHTML = boards.map(function (b, i) {
        return '<li><button type="button" class="tb-thumb tb-bthumb" data-go="b' + esc(b.id) + '"><span class="tb-bicon" aria-hidden="true">▦</span><span>' + esc(b.title || "Blackboard " + (i + 1)) + "</span></button></li>"; }).join("");
      root.querySelectorAll("[data-go]").forEach(function (b) { const on = b.dataset.go === current; b.setAttribute("aria-current", on ? "page" : "false"); b.disabled = follow; });
      $(".tb-addboard").hidden = !canWrite || follow;
    }
    async function thumb(n, cv) {
      if (!pdf || thumbs[n]) return; thumbs[n] = true;
      try {
        const page = await pdf.getPage(n), vp = page.getViewport({ scale: 1 }), sc = 120 / vp.width, v = page.getViewport({ scale: sc });
        cv.width = Math.round(v.width); cv.height = Math.round(v.height);
        await page.render({ canvasContext: cv.getContext("2d"), viewport: v }).promise;
      } catch (e) { thumbs[n] = false; }
    }

    // ---------------- surfaces
    function key(s) { return /^p\d{1,4}$/.test(s) || /^b[A-Za-z0-9_-]{1,40}$/.test(s) ? s : null; }
    function strokesOf(s) { return surfaces[s] || (surfaces[s] = []); }
    function saveCurrent() { if (board && current) surfaces[current] = board.getState(); }
    function newInk(w, h) {
      const old = $(".tb-ink"), cv = old.cloneNode(false);
      old.replaceWith(cv);
      cv.setAttribute("aria-label", current && current[0] === "b" ? "Blackboard drawing area" : "Drawing layer over the PDF page");
      cv.setAttribute("role", "img");
      board = Whiteboard.create(cv, { author: opts.author || "me", width: w, height: h, askText: ask, labelFor: opts.labelFor,
        onStroke: function (s) { strokesOf(current).push(s); tools(); if (opts.onStroke) opts.onStroke(current, s); if (opts.onChange) opts.onChange(); } });
      board.settings.readOnly = !canWrite; board.settings.labels = labels;
      applyTool();
      board.setState(strokesOf(current));
    }
    async function go(s, quiet) {
      s = key(s); if (!s) return;
      if (s[0] === "p" && (!pdf || +s.slice(1) > numPages || +s.slice(1) < 1)) return;
      if (s[0] === "b" && !boards.some(function (b) { return "b" + b.id === s; })) return;
      saveCurrent();
      const prev = current; current = s;
      if (s[0] === "p") lastPage = s;
      const isBoard = s[0] === "b";
      root.classList.toggle("tb-on-board", isBoard);
      if (isBoard) {
        pdfCanvas.hidden = true; newInk(BOARD_W, BOARD_H); sheet.dataset.ratio = BOARD_H / BOARD_W;
        if (prev && prev[0] === "p" && color === "#0b1f3a") setColor(boardColor);
        layout();
      } else {
        pdfCanvas.hidden = false;
        if (prev && prev[0] === "b" && color === "#ffffff") setColor("#0b1f3a");
        const page = await pdf.getPage(+s.slice(1)), vp = page.getViewport({ scale: 1 });
        if (current !== s) return;
        const h = Math.round(BOARD_W * vp.height / vp.width);
        sheet.dataset.ratio = vp.height / vp.width;
        newInk(BOARD_W, h); layout(); renderPage(page);
      }
      drawRail(); where();
      if (!quiet && opts.onNavigate) opts.onNavigate(s);
    }
    function where() {
      const w = $(".tb-where"), back = $(".tb-back"), isBoard = current && current[0] === "b";
      if (!current) { w.textContent = ""; return; }
      if (isBoard) { const i = boards.findIndex(function (b) { return "b" + b.id === current; }); w.textContent = (boards[i] && boards[i].title) || "Blackboard"; }
      else w.textContent = "Page " + current.slice(1) + " of " + numPages;
      back.hidden = !isBoard || !pdf || follow; back.textContent = "← Back to PDF page " + lastPage.slice(1);
      root.querySelector('[data-act="prev"]').disabled = follow || isBoard || current === "p1";
      root.querySelector('[data-act="next"]').disabled = follow || isBoard || +current.slice(1) >= numPages;
      root.querySelector('[data-act="prev"]').hidden = root.querySelector('[data-act="next"]').hidden = isBoard;
      $(".tb-follow").hidden = !follow;
    }
    // The sheet keeps the page's shape; zoom 1 fits the width of the view.
    function layout() {
      const r = +sheet.dataset.ratio || 0.5625, avail = Math.max(240, stage.clientWidth - 24), maxH = Math.max(240, stage.clientHeight - 24);
      let w = avail * zoom;
      if (zoom === 1 && w * r > maxH && current && current[0] === "b") w = maxH / r;
      sheet.style.width = Math.round(w) + "px"; sheet.style.height = Math.round(w * r) + "px";
      $(".tb-zoom").textContent = Math.round(zoom * 100) + "%";
    }
    async function renderPage(page) {
      const seq = ++renderSeq;
      if (renderTask) { try { renderTask.cancel(); } catch (e) {} }
      const cssW = parseFloat(sheet.style.width) || 800, dpr = Math.min(2, window.devicePixelRatio || 1);
      const vp1 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: (cssW * dpr) / vp1.width });
      const off = document.createElement("canvas"); off.width = Math.round(vp.width); off.height = Math.round(vp.height);
      renderTask = page.render({ canvasContext: off.getContext("2d"), viewport: vp });
      try { await renderTask.promise; } catch (e) { return; }
      if (seq !== renderSeq) return;
      pdfCanvas.width = off.width; pdfCanvas.height = off.height; pdfCanvas.getContext("2d").drawImage(off, 0, 0);
    }
    let resizeT = null;
    function relayout() { clearTimeout(resizeT); resizeT = setTimeout(function () { layout(); if (current && current[0] === "p" && pdf) pdf.getPage(+current.slice(1)).then(renderPage); }, 120); }
    const ro = "ResizeObserver" in window ? new ResizeObserver(relayout) : null;
    if (ro) ro.observe(stage); else window.addEventListener("resize", relayout);

    // ---------------- tools
    function applyTool() {
      if (!board) return;
      board.settings.tool = tool; board.settings.color = color; board.settings.size = size; board.settings.readOnly = !canWrite;
    }
    function setColor(c) {
      color = c;
      root.querySelectorAll(".tb-color").forEach(function (b) { b.setAttribute("aria-checked", String(b.dataset.color === c)); });
      $(".tb-color-input").value = c; applyTool();
    }
    function tools() {
      $(".tb-tools").hidden = !canWrite;
      root.querySelector('[data-act="redo"]').disabled = !board || !board.canRedo();
      root.classList.toggle("tb-readonly", !canWrite);
    }
    root.addEventListener("click", async function (e) {
      const t = e.target.closest("[data-tool]");
      if (t) { tool = t.dataset.tool; root.querySelectorAll("[data-tool]").forEach(function (b) { b.setAttribute("aria-pressed", String(b === t)); }); applyTool(); return; }
      const c = e.target.closest(".tb-color");
      if (c) { setColor(c.dataset.color); if (current && current[0] === "b") boardColor = c.dataset.color; return; }
      const g = e.target.closest("[data-go]");
      if (g && !follow) { go(g.dataset.go); return; }
      if (e.target.closest(".tb-addboard")) { addBoard(); return; }
      const a = e.target.closest("[data-act]"); if (!a || a.disabled) return;
      const act = a.dataset.act;
      if (act === "prev" && current && current[0] === "p") go("p" + (+current.slice(1) - 1));
      if (act === "next" && current && current[0] === "p") go("p" + (+current.slice(1) + 1));
      if (act === "back") go(lastPage);
      if (act === "zoom-in" || act === "zoom-out" || act === "zoom-fit") {
        zoom = act === "zoom-fit" ? 1 : Math.max(0.5, Math.min(3, Math.round((zoom + (act === "zoom-in" ? 0.25 : -0.25)) * 100) / 100));
        layout(); if (current && current[0] === "p") pdf.getPage(+current.slice(1)).then(renderPage);
      }
      if (!board || !canWrite) return;
      if (act === "undo") { const idv = board.undoMine(); if (idv) { surfaces[current] = board.getState(); if (opts.onRemove) opts.onRemove(current, idv); if (opts.onChange) opts.onChange(); } tools(); }
      if (act === "redo") { const s = board.redoMine(); if (s) { surfaces[current] = board.getState(); if (opts.onStroke) opts.onStroke(current, s); if (opts.onChange) opts.onChange(); } tools(); }
      if (act === "insert-text" || act === "insert-math") {
        const kind = act === "insert-math" ? "math" : "text", txt = await ask(kind); if (!txt) return;
        const sz = board.size(), s = { tool: kind, color: color, size: size, x: Math.round(sz.width * 0.1), y: Math.round(sz.height * 0.1 + Math.random() * sz.height * 0.6) };
        if (kind === "math") s.tex = txt; else s.text = txt;
        board.addLocal(s);
      }
      if (act === "clear") {
        if (!(await confirmBox(current[0] === "b" ? "Clear everything on this blackboard?" : "Clear the notes on this page? The PDF itself isn't changed.", "Clear"))) return;
        board.clear(); surfaces[current] = []; if (opts.onClear) opts.onClear(current); if (opts.onChange) opts.onChange(); tools();
      }
    });
    root.addEventListener("input", function (e) {
      if (e.target.classList.contains("tb-size-input")) { size = +e.target.value; applyTool(); }
      if (e.target.classList.contains("tb-color-input")) { color = e.target.value; root.querySelectorAll(".tb-color").forEach(function (b) { b.setAttribute("aria-checked", "false"); }); applyTool(); }
    });
    root.addEventListener("change", function (e) {
      if (e.target.classList.contains("tb-labels-input")) { labels = e.target.checked; if (board) { board.settings.labels = labels; board.redraw(); } }
    });
    root.addEventListener("keydown", function (e) {
      if (e.target.closest("dialog, input, textarea")) return;
      if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "y" || e.key === "Z")) { e.preventDefault(); root.querySelector('[data-act="' + (e.key === "y" || e.shiftKey ? "redo" : "undo") + '"]').click(); }
      if (!follow && current && current[0] === "p" && (e.key === "PageDown" || e.key === "PageUp")) { e.preventDefault(); root.querySelector('[data-act="' + (e.key === "PageDown" ? "next" : "prev") + '"]').click(); }
    });

    function addBoard(bid, title, quiet) {
      if (boards.length >= 50) return null;
      const b = { id: bid || rid(), title: (title || "Blackboard " + (boards.length + 1)).slice(0, 80) };
      if (boards.some(function (x) { return x.id === b.id; })) return b;
      boards.push(b); surfaces["b" + b.id] = surfaces["b" + b.id] || [];
      if (!quiet) { if (opts.onBoardAdd) opts.onBoardAdd(b); if (opts.onChange) opts.onChange(); go("b" + b.id); }
      else drawRail();
      return b;
    }
    function setNotes(n) {
      n = n || {};
      Object.keys(surfaces).forEach(function (k) { delete surfaces[k]; });
      Object.keys(n.pages || {}).forEach(function (p) { if (/^\d{1,4}$/.test(p) && Array.isArray(n.pages[p])) surfaces["p" + p] = n.pages[p].filter(Whiteboard.validStroke); });
      boards = (Array.isArray(n.boards) ? n.boards : []).filter(function (b) { return b && /^[A-Za-z0-9_-]{1,40}$/.test(b.id); }).slice(0, 50).map(function (b) {
        surfaces["b" + b.id] = (b.strokes || []).filter(Whiteboard.validStroke); return { id: b.id, title: String(b.title || "").slice(0, 80) }; });
      if (board && current) board.setState(strokesOf(current));
      drawRail();
    }
    function getNotes() {
      saveCurrent();
      const pages = {};
      Object.keys(surfaces).forEach(function (k) { if (k[0] === "p" && surfaces[k].length) pages[k.slice(1)] = surfaces[k]; });
      return { pages: pages, boards: boards.map(function (b) { return { id: b.id, title: b.title, strokes: surfaces["b" + b.id] || [] }; }) };
    }

    // ---------------- start
    (async function start() {
      try {
        if (opts.loadPdf) {
          const buf = await opts.loadPdf();
          if (buf) { pdf = await openPdf(buf); numPages = pdf.numPages; }
        }
        setNotes(opts.notes);
        if (!pdf && !boards.length) addBoard(null, "Blackboard 1", true);
        loading.hidden = true;
        await go(key(opts.startSurface) || (pdf ? "p1" : "b" + boards[0].id), true);
        if (opts.onReady) opts.onReady(T);
      } catch (e) {
        loading.textContent = "This PDF couldn't be opened: " + (e && e.message ? e.message : "unknown error");
        loading.classList.add("tb-error");
        if (opts.onError) opts.onError(e);
      }
    })();
    tools();

    Object.assign(T, {
      go: go, current: function () { return current; }, numPages: function () { return numPages; }, boards: function () { return boards.slice(); },
      addBoard: addBoard, getNotes: getNotes, setNotes: setNotes,
      // Remote changes (from the meeting). Strokes for another surface are kept for when it's opened.
      addRemote: function (s, stroke) {
        s = key(s); if (!s || !Whiteboard.validStroke(stroke)) return false;
        const list = strokesOf(s); if (list.some(function (x) { return x.id === stroke.id; })) return false;
        if (list.length >= 5000) list.shift();
        list.push(stroke);
        if (s === current && board) board.addRemote(stroke);
        return true;
      },
      remove: function (s, sid) { s = key(s); if (!s) return; surfaces[s] = strokesOf(s).filter(function (x) { return x.id !== sid; }); if (s === current && board) board.remove(sid); },
      removeBy: function (by) { Object.keys(surfaces).forEach(function (k) { surfaces[k] = surfaces[k].filter(function (x) { return x.by !== by; }); }); if (board) board.removeBy(by); },
      clear: function (s) { s = key(s); if (!s) return; surfaces[s] = []; if (s === current && board) board.clear(); },
      surfaceStrokes: function (s) { saveCurrent(); return strokesOf(key(s) || current).slice(); },
      setCanWrite: function (v) { canWrite = !!v; applyTool(); tools(); drawRail(); },
      setFollow: function (v) { follow = !!v; drawRail(); where(); },
      setLabels: function (v) { labels = !!v; $(".tb-labels-input").checked = labels; if (board) { board.settings.labels = labels; board.redraw(); } },
      redraw: function () { if (board) board.redraw(); },
      // Text of a PDF page, for "Ask AI about this page".
      pageText: async function (n) {
        if (!pdf) return "";
        const page = await pdf.getPage(n || (current && current[0] === "p" ? +current.slice(1) : +lastPage.slice(1)));
        const tc = await page.getTextContent();
        return tc.items.map(function (it) { return it.str + (it.hasEOL ? "\n" : " "); }).join("").replace(/[ \t]+/g, " ").trim().slice(0, 12000);
      },
      lastPage: function () { return lastPage; },
      exportPNG: function (name) { if (board) board.exportPNG(name, current && current[0] === "p" ? pdfCanvas : null); },
      destroy: function () { if (ro) ro.disconnect(); else window.removeEventListener("resize", relayout); if (pdf) pdf.destroy(); root.innerHTML = ""; }
    });
    return T;
  }

  window.TeachBoard = { create: create, openPdf: openPdf };
})();

/* "Ask AI about this page": explain, summarise, translate, practice questions, step-by-step help.
 * The page text comes from PDF.js in the browser; the server sends it to the AI Tutor as material only. */
(function () {
  "use strict";
  const LANGS = [["en", "English"], ["fr", "Français"], ["es", "Español"], ["ar", "العربية"], ["pt", "Português"], ["zh", "中文"], ["de", "Deutsch"], ["it", "Italiano"], ["ru", "Русский"], ["hi", "हिन्दी"]];
  const MODES = [["explain", "Explain"], ["summarize", "Summarize"], ["translate", "Translate"], ["practice", "Practice questions"], ["steps", "Step by step"]];
  let seq = 0;
  function mount(el, opts) {
    const id = "tai" + (++seq);
    let lang = "en"; try { lang = localStorage.getItem("ssc.ai.lang") || (navigator.language || "en").slice(0, 2); } catch (e) {}
    if (!LANGS.some(function (l) { return l[0] === lang; })) lang = "en";
    el.classList.add("tai");
    el.innerHTML = '<h2 class="h4" id="' + id + '-h">Ask AI about this page</h2>' +
      '<p class="hint" id="' + id + '-p"></p>' +
      '<label for="' + id + '-f">What do you want help with? <span class="hint">(optional)</span></label>' +
      '<textarea id="' + id + '-f" class="input" rows="3" maxlength="2000" placeholder="Type or paste a question, a sentence or a problem from the page"></textarea>' +
      '<label for="' + id + '-l">Answer in</label><select id="' + id + '-l" class="input input-sm">' + LANGS.map(function (l) { return '<option value="' + l[0] + '"' + (l[0] === lang ? " selected" : "") + ' lang="' + l[0] + '">' + l[1] + "</option>"; }).join("") + "</select>" +
      '<div class="tai-modes" role="group" aria-labelledby="' + id + '-h">' + MODES.map(function (m) { return '<button type="button" class="btn btn-outline btn-sm" data-mode="' + m[0] + '">' + m[1] + "</button>"; }).join("") + "</div>" +
      '<div class="tai-out" id="' + id + '-o" aria-live="polite"></div>';
    const out = el.querySelector(".tai-out"), info = el.querySelector("#" + id + "-p");
    const paint = function () { const n = opts.pageNo(); info.textContent = n ? "About page " + n + " of the PDF." : "Open a PDF page to ask about it. On a blackboard, type your question above."; };
    paint();
    el.querySelector("select").addEventListener("change", function (e) { lang = e.target.value; try { localStorage.setItem("ssc.ai.lang", lang); } catch (x) {} });
    el.addEventListener("click", async function (e) {
      const b = e.target.closest("[data-mode]"); if (!b) return;
      const focus = el.querySelector("textarea").value.trim();
      el.querySelectorAll("[data-mode]").forEach(function (x) { x.disabled = true; });
      out.textContent = ""; const wait = document.createElement("p"); wait.className = "hint"; wait.setAttribute("role", "status"); wait.textContent = "The AI Tutor is thinking…"; out.appendChild(wait);
      try {
        const page = opts.pageNo() ? await opts.pageText() : "";
        const r = await window.SSCServer.call("/api/teach/ai", { json: { mode: b.dataset.mode, page: page, focus: focus, lang: lang, page_no: opts.pageNo() || null } });
        out.textContent = "";
        const h = document.createElement("h3"); h.className = "h5"; h.textContent = r.title || b.textContent; out.appendChild(h);
        const ol = document.createElement(b.dataset.mode === "summarize" ? "ul" : "ol"); ol.setAttribute("dir", "auto"); ol.lang = lang;
        r.steps.forEach(function (s) { const li = document.createElement("li"); li.textContent = s; ol.appendChild(li); });
        if (r.steps.length) out.appendChild(ol);
        (r.questions || []).forEach(function (q, i) {
          const d = document.createElement("details"); d.className = "tai-q"; d.lang = lang;
          const sm = document.createElement("summary"); sm.textContent = (i + 1) + ". " + q.q; d.appendChild(sm);
          const a = document.createElement("p"); a.textContent = "Answer: " + q.answer; d.appendChild(a);
          if (q.why) { const w = document.createElement("p"); w.className = "hint"; w.textContent = q.why; d.appendChild(w); }
          out.appendChild(d);
        });
        const note = document.createElement("p"); note.className = "hint"; note.textContent = "AI answers can be wrong. Check with your tutor." + (r.remaining != null ? " " + r.remaining + " AI questions left today." : ""); out.appendChild(note);
      } catch (x) {
        out.textContent = ""; const p = document.createElement("p"); p.className = "notice notice-warn"; p.setAttribute("role", "alert"); p.textContent = x.message || "The AI Tutor couldn't answer."; out.appendChild(p);
      } finally { el.querySelectorAll("[data-mode]").forEach(function (x) { x.disabled = false; }); }
    });
    return { refresh: paint };
  }
  window.TeachAI = { mount: mount };
})();

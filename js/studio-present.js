/* Teaching Studio: Presentation studio (slides with speaker notes, presenter view, PDF presentation mode,
 * screen-share checklist) and saved whiteboards with math drawing tools (grid, axes, line, rectangle,
 * circle). Both are private to the tutor; they can be opened inside the tutor's own meetings. */
(function () {
  "use strict";
  const APP = window.SSCApp, DB = window.SSCDB, C = window.SSCStudio, SA = window.SSCStudioApp;
  if (!APP || !C || !SA) return;
  const esc = SSC.esc, st = APP.state, fmt = APP.fmt, el = C.el;
  const LAYOUTS = [["title", "Title slide"], ["content", "Title and text"], ["image", "Picture"], ["math", "Equation"], ["question", "Question"]];

  // ---------------------------------------------------------------- slides: drawing
  // Draws one slide into box. Speaker notes are never drawn on the slide.
  function drawSlide(box, s, files) {
    box.textContent = "";
    box.className = "slide layout-" + (s.layout || "content") + (box.id === "pv-slide" ? " present-slide" : box.id === "pv-next" ? " present-next" : "");
    if (s.title) box.appendChild(el(s.layout === "title" ? "h2" : "h3", { className: "slide-title", dir: "auto" }, s.title));
    if (s.layout === "math" && s.tex) { const m = el("div", { className: "slide-math" }); m.appendChild(C.math(s.tex)); box.appendChild(m); }
    if (s.layout === "question") {
      if (s.prompt) box.appendChild(el("p", { className: "slide-q", dir: "auto" }, s.prompt));
      const ol = el("ol", { className: "slide-opts", type: "A" }); (s.options || []).forEach(function (o) { ol.appendChild(el("li", { dir: "auto" }, o)); }); box.appendChild(ol);
    }
    if (s.layout === "image") {
      const r = s.resource_id && files[s.resource_id];
      const fig = el("figure", { className: "slide-fig" }), img = el("img", { alt: s.alt || "" });
      fig.appendChild(img); box.appendChild(fig);
      if (r) C.blobUrl(r, SA.load).then(function (u) { img.src = u; }).catch(function () { img.replaceWith(el("p", { className: "hint" }, "Picture not available.")); });
      else img.replaceWith(el("p", { className: "hint" }, "No picture chosen."));
    }
    if (s.html && s.layout !== "question") { const t = el("div", { className: "slide-text", dir: "auto" }); C.setSafe(t, s.html); box.appendChild(t); }
  }
  const textOf = function (html) { const d = document.createElement("div"); C.setSafe(d, html); return d.textContent || ""; };
  function fromLesson(L) {
    const slides = [{ id: SA.bid(), layout: "title", title: L.title, html: (L.objectives || []).length ? "<ul>" + L.objectives.map(function (o) { return "<li>" + esc(o) + "</li>"; }).join("") + "</ul>" : "", notes: "" }];
    (L.content.sections || []).forEach(function (sec) {
      let html = "", notes = [];
      (sec.blocks || []).forEach(function (b) {
        if (b.type === "heading") html += "<p><b>" + esc(b.text) + "</b></p>";
        if (b.type === "text" || b.type === "summary") html += C.sanitize(b.html);
        if (b.type === "objectives") html += "<ul>" + (b.items || []).map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>";
        if (b.type === "note") notes.push(b.text);
        if (b.type === "math") slides.push({ id: SA.bid(), layout: "math", title: sec.title, tex: b.tex, notes: "" });
        if (b.type === "image") slides.push({ id: SA.bid(), layout: "image", title: b.caption || sec.title, resource_id: b.resource_id, alt: b.alt || "", notes: "" });
        if (b.type === "question") slides.push({ id: SA.bid(), layout: "question", title: sec.title, prompt: b.prompt, options: b.options,
          notes: (b.correct != null && b.options[b.correct] != null ? "Answer: " + b.options[b.correct] + ". " : "") + (b.explanation || "") });
      });
      if (html || notes.length) slides.push({ id: SA.bid(), layout: "content", title: sec.title, html: html.slice(0, 20000), notes: notes.join("\n") });
    });
    if (L.summary) slides.push({ id: SA.bid(), layout: "content", title: "Summary", html: "<p>" + esc(L.summary) + "</p>", notes: "" });
    return slides.slice(0, 150);
  }

  // ---------------------------------------------------------------- presentation list
  SA.views.present = async function (main) {
    const [ps, ls] = await Promise.all([DB.select("studio_presentations", "select=id,title,lesson_id,updated_at,slides&owner_id=eq." + st.me.id + "&order=updated_at.desc"), SA.lessons()]);
    const lname = {}; ls.forEach(function (l) { lname[l.id] = l.title; });
    main.innerHTML = '<h2 class="h3">Presentation studio</h2><p class="hint">Make slides for a lesson, with notes only you see. Present them full screen, or open them in your meeting.</p>' +
      '<div class="row mb-20"><button class="btn btn-primary" type="button" data-pr="new">+ New presentation</button>' +
      (ls.length ? '<label class="sr-only" for="pr-lesson">Lesson</label><select class="input" id="pr-lesson">' + ls.filter(function (l) { return !l.archived; }).map(function (l) { return '<option value="' + esc(l.id) + '">' + esc(l.title) + "</option>"; }).join("") + '</select><button class="btn btn-outline" type="button" data-pr="from">Build slides from this lesson</button>' : "") +
      '<button class="btn btn-outline" type="button" data-pr="pdf">Present a PDF</button></div>' +
      (ps.length ? '<ul class="plain-list">' + ps.map(function (p) {
        return '<li><a href="#tutor/studio/p-' + esc(p.id) + '">' + esc(p.title) + '</a> <span class="hint">· ' + (p.slides || []).length + " slides" + (p.lesson_id && lname[p.lesson_id] ? " · " + esc(lname[p.lesson_id]) : "") + " · " + esc(fmt(p.updated_at)) + "</span> " +
          '<button class="btn btn-outline btn-sm" type="button" data-pr="show" data-id="' + esc(p.id) + '" aria-label="Present ' + esc(p.title) + '">▶ Present</button> <button class="btn btn-ghost btn-sm text-danger" type="button" data-pr="del" data-id="' + esc(p.id) + '" aria-label="Delete ' + esc(p.title) + '">Delete</button></li>';
      }).join("") + "</ul>" : APP.empty("No presentations yet.")) +
      '<div class="mt-20">' + APP.card("Before you share your screen", '<ul class="check-list">' +
        "<li>Close tabs and apps with private information (email, messages, other students' work).</li><li>Turn on Do Not Disturb so notifications don't pop up.</li>" +
        "<li>Open your slides or PDF here first, then share only this tab or window, not your whole screen.</li><li>Check that text is big enough: press ▶ Present to go full screen.</li>" +
        "<li>Have your notes open in presenter view on a second screen if you have one.</li></ul>") + "</div>";
    main.addEventListener("click", async function (e) {
      const b = e.target.closest("[data-pr]"); if (!b) return;
      const a = b.dataset.pr;
      if (a === "new" || a === "from") {
        await APP.act(async function () {
          let slides = [{ id: SA.bid(), layout: "title", title: "New presentation", html: "", notes: "" }], title = "Untitled presentation", lid = null;
          if (a === "from") {
            lid = main.querySelector("#pr-lesson").value;
            const L = (await DB.select("studio_lessons", "select=title,objectives,summary,content&id=eq." + lid))[0];
            slides = fromLesson(L); title = ("Slides: " + L.title).slice(0, 160);
          }
          const row = await DB.insert("studio_presentations", { title: title, slides: slides, lesson_id: lid });
          SA.go("p-" + row.id);
        }, a === "from" ? "Slides built from the lesson. Check them before presenting." : null);
      }
      if (a === "show") { const p = ps.find(function (x) { return x.id === b.dataset.id; }); present(p.slides || [], await filesMap()); }
      if (a === "pdf") { const r = await SA.pickResource(["pdf"]); if (r) presentPdf(r); }
      if (a === "del") {
        const p = ps.find(function (x) { return x.id === b.dataset.id; });
        if (!(await APP.ask("Delete the presentation “" + p.title + "”? This can't be undone.", { confirmLabel: "Delete presentation" }))) return;
        if (await APP.act(function () { return DB.remove("studio_presentations", "id=eq." + p.id); }, "Deleted.")) APP.rerender();
      }
    });
  };
  async function filesMap() { const m = {}; (await SA.resources()).forEach(function (r) { m[r.id] = r; }); return m; }

  // ---------------------------------------------------------------- slide editor
  SA.views.slides = async function (main, id) {
    const [rows, files] = await Promise.all([DB.select("studio_presentations", "select=*&id=eq." + id), filesMap()]);
    const P = rows[0];
    if (!P) { main.innerHTML = APP.empty("This presentation wasn't found."); return; }
    let cur = 0, saveT = null, dirty = false;
    const slides = P.slides || [];
    if (!slides.length) slides.push({ id: SA.bid(), layout: "title", title: "", html: "", notes: "" });
    main.innerHTML = '<p><a href="#tutor/studio/present">← All presentations</a></p>' +
      '<div class="ed-bar"><div class="field ed-title"><label for="pt-title">Presentation title</label><input class="input input-lg" id="pt-title" maxlength="160" value="' + esc(P.title) + '"></div>' +
      '<div class="ed-tools"><button class="btn btn-primary btn-sm" type="button" data-sl="present">▶ Present</button><button class="btn btn-outline btn-sm" type="button" data-sl="save">Save</button></div>' +
      '<p class="ed-status" id="pt-status" role="status" aria-live="polite">Saved.</p></div>' +
      '<div class="slides-layout"><nav class="slide-list" aria-label="Slides"><ol id="sl-list"></ol><button class="btn btn-outline btn-sm" type="button" data-sl="add">+ Add slide</button></nav>' +
      '<div class="slide-edit" id="sl-edit"></div></div>';
    const list = main.querySelector("#sl-list"), edit = main.querySelector("#sl-edit"), status = main.querySelector("#pt-status");
    function save() {
      clearTimeout(saveT); status.textContent = "Saving…";
      return DB.update("studio_presentations", "id=eq." + P.id, { title: main.querySelector("#pt-title").value.trim().slice(0, 160) || "Untitled presentation", slides: slides, updated_at: new Date().toISOString() })
        .then(function () { dirty = false; status.textContent = "Saved."; })
        .catch(function (e) { status.textContent = "Not saved: " + e.message; status.classList.add("st-error"); });
    }
    function changed() { dirty = true; status.classList.remove("st-error"); status.textContent = "Unsaved changes…"; clearTimeout(saveT); saveT = setTimeout(save, 1500); }
    st.cleanup = function () { if (dirty) save(); };
    function drawList(focus) {
      list.innerHTML = slides.map(function (s, i) {
        return '<li class="' + (i === cur ? "on" : "") + '"><button class="slide-thumb" type="button" data-sl="go" data-i="' + i + '"' + (i === cur ? ' aria-current="true"' : "") + '><span class="n">' + (i + 1) + '</span> <span dir="auto">' + esc(s.title || (LAYOUTS.find(function (l) { return l[0] === s.layout; }) || ["", "Slide"])[1]) + "</span></button>" +
          '<span class="slide-thumb-tools"><button class="icon-btn" type="button" data-sl="up" data-i="' + i + '"' + (i === 0 ? " disabled" : "") + ' aria-label="Move slide ' + (i + 1) + ' up">↑</button><button class="icon-btn" type="button" data-sl="down" data-i="' + i + '"' + (i === slides.length - 1 ? " disabled" : "") + ' aria-label="Move slide ' + (i + 1) + ' down">↓</button>' +
          '<button class="icon-btn" type="button" data-sl="del" data-i="' + i + '"' + (slides.length < 2 ? " disabled" : "") + ' aria-label="Delete slide ' + (i + 1) + '">🗑</button></span></li>';
      }).join("");
      if (focus) { const t = list.querySelector(focus); if (t) t.focus(); }
    }
    function drawEdit() {
      const s = slides[cur];
      edit.innerHTML = '<div class="form-grid"><div class="field"><label for="se-layout">Layout</label><select class="input" id="se-layout" data-se="layout">' + SA.opts(LAYOUTS, s.layout) + "</select></div>" +
        '<div class="field"><label for="se-title">Title</label><input class="input" id="se-title" maxlength="200" data-se="title" value="' + esc(s.title || "") + '" dir="auto"></div>' +
        (s.layout === "math" ? '<div class="field full"><label for="se-tex">Equation (LaTeX)</label><input class="input mono" id="se-tex" maxlength="500" data-se="tex" value="' + esc(s.tex || "") + '" spellcheck="false"></div>' : "") +
        (s.layout === "question" ? '<div class="field full"><label for="se-q">Question</label><textarea class="input" id="se-q" rows="2" data-se="prompt" dir="auto">' + esc(s.prompt || "") + '</textarea></div><div class="field full"><label for="se-opts">Answers (one per line)</label><textarea class="input" id="se-opts" rows="4" data-se="options" dir="auto">' + esc((s.options || []).join("\n")) + "</textarea></div>" : "") +
        (s.layout === "image" ? '<div class="field full"><span class="label">Picture</span> <span>' + esc(s.resource_id && files[s.resource_id] ? files[s.resource_id].name : "None") + '</span> <button class="btn btn-outline btn-sm" type="button" data-sl="pick">Choose from library</button></div><div class="field full"><label for="se-alt">Picture description</label><input class="input" id="se-alt" maxlength="300" data-se="alt" value="' + esc(s.alt || "") + '"></div>' : "") +
        (s.layout !== "question" && s.layout !== "math" ? '<div class="field full"><label for="se-html">Text</label><div class="rt-area input" contenteditable="true" role="textbox" aria-multiline="true" id="se-html" aria-label="Slide text" data-se-rich dir="auto"></div><p class="hint">Use short points. Paste from another document is cleaned of styles.</p></div>' : "") +
        '<div class="field full"><label for="se-notes">Speaker notes (only you see them)</label><textarea class="input" id="se-notes" rows="3" maxlength="4000" data-se="notes" dir="auto">' + esc(s.notes || "") + "</textarea></div></div>" +
        '<h3 class="h4">Preview</h3><div class="slide-stage"><div id="se-preview"></div></div>';
      const r = edit.querySelector("[data-se-rich]"); if (r) C.setSafe(r, s.html || "");
      drawSlide(edit.querySelector("#se-preview"), s, files);
    }
    drawList(); drawEdit();
    main.querySelector("#pt-title").addEventListener("input", changed);
    edit.addEventListener("input", function (e) {
      const s = slides[cur], k = e.target.dataset.se;
      if (k && k !== "layout") s[k] = k === "options" ? SA.lines(e.target.value).slice(0, 6) : e.target.value;
      if (e.target.hasAttribute("data-se-rich")) s.html = C.sanitize(e.target.innerHTML);
      if (k === "title") drawList();
      drawSlide(edit.querySelector("#se-preview"), s, files); changed();
    });
    edit.addEventListener("paste", function (e) {
      if (!e.target.closest("[data-se-rich]")) return;
      C.pasteInto(e.target.closest("[data-se-rich]"), e);
      e.target.closest("[data-se-rich]").dispatchEvent(new Event("input", { bubbles: true }));
    });
    edit.addEventListener("change", function (e) { if (e.target.dataset.se === "layout") { slides[cur].layout = e.target.value; changed(); drawEdit(); drawList(); edit.querySelector("#se-layout").focus(); } });
    main.addEventListener("click", async function (e) {
      const b = e.target.closest("[data-sl]"); if (!b || b.disabled) return;
      const a = b.dataset.sl, i = +b.dataset.i;
      if (a === "go") { cur = i; drawList('[data-sl="go"][data-i="' + i + '"]'); drawEdit(); }
      if (a === "add") { slides.splice(cur + 1, 0, { id: SA.bid(), layout: "content", title: "", html: "", notes: "" }); cur++; changed(); drawList(); drawEdit(); edit.querySelector("#se-title").focus(); }
      if (a === "up" || a === "down") { const j = i + (a === "up" ? -1 : 1); const [m] = slides.splice(i, 1); slides.splice(j, 0, m); cur = j; changed(); drawList('[data-sl="' + a + '"][data-i="' + j + '"]'); drawEdit(); }
      if (a === "del") { if (!(await APP.ask("Delete slide " + (i + 1) + "?", { confirmLabel: "Delete slide" }))) return; slides.splice(i, 1); cur = Math.min(cur, slides.length - 1); changed(); drawList(); drawEdit(); }
      if (a === "pick") { const r = await SA.pickResource(["image"]); if (r) { files[r.id] = r; slides[cur].resource_id = r.id; if (!slides[cur].alt) slides[cur].alt = r.description || ""; changed(); drawEdit(); } }
      if (a === "save") { await save(); APP.toast("Saved."); }
      if (a === "present") { if (dirty) await save(); present(slides, files, cur); }
    });
  };

  // ---------------------------------------------------------------- present (full screen, presenter view)
  function present(slides, files, start) {
    if (!slides.length) { APP.toast("This presentation has no slides."); return; }
    let i = start || 0, presenter = false;
    const opener = document.activeElement;
    const ov = el("div", { className: "present", role: "dialog", "aria-modal": "true", "aria-label": "Presentation" });
    ov.innerHTML = '<div class="present-stage"><div class="present-slide" id="pv-slide"></div></div>' +
      '<aside class="present-notes" id="pv-notes" hidden aria-label="Presenter view"><h2 class="h4">Notes</h2><p id="pv-note" dir="auto"></p><h3 class="h4">Next</h3><div class="present-next" id="pv-next"></div></aside>' +
      '<div class="present-bar"><button class="btn btn-ghost btn-sm" type="button" data-pv="prev" aria-label="Previous slide">◀</button><span id="pv-count" aria-live="polite"></span>' +
      '<button class="btn btn-ghost btn-sm" type="button" data-pv="next" aria-label="Next slide">▶</button><button class="btn btn-ghost btn-sm" type="button" data-pv="notes" aria-pressed="false">Presenter view</button>' +
      '<button class="btn btn-ghost btn-sm" type="button" data-pv="exit">Exit (Esc)</button></div>';
    document.body.appendChild(ov);
    const inert = Array.from(document.body.children).filter(function (x) { return x !== ov && !x.inert; });
    inert.forEach(function (x) { x.inert = true; });
    function draw() {
      drawSlide(ov.querySelector("#pv-slide"), slides[i], files);
      ov.querySelector("#pv-count").textContent = "Slide " + (i + 1) + " of " + slides.length;
      ov.querySelector("#pv-note").textContent = slides[i].notes || "No notes for this slide.";
      const nx = ov.querySelector("#pv-next"); if (slides[i + 1]) drawSlide(nx, slides[i + 1], files); else { nx.textContent = "End of the presentation."; nx.className = "present-next"; }
    }
    function close() {
      document.removeEventListener("keydown", key, true);
      if (document.fullscreenElement) document.exitFullscreen().catch(function () {});
      inert.forEach(function (x) { x.inert = false; });
      ov.remove(); if (opener && document.contains(opener)) opener.focus();
    }
    function key(e) {
      if (e.key === "Escape") { e.preventDefault(); close(); }
      else if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") { e.preventDefault(); if (i < slides.length - 1) { i++; draw(); } }
      else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); if (i > 0) { i--; draw(); } }
      else if (e.key === "Home") { i = 0; draw(); } else if (e.key === "End") { i = slides.length - 1; draw(); }
    }
    document.addEventListener("keydown", key, true);
    ov.addEventListener("click", function (e) {
      const b = e.target.closest("[data-pv]"); if (!b) return;
      if (b.dataset.pv === "prev" && i > 0) { i--; draw(); }
      if (b.dataset.pv === "next" && i < slides.length - 1) { i++; draw(); }
      if (b.dataset.pv === "notes") { presenter = !presenter; ov.classList.toggle("with-notes", presenter); ov.querySelector("#pv-notes").hidden = !presenter; b.setAttribute("aria-pressed", String(presenter)); }
      if (b.dataset.pv === "exit") close();
    });
    document.addEventListener("fullscreenchange", function fc() { if (!document.fullscreenElement && !document.contains(ov)) document.removeEventListener("fullscreenchange", fc); });
    if (ov.requestFullscreen) ov.requestFullscreen().catch(function () {});
    draw();
    ov.querySelector('[data-pv="next"]').focus();
  }
  async function presentPdf(r) {
    const opener = document.activeElement;
    const ov = el("div", { className: "present present-pdf", role: "dialog", "aria-modal": "true", "aria-label": "PDF presentation: " + r.name });
    ov.innerHTML = '<p class="hint" role="status">Loading…</p><div class="present-bar"><span dir="auto">' + esc(r.name) + '</span><button class="btn btn-ghost btn-sm" type="button" data-pv="exit">Exit (Esc)</button></div>';
    document.body.appendChild(ov);
    const inert = Array.from(document.body.children).filter(function (x) { return x !== ov && !x.inert; });
    inert.forEach(function (x) { x.inert = true; });
    function close() { document.removeEventListener("keydown", key, true); if (document.fullscreenElement) document.exitFullscreen().catch(function () {}); inert.forEach(function (x) { x.inert = false; }); ov.remove(); if (opener) opener.focus(); }
    function key(e) { if (e.key === "Escape") { e.preventDefault(); close(); } }
    document.addEventListener("keydown", key, true);
    ov.querySelector('[data-pv="exit"]').addEventListener("click", close);
    if (ov.requestFullscreen) ov.requestFullscreen().catch(function () {});
    try {
      const u = await C.blobUrl(r, SA.load);
      ov.querySelector("[role=status]").replaceWith(el("iframe", { src: u + "#view=Fit&toolbar=0", title: r.name, className: "present-frame" }));
    } catch (e) { ov.querySelector("[role=status]").textContent = "The PDF couldn't be opened: " + e.message; }
  }

  // ---------------------------------------------------------------- whiteboards
  SA.views.board = async function (main) {
    const bs = await DB.select("studio_boards", "select=id,title,lesson_id,updated_at&owner_id=eq." + st.me.id + "&order=updated_at.desc");
    main.innerHTML = '<h2 class="h3">Whiteboard</h2><p class="hint">Prepare boards before class (worked examples, graphs, diagrams) and open them in your meeting, where students see them live.</p>' +
      '<p><button class="btn btn-primary" type="button" id="wb-new">+ New board</button></p>' +
      (bs.length ? '<ul class="plain-list">' + bs.map(function (b) { return '<li><a href="#tutor/studio/w-' + esc(b.id) + '">' + esc(b.title) + '</a> <span class="hint">· ' + esc(fmt(b.updated_at)) + '</span> <button class="btn btn-ghost btn-sm text-danger" type="button" data-wb-del="' + esc(b.id) + '" aria-label="Delete ' + esc(b.title) + '">Delete</button></li>'; }).join("") + "</ul>" : APP.empty("No saved boards yet."));
    main.addEventListener("click", async function (e) {
      if (e.target.id === "wb-new") await APP.act(async function () { const r = await DB.insert("studio_boards", { title: "Untitled board", strokes: [] }); SA.go("w-" + r.id); });
      const d = e.target.closest("[data-wb-del]");
      if (d) {
        const b = bs.find(function (x) { return x.id === d.dataset.wbDel; });
        if (!(await APP.ask("Delete the board “" + b.title + "”? This can't be undone.", { confirmLabel: "Delete board" }))) return;
        if (await APP.act(function () { return DB.remove("studio_boards", "id=eq." + b.id); }, "Deleted.")) APP.rerender();
      }
    });
  };
  const W = 1600, H = 900;
  const shapePoints = {
    line: function (a, b) { return [a, b]; },
    rect: function (a, b) { return [a, [b[0], a[1]], b, [a[0], b[1]], a]; },
    circle: function (a, b) { const r = Math.hypot(b[0] - a[0], b[1] - a[1]), pts = []; for (let k = 0; k <= 72; k++) { const t = (k / 72) * Math.PI * 2; pts.push([Math.round((a[0] + r * Math.cos(t)) * 10) / 10, Math.round((a[1] + r * Math.sin(t)) * 10) / 10]); } return pts; }
  };
  function gridStrokes(by, step) {
    const out = [];
    for (let x = step; x < W; x += step) out.push({ id: rid(), by: by, tool: "pen", color: "#c9d6ea", size: 1, points: [[x, 0], [x, H]] });
    for (let y = step; y < H; y += step) out.push({ id: rid(), by: by, tool: "pen", color: "#c9d6ea", size: 1, points: [[0, y], [W, y]] });
    return out;
  }
  function axesStrokes(by) {
    const cx = W / 2, cy = H / 2, c = "#0b1f3a", out = [
      { id: rid(), by: by, tool: "pen", color: c, size: 3, points: [[60, cy], [W - 60, cy]] }, { id: rid(), by: by, tool: "pen", color: c, size: 3, points: [[W - 80, cy - 14], [W - 60, cy], [W - 80, cy + 14]] },
      { id: rid(), by: by, tool: "pen", color: c, size: 3, points: [[cx, H - 40], [cx, 40]] }, { id: rid(), by: by, tool: "pen", color: c, size: 3, points: [[cx - 14, 60], [cx, 40], [cx + 14, 60]] },
      { id: rid(), by: by, tool: "text", color: c, size: 22, text: "x", x: W - 70, y: cy + 40 }, { id: rid(), by: by, tool: "text", color: c, size: 22, text: "y", x: cx + 18, y: 60 }];
    for (let k = -7; k <= 7; k++) { if (!k) continue; const x = cx + k * 100; out.push({ id: rid(), by: by, tool: "pen", color: c, size: 2, points: [[x, cy - 8], [x, cy + 8]] }); }
    for (let k = -4; k <= 4; k++) { if (!k) continue; const y = cy + k * 100; out.push({ id: rid(), by: by, tool: "pen", color: c, size: 2, points: [[cx - 8, y], [cx + 8, y]] }); }
    return out;
  }
  function rid() { const b = new Uint8Array(8); crypto.getRandomValues(b); return Array.from(b, function (x) { return x.toString(16).padStart(2, "0"); }).join(""); }
  SA.views.boardedit = async function (main, id) {
    if (!window.Whiteboard) { main.innerHTML = APP.empty("The whiteboard couldn't load."); return; }
    const [rows, ls] = await Promise.all([DB.select("studio_boards", "select=*&id=eq." + id), SA.lessons()]);
    const B = rows[0];
    if (!B) { main.innerHTML = APP.empty("This board wasn't found."); return; }
    const TOOLS = [["pen", "✏️ Pen"], ["highlighter", "🖍 Highlighter"], ["eraser", "🧽 Eraser"], ["text", "🔤 Text"], ["line", "／ Line"], ["rect", "▭ Rectangle"], ["circle", "◯ Circle"]];
    main.innerHTML = '<p><a href="#tutor/studio/board">← All boards</a></p>' +
      '<div class="ed-bar"><div class="field ed-title"><label for="wb-title">Board title</label><input class="input input-lg" id="wb-title" maxlength="160" value="' + esc(B.title) + '"></div>' +
      '<div class="field"><label for="wb-lesson">For lesson</label><select class="input" id="wb-lesson">' + SA.opts([["", "None"]].concat(ls.map(function (l) { return [l.id, l.title]; })), B.lesson_id || "") + "</select></div>" +
      '<p class="ed-status" id="wb-status" role="status" aria-live="polite">Saved.</p></div>' +
      '<div class="wb-toolbar" role="toolbar" aria-label="Whiteboard tools"><fieldset class="wb-tools"><legend class="sr-only">Tool</legend>' + TOOLS.map(function (t, i) {
        return '<label class="wb-tool"><input type="radio" name="wb-tool" value="' + t[0] + '"' + (i === 0 ? " checked" : "") + "><span>" + t[1] + "</span></label>"; }).join("") + "</fieldset>" +
      '<label for="wb-color">Colour</label><input type="color" id="wb-color" value="#0b1f3a"><label for="wb-size">Size</label><input type="range" id="wb-size" min="1" max="40" value="4">' +
      '<button class="btn btn-ghost btn-sm" type="button" data-wb="grid">▦ Add grid</button><button class="btn btn-ghost btn-sm" type="button" data-wb="axes">✚ Add axes</button>' +
      '<button class="btn btn-ghost btn-sm" type="button" data-wb="undo">↶ Undo</button><button class="btn btn-ghost btn-sm" type="button" data-wb="clear">Clear</button>' +
      '<button class="btn btn-ghost btn-sm" type="button" data-wb="png">Download picture</button></div>' +
      '<div class="wb-stage"><canvas id="wb-canvas" width="' + W + '" height="' + H + '" aria-label="Whiteboard drawing area. Draw with a mouse, pen or finger. Use Add grid and Add axes to add math guides with the keyboard."></canvas><canvas id="wb-shape" width="' + W + '" height="' + H + '" aria-hidden="true"></canvas></div>' +
      '<p class="hint">Shapes: choose Line, Rectangle or Circle, then drag on the board. Everything is saved automatically.</p>';
    const canvas = main.querySelector("#wb-canvas"), shape = main.querySelector("#wb-shape"), sctx = shape.getContext("2d"), status = main.querySelector("#wb-status");
    let saveT = null, dirty = false;
    function save() {
      clearTimeout(saveT); status.textContent = "Saving…";
      return DB.update("studio_boards", "id=eq." + B.id, { title: main.querySelector("#wb-title").value.trim().slice(0, 160) || "Untitled board", lesson_id: main.querySelector("#wb-lesson").value || null, strokes: board.getState(), updated_at: new Date().toISOString() })
        .then(function () { dirty = false; status.textContent = "Saved."; }).catch(function (e) { status.textContent = "Not saved: " + e.message; });
    }
    function changed() { dirty = true; status.textContent = "Unsaved changes…"; clearTimeout(saveT); saveT = setTimeout(save, 1500); }
    const board = window.Whiteboard.create(canvas, { author: st.me.id.slice(0, 36), onStroke: changed });
    board.setState(B.strokes || []);
    st.cleanup = function () { if (dirty) save(); };
    shape.style.pointerEvents = "none";
    let tool = "pen", start = null;
    function toL(e) { const r = shape.getBoundingClientRect(); return [Math.round(((e.clientX - r.left) / r.width) * W * 10) / 10, Math.round(((e.clientY - r.top) / r.height) * H * 10) / 10]; }
    shape.addEventListener("pointerdown", function (e) { if (e.button !== 0) return; shape.setPointerCapture(e.pointerId); start = toL(e); });
    shape.addEventListener("pointermove", function (e) {
      if (!start) return; const pts = shapePoints[tool](start, toL(e));
      sctx.clearRect(0, 0, W, H); sctx.strokeStyle = board.settings.color; sctx.lineWidth = board.settings.size; sctx.lineJoin = sctx.lineCap = "round";
      sctx.beginPath(); pts.forEach(function (p, k) { if (k) sctx.lineTo(p[0], p[1]); else sctx.moveTo(p[0], p[1]); }); sctx.stroke();
    });
    shape.addEventListener("pointerup", function (e) {
      if (!start) return; const pts = shapePoints[tool](start, toL(e)); start = null; sctx.clearRect(0, 0, W, H);
      if (Math.hypot(pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][1] - pts[0][1]) < 3 && tool === "line") return;
      board.addRemote({ id: rid(), by: board.settings.author, tool: "pen", color: board.settings.color, size: board.settings.size, points: pts }); changed();
    });
    main.addEventListener("change", function (e) {
      if (e.target.name === "wb-tool") {
        tool = e.target.value; const isShape = !!shapePoints[tool];
        shape.style.pointerEvents = isShape ? "auto" : "none"; board.settings.readOnly = isShape;
        if (!isShape) board.settings.tool = tool;
      }
      if (e.target.id === "wb-color") board.settings.color = e.target.value;
      if (e.target.id === "wb-size") board.settings.size = +e.target.value;
      if (e.target.id === "wb-lesson") changed();
    });
    main.querySelector("#wb-size").addEventListener("input", function (e) { board.settings.size = +e.target.value; });
    main.querySelector("#wb-title").addEventListener("input", changed);
    main.addEventListener("click", async function (e) {
      const b = e.target.closest("[data-wb]"); if (!b) return;
      const a = b.dataset.wb, by = board.settings.author;
      if (a === "grid") { gridStrokes(by, 50).forEach(function (s) { board.addRemote(s); }); changed(); APP.toast("Grid added."); }
      if (a === "axes") { axesStrokes(by).forEach(function (s) { board.addRemote(s); }); changed(); APP.toast("Axes added."); }
      if (a === "undo") { board.undoMine(); changed(); }
      if (a === "clear") { if (await APP.ask("Clear everything on this board?", { confirmLabel: "Clear board" })) { board.clear(); changed(); } }
      if (a === "png") board.exportPNG((main.querySelector("#wb-title").value || "board").replace(/[^A-Za-z0-9 _-]+/g, "") + ".png");
    });
  };

  SA.drawSlide = drawSlide; SA.present = present; SA.presentPdf = presentPdf; SA.textOf = textOf;
})();

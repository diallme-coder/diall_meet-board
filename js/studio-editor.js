/* Teaching Studio: the lesson editor, Preview as Student, translations and the publish dialog.
 * Sections hold blocks (heading, paragraph, equation, image, table, video, file, question, objectives,
 * summary, private teacher note). Sections and blocks can be reordered with buttons or by dragging.
 * Saving: changes save automatically a moment after you stop typing (and on Save Draft). Each save sends
 * the lesson's revision number; if the lesson was changed in another window the save is refused and you
 * choose what to keep. If the connection drops, the latest changes are kept on this device. */
(function () {
  "use strict";
  const APP = window.SSCApp, DB = window.SSCDB, SV = window.SSCServer, C = window.SSCStudio, SA = window.SSCStudioApp;
  if (!APP || !C || !SA) return;
  const esc = SSC.esc, st = APP.state, fmt = APP.fmt;
  const TYPES = [["heading", "Heading", "H"], ["text", "Paragraph", "¶"], ["math", "Equation", "∑"], ["image", "Image or diagram", "🖼️"], ["table", "Table", "▦"],
    ["video", "Video", "🎬"], ["file", "Document (PDF, Word, PowerPoint, Excel)", "📄"], ["question", "Question", "❓"], ["objectives", "Learning objectives", "🎯"],
    ["summary", "Summary", "📌"], ["note", "Teacher note (only you see it)", "🔒"]];
  const TYPE_NAME = {}; TYPES.forEach(function (t) { TYPE_NAME[t[0]] = t[1]; });
  const FIELDS = ["title", "subject", "grade", "language", "duration_min", "objectives", "summary", "content", "translations"];
  const MATH_KEYS = [["\\frac{a}{b}", "Fraction"], ["\\sqrt{x}", "Square root"], ["x^{2}", "Power"], ["x_{1}", "Subscript"], ["\\times", "Times"], ["\\div", "Divide"],
    ["\\pm", "Plus or minus"], ["\\le", "Less than or equal"], ["\\ge", "Greater than or equal"], ["\\neq", "Not equal"], ["\\pi", "Pi"], ["\\theta", "Theta"], ["\\infty", "Infinity"], ["\\sum", "Sum"]];

  SA.views.editor = async function (main, id) {
    const [rows, res] = await Promise.all([DB.select("studio_lessons", "select=*&id=eq." + id), SA.resources()]);
    const row = rows[0];
    if (!row) { main.innerHTML = APP.empty("This lesson wasn't found. It may have been deleted."); return; }
    const files = {}; res.forEach(function (r) { files[r.id] = r; });
    const E = new Editor(main, row, files);
    E.start();
  };

  function Editor(main, row, files) {
    this.main = main; this.files = files; this.id = row.id; this.rev = row.rev;
    this.L = {}; FIELDS.forEach(function (k) { this.L[k] = row[k]; }, this);
    if (!this.L.content || !Array.isArray(this.L.content.sections)) this.L.content = { sections: [] };
    this.undo = [this.snap()]; this.redo = []; this.dirty = false; this.saving = false; this.again = false; this.conflict = false; this.tab = "content";
    this.updatedAt = row.updated_at;
  }
  const P = Editor.prototype;
  P.snap = function () { return JSON.stringify(this.L); };
  P.key = function () { return "ssc.studio.backup." + this.id; };

  // ---------------------------------------------------------------- frame
  P.start = function () {
    const self = this, m = this.main;
    m.innerHTML = '<div class="editor" id="ed">' + SA.stepper(1) +
      '<div class="ed-bar"><div class="field ed-title"><label for="ed-title">Lesson title</label><input class="input input-lg" id="ed-title" maxlength="160" value="' + esc(this.L.title) + '" data-meta="title"></div>' +
      '<div class="ed-tools" role="toolbar" aria-label="Lesson tools">' +
        '<button class="btn btn-ghost btn-sm" type="button" data-ed="undo" aria-keyshortcuts="Control+Z" disabled>↶ Undo</button>' +
        '<button class="btn btn-ghost btn-sm" type="button" data-ed="redo" aria-keyshortcuts="Control+Y" disabled>↷ Redo</button>' +
        '<button class="btn btn-ghost btn-sm" type="button" data-ed="versions">🕘 Version history</button>' +
        '<button class="btn btn-outline btn-sm" type="button" data-ed="save">Save Draft</button>' +
        '<button class="btn btn-outline btn-sm" type="button" data-ed="preview">👁 Preview as Student</button>' +
        '<button class="btn btn-primary btn-sm" type="button" data-ed="publish">📤 Publish</button></div>' +
      '<p class="ed-status" id="ed-status" role="status" aria-live="polite">All changes saved.</p></div>' +
      '<div id="ed-alert"></div>' +
      '<div class="tabs" role="tablist" aria-label="Lesson parts">' + [["content", "Content"], ["details", "Details"], ["translations", "Translations"], ["linked", "Homework & quizzes"]].map(function (t) {
        return '<button class="tab" type="button" role="tab" id="tab-' + t[0] + '" aria-controls="ed-panel" aria-selected="' + (t[0] === self.tab) + '"' + (t[0] === self.tab ? "" : ' tabindex="-1"') + ' data-tab="' + t[0] + '">' + t[1] + "</button>";
      }).join("") + '</div><div id="ed-panel" role="tabpanel" aria-labelledby="tab-' + this.tab + '" tabindex="0"></div></div>';
    this.root = m.querySelector("#ed"); this.panel = m.querySelector("#ed-panel");
    this.bind();
    this.drawTab();
    this.checkBackup();
    st.cleanup = function () { self.leave(); };
    this.onUnload = function (e) { if (self.dirty) { self.backup(); e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", this.onUnload);
    if (SA.openPublish) { SA.openPublish = false; setTimeout(function () { self.preview(true); }, 50); }
  };
  P.leave = function () {
    window.removeEventListener("beforeunload", this.onUnload);
    if (this.dirty && !this.conflict) { this.backup(); this.save("auto").catch(function () {}); }
  };
  P.drawTab = function () {
    const self = this;
    this.root.querySelectorAll("[role=tab]").forEach(function (t) { const on = t.dataset.tab === self.tab; t.setAttribute("aria-selected", String(on)); if (on) t.removeAttribute("tabindex"); else t.setAttribute("tabindex", "-1"); });
    this.panel.setAttribute("aria-labelledby", "tab-" + this.tab);
    this.panel.onclick = this.panel.oninput = this.panel.onchange = null;
    if (this.tab === "content") this.drawContent();
    if (this.tab === "details") this.drawDetails();
    if (this.tab === "translations") this.drawTranslations();
    if (this.tab === "linked") this.drawLinked();
  };

  // ---------------------------------------------------------------- content tab
  P.find = function (bid) {
    const ss = this.L.content.sections;
    for (let si = 0; si < ss.length; si++) { const bs = ss[si].blocks || []; for (let bi = 0; bi < bs.length; bi++) if (bs[bi].id === bid) return { s: ss[si], si: si, b: bs[bi], bi: bi }; }
    return null;
  };
  P.secOf = function (sid) { const ss = this.L.content.sections; for (let i = 0; i < ss.length; i++) if (ss[i].id === sid) return { s: ss[i], si: i }; return null; };
  P.drawContent = function (focusSel) {
    const self = this, ss = this.L.content.sections;
    this.panel.innerHTML = (ss.length ? "" : '<p class="empty">This lesson has no sections yet.</p>') +
      '<ol class="ed-sections">' + ss.map(function (s, si) { return self.secHtml(s, si, ss.length); }).join("") + "</ol>" +
      '<button class="btn btn-outline" type="button" data-ed="add-sec">+ Add a section</button>';
    // Rich text is filled in through the sanitiser, never as raw markup.
    this.panel.querySelectorAll("[data-rich]").forEach(function (el) { const f = self.find(el.dataset.bid); if (f) C.setSafe(el, f.b.html); });
    this.panel.querySelectorAll("[data-mathview]").forEach(function (el) { const f = self.find(el.dataset.bid); if (f) self.mathPreview(el, f.b.tex); });
    if (focusSel) { const t = this.panel.querySelector(focusSel); if (t) t.focus(); }
  };
  P.secHtml = function (s, si, n) {
    const self = this, sid = esc(s.id), label = s.title || "Section " + (si + 1);
    return '<li class="ed-sec" data-sid="' + sid + '"><section aria-labelledby="sh-' + sid + '">' +
      '<div class="ed-sec-head"><span class="drag-handle" draggable="true" data-drag="sec" data-sid="' + sid + '" title="Drag to move" aria-hidden="true">⠿</span>' +
      '<h3 class="h4" id="sh-' + sid + '"><span class="sr-only">Section ' + (si + 1) + ": </span>" +
      '<label class="sr-only" for="st-' + sid + '">Section ' + (si + 1) + ' title</label><input class="input ed-sec-title" id="st-' + sid + '" maxlength="120" value="' + esc(s.title || "") + '" placeholder="Section title" data-sec-title="' + sid + '"></h3>' +
      '<div class="ed-sec-tools">' +
        ((s.blocks || []).some(function (b) { return b.ai && !b.reviewed; }) ? '<button class="btn btn-outline btn-sm" type="button" data-ed="sec-review" data-sid="' + sid + '" aria-label="I\'ve checked every AI draft in “' + esc(label) + '”: mark them reviewed">✓ Mark section reviewed</button>' : "") +
        '<button class="icon-btn" type="button" data-ed="sec-up" data-sid="' + sid + '"' + (si === 0 ? " disabled" : "") + ' aria-label="Move section “' + esc(label) + '” up">↑</button>' +
        '<button class="icon-btn" type="button" data-ed="sec-down" data-sid="' + sid + '"' + (si === n - 1 ? " disabled" : "") + ' aria-label="Move section “' + esc(label) + '” down">↓</button>' +
        '<button class="icon-btn" type="button" data-ed="sec-del" data-sid="' + sid + '" aria-label="Delete section “' + esc(label) + '”">🗑</button></div></div>' +
      '<ol class="ed-blocks">' + (s.blocks || []).map(function (b, bi) { return self.blockHtml(b, bi, s.blocks.length, si); }).join("") + "</ol>" +
      '<div class="ed-add"><button class="btn btn-ghost btn-sm" type="button" data-ed="add-menu" data-sid="' + sid + '" aria-expanded="false" aria-controls="am-' + sid + '">+ Add to this section</button>' +
      '<div class="ed-add-menu" id="am-' + sid + '" hidden role="group" aria-label="Add a block to “' + esc(label) + '”">' + TYPES.map(function (t) {
        return '<button class="btn btn-outline btn-sm" type="button" data-ed="add-block" data-type="' + t[0] + '" data-sid="' + sid + '"><span aria-hidden="true">' + t[2] + "</span> " + esc(t[1]) + "</button>";
      }).join("") + "</div></div></section></li>";
  };
  P.blockHtml = function (b, bi, n, si) {
    const id = esc(b.id), name = TYPE_NAME[b.type] || b.type, lbl = name + " " + (bi + 1) + " in section " + (si + 1);
    const ai = b.ai ? '<span class="pill warn ai-badge">AI draft</span><label class="check-row ai-check"><input type="checkbox" data-reviewed="' + id + '"' + (b.reviewed ? " checked" : "") + "> Reviewed</label>" : "";
    return '<li class="ed-block t-' + esc(b.type) + (b.ai && !b.reviewed ? " needs-review" : "") + '" data-bid="' + id + '"><div class="ed-block-head">' +
      '<span class="drag-handle" draggable="true" data-drag="block" data-bid="' + id + '" title="Drag to move" aria-hidden="true">⠿</span>' +
      '<span class="ed-block-type">' + esc(name) + "</span>" + ai + '<span class="ed-block-tools">' +
      '<button class="icon-btn" type="button" data-ed="blk-up" data-bid="' + id + '"' + (bi === 0 && si === 0 ? " disabled" : "") + ' aria-label="Move ' + esc(lbl) + ' up">↑</button>' +
      '<button class="icon-btn" type="button" data-ed="blk-down" data-bid="' + id + '" aria-label="Move ' + esc(lbl) + ' down">↓</button>' +
      '<button class="icon-btn" type="button" data-ed="blk-dup" data-bid="' + id + '" aria-label="Duplicate ' + esc(lbl) + '">⧉</button>' +
      '<button class="icon-btn" type="button" data-ed="blk-del" data-bid="' + id + '" aria-label="Delete ' + esc(lbl) + '">🗑</button></span></div>' +
      '<div class="ed-block-body">' + this.bodyHtml(b, lbl) + "</div></li>";
  };
  P.fileLabel = function (b, kinds) {
    const r = b.resource_id && this.files[b.resource_id];
    return (r ? '<span class="ed-file" dir="auto">' + esc(r.name) + ' <span class="hint">(' + esc(C.KINDS[r.kind] || r.kind) + ")</span></span>" : '<span class="hint">No file chosen.</span>') +
      ' <button class="btn btn-outline btn-sm" type="button" data-ed="pick" data-kinds="' + esc(kinds.join(",")) + '" data-bid="' + esc(b.id) + '">' + (r ? "Change" : "Choose from library") + "</button>" +
      (r ? ' <button class="btn btn-ghost btn-sm" type="button" data-ed="peek" data-bid="' + esc(b.id) + '">Preview</button>' : "") +
      (r && r.kind === "pdf" ? ' <a class="btn btn-ghost btn-sm" href="#tutor/studio/x-' + esc(r.id) + '">Open PDF to teach</a>' : "");
  };
  P.bodyHtml = function (b, lbl) {
    const id = esc(b.id), f = function (k) { return 'data-bid="' + id + '" data-k="' + k + '"'; };
    switch (b.type) {
      case "heading": return '<label class="sr-only" for="h-' + id + '">' + esc(lbl) + '</label><input class="input ed-heading" id="h-' + id + '" maxlength="200" value="' + esc(b.text || "") + '" ' + f("text") + ' placeholder="Heading">';
      case "text": case "summary": return this.richHtml(b, lbl);
      case "math":
        return '<div class="field"><label for="m-' + id + '">Equation (LaTeX)</label><input class="input mono" id="m-' + id + '" maxlength="500" value="' + esc(b.tex || "") + '" ' + f("tex") + ' aria-describedby="mh-' + id + '" spellcheck="false" autocomplete="off"></div>' +
          '<div class="math-keys" role="group" aria-label="Insert a symbol">' + MATH_KEYS.map(function (k) { return '<button class="btn btn-ghost btn-sm" type="button" data-ed="mathkey" data-bid="' + id + '" data-tex="' + esc(k[0]) + '" title="Insert ' + esc(k[1]) + '"><span aria-hidden="true">' + esc(k[0].replace(/\\/g, "").replace(/\{.*$/, "")) + '</span><span class="sr-only">Insert ' + esc(k[1]) + "</span></button>"; }).join("") + "</div>" +
          '<p class="hint" id="mh-' + id + '">For example <code>x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}</code>. The preview below is what students see.</p><div class="math-preview" data-mathview data-bid="' + id + '" aria-live="polite"></div>';
      case "image":
        return '<p>' + this.fileLabel(b, ["image"]) + "</p>" +
          '<div class="form-grid"><div class="field full"><label for="alt-' + id + '">Picture description (alt text)</label><input class="input" id="alt-' + id + '" maxlength="300" value="' + esc(b.alt || "") + '" ' + f("alt") + (b.decorative ? " disabled" : "") + ' aria-describedby="alth-' + id + '"><p class="hint" id="alth-' + id + '">What a student who can\'t see the picture needs to know.</p></div>' +
          '<label class="check-row full"><input type="checkbox" ' + f("decorative") + (b.decorative ? " checked" : "") + "> It's only decoration (no description needed)</label>" +
          '<div class="field full"><label for="cap-' + id + '">Caption (optional)</label><input class="input" id="cap-' + id + '" maxlength="300" value="' + esc(b.caption || "") + '" ' + f("caption") + "></div></div>";
      case "video": return '<p>' + this.fileLabel(b, ["video", "link"]) + '</p><div class="field"><label for="vt-' + id + '">Title shown to students</label><input class="input" id="vt-' + id + '" maxlength="200" value="' + esc(b.title || "") + '" ' + f("title") + "></div>";
      case "file": return '<p>' + this.fileLabel(b, ["pdf", "docx", "pptx", "xlsx", "text", "link"]) + '</p><div class="field"><label for="ft-' + id + '">Title shown to students</label><input class="input" id="ft-' + id + '" maxlength="200" value="' + esc(b.title || "") + '" ' + f("title") + "></div>";
      case "table": return this.tableHtml(b);
      case "question": return this.questionHtml(b);
      case "objectives": return '<label for="ob-' + id + '">Objectives for this part (one per line)</label><textarea class="input" id="ob-' + id + '" rows="3" ' + f("items") + ">" + esc((b.items || []).join("\n")) + "</textarea>";
      case "note": return '<label for="n-' + id + '">Note for yourself</label><textarea class="input" id="n-' + id + '" rows="3" maxlength="4000" ' + f("text") + ' aria-describedby="nh-' + id + '">' + esc(b.text || "") + '</textarea><p class="hint" id="nh-' + id + '">🔒 Students and parents never see teacher notes; they are removed when you publish.</p>';
      default: return '<p class="hint">This block type can\'t be edited here.</p>';
    }
  };
  P.richHtml = function (b, lbl) {
    const id = esc(b.id);
    const btn = function (cmd, label, txt) { return '<button class="icon-btn" type="button" data-rt="' + cmd + '" data-bid="' + id + '" title="' + label + '"><span aria-hidden="true">' + txt + '</span><span class="sr-only">' + label + "</span></button>"; };
    return '<div class="rt-bar" role="toolbar" aria-label="Formatting for ' + esc(lbl) + '">' + btn("bold", "Bold", "<b>B</b>") + btn("italic", "Italic", "<i>I</i>") + btn("underline", "Underline", "<u>U</u>") +
      btn("insertUnorderedList", "Bulleted list", "•") + btn("insertOrderedList", "Numbered list", "1.") + btn("subscript", "Subscript", "x₂") + btn("superscript", "Superscript", "x²") + btn("link", "Add link", "🔗") + btn("removeFormat", "Clear formatting", "⌫") + "</div>" +
      '<div class="rt-area input" contenteditable="true" role="textbox" aria-multiline="true" aria-label="' + esc(lbl) + '" data-rich data-bid="' + id + '" dir="auto"></div>';
  };
  P.tableHtml = function (b) {
    const id = esc(b.id), rows = b.rows && b.rows.length ? b.rows : [["", ""], ["", ""]];
    return '<div class="field"><label for="tc-' + id + '">Caption</label><input class="input" id="tc-' + id + '" maxlength="300" value="' + esc(b.caption || "") + '" data-bid="' + id + '" data-k="caption"></div>' +
      '<div class="table-wrap"><table class="ed-table"><caption class="sr-only">Edit table cells. The first row is the header.</caption><tbody>' + rows.map(function (r, ri) {
        return "<tr>" + r.map(function (c, ci) { return "<td><input class=\"input input-sm\" aria-label=\"" + (ri === 0 ? "Header, column " + (ci + 1) : "Row " + ri + ", column " + (ci + 1)) + '" value="' + esc(c) + '" data-cell="' + id + '" data-r="' + ri + '" data-c="' + ci + '" maxlength="300"></td>'; }).join("") + "</tr>";
      }).join("") + "</tbody></table></div>" +
      '<div class="row"><button class="btn btn-ghost btn-sm" type="button" data-ed="t-row+" data-bid="' + id + '">+ Row</button><button class="btn btn-ghost btn-sm" type="button" data-ed="t-row-" data-bid="' + id + '"' + (rows.length <= 2 ? " disabled" : "") + '>− Row</button>' +
      '<button class="btn btn-ghost btn-sm" type="button" data-ed="t-col+" data-bid="' + id + '"' + (rows[0].length >= 8 ? " disabled" : "") + '>+ Column</button><button class="btn btn-ghost btn-sm" type="button" data-ed="t-col-" data-bid="' + id + '"' + (rows[0].length <= 1 ? " disabled" : "") + ">− Column</button>" +
      '<label class="check-row"><input type="checkbox" data-bid="' + id + '" data-k="rowHeaders"' + (b.rowHeaders ? " checked" : "") + "> First column is headers too</label></div>";
  };
  P.questionHtml = function (b) {
    const id = esc(b.id), tf = b.kind === "tf";
    return '<div class="form-grid"><div class="field"><label for="qk-' + id + '">Type</label><select class="input" id="qk-' + id + '" data-qkind="' + id + '"><option value="mcq"' + (tf ? "" : " selected") + '>Multiple choice</option><option value="tf"' + (tf ? " selected" : "") + ">True or false</option></select></div>" +
      '<div class="field full"><label for="qp-' + id + '">Question</label><textarea class="input" id="qp-' + id + '" rows="2" maxlength="1000" data-bid="' + id + '" data-k="prompt" dir="auto">' + esc(b.prompt || "") + "</textarea></div>" +
      '<fieldset class="full q-options"><legend>Answers: choose the correct one</legend>' + (b.options || []).map(function (o, i) {
        return '<div class="q-opt' + (b.correct === i ? " correct" : "") + '"><input type="radio" name="qc-' + id + '" id="qc-' + id + "-" + i + '" data-qcorrect="' + id + '" value="' + i + '"' + (b.correct === i ? " checked" : "") + '><label class="sr-only" for="qc-' + id + "-" + i + '">Answer ' + (i + 1) + ' is correct</label>' +
          '<label class="sr-only" for="qo-' + id + "-" + i + '">Answer ' + (i + 1) + '</label><input class="input" id="qo-' + id + "-" + i + '" maxlength="300" value="' + esc(o) + '" data-qopt="' + id + '" data-i="' + i + '"' + (tf ? " readonly" : "") + ' dir="auto">' +
          (!tf && b.options.length > 2 ? '<button class="icon-btn" type="button" data-ed="q-del" data-bid="' + id + '" data-i="' + i + '" aria-label="Remove answer ' + (i + 1) + '">✕</button>' : "") + "</div>";
      }).join("") + (!tf && b.options.length < 6 ? '<button class="btn btn-ghost btn-sm" type="button" data-ed="q-add" data-bid="' + id + '">+ Add an answer</button>' : "") + "</fieldset>" +
      '<div class="field full"><label for="qe-' + id + '">Explanation shown after answering</label><textarea class="input" id="qe-' + id + '" rows="2" maxlength="1000" data-bid="' + id + '" data-k="explanation" dir="auto">' + esc(b.explanation || "") + "</textarea></div></div>";
  };
  P.mathPreview = function (el, tex) {
    el.textContent = "";
    if (!String(tex || "").trim()) { el.appendChild(C.el("span", { className: "hint" }, "The preview appears here.")); return; }
    el.appendChild(C.math(tex));
  };

  // ---------------------------------------------------------------- details tab
  P.drawDetails = function () {
    const L = this.L;
    this.panel.innerHTML = '<div class="form-grid">' +
      '<div class="field"><label for="d-subject">Subject</label><input class="input" id="d-subject" maxlength="80" value="' + esc(L.subject) + '" data-meta="subject"></div>' +
      '<div class="field"><label for="d-grade">Grade level</label><select class="input" id="d-grade" data-meta="grade">' + SA.opts(SA.GRADES, L.grade) + "</select></div>" +
      '<div class="field"><label for="d-lang">Lesson language</label><select class="input" id="d-lang" data-meta="language">' + SA.opts(SA.LANGS, L.language) + "</select></div>" +
      '<div class="field"><label for="d-dur">Length (minutes)</label><input class="input" id="d-dur" type="number" min="5" max="480" step="5" value="' + esc(L.duration_min || "") + '" data-meta="duration_min"></div>' +
      '<div class="field full"><label for="d-obj">Learning objectives (one per line)</label><textarea class="input" id="d-obj" rows="4" data-meta="objectives" dir="auto">' + esc((L.objectives || []).join("\n")) + "</textarea></div>" +
      '<div class="field full"><label for="d-sum">Lesson summary</label><textarea class="input" id="d-sum" rows="4" maxlength="4000" data-meta="summary" dir="auto" aria-describedby="d-sum-h">' + esc(L.summary || "") + '</textarea><p class="hint" id="d-sum-h">Shown at the end of the lesson.</p></div></div>';
  };

  // ---------------------------------------------------------------- linked tab
  P.drawLinked = async function () {
    const self = this;
    this.panel.innerHTML = '<p class="hint" role="status">Loading…</p>';
    const [qz, asg] = await Promise.all([DB.select("quizzes", "select=id,title,status&lesson_id=eq." + this.id), DB.select("assignments", "select=id,title,status,due_at&lesson_id=eq." + this.id)]);
    const qn = this.questions().length;
    this.panel.innerHTML = '<h3 class="h4">Quizzes</h3>' + (qz.length ? '<ul class="plain-list">' + qz.map(function (x) { return '<li><a href="#tutor/quizedit/' + esc(x.id) + '">' + esc(x.title) + "</a> " + APP.pill(x.status === "draft" ? "pending" : x.status) + "</li>"; }).join("") + "</ul>" : APP.empty("No quiz linked yet.")) +
      '<p><a class="btn btn-outline btn-sm" href="#tutor/studio/quiz">Make a quiz from this lesson\'s ' + qn + " question" + (qn === 1 ? "" : "s") + "</a></p>" +
      '<h3 class="h4">Homework</h3>' + (asg.length ? '<ul class="plain-list">' + asg.map(function (x) { return '<li><a href="#tutor/asgedit/' + esc(x.id) + '">' + esc(x.title) + "</a> " + APP.pill(x.status === "draft" ? "pending" : x.status) + (x.due_at ? ' <span class="hint">due ' + esc(fmt(x.due_at)) + "</span>" : "") + "</li>"; }).join("") + "</ul>" : APP.empty("No homework linked yet.")) +
      '<p><a class="btn btn-outline btn-sm" href="#tutor/studio/homework">Make homework from this lesson</a></p>';
    return self;
  };
  P.questions = function () { return [].concat.apply([], this.L.content.sections.map(function (s) { return (s.blocks || []).filter(function (b) { return b.type === "question"; }); })); };

  // ---------------------------------------------------------------- events
  P.bind = function () {
    const self = this, root = this.root;
    root.addEventListener("click", function (e) {
      const tab = e.target.closest("[data-tab]");
      if (tab) { self.tab = tab.dataset.tab; self.drawTab(); tab.focus(); return; }
      const rt = e.target.closest("[data-rt]");
      if (rt) { self.format(rt); return; }
      const b = e.target.closest("[data-ed]");
      if (b && !b.disabled) self.action(b.dataset.ed, b);
    });
    root.addEventListener("keydown", function (e) {
      const tab = e.target.closest("[role=tab]");
      if (tab && (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "Home" || e.key === "End")) {
        const tabs = Array.from(root.querySelectorAll("[role=tab]")), i = tabs.indexOf(tab);
        const n = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
        e.preventDefault(); tabs[n].click(); return;
      }
      const typing = e.target.matches("input, textarea, select, [contenteditable]");
      if ((e.ctrlKey || e.metaKey) && !typing && (e.key === "z" || e.key === "Z" || e.key === "y")) {
        e.preventDefault(); self.action(e.key === "y" || e.shiftKey ? "redo" : "undo");
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); self.action("save"); }
    });
    root.addEventListener("input", function (e) { self.onInput(e.target); });
    root.addEventListener("change", function (e) { self.onChange(e.target); });
    root.addEventListener("paste", function (e) {
      const area = e.target.closest("[data-rich]"); if (!area) return;
      C.pasteInto(area, e);
      self.onInput(area);
    });
    // Drag to reorder (buttons do the same for keyboard and touch).
    let drag = null;
    root.addEventListener("dragstart", function (e) {
      const h = e.target.closest("[data-drag]"); if (!h) return;
      drag = { kind: h.dataset.drag, id: h.dataset.drag === "sec" ? h.dataset.sid : h.dataset.bid };
      e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", drag.id);
      const item = h.closest(drag.kind === "sec" ? ".ed-sec" : ".ed-block"); if (item) { item.classList.add("dragging"); e.dataTransfer.setDragImage(item, 20, 20); }
    });
    root.addEventListener("dragend", function () { drag = null; root.querySelectorAll(".dragging, .drop-before").forEach(function (x) { x.classList.remove("dragging", "drop-before"); }); });
    root.addEventListener("dragover", function (e) {
      if (!drag) return;
      const over = e.target.closest(drag.kind === "sec" ? ".ed-sec" : ".ed-block, .ed-sec"); if (!over) return;
      e.preventDefault();
      root.querySelectorAll(".drop-before").forEach(function (x) { x.classList.remove("drop-before"); }); over.classList.add("drop-before");
    });
    root.addEventListener("drop", function (e) {
      if (!drag) return; e.preventDefault();
      const ss = self.L.content.sections;
      if (drag.kind === "sec") {
        const over = e.target.closest(".ed-sec"); if (!over) return;
        const from = self.secOf(drag.id), to = self.secOf(over.dataset.sid); if (!from || !to || from.si === to.si) return;
        const [m] = ss.splice(from.si, 1); ss.splice(ss.indexOf(to.s), 0, m);
      } else {
        const f = self.find(drag.id); if (!f) return;
        const overB = e.target.closest(".ed-block"), overS = e.target.closest(".ed-sec");
        f.s.blocks.splice(f.bi, 1);
        if (overB && overB.dataset.bid !== drag.id) { const t = self.find(overB.dataset.bid); t.s.blocks.splice(t.bi, 0, f.b); }
        else if (overS) self.secOf(overS.dataset.sid).s.blocks.push(f.b);
        else f.s.blocks.splice(f.bi, 0, f.b);
      }
      self.changed(true); self.drawContent(); self.say("Moved.");
    });
  };
  P.onInput = function (t) {
    if (t.dataset.meta) { this.setMeta(t); return; }
    if (t.dataset.secTitle) { const s = this.secOf(t.dataset.secTitle); if (s) { s.s.title = t.value.slice(0, 120); this.changed(); } return; }
    if (t.hasAttribute("data-rich")) { const f = this.find(t.dataset.bid); if (f) { f.b.html = C.sanitize(t.innerHTML); this.changed(); } return; }
    if (t.dataset.cell) { const f = this.find(t.dataset.cell); if (f) { f.b.rows[+t.dataset.r][+t.dataset.c] = t.value.slice(0, 300); this.changed(); } return; }
    if (t.dataset.qopt) { const f = this.find(t.dataset.qopt); if (f) { f.b.options[+t.dataset.i] = t.value.slice(0, 300); this.changed(); } return; }
    if (t.dataset.k && t.type !== "checkbox") {
      const f = this.find(t.dataset.bid); if (!f) return;
      f.b[t.dataset.k] = t.dataset.k === "items" ? SA.lines(t.value) : t.value;
      if (t.dataset.k === "tex") { const pv = this.panel.querySelector('[data-mathview][data-bid="' + f.b.id + '"]'); if (pv) this.mathPreview(pv, t.value); }
      this.changed();
    }
  };
  P.onChange = function (t) {
    if (t.dataset.meta && t.tagName === "SELECT") { this.setMeta(t); return; }
    if (t.dataset.reviewed) {
      const f = this.find(t.dataset.reviewed); if (!f) return;
      f.b.reviewed = t.checked; t.closest(".ed-block").classList.toggle("needs-review", !t.checked); this.changed(true);
      this.say(t.checked ? "Marked as reviewed." : "Marked as not reviewed."); return;
    }
    if (t.dataset.qcorrect) {
      const f = this.find(t.dataset.qcorrect); if (!f) return;
      f.b.correct = +t.value; t.closest(".q-options").querySelectorAll(".q-opt").forEach(function (o, i) { o.classList.toggle("correct", i === f.b.correct); });
      this.changed(true); return;
    }
    if (t.dataset.qkind) {
      const f = this.find(t.dataset.qkind); if (!f) return;
      f.b.kind = t.value;
      if (t.value === "tf") { f.b.options = ["True", "False"]; if (f.b.correct > 1) f.b.correct = null; }
      else if (f.b.options.length < 3) f.b.options = f.b.options.concat(["", ""]);
      this.changed(true); this.redrawBlock(f.b.id, "#qk-" + f.b.id); return;
    }
    if (t.type === "checkbox" && t.dataset.k) {
      const f = this.find(t.dataset.bid); if (!f) return;
      f.b[t.dataset.k] = t.checked;
      if (t.dataset.k === "decorative") { const alt = this.panel.querySelector("#alt-" + f.b.id); if (alt) alt.disabled = t.checked; }
      this.changed(true);
    }
  };
  P.setMeta = function (t) {
    const k = t.dataset.meta, L = this.L;
    if (k === "objectives") L.objectives = SA.lines(t.value).slice(0, 20);
    else if (k === "duration_min") { const n = parseInt(t.value, 10); L.duration_min = n >= 5 && n <= 480 ? n : null; }
    else L[k] = t.value.slice(0, k === "summary" ? 4000 : 160);
    this.changed(t.tagName === "SELECT");
  };
  P.redrawBlock = function (bid, focusSel) {
    const f = this.find(bid); if (!f) return;
    const li = this.panel.querySelector('.ed-block[data-bid="' + bid + '"]'); if (!li) return;
    const tmp = document.createElement("ol"); tmp.innerHTML = this.blockHtml(f.b, f.bi, f.s.blocks.length, f.si);
    li.replaceWith(tmp.firstChild);
    const n = this.panel.querySelector('.ed-block[data-bid="' + bid + '"]');
    const rich = n.querySelector("[data-rich]"); if (rich) C.setSafe(rich, f.b.html);
    const mv = n.querySelector("[data-mathview]"); if (mv) this.mathPreview(mv, f.b.tex);
    if (focusSel) { const x = n.querySelector(focusSel); if (x) x.focus(); }
  };
  P.format = function (b) {
    const area = this.panel.querySelector('[data-rich][data-bid="' + b.dataset.bid + '"]'); if (!area) return;
    area.focus();
    if (b.dataset.rt === "link") {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) { APP.toast("Select the words to turn into a link first."); return; }
      const range = sel.getRangeAt(0).cloneRange(), self = this;
      APP.openModal('<form id="lk-form"><h2 id="modal-title" class="h3">Add a link</h2><div class="field"><label for="lk-url">Web address</label><input class="input" id="lk-url" type="url" placeholder="https://" required></div>' +
        '<div class="dialog-actions"><button class="btn btn-outline" type="button" id="lk-cancel">Cancel</button><button class="btn btn-primary" type="submit">Add link</button></div></form>');
      document.getElementById("lk-cancel").addEventListener("click", APP.closeModal);
      document.getElementById("lk-form").addEventListener("submit", function (e) {
        e.preventDefault(); const u = document.getElementById("lk-url").value.trim();
        if (!/^https:\/\/[^\s<>"]+$/.test(u)) { APP.toast("Links must start with https://"); return; }
        APP.closeModal(); area.focus(); const s2 = window.getSelection(); s2.removeAllRanges(); s2.addRange(range);
        document.execCommand("createLink", false, u); self.onInput(area);
      });
      return;
    }
    try { document.execCommand("styleWithCSS", false, false); } catch (e) {}
    document.execCommand(b.dataset.rt, false, null);
    // Formatting commands can leave style attributes behind; the saved text never keeps them.
    area.querySelectorAll("[style]").forEach(function (x) { x.removeAttribute("style"); });
    this.onInput(area);
  };

  // ---------------------------------------------------------------- actions
  P.action = async function (a, el) {
    const self = this, ss = this.L.content.sections, d = el ? el.dataset : {};
    switch (a) {
      case "undo": case "redo": {
        const from = a === "undo" ? this.undo : this.redo, to = a === "undo" ? this.redo : this.undo;
        this.commitText();
        if (a === "undo" && from.length < 2) return; if (a === "redo" && !from.length) return;
        if (a === "undo") { to.push(from.pop()); this.L = JSON.parse(from[from.length - 1]); }
        else { const s = from.pop(); this.undo.push(s); this.L = JSON.parse(s); }
        this.dirty = true; this.schedule(); this.drawTab(); this.root.querySelector("#ed-title").value = this.L.title; this.tools();
        this.say(a === "undo" ? "Undone." : "Redone."); return;
      }
      case "save": this.commitText(); try { await this.save("manual"); APP.toast("Draft saved. A version was kept in the history."); } catch (e) { /* shown in status */ } return;
      case "versions": this.versions(); return;
      case "preview": this.preview(false); return;
      case "publish": this.preview(true); return;
      case "add-sec": ss.push({ id: SA.bid(), title: "", blocks: [SA.blank("text")] }); this.changed(true); this.drawContent("#st-" + ss[ss.length - 1].id); this.say("Section added."); return;
      case "sec-up": case "sec-down": {
        const s = this.secOf(d.sid), j = s.si + (a === "sec-up" ? -1 : 1); if (j < 0 || j >= ss.length) return;
        ss.splice(s.si, 1); ss.splice(j, 0, s.s); this.changed(true);
        this.drawContent('[data-ed="' + a + '"][data-sid="' + d.sid + '"]'); this.say("Section moved to position " + (j + 1) + "."); return;
      }
      case "sec-review": {
        // A shortcut for a section the tutor has read through. Each block keeps its own Reviewed box.
        const s = this.secOf(d.sid), todo = (s.s.blocks || []).filter(function (b) { return b.ai && !b.reviewed; });
        if (!todo.length) return;
        if (!(await APP.ask("Mark the " + todo.length + (todo.length === 1 ? " AI draft" : " AI drafts") + " in “" + (s.s.title || "Section " + (s.si + 1)) + "” as reviewed? Only do this after reading and correcting them: they will be shown to students when you publish.", { confirmLabel: "Mark reviewed" }))) return;
        todo.forEach(function (b) { b.reviewed = true; });
        this.changed(true); this.drawContent('[data-sid="' + d.sid + '"] .ed-sec-title'); this.say(todo.length + (todo.length === 1 ? " part" : " parts") + " marked as reviewed."); return;
      }
      case "sec-del": {
        const s = this.secOf(d.sid);
        if ((s.s.blocks || []).length && !(await APP.ask("Delete the section “" + (s.s.title || "Section " + (s.si + 1)) + "” and everything in it? You can undo this.", { confirmLabel: "Delete section" }))) return;
        ss.splice(s.si, 1); this.changed(true); this.drawContent(); this.say("Section deleted. Press Undo to bring it back."); return;
      }
      case "add-menu": {
        const menu = this.panel.querySelector("#am-" + d.sid), open = menu.hidden;
        menu.hidden = !open; el.setAttribute("aria-expanded", String(open)); if (open) menu.querySelector("button").focus(); return;
      }
      case "add-block": {
        const s = this.secOf(d.sid), b = SA.blank(d.type); s.s.blocks = s.s.blocks || []; s.s.blocks.push(b); this.changed(true); this.drawContent();
        const n = this.panel.querySelector('.ed-block[data-bid="' + b.id + '"]'); if (n) { const f = n.querySelector("input:not([type=checkbox]):not([type=radio]), textarea, [contenteditable], button[data-ed=pick]"); if (f) f.focus(); n.scrollIntoView({ block: "nearest" }); }
        this.say(TYPE_NAME[d.type] + " added."); return;
      }
      case "blk-up": case "blk-down": {
        const f = this.find(d.bid), up = a === "blk-up";
        f.s.blocks.splice(f.bi, 1);
        if (up && f.bi > 0) f.s.blocks.splice(f.bi - 1, 0, f.b);
        else if (!up && f.bi < f.s.blocks.length) f.s.blocks.splice(f.bi + 1, 0, f.b);
        else if (up && f.si > 0) ss[f.si - 1].blocks.push(f.b);
        else if (!up && f.si < ss.length - 1) ss[f.si + 1].blocks.unshift(f.b);
        else f.s.blocks.splice(f.bi, 0, f.b);
        this.changed(true); this.drawContent('[data-ed="' + a + '"][data-bid="' + d.bid + '"]'); this.say("Moved."); return;
      }
      case "blk-dup": { const f = this.find(d.bid), c = JSON.parse(JSON.stringify(f.b)); c.id = SA.bid(); f.s.blocks.splice(f.bi + 1, 0, c); this.changed(true); this.drawContent(); this.say("Duplicated."); return; }
      case "blk-del": { const f = this.find(d.bid); f.s.blocks.splice(f.bi, 1); this.changed(true); this.drawContent(); this.say(TYPE_NAME[f.b.type] + " deleted. Press Undo to bring it back."); return; }
      case "mathkey": {
        const inp = this.panel.querySelector("#m-" + d.bid), pos = inp.selectionStart != null ? inp.selectionStart : inp.value.length;
        inp.value = inp.value.slice(0, pos) + d.tex + inp.value.slice(inp.selectionEnd != null ? inp.selectionEnd : pos);
        inp.focus(); inp.setSelectionRange(pos + d.tex.length, pos + d.tex.length); this.onInput(inp); return;
      }
      case "pick": {
        const r = await SA.pickResource(d.kinds.split(","));
        if (!r) return;
        this.files[r.id] = r; const f = this.find(d.bid); f.b.resource_id = r.id;
        if ((f.b.type === "video" || f.b.type === "file") && !f.b.title) f.b.title = r.name;
        if (f.b.type === "image" && !f.b.alt && r.description) f.b.alt = r.description.slice(0, 300);
        this.changed(true); this.redrawBlock(f.b.id, '[data-ed="pick"]'); return;
      }
      case "peek": { const f = this.find(d.bid), r = this.files[f.b.resource_id]; if (r) SA.previewDialog(r); return; }
      case "q-add": { const f = this.find(d.bid); if (f.b.options.length < 6) f.b.options.push(""); this.changed(true); this.redrawBlock(f.b.id, "#qo-" + f.b.id + "-" + (f.b.options.length - 1)); return; }
      case "q-del": {
        const f = this.find(d.bid), i = +d.i; f.b.options.splice(i, 1);
        if (f.b.correct === i) f.b.correct = null; else if (f.b.correct > i) f.b.correct--;
        this.changed(true); this.redrawBlock(f.b.id, "#qp-" + f.b.id); this.say("Answer removed."); return;
      }
      case "t-row+": case "t-row-": case "t-col+": case "t-col-": {
        const f = this.find(d.bid), rows = f.b.rows;
        if (a === "t-row+") rows.push(rows[0].map(function () { return ""; }));
        if (a === "t-row-" && rows.length > 2) rows.pop();
        if (a === "t-col+" && rows[0].length < 8) rows.forEach(function (r) { r.push(""); });
        if (a === "t-col-" && rows[0].length > 1) rows.forEach(function (r) { r.pop(); });
        this.changed(true); this.redrawBlock(f.b.id, '[data-ed="' + a + '"]'); return;
      }
    }
    return self;
  };
  P.say = function (msg) { const s = this.root.querySelector("#ed-status"); s.textContent = msg; const self = this; clearTimeout(this.sayT); this.sayT = setTimeout(function () { self.status(); }, 2500); };

  // ---------------------------------------------------------------- undo, autosave, conflicts, backup
  P.changed = function (structural) {
    this.dirty = true; this.redo = [];
    const self = this;
    if (structural) { this.commitText(); this.pushUndo(); }
    else { clearTimeout(this.textT); this.textT = setTimeout(function () { self.pushUndo(); }, 900); }
    this.status("Unsaved changes…");
    this.schedule();
  };
  P.commitText = function () { if (this.textT) { clearTimeout(this.textT); this.textT = null; this.pushUndo(); } };
  P.pushUndo = function () { const s = this.snap(); if (this.undo[this.undo.length - 1] !== s) { this.undo.push(s); if (this.undo.length > 100) this.undo.shift(); } this.tools(); };
  P.tools = function () { this.root.querySelector('[data-ed="undo"]').disabled = this.undo.length < 2; this.root.querySelector('[data-ed="redo"]').disabled = !this.redo.length; };
  P.schedule = function (ms) { const self = this; clearTimeout(this.saveT); this.saveT = setTimeout(function () { self.save("auto").catch(function () {}); }, ms || 1500); };
  P.status = function (msg) {
    const s = this.root.querySelector("#ed-status"); if (!s) return;
    s.classList.remove("st-error");
    s.textContent = msg || (this.dirty ? "Unsaved changes…" : "All changes saved" + (this.savedAt ? " at " + new Date(this.savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "") + ".");
  };
  P.save = async function (kind) {
    if (this.conflict) throw new Error("conflict");
    if (this.saving) { this.again = kind === "manual" ? "manual" : (this.again || "auto"); return this.saving; }
    clearTimeout(this.saveT);
    if (!this.dirty && kind === "auto") return;
    const self = this, patch = {};
    FIELDS.forEach(function (k) { patch[k] = self.L[k]; });
    const sent = this.snap();
    this.status("Saving…");
    this.saving = DB.rpc("studio_save_lesson", { _id: this.id, _patch: patch, _rev: this.rev, _kind: kind || "auto" }).then(function (r) {
      self.rev = r.rev; self.savedAt = r.saved_at; self.updatedAt = r.saved_at;
      if (self.snap() === sent) { self.dirty = false; try { localStorage.removeItem(self.key()); } catch (e) {} }
      self.status();
    }).catch(function (e) {
      if (e && (e.code === "40001" || /changed in another window/.test(e.message || ""))) { self.onConflict(); throw e; }
      self.backup();
      const s = self.root.querySelector("#ed-status");
      if (s) { s.classList.add("st-error"); s.textContent = navigator.onLine === false ? "You're offline. Your changes are kept on this device and will be saved when you're back online." : "Not saved: " + (e.message || "error") + ". Your changes are kept on this device; we'll try again."; }
      self.schedule(15000);
      throw e;
    }).finally(function () {
      self.saving = false;
      if (self.again) { const k = self.again; self.again = false; self.save(k).catch(function () {}); }
    });
    return this.saving;
  };
  P.backup = function () { try { localStorage.setItem(this.key(), JSON.stringify({ at: new Date().toISOString(), rev: this.rev, data: this.L })); } catch (e) {} };
  P.checkBackup = function () {
    let b = null; try { b = JSON.parse(localStorage.getItem(this.key()) || "null"); } catch (e) {}
    if (!b || !b.data || JSON.stringify(b.data) === this.snap()) { try { localStorage.removeItem(this.key()); } catch (e) {} return; }
    const self = this, box = this.root.querySelector("#ed-alert");
    box.innerHTML = '<div class="notice notice-warn" role="alert"><div><strong>Unsaved changes from ' + esc(fmt(b.at)) + " were kept on this device.</strong> Do you want them back?" +
      '<div class="row mt-8"><button class="btn btn-primary btn-sm" type="button" id="bk-yes">Restore those changes</button><button class="btn btn-ghost btn-sm" type="button" id="bk-no">Discard them</button></div></div></div>';
    box.querySelector("#bk-yes").addEventListener("click", function () { self.L = b.data; box.innerHTML = ""; self.changed(true); self.drawTab(); self.root.querySelector("#ed-title").value = self.L.title; });
    box.querySelector("#bk-no").addEventListener("click", function () { try { localStorage.removeItem(self.key()); } catch (e) {} box.innerHTML = ""; });
  };
  P.onConflict = function () {
    this.conflict = true; this.backup();
    const self = this, box = this.root.querySelector("#ed-alert");
    this.status("Not saved: this lesson was changed in another window or device.");
    box.innerHTML = '<div class="notice notice-error" role="alert"><div><strong>This lesson was changed somewhere else</strong> (another tab, window or device). Your changes here are kept on this device. Choose which version to keep:' +
      '<div class="row mt-8"><button class="btn btn-primary btn-sm" type="button" id="cf-mine">Keep my version (replace the other)</button><button class="btn btn-outline btn-sm" type="button" id="cf-theirs">Load the other version</button></div>' +
      '<p class="hint mb-0">If you keep yours, the other version is saved in the version history. If you load the other one, your copy stays on this device and you\'re offered it again.</p></div></div>';
    box.querySelector("#cf-mine").addEventListener("click", async function () {
      await APP.act(async function () {
        const [r] = await DB.select("studio_lessons", "select=rev&id=eq." + self.id);
        // Keep the other version in the history first, then save this one over it.
        const k = await DB.rpc("studio_save_lesson", { _id: self.id, _patch: {}, _rev: r.rev, _kind: "manual" });
        self.rev = k.rev; self.conflict = false; box.innerHTML = "";
        await self.save("manual");
      }, "Your version was saved. The other one is in the version history.");
    });
    box.querySelector("#cf-theirs").addEventListener("click", function () {
      // Your copy stays on this device: the editor offers it again when the lesson opens.
      self.dirty = false; window.removeEventListener("beforeunload", self.onUnload); APP.rerender();
    });
  };

  // ---------------------------------------------------------------- version history
  P.versions = async function () {
    const self = this;
    this.commitText();
    if (this.dirty) { try { await this.save("auto"); } catch (e) {} }
    const vs = await DB.select("studio_lesson_versions", "select=version,kind,title,saved_at&lesson_id=eq." + this.id + "&order=version.desc&limit=60");
    const KIND = { auto: "Autosave", manual: "Saved draft", publish: "Published", restore: "Restored", ai: "AI draft" };
    APP.openModal('<h2 id="modal-title" class="h3">Version history</h2><p class="hint">Versions are kept when you save a draft, publish, restore, and every 10 minutes while you work. The latest 60 are kept.</p>' +
      (vs.length ? '<ul class="plain-list versions">' + vs.map(function (v) {
        return '<li><span><strong>' + esc(fmt(v.saved_at)) + "</strong> · " + esc(KIND[v.kind] || v.kind) + ' <span class="hint" dir="auto">“' + esc(v.title) + '”</span></span> <button class="btn btn-outline btn-sm" type="button" data-ver="' + esc(v.version) + '" aria-label="Restore the version from ' + esc(fmt(v.saved_at)) + '">Restore</button></li>';
      }).join("") + "</ul>" : APP.empty("No versions yet.")) + '<div class="dialog-actions"><button class="btn btn-primary" type="button" id="vh-close">Close</button></div>');
    document.getElementById("vh-close").addEventListener("click", APP.closeModal);
    document.getElementById("modal-body").querySelectorAll("[data-ver]").forEach(function (b) {
      b.addEventListener("click", async function () {
        if (!(await APP.ask("Restore this version? Your current lesson is kept in the history first, so you can come back to it.", { confirmLabel: "Restore version" }))) return;
        await APP.act(async function () {
          const k = await DB.rpc("studio_save_lesson", { _id: self.id, _patch: {}, _rev: self.rev, _kind: "manual" });
          await DB.rpc("studio_restore_version", { _id: self.id, _version: +b.dataset.ver, _rev: k.rev });
          self.dirty = false; try { localStorage.removeItem(self.key()); } catch (e) {}
          window.removeEventListener("beforeunload", self.onUnload); APP.closeModal(); APP.rerender();
        }, "Version restored.");
      });
    });
  };

  // ---------------------------------------------------------------- translations
  // Texts to translate, keyed so they can be put back in place. Equations (LaTeX) are never sent, so math
  // notation is kept exactly.
  function collect(L) {
    const items = [], add = function (k, t) { if (t && String(t).trim()) items.push({ k: k, t: String(t) }); };
    add("title", L.title); add("summary", L.summary);
    (L.objectives || []).forEach(function (o, i) { add("obj." + i, o); });
    L.content.sections.forEach(function (s) {
      add("s." + s.id, s.title);
      (s.blocks || []).forEach(function (b) {
        const p = "b." + b.id + ".";
        if (b.type === "heading") add(p + "text", b.text);
        if (b.type === "text" || b.type === "summary") add(p + "html", b.html);
        if (b.type === "image") { add(p + "alt", b.alt); add(p + "caption", b.caption); }
        if (b.type === "video" || b.type === "file") add(p + "title", b.title);
        if (b.type === "table") { add(p + "caption", b.caption); (b.rows || []).forEach(function (r, ri) { r.forEach(function (c, ci) { add(p + "c." + ri + "." + ci, c); }); }); }
        if (b.type === "question") { add(p + "prompt", b.prompt); add(p + "explanation", b.explanation); (b.options || []).forEach(function (o, i) { add(p + "o." + i, o); }); }
        if (b.type === "objectives") (b.items || []).forEach(function (o, i) { add(p + "i." + i, o); });
      });
    });
    return items;
  }
  function apply(L, map) {
    const t = function (k, orig) { return map[k] != null ? map[k] : orig; };
    const c = JSON.parse(JSON.stringify(L.content));
    c.sections.forEach(function (s) {
      s.title = t("s." + s.id, s.title);
      (s.blocks || []).forEach(function (b) {
        const p = "b." + b.id + ".";
        if (b.type === "heading") b.text = t(p + "text", b.text);
        if (b.type === "text" || b.type === "summary") b.html = C.sanitize(t(p + "html", b.html));
        if (b.type === "image") { b.alt = t(p + "alt", b.alt); b.caption = t(p + "caption", b.caption); }
        if (b.type === "video" || b.type === "file") b.title = t(p + "title", b.title);
        if (b.type === "table") { b.caption = t(p + "caption", b.caption); b.rows = (b.rows || []).map(function (r, ri) { return r.map(function (x, ci) { return t(p + "c." + ri + "." + ci, x); }); }); }
        if (b.type === "question") { b.prompt = t(p + "prompt", b.prompt); b.explanation = t(p + "explanation", b.explanation); b.options = (b.options || []).map(function (o, i) { return t(p + "o." + i, o); }); }
        if (b.type === "objectives") b.items = (b.items || []).map(function (o, i) { return t(p + "i." + i, o); });
      });
    });
    return { title: t("title", L.title), summary: t("summary", L.summary), objectives: (L.objectives || []).map(function (o, i) { return t("obj." + i, o); }), content: c };
  }
  P.drawTranslations = function () {
    const self = this, L = this.L, tr = L.translations || {};
    const langs = Object.keys(tr);
    const avail = SA.LANGS.filter(function (x) { return x[0] !== L.language && !tr[x[0]]; });
    this.panel.innerHTML = '<p>Prepare the lesson in more languages. Students choose the language when they open it. ' +
      "Only translations you mark as reviewed are published. Equations are kept exactly as written.</p>" +
      (langs.length ? '<ul class="plain-list">' + langs.map(function (c) {
        return '<li><strong>' + esc(SA.langName(c)) + "</strong> " + (tr[c].reviewed ? '<span class="pill ok">Reviewed</span>' : '<span class="pill warn">Not reviewed</span>') +
          ' <button class="btn btn-outline btn-sm" type="button" data-tr="review" data-lang="' + esc(c) + '">Review side by side</button> <button class="btn btn-ghost btn-sm text-danger" type="button" data-tr="del" data-lang="' + esc(c) + '">Remove</button></li>';
      }).join("") + "</ul>" : APP.empty("No translations yet.")) +
      (avail.length ? '<div class="row mt-8"><label for="tr-lang">Add a language</label><select class="input" id="tr-lang">' + SA.opts(avail, avail[0][0]) + '</select><button class="btn btn-primary" type="button" data-tr="ai">🤖 Translate with AI</button><button class="btn btn-outline" type="button" data-tr="manual">Translate it myself</button></div>' : "") +
      '<div id="tr-out" aria-live="polite"></div>';
    this.panel.onclick = async function (e) {
      const b = e.target.closest("[data-tr]"); if (!b) return;
      const out = self.panel.querySelector("#tr-out");
      if (b.dataset.tr === "del") {
        if (!(await APP.ask("Remove the " + SA.langName(b.dataset.lang) + " translation?", { confirmLabel: "Remove translation" }))) return;
        delete L.translations[b.dataset.lang]; self.changed(true); self.drawTranslations(); return;
      }
      if (b.dataset.tr === "review") { self.reviewTranslation(b.dataset.lang); return; }
      const lang = self.panel.querySelector("#tr-lang").value;
      if (b.dataset.tr === "manual") { L.translations = Object.assign({}, L.translations); L.translations[lang] = Object.assign(apply(L, {}), { reviewed: false }); self.changed(true); self.reviewTranslation(lang); return; }
      const items = collect(L);
      if (!items.length) { APP.toast("Write the lesson first."); return; }
      b.disabled = true; out.innerHTML = '<p class="hint" role="status">Translating ' + items.length + " pieces of text into " + esc(SA.langName(lang)) + "…</p>";
      try {
        const map = {};
        const chunks = [[]]; let size = 0;
        items.forEach(function (x) {
          const cur = chunks[chunks.length - 1];
          if (cur.length && (cur.length >= 250 || size + x.t.length > 38000)) { chunks.push([]); size = 0; }
          chunks[chunks.length - 1].push(x); size += x.t.length;
        });
        for (const chunk of chunks) {
          const r = await SV.call("/api/studio/translate", { json: { to: lang, items: chunk } });
          r.items.forEach(function (x) { if (x.t != null) map[x.k] = x.t; });
        }
        const missing = items.filter(function (x) { return map[x.k] == null; }).length;
        L.translations = Object.assign({}, L.translations); L.translations[lang] = Object.assign(apply(L, map), { reviewed: false });
        self.changed(true); APP.toast(missing ? missing + " pieces couldn't be translated and were left in the original language." : "Translated. Review it before publishing.");
        self.reviewTranslation(lang);
      } catch (x) { out.innerHTML = '<div class="notice notice-error" role="alert"><div>' + esc(x.message) + "</div></div>"; b.disabled = false; }
    };
  };
  P.reviewTranslation = function (lang) {
    const self = this, L = this.L, T = L.translations[lang];
    const orig = collect(L), now = {}; collect(Object.assign({}, T, { content: T.content })).forEach(function (x) { now[x.k] = x.t; });
    const isHtml = function (k) { return /\.html$/.test(k); };
    this.panel.innerHTML = '<p><button class="btn btn-ghost btn-sm" type="button" id="tr-back">← All translations</button></p><h3 class="h4">' + esc(SA.langName(lang)) + ": review side by side</h3>" +
      '<p class="hint">Change anything that isn\'t right. Equations aren\'t translated.</p>' +
      '<div class="tr-grid" role="table" aria-label="Original and translation"><div role="row" class="tr-row tr-headrow"><span role="columnheader">Original (' + esc(SA.langName(L.language)) + ')</span><span role="columnheader">' + esc(SA.langName(lang)) + "</span></div>" +
      orig.map(function (x, i) {
        const o = isHtml(x.k) ? '<div class="tr-orig" data-o="' + i + '" dir="auto"></div>' : '<div class="tr-orig" dir="auto">' + esc(x.t) + "</div>";
        const v = isHtml(x.k) ? '<div class="rt-area input" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Translation ' + (i + 1) + '" data-trk="' + esc(x.k) + '" lang="' + esc(lang) + '" dir="auto"></div>'
          : '<textarea class="input" rows="' + Math.min(6, 1 + Math.floor(x.t.length / 70)) + '" aria-label="Translation ' + (i + 1) + '" data-trk="' + esc(x.k) + '" lang="' + esc(lang) + '" dir="auto">' + esc(now[x.k] != null ? now[x.k] : "") + "</textarea>";
        return '<div role="row" class="tr-row"><span role="cell">' + o + '</span><span role="cell">' + v + "</span></div>";
      }).join("") + "</div>" +
      '<label class="check-row mt-8"><input type="checkbox" id="tr-ok"' + (T.reviewed ? " checked" : "") + "> I've reviewed this translation (it will be published with the lesson)</label>";
    orig.forEach(function (x, i) {
      if (!isHtml(x.k)) return;
      C.setSafe(self.panel.querySelector('[data-o="' + i + '"]'), x.t);
      C.setSafe(self.panel.querySelector('[data-trk="' + x.k + '"]'), now[x.k] != null ? now[x.k] : "");
    });
    const map = Object.assign({}, now);
    this.panel.onclick = function (e) { if (e.target.id === "tr-back") self.drawTranslations(); };
    this.panel.oninput = function (e) {
      const k = e.target.dataset && e.target.dataset.trk; if (!k) return;
      map[k] = e.target.hasAttribute("contenteditable") ? C.sanitize(e.target.innerHTML) : e.target.value;
      const keep = L.translations[lang].reviewed;
      L.translations[lang] = Object.assign(apply(L, map), { reviewed: keep });
      self.changed();
    };
    this.panel.onchange = function (e) { if (e.target.id === "tr-ok") { L.translations[lang].reviewed = e.target.checked; self.changed(true); self.say(e.target.checked ? "Translation marked as reviewed." : "Translation marked as not reviewed."); } };
  };

  // ---------------------------------------------------------------- preview and publish
  P.studentFiles = function () { return this.files; };
  P.preview = async function () {
    const self = this;
    this.commitText();
    if (this.dirty) { try { await this.save("manual"); } catch (e) { if (this.conflict) return; } }
    const v = await DB.rpc("studio_validate", { _lesson: this.id, _p: null }).catch(function (e) { return { errors: [e.message], warnings: [] }; });
    const langs = [this.L.language].concat(Object.keys(this.L.translations || {}));
    let width = "phone", lang = this.L.language, answers = false;
    const checks = function () {
      const e = v.errors || [], w = v.warnings || [];
      return (e.length ? '<div class="notice notice-error" role="alert"><div><strong>Fix before publishing (' + e.length + ")</strong><ul>" + e.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul></div></div>" : '<div class="notice notice-ok"><div>✓ No problems found.</div></div>') +
        (w.length ? '<div class="notice notice-warn"><div><strong>Check these</strong><ul>' + w.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul></div></div>" : "");
    };
    APP.openModal('<div class="sp-wrap">' + SA.stepper(2) + '<h2 id="modal-title" class="h3">Preview as Student</h2>' +
      '<div class="sp-controls"><fieldset class="switch3"><legend class="sr-only">Screen size</legend>' + [["phone", "📱 Phone"], ["tablet", "Tablet"], ["desktop", "🖥 Computer"]].map(function (o) {
        return '<label><input type="radio" name="sp-w" value="' + o[0] + '"' + (o[0] === width ? " checked" : "") + "><span>" + o[1] + "</span></label>"; }).join("") + "</fieldset>" +
      (langs.length > 1 ? '<label for="sp-lang">Language</label><select class="input input-sm" id="sp-lang">' + langs.map(function (c) { return '<option value="' + esc(c) + '">' + esc(SA.langName(c)) + (c !== self.L.language && !self.L.translations[c].reviewed ? " (not reviewed)" : "") + "</option>"; }).join("") + "</select>" : "") +
      '<label class="check-row"><input type="checkbox" id="sp-ans"> Show answer keys (to check them)</label></div>' +
      '<div class="sp-grid"><div class="sp-device-wrap"><div class="sp-device w-' + width + '" id="sp-device"><div class="lesson-view-frame" id="sp-view"></div></div></div>' +
      '<aside class="sp-checks" aria-label="Checks before publishing"><h3 class="h4">Checks</h3><div id="sp-checks">' + checks() + "</div></aside></div>" +
      '<div class="dialog-actions"><button class="btn btn-outline" type="button" id="sp-edit">Edit</button><button class="btn btn-outline" type="button" id="sp-save">Save Draft</button>' +
      '<button class="btn btn-primary" type="button" id="sp-pub"' + ((v.errors || []).length ? ' disabled aria-describedby="sp-checks"' : "") + ">📤 Publish</button></div></div>");
    const body = document.getElementById("modal-body").querySelector(".sp-wrap"), dlg = document.getElementById("modal");
    dlg.classList.add("modal-wide");
    dlg.addEventListener("close", function off() { dlg.removeEventListener("close", off); dlg.classList.remove("modal-wide"); });
    const draw = function () {
      const L = self.L, T = lang !== L.language ? L.translations[lang] : null;
      const lesson = T ? { title: T.title, subject: L.subject, grade: L.grade, language: lang, objectives: T.objectives, summary: T.summary, content: T.content } : L;
      const view = body.querySelector("#sp-view");
      view.textContent = "";
      view.appendChild(C.el("h1", { className: "lv-title h3", dir: "auto" }, lesson.title));
      const inner = C.el("div"); view.appendChild(inner);
      C.render(inner, lesson, { headingLevel: 2, files: self.files, loadFile: SA.load, showAnswers: answers, readOnlyNote: answers ? null : "Students choose an answer and press Check answer.",
        onOpenFile: function (r) { SA.previewDialog(r); } });
    };
    draw();
    body.addEventListener("change", function (e) {
      if (e.target.name === "sp-w") { width = e.target.value; body.querySelector("#sp-device").className = "sp-device w-" + width; }
      if (e.target.id === "sp-lang") { lang = e.target.value; draw(); }
      if (e.target.id === "sp-ans") { answers = e.target.checked; draw(); }
    });
    body.querySelector("#sp-edit").addEventListener("click", APP.closeModal);
    body.querySelector("#sp-save").addEventListener("click", async function () { try { await self.save("manual"); APP.toast("Draft saved."); } catch (e) {} });
    body.querySelector("#sp-pub").addEventListener("click", function () { self.publishDialog(); });
  };
  P.publishDialog = async function () {
    const self = this, circs = await SA.myCircles();
    if (!circs.length) { APP.toast("Create a Study Circle first. Lessons are published to circles."); return; }
    const p = { circle_id: circs[0].id, audience: "all", student_ids: [], publish_at: "", available_from: "", available_until: "" };
    let when = "now", students = [], v = { errors: [], warnings: [] }, busy = false;
    APP.openModal('<form id="pub-form" class="pub-form">' + SA.stepper(3) + '<h2 id="modal-title" class="h3">Publish “' + esc(this.L.title) + '”</h2>' +
      '<div class="field"><label for="pb-circle">Study Circle</label><select class="input" id="pb-circle">' + circs.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.name) + "</option>"; }).join("") + "</select></div>" +
      '<fieldset><legend>Who gets it</legend><label class="check-row"><input type="radio" name="pb-aud" value="all" checked> All students in the circle</label><label class="check-row"><input type="radio" name="pb-aud" value="selected"> Only the students I choose</label>' +
      '<div id="pb-students" class="chip-checks" hidden></div></fieldset>' +
      '<fieldset><legend>When</legend><label class="check-row"><input type="radio" name="pb-when" value="now" checked> Publish now</label><label class="check-row"><input type="radio" name="pb-when" value="later"> Schedule for later</label>' +
      '<div class="field" id="pb-at-f" hidden><label for="pb-at">Publish on</label><input class="input" type="datetime-local" id="pb-at"></div></fieldset>' +
      '<details><summary>Availability dates (optional)</summary><div class="form-grid"><div class="field"><label for="pb-from">Students can open it from</label><input class="input" type="datetime-local" id="pb-from"></div>' +
      '<div class="field"><label for="pb-until">Until</label><input class="input" type="datetime-local" id="pb-until"></div></div></details>' +
      '<div id="pb-checks" aria-live="polite"></div><p class="recip" id="pb-recip"></p>' +
      '<div class="dialog-actions"><button class="btn btn-outline" type="button" id="pb-back">Back to preview</button><button class="btn btn-primary" type="submit" id="pb-go">📤 Publish now</button></div></form>');
    const f = document.getElementById("pub-form");
    async function loadStudents() {
      students = await DB.rpc("studio_circle_students", { _circle: p.circle_id }).catch(function () { return []; });
      f.querySelector("#pb-students").innerHTML = students.length ? students.map(function (s) { return '<label class="chip-check"><input type="checkbox" value="' + esc(s.student_id) + '" data-stu> ' + esc(s.name) + "</label>"; }).join("") : '<p class="hint">No active students in this circle yet.</p>';
      p.student_ids = [];
    }
    async function check() {
      v = await DB.rpc("studio_validate", { _lesson: self.id, _p: p }).catch(function (e) { return { errors: [e.message], warnings: [] }; });
      const e = v.errors || [], w = v.warnings || [];
      f.querySelector("#pb-checks").innerHTML = (e.length ? '<div class="notice notice-error" role="alert"><div><strong>Fix before publishing</strong><ul>' + e.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul></div></div>" : "") +
        (w.length ? '<div class="notice notice-warn"><div><strong>Check these</strong><ul>' + w.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul></div></div>" : "");
      const n = p.audience === "all" ? students.length : p.student_ids.length;
      f.querySelector("#pb-recip").textContent = "👥 " + n + (n === 1 ? " student" : " students") + " will be told it's ready (and their parents can see it)." + (when === "later" && p.publish_at ? " On " + fmt(p.publish_at) + "." : "");
      f.querySelector("#pb-go").disabled = !!e.length;
    }
    await loadStudents(); await check();
    f.addEventListener("change", async function (e) {
      const t = e.target;
      if (t.id === "pb-circle") { p.circle_id = t.value; await loadStudents(); }
      if (t.name === "pb-aud") { p.audience = t.value; f.querySelector("#pb-students").hidden = t.value !== "selected"; }
      if (t.matches("[data-stu]")) p.student_ids = Array.from(f.querySelectorAll("[data-stu]:checked")).map(function (x) { return x.value; });
      if (t.name === "pb-when") { when = t.value; f.querySelector("#pb-at-f").hidden = when !== "later"; f.querySelector("#pb-go").textContent = when === "later" ? "📤 Schedule" : "📤 Publish now"; if (when === "now") p.publish_at = ""; }
      if (t.id === "pb-at") p.publish_at = SA.fromLocal(t.value);
      if (t.id === "pb-from") p.available_from = SA.fromLocal(t.value);
      if (t.id === "pb-until") p.available_until = SA.fromLocal(t.value);
      await check();
    });
    f.querySelector("#pb-back").addEventListener("click", function () { self.preview(false); });
    f.addEventListener("submit", async function (e) {
      e.preventDefault(); if (busy) return;
      if (when === "later" && !p.publish_at) { APP.toast("Choose when to publish."); f.querySelector("#pb-at").focus(); return; }
      busy = true; f.querySelector("#pb-go").disabled = true;
      const ok = await APP.act(async function () { await DB.rpc("studio_publish", { _lesson: self.id, _p: p }); }, when === "later" ? "Scheduled. Students are told when it opens." : "Published. Students have been told.");
      busy = false;
      if (ok) { APP.closeModal(); self.dirty = false; self.rev = (await DB.select("studio_lessons", "select=rev&id=eq." + self.id))[0].rev; SA.go("publish"); }
      else { f.querySelector("#pb-go").disabled = false; await check(); }
    });
  };
})();

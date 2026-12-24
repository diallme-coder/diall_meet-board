/* Teaching Studio: shared pieces for the tutor's editor and preview, students, parents and meetings.
 *  - sanitize(): keeps only simple formatting (paragraphs, bold, italic, lists, https links, sub/superscript).
 *  - math(): turns simple LaTeX (x^2, \frac{a}{b}, \sqrt{x}, Greek letters, operators) into MathML, which
 *    browsers draw and screen readers read; the original text is kept as alttext.
 *  - render(): draws a lesson. Students answer questions through the server (answers never reach the page
 *    before the student answers). Everything from the lesson is built with DOM methods and textContent.
 *  - preview(): shows a library file (PDF, image, video, Word, PowerPoint, Excel or text). */
(function () {
  "use strict";
  const MML = "http://www.w3.org/1998/Math/MathML";

  // ---------------------------------------------------------------- safe formatting
  const ALLOWED = { P: 1, BR: 1, B: 1, STRONG: 1, I: 1, EM: 1, U: 1, UL: 1, OL: 1, LI: 1, A: 1, SUB: 1, SUP: 1 };
  function cleanNode(src, out) {
    src.childNodes.forEach(function (n) {
      if (n.nodeType === 3) { out.appendChild(document.createTextNode(n.nodeValue)); return; }
      if (n.nodeType !== 1) return;
      const tag = n.tagName.toUpperCase();
      if (/^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|SVG|MATH|TEMPLATE|NOSCRIPT|LINK|META|FORM|INPUT|BUTTON|TEXTAREA|SELECT)$/.test(tag)) return;
      if (tag === "DIV" || tag === "SPAN" || tag === "FONT" || tag === "H1" || tag === "H2" || tag === "H3" || tag === "H4" || tag === "H5" || tag === "H6") {
        // Containers are unwrapped; block-level ones become paragraphs.
        if (tag === "SPAN" || tag === "FONT") { cleanNode(n, out); return; }
        const p = document.createElement("p"); cleanNode(n, p); if (p.textContent.trim() || p.querySelector("br")) out.appendChild(p); return;
      }
      if (!ALLOWED[tag]) { cleanNode(n, out); return; }
      const el = document.createElement(tag === "STRONG" ? "b" : tag === "EM" ? "i" : tag.toLowerCase());
      if (tag === "A") {
        const href = n.getAttribute("href") || "";
        if (!/^https:\/\/[^\s<>"]+$/i.test(href)) { cleanNode(n, out); return; }
        el.setAttribute("href", href); el.setAttribute("target", "_blank"); el.setAttribute("rel", "noopener noreferrer nofollow");
      }
      cleanNode(n, el);
      out.appendChild(el);
    });
  }
  // Returns safe HTML. Parsing happens in an inert template, so nothing loads or runs while cleaning.
  // A <template> holds parsed markup that is inert: nothing in it loads or runs, not even an image.
  // Event-handler and style attributes are dropped before parsing, so the browser never even sees one (it would block
  // it anyway: the page's security policy refuses inline handlers).
  function parse(html) {
    const t = document.createElement("template");
    t.innerHTML = String(html || "").replace(/<[a-z][^>]*>/gi, function (tag) { return tag.replace(/([\s\/"'])(?:on[a-z]+|style)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "$1 "); });
    return t.content;
  }
  function sanitize(html) {
    const wrap = document.createElement("div");
    cleanNode(parse(html), wrap);
    return wrap.innerHTML.slice(0, 60000);
  }
  function setSafe(el, html) { // el gets the cleaned nodes
    el.textContent = "";
    cleanNode(parse(html), el);
  }

  // ---------------------------------------------------------------- equations (LaTeX subset to MathML)
  const SYM = { alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", theta: "θ", lambda: "λ", mu: "μ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", omega: "ω",
    Delta: "Δ", Gamma: "Γ", Theta: "Θ", Lambda: "Λ", Pi: "Π", Sigma: "Σ", Phi: "Φ", Omega: "Ω", infty: "∞", partial: "∂", nabla: "∇", degree: "°" };
  const OPS = { times: "×", div: "÷", cdot: "·", pm: "±", mp: "∓", le: "≤", leq: "≤", ge: "≥", geq: "≥", neq: "≠", ne: "≠", approx: "≈", equiv: "≡", to: "→", rightarrow: "→",
    leftarrow: "←", Rightarrow: "⇒", iff: "⇔", in: "∈", notin: "∉", subset: "⊂", cup: "∪", cap: "∩", forall: "∀", exists: "∃", angle: "∠", perp: "⊥", parallel: "∥",
    sum: "∑", prod: "∏", int: "∫", circ: "∘", ldots: "…", cdots: "⋯", propto: "∝" };
  function mel(tag, kids, text) {
    const e = document.createElementNS(MML, tag);
    if (text != null) e.textContent = text;
    (kids || []).forEach(function (k) { if (k) e.appendChild(k); });
    return e;
  }
  function parseTex(src) {
    let i = 0;
    const s = String(src).slice(0, 500);
    function group() { // {...} or a single token
      skip();
      if (s[i] === "{") { i++; const r = seq("}"); if (s[i] === "}") i++; return r; }
      return atom();
    }
    function skip() { while (i < s.length && s[i] === " ") i++; }
    function atom() {
      skip();
      const c = s[i];
      if (c == null) return null;
      if (c === "\\") {
        const m = /^\\([a-zA-Z]+|.)/.exec(s.slice(i)); i += m[0].length;
        const name = m[1];
        if (name === "frac") { const a = group(), b = group(); return mel("mfrac", [a || mel("mrow"), b || mel("mrow")]); }
        if (name === "sqrt") {
          if (s[i] === "[") { const end = s.indexOf("]", i); const idx = parseTex(s.slice(i + 1, end)); i = end + 1; return mel("mroot", [group() || mel("mrow"), idx]); }
          return mel("msqrt", [group()]);
        }
        if (name === "text" || name === "mathrm") { skip(); if (s[i] === "{") { const end = s.indexOf("}", i); const t = s.slice(i + 1, end < 0 ? s.length : end); i = end < 0 ? s.length : end + 1; return mel("mtext", null, t); } }
        if (name === "left" || name === "right") { const d = s[i] === "\\" ? (i += 2, s[i - 1]) : s[i++]; return d === "." ? null : mel("mo", null, d); }
        if (name === "," || name === ";" || name === " " || name === "quad") return mel("mspace", null).setAttribute ? (function () { const sp = mel("mspace"); sp.setAttribute("width", "0.3em"); return sp; })() : null;
        if (name === "{" || name === "}" || name === "%" || name === "$") return mel("mo", null, name);
        if (SYM[name]) return mel("mi", null, SYM[name]);
        if (OPS[name]) return mel("mo", null, OPS[name]);
        if (/^(sin|cos|tan|log|ln|exp|lim|max|min)$/.test(name)) return mel("mi", null, name);
        return mel("mi", null, name);
      }
      if (/[0-9.]/.test(c)) { const m = /^[0-9]*\.?[0-9]+/.exec(s.slice(i)) || [c]; i += m[0].length; return mel("mn", null, m[0]); }
      if (/[a-zA-Z]/.test(c)) { i++; return mel("mi", null, c); }
      if (c === "{") { i++; const r = seq("}"); if (s[i] === "}") i++; return r; }
      i++;
      if (c === "*") return mel("mo", null, "×");
      if (c === "-") return mel("mo", null, "−");
      return mel("mo", null, c);
    }
    function seq(stop) {
      const row = mel("mrow");
      while (i < s.length && s[i] !== stop) {
        skip();
        if (i >= s.length || s[i] === stop) break;
        let base = atom();
        if (!base) continue;
        skip();
        let sub = null, sup = null;
        for (let k = 0; k < 2; k++) {
          if (s[i] === "^") { i++; sup = group(); skip(); }
          else if (s[i] === "_") { i++; sub = group(); skip(); }
        }
        if (s[i] === "'" ) { i++; sup = mel("mo", null, "′"); }
        if (sub && sup) base = mel("msubsup", [base, sub, sup]);
        else if (sup) base = mel("msup", [base, sup]);
        else if (sub) base = mel("msub", [base, sub]);
        row.appendChild(base);
      }
      return row;
    }
    return seq(null);
  }
  function math(tex, block) {
    const m = document.createElementNS(MML, "math");
    m.setAttribute("display", block === false ? "inline" : "block");
    m.setAttribute("alttext", String(tex).slice(0, 500));
    try { m.appendChild(parseTex(tex)); } catch (e) { m.appendChild(mel("mtext", null, String(tex))); }
    return m;
  }

  // ---------------------------------------------------------------- small DOM helpers
  function el(tag, attrs, text) {
    const e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { if (attrs[k] == null) return; if (k === "className") e.className = attrs[k]; else e.setAttribute(k, attrs[k]); });
    if (text != null) e.textContent = text;
    return e;
  }
  let seq = 0;
  const uid = function (p) { return (p || "s") + "-" + (++seq); };
  // Files are private: the page downloads them through a short-lived link and shows them from a local copy
  // (blob:), so no outside address ever appears in an image or video tag.
  const MIME = { pdf: "application/pdf", image: "image/*", video: "video/mp4", text: "text/plain" };
  const blobs = new Map();
  async function blobUrl(res, load) {
    const key = res.path || res.id;
    if (blobs.has(key)) return blobs.get(key);
    const p = load(res).then(function (buf) {
      let type = MIME[res.kind] || "application/octet-stream";
      if (res.kind === "image") type = /\.png$/i.test(res.path) ? "image/png" : /\.webp$/i.test(res.path) ? "image/webp" : "image/jpeg";
      if (res.kind === "video") type = /\.webm$/i.test(res.path) ? "video/webm" : "video/mp4";
      return URL.createObjectURL(new Blob([buf], { type: type }));
    });
    blobs.set(key, p);
    p.catch(function () { blobs.delete(key); });
    return p;
  }
  function forget() { blobs.forEach(function (p) { p.then(function (u) { URL.revokeObjectURL(u); }).catch(function () {}); }); blobs.clear(); }
  const KINDS = { pdf: "PDF", docx: "Word document", pptx: "PowerPoint", xlsx: "Excel sheet", image: "Image", video: "Video", text: "Text", link: "Link" };
  const GRADES = { k: "Kindergarten", college: "College", adult: "Adult" };
  function gradeName(g) { return GRADES[g] || (g ? "Grade " + g : ""); }

  // ---------------------------------------------------------------- lesson renderer
  // lesson: { title, subject, grade, objectives[], summary, content: { sections } }
  // opts: { headingLevel (2), files: { id: {name, kind, path, url} }, loadFile(res): Promise<ArrayBuffer>, onOpenFile(res, title),
  //         answer(blockId, choice): Promise<{correct, correct_index, explanation}> | null,
  //         answers: { blockId: {choice, correct} }, showAnswers (tutor preview), lang, onComplete }
  function render(root, lesson, opts) {
    opts = opts || {};
    const H = opts.headingLevel || 2;
    root.textContent = "";
    root.classList.add("lesson-view");
    if (lesson.language) root.setAttribute("lang", lesson.language);
    const meta = [lesson.subject, gradeName(lesson.grade)].filter(Boolean).join(" · ");
    if (meta) root.appendChild(el("p", { className: "lv-meta" }, meta));
    const objs = (lesson.objectives || []).filter(Boolean);
    if (objs.length) {
      const box = el("section", { className: "lv-objectives", "aria-labelledby": "lv-obj-h" });
      box.appendChild(el("h" + H, { id: "lv-obj-h" }, opts.labels && opts.labels.objectives || "Learning objectives"));
      const ul = el("ul"); objs.forEach(function (o) { ul.appendChild(el("li", { dir: "auto" }, o)); }); box.appendChild(ul);
      root.appendChild(box);
    }
    const sections = (lesson.content && lesson.content.sections) || [];
    const toc = sections.length > 2 ? el("nav", { className: "lv-toc", "aria-label": "Lesson sections" }) : null;
    if (toc) { const ol = el("ol"); sections.forEach(function (s, i) { const li = el("li"); li.appendChild(el("a", { href: "#lv-sec-" + i }, s.title || "Section " + (i + 1))); ol.appendChild(li); }); toc.appendChild(ol); root.appendChild(toc); }
    sections.forEach(function (s, si) {
      const sec = el("section", { className: "lv-section", id: "lv-sec-" + si, "aria-labelledby": "lv-sec-h-" + si });
      sec.appendChild(el("h" + H, { id: "lv-sec-h-" + si, dir: "auto", tabindex: "-1" }, s.title || "Section " + (si + 1)));
      (s.blocks || []).forEach(function (b) { const node = block(b, opts, H + 1); if (node) sec.appendChild(node); });
      root.appendChild(sec);
    });
    if (lesson.summary) {
      const box = el("section", { className: "lv-summary", "aria-labelledby": "lv-sum-h" });
      box.appendChild(el("h" + H, { id: "lv-sum-h" }, opts.labels && opts.labels.summary || "Summary"));
      box.appendChild(el("p", { dir: "auto" }, lesson.summary));
      root.appendChild(box);
    }
    if (toc) toc.addEventListener("click", function (e) { const a = e.target.closest("a"); if (!a) return; e.preventDefault(); const t = root.querySelector(a.getAttribute("href") + " h" + H); if (t) { t.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); t.focus(); } });
  }

  function block(b, opts, h) {
    switch (b.type) {
      case "heading": return el("h" + Math.min(6, h), { className: "lv-heading", dir: "auto" }, b.text || "");
      case "text": case "summary": { const d = el("div", { className: "lv-text" + (b.type === "summary" ? " lv-text-summary" : ""), dir: "auto" }); setSafe(d, b.html); return d; }
      case "math": { const f = el("div", { className: "lv-math" }); f.appendChild(math(b.tex || "")); return f; }
      case "objectives": {
        const d = el("div", { className: "lv-objectives-block" }); d.appendChild(el("p", { className: "lv-label" }, "In this part you will:"));
        const ul = el("ul"); (b.items || []).forEach(function (x) { ul.appendChild(el("li", { dir: "auto" }, x)); }); d.appendChild(ul); return d;
      }
      case "table": {
        const rows = (b.rows || []).filter(function (r) { return Array.isArray(r); });
        if (!rows.length) return null;
        const wrap = el("div", { className: "table-wrap", tabindex: "0", role: "region", "aria-label": b.caption || "Table" });
        const t = el("table", { className: "lv-table" });
        if (b.caption) t.appendChild(el("caption", { dir: "auto" }, b.caption));
        const thead = el("thead"), tr = el("tr");
        rows[0].forEach(function (c) { tr.appendChild(el("th", { scope: "col", dir: "auto" }, c)); });
        thead.appendChild(tr); t.appendChild(thead);
        const tb = el("tbody");
        rows.slice(1).forEach(function (r) { const row = el("tr"); r.forEach(function (c, ci) { row.appendChild(el(ci === 0 && b.rowHeaders ? "th" : "td", ci === 0 && b.rowHeaders ? { scope: "row", dir: "auto" } : { dir: "auto" }, c)); }); tb.appendChild(row); });
        t.appendChild(tb); wrap.appendChild(t); return wrap;
      }
      case "image": {
        const fig = el("figure", { className: "lv-figure" });
        const res = opts.files && opts.files[b.resource_id];
        const img = el("img", { alt: b.decorative ? "" : (b.alt || ""), loading: "lazy", decoding: "async" });
        fig.appendChild(img);
        if (b.caption) fig.appendChild(el("figcaption", { dir: "auto" }, b.caption));
        if (res && opts.loadFile) blobUrl(res, opts.loadFile).then(function (u) { img.src = u; }).catch(function () { img.replaceWith(el("p", { className: "notice notice-warn" }, "This image couldn't be loaded.")); });
        else img.replaceWith(el("p", { className: "notice notice-warn" }, "Image not available."));
        return fig;
      }
      case "video": {
        const box = el("div", { className: "lv-media" });
        const res = opts.files && opts.files[b.resource_id];
        const title = b.title || (res && res.name) || "Video";
        if (res && res.kind === "video" && opts.loadFile) {
          const v = el("video", { controls: "", preload: "metadata", "aria-label": title });
          box.appendChild(el("p", { className: "lv-label", dir: "auto" }, "🎬 " + title));
          box.appendChild(v);
          blobUrl(res, opts.loadFile).then(function (u) { v.src = u; }).catch(function () { v.replaceWith(el("p", { className: "notice notice-warn" }, "This video couldn't be loaded.")); });
        } else {
          const url = (res && res.url) || b.url;
          if (url && /^https:\/\//.test(url)) {
            const a = el("a", { href: url, target: "_blank", rel: "noopener noreferrer nofollow", className: "lv-link" }, "🎬 " + title + " (opens in a new tab)");
            box.appendChild(a);
          } else box.appendChild(el("p", { className: "notice notice-warn" }, "Video not available."));
        }
        return box;
      }
      case "file": {
        const res = opts.files && opts.files[b.resource_id];
        const box = el("div", { className: "lv-file" });
        if (!res) { box.appendChild(el("p", { className: "notice notice-warn" }, "File not available.")); return box; }
        box.appendChild(el("span", { className: "lv-file-name", dir: "auto" }, "📄 " + (b.title || res.name)));
        box.appendChild(el("span", { className: "lv-file-kind" }, KINDS[res.kind] || "File"));
        const btn = el("button", { type: "button", className: "btn btn-outline btn-sm" }, "Open");
        btn.setAttribute("aria-label", "Open " + (b.title || res.name));
        btn.addEventListener("click", function () { if (opts.onOpenFile) opts.onOpenFile(res, b.title || res.name); });
        box.appendChild(btn);
        return box;
      }
      case "question": return question(b, opts);
      default: return null; // notes and unknown blocks are never shown to students
    }
  }

  function question(b, opts) {
    const fs = el("fieldset", { className: "lv-question" });
    const lg = el("legend", { dir: "auto" }, b.prompt || "");
    fs.appendChild(lg);
    const name = uid("q");
    const prev = opts.answers && opts.answers[b.id];
    (b.options || []).forEach(function (o, i) {
      const id = name + "-" + i;
      const lab = el("label", { className: "lv-option", for: id });
      const r = el("input", { type: "radio", name, id, value: String(i) });
      if (prev && prev.choice === i) r.checked = true;
      if (!opts.answer && !opts.showAnswers) r.disabled = true;
      lab.appendChild(r); lab.appendChild(el("span", { dir: "auto" }, String(o).trim() ? o : "(empty answer)"));
      fs.appendChild(lab);
    });
    const fb = el("div", { className: "lv-feedback", role: "status" });
    const row = el("div", { className: "lv-q-actions" });
    if (opts.answer) {
      const check = el("button", { type: "button", className: "btn btn-primary btn-sm" }, "Check answer");
      check.addEventListener("click", async function () {
        const pick = fs.querySelector("input:checked");
        if (!pick) { fb.textContent = "Choose an answer first."; fb.className = "lv-feedback lv-warn"; return; }
        check.disabled = true;
        try {
          const r = await opts.answer(b.id, Number(pick.value));
          showResult(fs, fb, r, b.options);
        } catch (e) { fb.textContent = e.message || "Couldn't check the answer."; fb.className = "lv-feedback lv-warn"; }
        finally { check.disabled = false; }
      });
      row.appendChild(check);
    } else if (opts.showAnswers) {
      // Tutor preview: verify the answer key.
      const show = el("button", { type: "button", className: "btn btn-outline btn-sm", "aria-expanded": "false" }, "Show the answer key");
      show.addEventListener("click", function () {
        const open = show.getAttribute("aria-expanded") !== "true";
        show.setAttribute("aria-expanded", String(open));
        fb.textContent = "";
        if (open) showResult(fs, fb, { correct: null, correct_index: b.correct, explanation: b.explanation || "" }, b.options);
        else fs.querySelectorAll(".lv-option").forEach(function (l) { l.classList.remove("is-correct", "is-wrong"); });
      });
      row.appendChild(show);
    } else if (opts.readOnlyNote) row.appendChild(el("p", { className: "hint" }, opts.readOnlyNote));
    fs.appendChild(row);
    fs.appendChild(fb);
    if (prev) fb.textContent = prev.correct ? "✓ You answered this correctly." : "You answered this before. Try again to practise.";
    return fs;
  }
  function showResult(fs, fb, r, options) {
    fs.querySelectorAll(".lv-option").forEach(function (l, i) {
      l.classList.toggle("is-correct", i === r.correct_index);
      l.classList.toggle("is-wrong", r.correct === false && l.querySelector("input").checked && i !== r.correct_index);
    });
    fb.textContent = "";
    const head = el("p", { className: "lv-result" }, r.correct === true ? "✓ Correct." : r.correct === false ? "✗ Not quite. The correct answer is: " + (options[r.correct_index] || "") : "Correct answer: " + (options[r.correct_index] != null ? options[r.correct_index] : "not marked yet"));
    fb.className = "lv-feedback " + (r.correct === true ? "lv-ok" : r.correct === false ? "lv-bad" : "lv-key");
    fb.appendChild(head);
    if (r.explanation) fb.appendChild(el("p", { dir: "auto" }, r.explanation));
  }

  // ---------------------------------------------------------------- file previews
  async function pptxSlides(buf) {
    if (!window.SSCImport || !SSCImport.unzip) return [];
    const files = await SSCImport.unzip(buf, function (n) { return /^ppt\/slides\/slide\d+\.xml$/.test(n); });
    return Object.keys(files).sort(function (a, b) { return Number(/(\d+)\.xml$/.exec(a)[1]) - Number(/(\d+)\.xml$/.exec(b)[1]); }).map(function (k) {
      const doc = new DOMParser().parseFromString(files[k], "application/xml");
      return Array.from(doc.getElementsByTagNameNS("*", "p")).map(function (p) { return Array.from(p.getElementsByTagNameNS("*", "t")).map(function (t) { return t.textContent; }).join(""); }).filter(Boolean);
    });
  }
  // Fills box with a preview of one file. load(res) -> Promise<ArrayBuffer> (downloaded through a private link).
  async function preview(box, res, load) {
    box.textContent = "";
    box.appendChild(el("p", { className: "hint", role: "status" }, "Loading preview…"));
    try {
      if (res.kind === "link") {
        box.textContent = "";
        box.appendChild(el("p", {}, "This is a link to an outside website."));
        box.appendChild(el("a", { href: res.url, target: "_blank", rel: "noopener noreferrer nofollow" }, res.url));
        return;
      }
      if (res.kind === "image" || res.kind === "video") {
        const u = await blobUrl(res, load);
        box.textContent = "";
        box.appendChild(res.kind === "image" ? el("img", { src: u, alt: res.description || res.name, className: "pv-image" }) : el("video", { src: u, controls: "", className: "pv-video", "aria-label": res.name }));
        return;
      }
      const buf = await load(res);
      box.textContent = "";
      if (res.kind === "pdf") {
        const blob = URL.createObjectURL(new Blob([buf], { type: "application/pdf" }));
        const fr = el("iframe", { src: blob, title: "PDF preview: " + res.name, className: "pv-pdf" });
        box.appendChild(fr);
        const open = el("a", { href: blob, target: "_blank", rel: "noopener", className: "btn btn-outline btn-sm" }, "Open the PDF in a new tab");
        box.appendChild(open);
        let text = "";
        try { text = window.SSCImport ? await SSCImport.pdfText(buf) : ""; } catch (e) {}
        if (text.replace(/\s/g, "").length < 20) box.appendChild(el("p", { className: "notice notice-warn" }, "This PDF has no readable text. It may be a scanned page, which screen readers can't read: add a text version for students who need it."));
        return;
      }
      if (res.kind === "docx" && window.SSCImport) { box.appendChild(el("div", { className: "pv-text", dir: "auto", tabindex: "0", role: "region", "aria-label": "Document text" }, (await SSCImport.docxText(buf)).slice(0, 20000))); return; }
      if (res.kind === "xlsx" && window.SSCImport) {
        const rows = (await SSCImport.xlsxRows(buf)).slice(0, 50);
        const wrap = el("div", { className: "table-wrap", tabindex: "0", role: "region", "aria-label": "Sheet preview" });
        const t = el("table"); t.appendChild(el("caption", {}, res.name + " (first rows)"));
        rows.forEach(function (r, i) { const tr = el("tr"); r.slice(0, 12).forEach(function (c) { tr.appendChild(el(i === 0 ? "th" : "td", i === 0 ? { scope: "col" } : {}, String(c == null ? "" : c))); }); t.appendChild(tr); });
        wrap.appendChild(t); box.appendChild(wrap); return;
      }
      if (res.kind === "pptx") {
        const slides = await pptxSlides(buf);
        if (!slides.length) { box.appendChild(el("p", { className: "notice notice-warn" }, "No text found in this presentation.")); return; }
        const ol = el("ol", { className: "pv-slides" });
        slides.forEach(function (lines) { const li = el("li"); li.appendChild(el("strong", { dir: "auto" }, lines[0] || "(no title)")); if (lines.length > 1) { const ul = el("ul"); lines.slice(1).forEach(function (x) { ul.appendChild(el("li", { dir: "auto" }, x)); }); li.appendChild(ul); } ol.appendChild(li); });
        box.appendChild(el("p", { className: "hint" }, "Slide text preview (layout and pictures aren't shown)."));
        box.appendChild(ol); return;
      }
      box.appendChild(el("div", { className: "pv-text", dir: "auto", tabindex: "0", role: "region", "aria-label": "File text" }, new TextDecoder().decode(buf).slice(0, 20000)));
    } catch (e) {
      box.textContent = "";
      box.appendChild(el("p", { className: "notice notice-warn", role: "alert" }, "This file couldn't be previewed. " + (e.message || "")));
    }
  }

  // Pastes cleaned content at the caret without execCommand (which would add inline styles).
  function pasteInto(area, e) {
    e.preventDefault();
    const cd = e.clipboardData, html = cd.getData("text/html"), text = cd.getData("text/plain");
    const frag = document.createElement("div");
    if (html) setSafe(frag, html); else String(text || "").split(/\r?\n/).forEach(function (line, i) { if (i) frag.appendChild(document.createElement("br")); frag.appendChild(document.createTextNode(line)); });
    const sel = window.getSelection();
    if (!sel.rangeCount || !area.contains(sel.anchorNode)) { while (frag.firstChild) area.appendChild(frag.firstChild); return; }
    const range = sel.getRangeAt(0); range.deleteContents();
    const nodes = Array.from(frag.childNodes), last = nodes[nodes.length - 1];
    const f = document.createDocumentFragment(); nodes.forEach(function (n) { f.appendChild(n); });
    range.insertNode(f);
    if (last) { range.setStartAfter(last); range.collapse(true); sel.removeAllRanges(); sel.addRange(range); }
  }
  window.SSCStudio = { pasteInto: pasteInto, blobUrl: blobUrl, forget: forget, sanitize: sanitize, setSafe: setSafe, math: math, render: render, preview: preview, pptxSlides: pptxSlides, KINDS: KINDS, gradeName: gradeName, el: el };
})();

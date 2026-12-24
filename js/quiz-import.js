/* SmartShare Classroom: quiz question import.
 * Reads Word (.docx), PDF, Excel (.xlsx), CSV and plain text in the browser, with no libraries,
 * finds multiple-choice and true/false questions with their answers, and lists problems for the
 * professional to fix. Files never leave the device: only the questions the professional keeps are saved.
 * Works in browsers and in Node 18+ (for tests). */
(function (root) {
  "use strict";

  const LIMITS = { file: 10 * 1024 * 1024, textFile: 2 * 1024 * 1024, unzipped: 40 * 1024 * 1024, questions: 100, prompt: 1000, option: 300, explanation: 1000 };
  const EMPH = "\uE000"; // start-of-line marker: the whole line was bold, highlighted or underlined in Word

  function ImportError(message, code) { const e = new Error(message); e.code = code || "invalid"; return e; }

  // ------------------------------------------------------------ decompression
  async function inflate(bytes, format, cap) {
    if (typeof DecompressionStream !== "function") throw ImportError("This browser can't open compressed files. Update your browser, or paste the questions instead.", "browser");
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format)).getReader();
    const parts = []; let total = 0;
    for (;;) {
      let r;
      try { r = await reader.read(); } catch (e) { if (total) break; throw ImportError("Part of this file is damaged and couldn't be read.", "damaged"); }
      if (r.done) break;
      total += r.value.length;
      if (total > cap) { try { reader.cancel(); } catch (e) {} throw ImportError("This file expands to more data than a quiz file should. Save a smaller copy and try again.", "too_big"); }
      parts.push(r.value);
    }
    const out = new Uint8Array(total); let o = 0;
    parts.forEach(function (p) { out.set(p, o); o += p.length; });
    return out;
  }

  // ------------------------------------------------------------ ZIP (docx, xlsx)
  async function unzip(buffer, want) {
    const v = new DataView(buffer), n = buffer.byteLength, dec = new TextDecoder();
    let eocd = -1;
    for (let i = n - 22; i >= Math.max(0, n - 66000); i--) { if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; } }
    if (eocd < 0) throw ImportError("This file is damaged or isn't really a Word or Excel file.", "damaged");
    const count = v.getUint16(eocd + 10, true);
    let p = v.getUint32(eocd + 16, true), budget = LIMITS.unzipped;
    const out = {};
    for (let e = 0; e < count && p + 46 <= n; e++) {
      if (v.getUint32(p, true) !== 0x02014b50) break;
      const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true), nlen = v.getUint16(p + 28, true),
        xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true), local = v.getUint32(p + 42, true);
      const name = dec.decode(new Uint8Array(buffer, p + 46, nlen));
      if (want(name) && local + 30 <= n) {
        const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
        if (start + csize > n) throw ImportError("This file is damaged.", "damaged");
        const raw = new Uint8Array(buffer, start, csize);
        const data = method === 8 ? await inflate(raw, "deflate-raw", budget) : method === 0 ? raw : null;
        if (data) { budget -= data.length; out[name] = dec.decode(data); }
      }
      p += 46 + nlen + xlen + clen;
    }
    return out;
  }

  function xmlText(s) {
    return String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/&#x([0-9a-f]+);/gi, function (m, h) { return String.fromCodePoint(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (m, d) { return String.fromCodePoint(Number(d)); }).replace(/&amp;/g, "&");
  }

  // ------------------------------------------------------------ Word
  // Keeps automatic list numbering ("1.", "a)") and tables, and marks lines that were entirely
  // bold, highlighted or underlined, since teachers often mark the right answer that way.
  function roman(n) { const t = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]]; let o = ""; t.forEach(function (p) { while (n >= p[0]) { o += p[1]; n -= p[0]; } }); return o; }
  function listInfo(numberingXml, stylesXml) {
    const abs = {}, nums = {}, styles = {};
    (numberingXml || "").replace(/<w:abstractNum [^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g, function (m, id, body) {
      const lv = {};
      body.replace(/<w:lvl [^>]*w:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvl>/g, function (m2, l, b) {
        lv[l] = { fmt: (b.match(/<w:numFmt w:val="([^"]+)"/) || [])[1] || "decimal", start: Number((b.match(/<w:start w:val="(\d+)"/) || [])[1] || 1), text: (b.match(/<w:lvlText w:val="([^"]*)"/) || [])[1] };
        return m2;
      });
      abs[id] = lv; return m;
    });
    (numberingXml || "").replace(/<w:num [^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g, function (m, id, body) { nums[id] = (body.match(/<w:abstractNumId w:val="(\d+)"/) || [])[1]; return m; });
    (stylesXml || "").replace(/<w:style [^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g, function (m, id, body) {
      const np = body.match(/<w:numPr>([\s\S]*?)<\/w:numPr>/);
      if (np) styles[id] = { numId: (np[1].match(/<w:numId w:val="(\d+)"/) || [])[1], ilvl: Number((np[1].match(/<w:ilvl w:val="(\d+)"/) || [0, 0])[1]) };
      return m;
    });
    return { abs: abs, nums: nums, styles: styles };
  }
  function docxXmlToText(xml, info) {
    info = info || { abs: {}, nums: {}, styles: {} };
    const body = (xml.match(/<w:body>([\s\S]*)<\/w:body>/) || [0, xml])[1];
    const lines = [], counters = {};
    function runs(p) {
      let text = "", emph = 0, plain = 0;
      const rr = p.match(/<w:r[ >][\s\S]*?<\/w:r>|<w:hyperlink[\s\S]*?<\/w:hyperlink>/g) || [];
      rr.forEach(function (r) {
        const pr = (r.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/) || [0, ""])[1];
        const strong = /<w:b\/>|<w:b w:val="(?:1|true|on)"\/>|<w:highlight w:val="(?!none)|<w:u w:val="(?!none)|<w:shd [^>]*w:fill="(?!auto|FFFFFF)[0-9A-Fa-f]{6}"/.test(pr);
        let t = "";
        r.replace(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>|<w:cr\/>/g, function (m, x) { t += x != null ? xmlText(x) : m === "<w:tab/>" ? "\t" : "\n"; return m; });
        const visible = t.replace(/\s/g, "").length;
        if (strong) emph += visible; else plain += visible;
        text += t;
      });
      return { text: text, emph: emph > 0 && plain === 0 };
    }
    function para(p) {
      const r = runs(p);
      let t = r.text;
      const pPr = (p.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/) || [0, ""])[1];
      const num = pPr.match(/<w:numPr>([\s\S]*?)<\/w:numPr>/);
      const st = info.styles[(pPr.match(/<w:pStyle w:val="([^"]+)"/) || [])[1]];
      let id = num ? (num[1].match(/<w:numId w:val="(\d+)"/) || [])[1] : null, lvl = num ? Number((num[1].match(/<w:ilvl w:val="(\d+)"/) || [0, NaN])[1]) : NaN;
      if (st) { if (id == null) id = st.numId; if (isNaN(lvl)) lvl = st.ilvl; }
      if (isNaN(lvl)) lvl = 0;
      if (id && id !== "0" && t.trim() && !/^\s*(?:\(?[A-Za-z0-9]{1,4}[.)]|[-•*])\s/.test(t)) {
        const def = (info.abs[info.nums[id]] || {})[lvl] || { fmt: lvl ? "lowerLetter" : "decimal", start: 1 };
        const c = counters[id] = counters[id] || {};
        c[lvl] = (c[lvl] == null ? def.start - 1 : c[lvl]) + 1;
        Object.keys(c).forEach(function (k) { if (Number(k) > lvl) delete c[k]; });
        const n = c[lvl];
        const pre = { decimal: n + ".", decimalZero: (n < 10 ? "0" : "") + n + ".", lowerLetter: String.fromCharCode(96 + ((n - 1) % 26) + 1) + ")", upperLetter: String.fromCharCode(64 + ((n - 1) % 26) + 1) + ".",
          lowerRoman: roman(n) + ".", upperRoman: roman(n).toUpperCase() + ".", bullet: "-", none: "" }[def.fmt];
        if (pre) t = pre + " " + t.trim();
      }
      return (r.emph && t.trim() ? EMPH : "") + t;
    }
    const blocks = body.match(/<w:tbl>[\s\S]*?<\/w:tbl>|<w:p[ >][\s\S]*?<\/w:p>|<w:p\/>/g) || [];
    blocks.forEach(function (b) {
      if (b.indexOf("<w:tbl>") === 0) {
        (b.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) || []).forEach(function (tr) {
          const cells = (tr.match(/<w:tc>[\s\S]*?<\/w:tc>/g) || []).map(function (tc) {
            return (tc.match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []).map(function (p) { return runs(p).text.replace(/[\t\n]+/g, " ").trim(); }).filter(Boolean).join(" ");
          });
          lines.push(cells.join("\t"));
        });
        lines.push("");
      } else if (b === "<w:p/>") lines.push("");
      else para(b).split("\n").forEach(function (l) { lines.push(l); });
    });
    return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }
  async function docxText(buffer, keepMarks) {
    const files = await unzip(buffer, function (n) { return /^word\/(document|numbering|styles)\.xml$/.test(n); });
    if (!files["word/document.xml"]) throw ImportError("Couldn't find any text in this Word file.", "empty");
    const t = docxXmlToText(files["word/document.xml"], listInfo(files["word/numbering.xml"], files["word/styles.xml"]));
    return keepMarks ? t : t.split(EMPH).join("");
  }

  // ------------------------------------------------------------ Excel
  function colIndex(ref) { let n = 0; const m = /^([A-Z]+)/.exec(ref || ""); if (!m) return -1; for (const ch of m[1]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; }
  async function xlsxRows(buffer) {
    const files = await unzip(buffer, function (n) { return /^xl\/(sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/sheet\d+\.xml)$/.test(n); });
    const shared = [];
    (files["xl/sharedStrings.xml"] || "").replace(/<si>([\s\S]*?)<\/si>/g, function (m, si) {
      let t = ""; si.replace(/<t(?: [^>]*)?>([^<]*)<\/t>/g, function (m2, x) { t += xmlText(x); return m2; }); shared.push(t); return m;
    });
    // Sheets in workbook order.
    const rels = {};
    (files["xl/_rels/workbook.xml.rels"] || "").replace(/<Relationship [^>]*>/g, function (m) {
      const id = (m.match(/Id="([^"]+)"/) || [])[1], target = (m.match(/Target="([^"]+)"/) || [])[1];
      if (id && target) rels[id] = "xl/" + target.replace(/^\/?xl\//, "").replace(/^\//, ""); return m;
    });
    const order = [];
    (files["xl/workbook.xml"] || "").replace(/<sheet [^>]*>/g, function (m) { const id = (m.match(/r:id="([^"]+)"/) || [])[1]; if (rels[id]) order.push(rels[id]); return m; });
    Object.keys(files).filter(function (n) { return /worksheets\/sheet\d+\.xml$/.test(n) && order.indexOf(n) < 0; }).sort().forEach(function (n) { order.push(n); });
    for (const name of order) {
      const xml = files[name]; if (!xml) continue;
      const rows = [];
      (xml.match(/<row[ >][\s\S]*?<\/row>/g) || []).forEach(function (row) {
        const cells = [];
        (row.match(/<c [^>]*\/>|<c [^>]*>[\s\S]*?<\/c>/g) || []).forEach(function (c) {
          const ref = (c.match(/ r="([A-Z]+)\d+"/) || [])[1];
          const t = (c.match(/ t="([^"]+)"/) || [])[1];
          let val = "";
          if (t === "inlineStr") { c.replace(/<t(?: [^>]*)?>([^<]*)<\/t>/g, function (m, x) { val += xmlText(x); return m; }); }
          else {
            const v = (c.match(/<v>([^<]*)<\/v>/) || [])[1];
            if (v != null) val = t === "s" ? (shared[Number(v)] || "") : t === "b" ? (v === "1" ? "True" : "False") : xmlText(v);
          }
          const i = ref ? colIndex(ref) : cells.length;
          if (i >= 0 && i < 50) cells[i] = val;
        });
        for (let i = 0; i < cells.length; i++) if (cells[i] == null) cells[i] = "";
        rows.push(cells);
      });
      if (rows.some(function (r) { return r.some(function (x) { return String(x).trim(); }); })) return rows;
    }
    throw ImportError("This spreadsheet is empty.", "empty");
  }

  // ------------------------------------------------------------ CSV
  function csvRows(text) {
    text = text.replace(/^\uFEFF/, "");
    const sample = text.slice(0, 4000).split(/\r?\n/).slice(0, 10).join("\n");
    const count = function (ch) { let n = 0, inq = false; for (const c of sample) { if (c === '"') inq = !inq; else if (c === ch && !inq) n++; } return n; };
    const delim = [",", ";", "\t"].sort(function (a, b) { return count(b) - count(a); })[0];
    const rows = []; let row = [], cell = "", inq = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inq) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inq = false; }
        else cell += c;
      } else if (c === '"' && cell === "") inq = true;
      else if (c === delim) { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
      else cell += c;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  // ------------------------------------------------------------ PDF
  const WIN = { 128: "€", 130: "‚", 131: "ƒ", 132: "„", 133: "…", 134: "†", 135: "‡", 136: "ˆ", 137: "‰", 138: "Š", 139: "‹", 140: "Œ", 142: "Ž", 145: "‘", 146: "’", 147: "“", 148: "”", 149: "•", 150: "–", 151: "—", 152: "˜", 153: "™", 154: "š", 155: "›", 156: "œ", 158: "ž", 159: "Ÿ" };
  function latin1(bytes) { let s = ""; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)); return s; }
  function balanced(s, at) { // s[at] === "<<"; returns the dictionary text including delimiters
    let depth = 0;
    for (let i = at; i < s.length - 1; i++) {
      if (s[i] === "<" && s[i + 1] === "<") { depth++; i++; }
      else if (s[i] === ">" && s[i + 1] === ">") { depth--; i++; if (!depth) return s.slice(at, i + 1); }
    }
    return s.slice(at);
  }
  async function pdfText(buffer) {
    const bytes = new Uint8Array(buffer), s = latin1(bytes);
    if (s.slice(0, 1024).indexOf("%PDF") < 0) throw ImportError("This isn't a valid PDF file.", "damaged");
    if (/\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(s)) throw ImportError("This PDF is password-protected or locked. Save an unlocked copy, or paste the questions.", "pdf_locked");
    const objs = {};
    const re = /(\d+)\s+(\d+)\s+obj\b/g;
    let m, budget = LIMITS.unzipped;
    while ((m = re.exec(s))) {
      const start = re.lastIndex;
      const endobj = s.indexOf("endobj", start);
      const st = s.indexOf("stream", start);
      if (st >= 0 && (endobj < 0 || st < endobj)) {
        let ds = st + 6; if (s[ds] === "\r") ds++; if (s[ds] === "\n") ds++;
        const es = s.indexOf("endstream", ds); if (es < 0) break;
        objs[m[1]] = { dict: s.slice(start, st), from: ds, to: es };
        re.lastIndex = es + 9;
      } else {
        objs[m[1]] = { dict: s.slice(start, endobj < 0 ? s.length : endobj) };
        if (endobj > 0) re.lastIndex = endobj + 6;
      }
    }
    async function streamOf(o) {
      if (!o || o.from == null) return "";
      if (o.data != null) return o.data;
      let raw = bytes.subarray(o.from, o.to);
      while (raw.length && (raw[raw.length - 1] === 10 || raw[raw.length - 1] === 13)) raw = raw.subarray(0, raw.length - 1);
      const filt = (o.dict.match(/\/Filter\s*(\[[^\]]*\]|\/\w+)/) || [])[1] || "";
      let out;
      if (!filt) out = raw;
      else if (/^\/FlateDecode$|^\[\s*\/FlateDecode\s*\]$/.test(filt)) { out = await inflate(raw, "deflate", budget); budget -= out.length; }
      else out = new Uint8Array(0);
      o.data = latin1(out);
      return o.data;
    }
    // Objects packed inside object streams (common in Word's PDFs).
    for (const k of Object.keys(objs)) {
      const o = objs[k];
      if (!/\/Type\s*\/ObjStm/.test(o.dict)) continue;
      const data = await streamOf(o);
      const first = Number((o.dict.match(/\/First\s+(\d+)/) || [])[1] || 0);
      const nums = data.slice(0, first).trim().split(/\s+/).map(Number);
      for (let i = 0; i + 1 < nums.length; i += 2) {
        const a = first + nums[i + 1], b = i + 3 < nums.length ? first + nums[i + 3] : data.length;
        if (!objs[nums[i]]) objs[nums[i]] = { dict: data.slice(a, b) };
      }
    }
    const get = function (ref) { return ref == null ? null : objs[ref] || null; };
    const refIn = function (dict, key) { const mm = new RegExp("/" + key + "\\s+(\\d+)\\s+\\d+\\s+R").exec(dict); return mm ? mm[1] : null; };
    function dictIn(dict, key) {
      const i = dict.search(new RegExp("/" + key + "(?![A-Za-z])"));
      if (i < 0) return null;
      const rest = dict.slice(i + key.length + 1).replace(/^\s+/, "");
      const off = dict.length - rest.length;
      if (rest.indexOf("<<") === 0) return balanced(dict, off);
      const r = /^(\d+)\s+\d+\s+R/.exec(rest);
      return r && get(r[1]) ? get(r[1]).dict : null;
    }
    function arrayIn(dict, key) {
      const mm = new RegExp("/" + key + "\\s*(\\[|(\\d+)\\s+\\d+\\s+R)").exec(dict);
      if (!mm) return null;
      let src = dict, at = mm.index + mm[0].length - 1;
      if (mm[2]) { const o = get(mm[2]); if (!o) return null; src = o.dict; at = src.indexOf("["); if (at < 0) return null; }
      let depth = 0, k = at;
      for (; k < src.length; k++) { if (src[k] === "[") depth++; else if (src[k] === "]") { depth--; if (!depth) break; } }
      return src.slice(at + 1, k);
    }
    function widthsFor(fd) {
      const w = { map: {}, dflt: 500 };
      if (/\/Subtype\s*\/Type0/.test(fd)) {
        const dref = /\/DescendantFonts\s*\[\s*(\d+)\s+\d+\s+R/.exec(fd);
        const dd = dref && get(dref[1]) ? get(dref[1]).dict : (dictIn(fd, "DescendantFonts") || "");
        w.dflt = Number((/\/DW\s+(\d+)/.exec(dd) || [0, 1000])[1]);
        const arr = arrayIn(dd, "W");
        if (arr) {
          const toks = arr.match(/\[[^\]]*\]|-?\d+(?:\.\d+)?/g) || [];
          for (let t = 0; t < toks.length;) {
            const c0 = Number(toks[t]);
            if (toks[t + 1] && toks[t + 1][0] === "[") { (toks[t + 1].match(/-?\d+(?:\.\d+)?/g) || []).forEach(function (x, j) { w.map[c0 + j] = Number(x); }); t += 2; }
            else { const c1 = Number(toks[t + 1]), ww = Number(toks[t + 2]); for (let c = c0; c <= c1 && c - c0 < 65536; c++) w.map[c] = ww; t += 3; }
          }
        }
      } else {
        const first = Number((/\/FirstChar\s+(\d+)/.exec(fd) || [0, 0])[1]);
        const arr = arrayIn(fd, "Widths");
        if (arr) (arr.match(/-?\d+(?:\.\d+)?/g) || []).forEach(function (x, j) { w.map[first + j] = Number(x); });
        const fdesc = get(refIn(fd, "FontDescriptor"));
        if (fdesc) { const mw = /\/MissingWidth\s+(\d+)/.exec(fdesc.dict); if (mw) w.dflt = Number(mw[1]); }
      }
      return w;
    }
    async function cmapFor(fontDict) {
      const tu = get(refIn(fontDict, "ToUnicode"));
      if (!tu) return null;
      const txt = await streamOf(tu);
      const map = {}; let width = 1;
      const cs = /begincodespacerange\s*<([0-9A-Fa-f]+)>/.exec(txt); if (cs) width = Math.max(1, cs[1].length / 2);
      const u16 = function (h) { let out = ""; for (let i = 0; i + 3 < h.length + 1; i += 4) out += String.fromCharCode(parseInt(h.substr(i, 4), 16)); return out; };
      txt.replace(/beginbfchar([\s\S]*?)endbfchar/g, function (x, body) {
        body.replace(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>/g, function (y, a, b) { map[parseInt(a, 16)] = u16(b); return y; }); return x;
      });
      txt.replace(/beginbfrange([\s\S]*?)endbfrange/g, function (x, body) {
        body.replace(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<[0-9A-Fa-f]*>|\[[^\]]*\])/g, function (y, a, b, d) {
          const lo = parseInt(a, 16), hi = Math.min(parseInt(b, 16), lo + 65535);
          if (d[0] === "[") { const list = d.match(/<([0-9A-Fa-f]*)>/g) || []; for (let c = lo; c <= hi && c - lo < list.length; c++) map[c] = u16(list[c - lo].slice(1, -1)); }
          else { const base = d.slice(1, -1); const start = parseInt(base.slice(-4), 16), pre = u16(base.slice(0, -4)); for (let c = lo; c <= hi; c++) map[c] = pre + String.fromCharCode(start + c - lo); }
          return y;
        }); return x;
      });
      return { map: map, width: width };
    }
    // Pages in reading order.
    const pages = [];
    const rootRef = (s.match(/\/Root\s+(\d+)\s+\d+\s+R/g) || []).map(function (x) { return x.match(/(\d+)/)[1]; }).pop();
    const seen = {};
    function walk(ref, depth) {
      const o = get(ref); if (!o || seen[ref] || depth > 30) return; seen[ref] = 1;
      if (/\/Type\s*\/Pages\b/.test(o.dict)) {
        const kids = (/\/Kids\s*\[([^\]]*)\]/.exec(o.dict) || [0, ""])[1].match(/(\d+)\s+\d+\s+R/g) || [];
        kids.forEach(function (k) { walk(k.match(/\d+/)[0], depth + 1); });
      } else if (/\/Type\s*\/Page\b/.test(o.dict)) pages.push(ref);
    }
    if (rootRef && get(rootRef)) walk(refIn(get(rootRef).dict, "Pages"), 0);
    if (!pages.length) Object.keys(objs).filter(function (k) { return /\/Type\s*\/Page\b/.test(objs[k].dict); }).sort(function (a, b) { return a - b; }).forEach(function (k) { pages.push(k); });
    if (!pages.length) throw ImportError("Couldn't find any pages in this PDF.", "pdf_unreadable");

    const lines = [];
    for (const pref of pages.slice(0, 200)) {
      let pd = get(pref).dict, res = dictIn(pd, "Resources"), hops = 0;
      while (!res && hops++ < 10) { const par = get(refIn(pd, "Parent")); if (!par) break; pd = par.dict; res = dictIn(pd, "Resources"); }
      const fontDict = res ? dictIn(res, "Font") : null;
      const fonts = {};
      if (fontDict) {
        const fr = /\/([^\s/<>\[\]()]+)\s+(\d+)\s+\d+\s+R/g; let f;
        while ((f = fr.exec(fontDict))) { const fo = get(f[2]); if (fo) fonts[f[1]] = { cmap: await cmapFor(fo.dict), type0: /\/Subtype\s*\/Type0/.test(fo.dict), widths: widthsFor(fo.dict) }; }
      }
      const pdict = get(pref).dict;
      const cref = /\/Contents\s*(\[[^\]]*\]|\d+\s+\d+\s+R)/.exec(pdict);
      let content = "";
      if (cref) for (const r of cref[1].match(/(\d+)\s+\d+\s+R/g) || []) content += (await streamOf(get(r.match(/\d+/)[0]))) + "\n";
      readContent(content, fonts, lines);
      lines.push("");
    }
    const text = lines.join("\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    const letters = (text.match(/[\p{L}\p{N}]/gu) || []).length, bad = (text.match(/[\uFFFD\u0000-\u0008\u000E-\u001F]/g) || []).length;
    if (letters < 20 || bad > letters * 0.15) throw ImportError("This PDF has no readable text: it may be a scanned page or use unusual fonts.", "pdf_unreadable");
    return text;
  }
  function readContent(c, fonts, lines) {
    let i = 0, font = null, size = 12, lead = 0, cs = 0, ws = 0, hs = 1, tm = [1, 0, 0, 1, 0, 0], lm = tm.slice(), lastY = null, endX = null, cur = "";
    const stack = [];
    const flush = function (gap) { lines.push(cur.replace(/\s+$/, "")); cur = ""; if (gap) lines.push(""); };
    function codes(str) {
      const f = fonts[font], w = f && f.cmap ? f.cmap.width : f && f.type0 ? 2 : 1, out = [];
      for (let k = 0; k + w - 1 < str.length; k += w) { let code = 0; for (let j = 0; j < w; j++) code = code * 256 + str.charCodeAt(k + j); out.push(code); }
      return out;
    }
    function decodeOne(code) {
      const f = fonts[font];
      if (f && f.cmap) return f.cmap.map[code] != null ? f.cmap.map[code] : f.cmap.width === 1 ? String.fromCharCode(code) : "\uFFFD";
      if (f && f.type0) return "\uFFFD";
      return WIN[code] || String.fromCharCode(code);
    }
    function show(str) {
      const f = fonts[font], sx = Math.hypot(tm[0], tm[1]) || 1, y = tm[5], x = tm[4];
      const lineH = Math.max(size * (Math.hypot(tm[2], tm[3]) || 1), 4);
      if (lastY != null && Math.abs(y - lastY) > lineH * 0.4) { flush(Math.abs(lastY - y) > lineH * 1.75); endX = null; }
      else if (endX != null && cur) {
        const gap = x - endX, em = size * sx;
        if (gap > em * 1.5) cur = cur.replace(/[ ]+$/, "") + "\t";
        else if (gap > em * 0.18 && !/\s$/.test(cur)) cur += " ";
        else if (gap < -em * 2 && !/\s$/.test(cur)) cur += " ";
      }
      lastY = y;
      let adv = 0;
      codes(str).forEach(function (code) {
        const ch = decodeOne(code);
        cur += ch;
        const wd = f && f.widths ? (f.widths.map[code] != null ? f.widths.map[code] : f.widths.dflt) : 500;
        adv += (wd / 1000 * size + cs + (ch === " " ? ws : 0)) * hs;
      });
      tm[4] += adv * tm[0]; tm[5] += adv * tm[1];
      endX = tm[4];
    }
    function kern(n) { const d = -n / 1000 * size * hs; tm[4] += d * tm[0]; tm[5] += d * tm[1]; }
    function readString() { // at "("
      let depth = 1, out = ""; i++;
      while (i < c.length && depth) {
        const ch = c[i];
        if (ch === "\\") {
          const n = c[i + 1];
          if (/[0-7]/.test(n)) { const mm = /^[0-7]{1,3}/.exec(c.slice(i + 1, i + 4))[0]; out += String.fromCharCode(parseInt(mm, 8)); i += 1 + mm.length; continue; }
          const map = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };
          if (n === "\r" || n === "\n") { i += 2; if (n === "\r" && c[i] === "\n") i++; continue; }
          out += map[n] != null ? map[n] : n; i += 2; continue;
        }
        if (ch === "(") depth++;
        else if (ch === ")") { depth--; if (!depth) { i++; break; } }
        out += ch; i++;
      }
      return out;
    }
    function readHex() { const end = c.indexOf(">", i); let h = c.slice(i + 1, end < 0 ? c.length : end).replace(/\s/g, ""); if (h.length % 2) h += "0"; i = end < 0 ? c.length : end + 1; let out = ""; for (let k = 0; k < h.length; k += 2) out += String.fromCharCode(parseInt(h.substr(k, 2), 16)); return out; }
    const num = function () { const v = stack.pop(); return typeof v === "number" ? v : 0; };
    const setLine = function (m6) { lm = m6; tm = m6.slice(); };
    while (i < c.length) {
      const ch = c[i];
      if (ch === " " || ch === "\n" || ch === "\r" || ch === "\t" || ch === "\f" || ch === "\0") { i++; continue; }
      if (ch === "%") { while (i < c.length && c[i] !== "\n" && c[i] !== "\r") i++; continue; }
      if (ch === "(") { stack.push({ s: readString() }); continue; }
      if (ch === "<" && c[i + 1] === "<") { const d = balanced(c, i); i += d.length; continue; }
      if (ch === "<") { stack.push({ s: readHex() }); continue; }
      if (ch === "[") { stack.push("["); i++; continue; }
      if (ch === "]") { const arr = []; while (stack.length && stack[stack.length - 1] !== "[") arr.unshift(stack.pop()); stack.pop(); stack.push({ a: arr }); i++; continue; }
      if (ch === "/") { const mm = /^\/[^\s/<>\[\]()%{}]*/.exec(c.slice(i, i + 128))[0]; stack.push({ n: mm.slice(1) }); i += mm.length; continue; }
      const tok = /^[^\s/<>\[\]()%{}]+/.exec(c.slice(i, i + 64));
      if (!tok) { i++; continue; }
      const t = tok[0]; i += t.length;
      if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) { stack.push(parseFloat(t)); continue; }
      switch (t) {
        case "BT": setLine([1, 0, 0, 1, 0, 0]); break;
        case "Tf": size = Math.abs(num()) || size; { const f = stack.pop(); font = f && f.n; } break;
        case "TL": lead = num(); break;
        case "Tc": cs = num(); break;
        case "Tw": ws = num(); break;
        case "Tz": hs = num() / 100 || 1; break;
        case "Td": case "TD": { const ty = num(), tx = num(); if (t === "TD") lead = -ty; setLine([lm[0], lm[1], lm[2], lm[3], lm[4] + tx * lm[0] + ty * lm[2], lm[5] + tx * lm[1] + ty * lm[3]]); break; }
        case "Tm": { const f = num(), e = num(), d = num(), cc = num(), b = num(), a = num(); setLine([a, b, cc, d, e, f]); break; }
        case "T*": setLine([lm[0], lm[1], lm[2], lm[3], lm[4] - lead * lm[2], lm[5] - lead * lm[3]]); break;
        case "Tj": { const v = stack.pop(); if (v && v.s != null) show(v.s); break; }
        case "'": { setLine([lm[0], lm[1], lm[2], lm[3], lm[4] - lead * lm[2], lm[5] - lead * lm[3]]); const v = stack.pop(); if (v && v.s != null) show(v.s); break; }
        case "\"": { const v = stack.pop(); cs = num(); ws = num(); setLine([lm[0], lm[1], lm[2], lm[3], lm[4] - lead * lm[2], lm[5] - lead * lm[3]]); if (v && v.s != null) show(v.s); break; }
        case "TJ": { const v = stack.pop(); if (v && v.a) v.a.forEach(function (x) { if (x && x.s != null) show(x.s); else if (typeof x === "number") kern(x); }); break; }
        case "BI": { const e = c.indexOf("EI", i); i = e < 0 ? c.length : e + 2; break; }
      }
      stack.length = 0;
    }
    if (cur) flush(false);
  }

  // ------------------------------------------------------------ answer helpers
  const TRUE_WORDS = /^(true|t|vrai|v)$/i, FALSE_WORDS = /^(false|f|faux)$/i;
  const norm = function (x) { return String(x || "").toLowerCase().replace(/[\s\u00a0]+/g, " ").replace(/[.?!:;,"'“”‘’]+$/g, "").replace(/^[.\s]+/, "").trim(); };
  function isTF(opts) {
    if (opts.length !== 2) return false;
    const a = norm(opts[0]), b = norm(opts[1]);
    return (TRUE_WORDS.test(a) && FALSE_WORDS.test(b)) || (FALSE_WORDS.test(a) && TRUE_WORDS.test(b));
  }
  // Turns "B", "(b)", "2", "True" or the answer text into an option index. Returns {index} or {error}.
  function resolveAnswer(val, q) {
    let v = String(val == null ? "" : val).trim().replace(/^[(\[]|[)\].]$/g, "").replace(/[).]$/, "").trim();
    if (!v) return { index: -1 };
    if (/^[A-Fa-f](\s*(,|and|&|et)\s*[A-Fa-f])+$/.test(v)) return { error: "More than one correct answer (" + v + "). Only one correct answer is supported: choose one." };
    const opts = q.options || [];
    if (q.kind === "tf" || isTF(opts) || (!opts.length && (TRUE_WORDS.test(v) || FALSE_WORDS.test(v)))) {
      if (TRUE_WORDS.test(v)) return { index: tfIndex(opts, true) };
      if (FALSE_WORDS.test(v)) return { index: tfIndex(opts, false) };
    }
    if (/^[A-Fa-f]$/.test(v)) { const k = v.toLowerCase().charCodeAt(0) - 97; return k < opts.length ? { index: k } : { error: "The answer “" + v.toUpperCase() + "” doesn't match any choice." }; }
    if (/^[1-6]$/.test(v) && opts.length && !opts.some(function (o) { return norm(o) === v; })) { const k = Number(v) - 1; return k < opts.length ? { index: k } : { error: "The answer “" + v + "” doesn't match any choice." }; }
    const t = norm(v.replace(/^(?:[A-Fa-f][.)]|\([A-Fa-f]\))\s+/, ""));
    const k = opts.findIndex(function (o) { return norm(o) === t; });
    if (k >= 0) return { index: k };
    const m = /^([A-Fa-f])[.):\-]\s*\S/.exec(v);
    if (m) { const kk = m[1].toLowerCase().charCodeAt(0) - 97; if (kk < opts.length) return { index: kk }; }
    return { error: "The answer “" + v.slice(0, 60) + "” doesn't match any choice." };
  }
  function tfIndex(opts, wantTrue) { if (opts.length === 2 && isTF(opts)) return TRUE_WORDS.test(norm(opts[0])) === wantTrue ? 0 : 1; return wantTrue ? 0 : 1; }

  function finishQuestion(q) {
    // Pull "(2 points)" out of the question.
    const pm = /\s*[(\[]\s*(\d+(?:[.,]\d+)?)\s*(?:points?|pts?\.?|marks?|pt)\s*[)\]]\s*/i.exec(q.prompt);
    if (pm) { q.points = Number(pm[1].replace(",", ".")); q.prompt = (q.prompt.slice(0, pm.index) + " " + q.prompt.slice(pm.index + pm[0].length)).trim(); }
    if (/^\s*(true\s*(or|\/)\s*false|t\s*\/\s*f|vrai\s*(ou|\/)\s*faux)\s*[:.\-–)]\s*/i.test(q.prompt)) { q.tfHint = true; q.prompt = q.prompt.replace(/^\s*(true\s*(or|\/)\s*false|t\s*\/\s*f|vrai\s*(ou|\/)\s*faux)\s*[:.\-–)]\s*/i, ""); }
    if (/\s*[(\[]\s*(t\s*\/\s*f|true\s*\/\s*false|true or false|v\s*\/\s*f|vrai\s*\/\s*faux)\s*[)\]]\s*$/i.test(q.prompt)) { q.tfHint = true; q.prompt = q.prompt.replace(/\s*[(\[]\s*(t\s*\/\s*f|true\s*\/\s*false|true or false|v\s*\/\s*f|vrai\s*\/\s*faux)\s*[)\]]\s*$/i, ""); }
    q.prompt = q.prompt.replace(/\s+/g, " ").trim();
    q.options = q.options.map(function (o) { return o.replace(/\s+/g, " ").trim(); }).filter(function (o) { return o !== ""; });
    // Correct answer marked on an option.
    let marked = q.marks.filter(function (x) { return x.how === "marker"; });
    if (!marked.length && q.answerRaw == null) {
      const emph = q.marks.filter(function (x) { return x.how === "emphasis"; });
      if (emph.length === 1 && q.options.length > 1) marked = emph;
    }
    if (isTF(q.options) || ((q.tfHint || q.options.length === 0) && q.answerRaw != null && (TRUE_WORDS.test(norm(q.answerRaw)) || FALSE_WORDS.test(norm(q.answerRaw))))) {
      const trueFirst = q.options.length !== 2 || TRUE_WORDS.test(norm(q.options[0]));
      if (q.options.length === 2 && !trueFirst) marked = marked.map(function (x) { return { index: 1 - x.index, how: x.how }; });
      q.kind = "tf"; q.options = ["True", "False"];
    } else if (q.tfHint && !q.options.length) { q.kind = "tf"; q.options = ["True", "False"]; }
    else q.kind = "mcq";
    q.correct_index = -1; q.answerError = null;
    if (q.answerRaw != null) {
      const r = resolveAnswer(q.answerRaw, q);
      if (r.error) q.answerError = r.error; else if (r.index >= 0) { q.correct_index = r.index; q.answerFrom = q.answerFrom || "answer line"; }
    }
    if (q.correct_index < 0 && !q.answerError && marked.length === 1) { q.correct_index = marked[0].index; q.answerFrom = marked[0].how === "emphasis" ? "bold or highlighted text" : "marked choice"; }
    if (q.correct_index < 0 && !q.answerError && marked.length > 1) q.answerError = "More than one choice is marked as correct. Only one correct answer is supported: choose one.";
    return q;
  }
  function newQ(prompt, number) { return { prompt: prompt || "", options: [], marks: [], number: number == null ? null : number, points: 1, explanation: "", answerRaw: null, answerFrom: null, kind: "mcq" }; }

  // ------------------------------------------------------------ plain text
  const RX = {
    qnum: /^\s*(?:(?:q(?:uestion)?|ques|n[°o])\s*\.?\s*)?(\d{1,3})\s*(?:[.):](?=\s|$|[^\d])|\s-\s|\s?–\s)\s*(.*)$/i,
    qword: /^\s*(?:q(?:uestion)?)\s*(\d{1,3})\s*[.):\-–]?\s+(.+)$/i,
    opt: /^\s*(\*\s*)?(?:\(([a-fA-F])\)|([a-fA-F])\s*[.):\]])\s*(.*)$/,
    bullet: /^\s*(\*\s+|[-•▪◦●○□☐✓✔]\s*|\[\s*[xX✓✔]?\s*\]\s*)(.*)$/,
    answer: /^\s*(?:correct\s+answer|right\s+answer|answer|ans|key|r[ée]ponse(?:\s+correcte)?|solution|correct)\s*[:=\-–]\s*(.+)$/i,
    expl: /^\s*(?:explanation|why|reason|rationale|explication|feedback|justification)\s*[:\-–]\s*(.*)$/i,
    points: /^\s*(?:points?|pts|marks?|score)\s*[:=\-–]\s*(\d+(?:[.,]\d+)?)\s*$/i,
    keyHead: /^\s*(?:answer\s*key|answer\s*sheet|answers?|key|corrig[ée]|r[ée]ponses|solutions?|correct\s+answers)\s*[:.]?\s*$/i,
    keyEntry: /(\d{1,3})\s*[.):\-–=]?\s*(true|false|vrai|faux|[a-f]|t)\b(?![a-z'])/gi
  };
  function markedText(t) {
    let x = t, correct = false;
    const pats = [/^\s*\*\s*/, /\s*\*\s*$/, /\s*[(\[]\s*(?:correct|right|bonne r[ée]ponse|answer)\s*[)\]]\s*$/i, /\s*[✓✔]\s*$/, /^\s*[✓✔]\s*/, /\s*<-+\s*(correct)?\s*$/i];
    pats.forEach(function (p) { if (p.test(x)) { correct = true; x = x.replace(p, ""); } });
    return { text: x.trim(), correct: correct };
  }
  function splitInline(line) {
    // "What is 2+2? A) 3 B) 4 C) 5" or "a. red   b. blue   c. green"
    const re = /(^|\s)\(?([a-fA-F])[).]\s+/g; const hits = []; let m;
    while ((m = re.exec(line))) hits.push({ letter: m[2].toLowerCase(), at: m.index + m[1].length, len: m[0].length - m[1].length });
    if (hits.length < 2) return null;
    let k = 0; while (k < hits.length && hits[k].letter !== "a") k++;
    const seq = []; for (let j = k; j < hits.length; j++) { if (hits[j].letter === String.fromCharCode(97 + seq.length)) seq.push(hits[j]); }
    if (seq.length < 2) return null;
    const head = line.slice(0, seq[0].at).trim();
    const opts = seq.map(function (h, j) { return line.slice(h.at + h.len, j + 1 < seq.length ? seq[j + 1].at : line.length).trim(); });
    return { head: head, options: opts };
  }
  function parseText(text) {
    let raw = String(text || "").replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").split("\n");
    if (raw.length > 20000) raw = raw.slice(0, 20000);
    // Tables (pasted from Excel or Sheets, or a table in a Word file or PDF): runs of 2+ rows with 3+ cells.
    const cellsOf = function (l) { return l.replace(EMPH, "").split("\t"); };
    const isRow = function (l) { return cellsOf(l).filter(function (c) { return c.trim(); }).length >= 3; };
    const tables = [];
    for (let k = 0; k < raw.length;) {
      if (!isRow(raw[k])) { k++; continue; }
      const rows = [], at = k; let last = k;
      for (let j = k; j < raw.length; j++) {
        if (isRow(raw[j])) { rows.push(j); last = j; }
        else if (raw[j].trim() || j - last > 1) break;
      }
      if (rows.length >= 2) { tables.push({ at: at, rows: rows.map(function (j) { return cellsOf(raw[j]); }) }); rows.forEach(function (j) { raw[j] = ""; }); }
      k = last + 1;
    }
    const unplaced = [], key = {};
    // Answer key section (and one-line keys like "Answers: 1-B, 2-C").
    const lines = [];
    let inKey = false;
    raw.forEach(function (l0, rawAt) {
      const emph = l0.indexOf(EMPH) === 0, l = l0.replace(EMPH, "").replace(/\t+/g, " ").replace(/\s+$/, "");
      if (RX.keyHead.test(l)) { inKey = true; return; }
      const inline = /^\s*(?:answer\s*key|answers?|key|corrig[ée]|r[ée]ponses)\s*[:\-–]\s*(.+)$/i.exec(l);
      const entries = function (str) { const out = []; let m; RX.keyEntry.lastIndex = 0; while ((m = RX.keyEntry.exec(str))) out.push([Number(m[1]), m[2]]); return out; };
      if (inline) { const e = entries(inline[1]); if (e.length >= 2) { e.forEach(function (x) { key[x[0]] = { val: x[1] }; }); return; } }
      if (inKey) {
        if (!l.trim()) return;
        const e = entries(l);
        if (e.length) {
          if (e.length === 1) { const rest = l.replace(/^\s*\d{1,3}\s*[.):\-–=]?\s*(true|false|vrai|faux|[a-fA-F]|t|f)\b\s*[.):\-–]*\s*/i, "").trim(); key[e[0][0]] = { val: e[0][1], expl: rest.length > 3 ? rest : "" }; }
          else e.forEach(function (x) { key[x[0]] = { val: x[1] }; });
          return;
        }
        if (RX.qnum.test(l) || RX.qword.test(l)) inKey = false; else { unplaced.push(l.trim()); return; }
      }
      lines.push({ t: l, emph: emph, at: rawAt });
    });
    const numbered = lines.filter(function (x) { return RX.qnum.test(x.t) || RX.qword.test(x.t); }).length >= 2 ||
      (lines.filter(function (x) { return RX.qnum.test(x.t) || RX.qword.test(x.t); }).length === 1 && lines.filter(function (x) { return RX.opt.test(x.t); }).length >= 2);
    const qs = [];
    let q = null, lastField = null;
    const push = function () { if (q) qs.push(q); q = null; lastField = null; };
    const addOption = function (txt, emph, starred) {
      const mk = markedText(txt);
      if (starred) mk.correct = true;
      q.options.push(mk.text);
      if (mk.correct) q.marks.push({ index: q.options.length - 1, how: "marker" });
      else if (emph) q.marks.push({ index: q.options.length - 1, how: "emphasis" });
      lastField = "option";
    };
    const special = function (l) {
      let m;
      if ((m = RX.answer.exec(l))) { if (q) { q.answerRaw = m[1].trim(); lastField = "answer"; } else unplaced.push(l.trim()); return true; }
      if ((m = RX.expl.exec(l))) { if (q) { q.explanation = m[1].trim(); lastField = "expl"; } else unplaced.push(l.trim()); return true; }
      if ((m = RX.points.exec(l))) { if (q) q.points = Number(m[1].replace(",", ".")); return true; }
      return false;
    };
    const startQuestion = function (text, number, at) {
      push();
      q = newQ("", number); q.at = at;
      const inl = splitInline(text);
      if (inl && inl.head) { q.prompt = inl.head; inl.options.forEach(function (o) { addOption(o, false); }); }
      else q.prompt = text;
      lastField = q.options.length ? "option" : "prompt";
    };
    if (numbered) {
      lines.forEach(function (x) {
        const l = x.t;
        if (!l.trim()) { if (lastField === "expl" || lastField === "answer") lastField = "gap"; return; }
        if (special(l)) return;
        let m;
        if ((m = RX.qword.exec(l)) || (m = RX.qnum.exec(l))) {
          const n = Number(m[1]), body = (m[2] || "").trim();
          if (body) {
            // Choices numbered 1, 2, 3 under numbered questions: a number that doesn't continue the questions.
            const asQ = /\?\s*$/.test(body);
            if (q && !asQ && !RX.qword.test(l) && body.length <= 200 && (
                (q.numOpt != null && n === q.numOpt + 1) ||
                (q.number != null && n !== q.number + 1 && (/[?:]\s*$/.test(q.prompt) || lastField === "option")))) {
              addOption(body, x.emph); q.numOpt = n; return;
            }
            startQuestion(body, n, x.at); return;
          }
        }
        if (!q) { unplaced.push(l.trim()); return; }
        if ((m = RX.opt.exec(l)) && m[4].trim()) {
          const inl = splitInline(l.trim());
          if (inl && !inl.head && inl.options.length > 1) { inl.options.forEach(function (o) { addOption(o, false); }); return; }
          addOption(m[4], x.emph, !!m[1]); q.lettered = true; return;
        }
        if ((m = RX.bullet.exec(l)) && m[2].trim() && lastField !== "expl") { addOption(m[2], x.emph, /[xX✓✔]|^\*/.test(m[1])); return; }
        if (lastField === "prompt" && (/[?:]\s*$/.test(q.prompt) || /^(true|false|vrai|faux)$/i.test(l.trim())) && l.trim().length <= 200) { addOption(l, x.emph); return; }
        if (lastField === "prompt") { const inl = splitInline(l.trim()); if (inl && inl.options.length > 1) { if (inl.head) q.prompt += " " + inl.head; inl.options.forEach(function (o) { addOption(o, false); }); } else q.prompt += " " + l.trim(); return; }
        if (lastField === "option" && q.lettered && q.options.length && !/[?]\s*$/.test(l) && l.trim().length < 120 && /^[a-z(,]/.test(l.trim())) { q.options[q.options.length - 1] += " " + l.trim(); return; }
        // A plain line in a list of unlettered choices.
        if (lastField === "option" && q.options.length && !q.lettered && l.trim().length <= 200) { addOption(l, x.emph); return; }
        if (lastField === "expl") { q.explanation += " " + l.trim(); return; }
        unplaced.push(l.trim());
      });
      push();
    } else {
      // Questions separated by blank lines: first line(s) = question, the rest = choices.
      const blocks = []; let cur = [];
      lines.forEach(function (x) { if (!x.t.trim()) { if (cur.length) blocks.push(cur); cur = []; } else cur.push(x); });
      if (cur.length) blocks.push(cur);
      // Some documents put every line together: split before each line ending in "?" that follows choices.
      const split = [];
      blocks.forEach(function (b) {
        let part = [];
        b.forEach(function (x, k) {
          const isQ = /\?\s*$/.test(x.t) && !RX.opt.test(x.t) && !RX.bullet.test(x.t);
          if (isQ && part.length >= 3 && k > 0) { split.push(part); part = []; }
          part.push(x);
        });
        if (part.length) split.push(part);
      });
      split.forEach(function (b) {
        q = newQ("", null); q.at = b[0].at; lastField = "prompt";
        let promptDone = false;
        b.forEach(function (x, k) {
          const l = x.t;
          if (special(l)) { promptDone = true; return; }
          let m;
          if (!promptDone) {
            const inl = splitInline(l.trim());
            if (inl && inl.head && inl.options.length > 1) { q.prompt = (q.prompt + " " + inl.head).trim(); inl.options.forEach(function (o) { addOption(o, false); }); promptDone = true; return; }
            if (k > 0 && (RX.opt.test(l) || RX.bullet.test(l))) promptDone = true;
            else { q.prompt = (q.prompt + " " + l.trim()).trim(); if (/[?:]\s*$/.test(l) || k + 1 < b.length && (RX.opt.test(b[k + 1].t) || RX.bullet.test(b[k + 1].t))) promptDone = true; else if (b.length - k - 1 >= 2 && k === 0) promptDone = true; return; }
          }
          if ((m = RX.opt.exec(l)) && m[4].trim()) { addOption(m[4], x.emph, !!m[1]); return; }
          if ((m = RX.bullet.exec(l)) && m[2].trim()) { addOption(m[2], x.emph, /[xX✓✔]|^\*/.test(m[1])); return; }
          if (lastField === "expl") { q.explanation += " " + l.trim(); return; }
          addOption(l, x.emph);
        });
        if (q.prompt) qs.push(q); q = null;
      });
    }
    // Apply the answer key by question number (or by position when the questions aren't numbered).
    const hasKey = Object.keys(key).length > 0;
    qs.forEach(function (qq, idx) {
      const k = key[qq.number != null ? qq.number : idx + 1];
      if (k && qq.answerRaw == null && !qq.marks.some(function (x) { return x.how === "marker"; })) { qq.answerRaw = k.val; qq.answerFrom = "answer key"; if (k.expl && !qq.explanation) qq.explanation = k.expl; }
    });
    let all = qs.map(finishQuestion);
    let fmt = numbered ? "numbered" : "blocks";
    tables.forEach(function (tb) {
      const r = parseTable(tb.rows);
      r.questions.forEach(function (x, j) { x.at = tb.at + j / 1000; });
      all = all.concat(r.questions);
      if (!qs.length) fmt = "table";
    });
    all.sort(function (a, b) { return (a.at || 0) - (b.at || 0); });
    return { format: fmt, answerKey: hasKey || tables.length > 0, questions: all, unplaced: unplaced.filter(Boolean) };
  }

  // ------------------------------------------------------------ tables (Excel, CSV, Word tables, pasted cells)
  function hashIndex(str, n) { let h = 0; for (const ch of str) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h % n; }
  function parseTable(rows) {
    rows = rows.map(function (r) { return r.map(function (c) { return String(c == null ? "" : c).trim(); }); }).filter(function (r) { return r.some(Boolean); });
    if (!rows.length) return { format: "table", questions: [], unplaced: [], answerKey: false };
    const h = rows[0].map(function (c) { return c.toLowerCase().replace(/[^a-z0-9éèà ]/g, " ").replace(/\s+/g, " ").trim(); });
    const col = { q: -1, type: -1, ans: -1, pts: -1, expl: -1, opts: [], correctText: -1, wrong: [] };
    h.forEach(function (c, i) {
      if (col.q < 0 && /^(question( text)?|prompt|q|questions|item|stem|énoncé|enonce)$/.test(c)) col.q = i;
      else if (col.type < 0 && /^(type|kind|question type|format)$/.test(c)) col.type = i;
      else if (/^(correct answer text|correct option|right answer text)$/.test(c)) col.correctText = i;
      else if (col.ans < 0 && /^(answer|answers|correct|correct answer|key|answer key|solution|right answer|bonne réponse|réponse|reponse|correct choice)$/.test(c)) col.ans = i;
      else if (col.pts < 0 && /^(points?|pts|marks?|score|weight)$/.test(c)) col.pts = i;
      else if (col.expl < 0 && /^(explanation|feedback|why|rationale|explication|notes?)$/.test(c)) col.expl = i;
      else if (/^(wrong|incorrect|distractor)( answer| option| choice)?( ?\d)?$/.test(c)) col.wrong.push(i);
      else if (/^((option|choice|answer|choix|réponse)\s*)?([a-f]|[1-6])$/.test(c) || /^(option|choice|choix)\s*([a-f]|[1-6])?$/.test(c)) col.opts.push(i);
    });
    let body = rows, header = true;
    if (col.q < 0) {
      header = false;
      // No header row: question, choices..., answer (last column) when it looks like an answer.
      const width = Math.max.apply(null, rows.map(function (r) { return r.length; }));
      col.q = 0;
      const lastLooksLikeAnswer = rows.filter(function (r) { const v = (r[width - 1] || r[r.length - 1] || "").trim(); return /^(\(?[a-fA-F][).]?|[1-6]|true|false|t|f|vrai|faux)$/i.test(v); }).length >= rows.length * 0.6;
      if (lastLooksLikeAnswer) { col.ans = width - 1; for (let i = 1; i < width - 1; i++) col.opts.push(i); }
      else for (let i = 1; i < width; i++) col.opts.push(i);
    } else body = rows.slice(1);
    const qs = [];
    body.slice(0, 500).forEach(function (r, ri) {
      const prompt = r[col.q] || "";
      if (!prompt && col.opts.every(function (i) { return !r[i]; })) return;
      const qq = newQ(prompt, null);
      qq.row = ri + (header ? 2 : 1);
      if (col.correctText >= 0) {
        const wrongs = col.wrong.map(function (i) { return r[i]; }).concat(col.opts.map(function (i) { return r[i]; })).filter(Boolean);
        const right = r[col.correctText];
        if (right) { const at = hashIndex(prompt, wrongs.length + 1); wrongs.splice(at, 0, right); qq.answerRaw = right; qq.answerFrom = "correct-answer column"; }
        qq.options = wrongs;
      } else {
        col.opts.forEach(function (i) { const mk = markedText(r[i] || ""); if (mk.text) { qq.options.push(mk.text); if (mk.correct) qq.marks.push({ index: qq.options.length - 1, how: "marker" }); } else if (r[i] === "" && i < Math.max.apply(null, col.opts.concat([0]))) qq.options.push(""); });
        while (qq.options.length && qq.options[qq.options.length - 1] === "") qq.options.pop();
        if (col.ans >= 0 && r[col.ans]) { qq.answerRaw = r[col.ans]; qq.answerFrom = "answer column"; }
      }
      const type = col.type >= 0 ? (r[col.type] || "").toLowerCase() : "";
      if (/^(tf|t\/f|true ?\/ ?false|true or false|truefalse|boolean|vrai ?\/ ?faux|vf)$/.test(type.replace(/\s+/g, " "))) qq.tfHint = true;
      if (col.pts >= 0 && r[col.pts]) { const p = Number(String(r[col.pts]).replace(",", ".")); if (p) qq.points = p; }
      if (col.expl >= 0) qq.explanation = r[col.expl] || "";
      qs.push(qq);
    });
    return { format: "table", answerKey: col.ans >= 0 || col.correctText >= 0, questions: qs.map(function (x) { const hadBlank = x.options.indexOf("") >= 0; const y = finishQuestion(x); if (hadBlank) y.blankChoice = true; return y; }), unplaced: [] };
  }

  // ------------------------------------------------------------ checking
  function key(p) { return norm(p).replace(/[^\p{L}\p{N} ]/gu, ""); }
  function check(list, existing) {
    const seen = {}, before = {};
    (existing || []).forEach(function (p) { if (p && p.trim()) before[key(p)] = true; });
    list.forEach(function (q, i) {
      const issues = [];
      const err = function (t) { issues.push({ level: "error", text: t }); }, warn = function (t) { issues.push({ level: "warn", text: t }); };
      const p = (q.prompt || "").trim();
      if (!p) err("The question is empty.");
      else if (p.length > LIMITS.prompt) err("The question is longer than " + LIMITS.prompt + " characters.");
      if (q.kind === "mcq") {
        const opts = q.options.map(function (o) { return (o || "").trim(); });
        const filled = opts.filter(Boolean);
        if (filled.length < 2) err(filled.length ? "Only one answer choice was found. Add at least one more." : "No answer choices were found. Add them, or change the type to true/false.");
        if (filled.length > 6) err("There are " + filled.length + " choices. The limit is 6: remove some.");
        if (opts.some(function (o) { return o.length > LIMITS.option; })) err("An answer choice is longer than " + LIMITS.option + " characters.");
        const lower = filled.map(norm);
        if (lower.some(function (o, k) { return lower.indexOf(o) !== k; })) warn("Two answer choices are the same.");
      }
      if (q.answerError) err(q.answerError);
      else if (q.correct_index == null || q.correct_index < 0) err("No correct answer was found. Select the correct choice.");
      else if (q.correct_index >= q.options.length || (q.kind === "mcq" && !(q.options[q.correct_index] || "").trim())) err("The correct answer points to an empty choice.");
      if (!(Number(q.points) > 0 && Number(q.points) <= 100)) err("Points must be between 0.5 and 100.");
      if ((q.explanation || "").length > LIMITS.explanation) err("The explanation is longer than " + LIMITS.explanation + " characters.");
      if (p) {
        const k = key(p);
        if (seen[k] != null) warn("Same question as number " + (seen[k] + 1) + ".");
        else seen[k] = i;
        if (before[k]) warn("This question is already in the quiz.");
      }
      if (q.answerFrom === "bold or highlighted text" && !q.answerConfirmed) warn("The correct answer was taken from bold or highlighted text. Check it.");
      q.issues = issues;
      q.status = issues.some(function (x) { return x.level === "error"; }) ? "error" : issues.length ? "warn" : "ok";
    });
    return list;
  }

  // ------------------------------------------------------------ files
  const KINDS = { docx: "Word document", pdf: "PDF", xlsx: "Excel spreadsheet", csv: "CSV file", txt: "text file" };
  function kindOf(name) {
    const ext = (/\.([a-z0-9]+)$/i.exec(name || "") || [])[1];
    const e = ext ? ext.toLowerCase() : "";
    if (e === "doc") throw ImportError("Old Word files (.doc) can't be read. In Word, use File › Save As › Word Document (.docx).", "type");
    if (e === "xls") throw ImportError("Old Excel files (.xls) can't be read. In Excel, use File › Save As › Excel Workbook (.xlsx), or save as CSV.", "type");
    if (e === "md" || e === "text") return "txt";
    if (!KINDS[e]) throw ImportError("Upload a Word (.docx), PDF, Excel (.xlsx), CSV or text file.", "type");
    return e;
  }
  async function readFile(file) {
    if (!file) throw ImportError("Choose a file first.", "none");
    const kind = kindOf(file.name);
    if (!file.size) throw ImportError("This file is empty.", "empty");
    if (file.size > ((kind === "csv" || kind === "txt") ? LIMITS.textFile : LIMITS.file)) throw ImportError("This file is too large. The limit is " + ((kind === "csv" || kind === "txt") ? "2 MB for CSV and text files" : "10 MB") + ".", "too_big");
    const buf = await file.arrayBuffer();
    const head = new Uint8Array(buf.slice(0, 5));
    const isZip = head[0] === 0x50 && head[1] === 0x4b, isPdf = latin1(head).indexOf("%PDF") === 0;
    if ((kind === "docx" || kind === "xlsx") && !isZip) throw ImportError("This file's content doesn't match its name. Open it and save it again as " + (kind === "docx" ? ".docx" : ".xlsx") + ".", "type");
    if (kind === "pdf" && !isPdf) throw ImportError("This file isn't a real PDF. Open it and export it as PDF again.", "type");
    if ((kind === "csv" || kind === "txt") && (isZip || isPdf || /[\u0000-\u0008]/.test(latin1(new Uint8Array(buf.slice(0, 512)))))) throw ImportError("This doesn't look like a text file.", "type");
    let result, text = "";
    if (kind === "docx") { text = await docxText(buf, true); result = parseText(text); }
    else if (kind === "pdf") { text = await pdfText(buf); result = parseText(text); }
    else if (kind === "xlsx") result = parseTable(await xlsxRows(buf));
    else if (kind === "csv") result = parseTable(csvRows(new TextDecoder().decode(buf)));
    else { text = new TextDecoder().decode(buf); result = parseText(text); }
    result.text = text.split(EMPH).join("").slice(0, 60000);
    result.kind = kind; result.kindName = KINDS[kind]; result.name = file.name;
    return result;
  }
  function trim(result) {
    if (result.questions.length > LIMITS.questions) { result.dropped = result.questions.length - LIMITS.questions; result.questions = result.questions.slice(0, LIMITS.questions); }
    return result;
  }
  const TEMPLATE = [["Question", "Type", "Option A", "Option B", "Option C", "Option D", "Answer", "Points", "Explanation"],
    ["What is 3 + 4?", "Multiple choice", "6", "7", "8", "9", "B", "1", "3 + 4 = 7"],
    ["The sun is a star.", "True/False", "", "", "", "", "True", "1", ""],
    ["Which planet is closest to the sun?", "Multiple choice", "Venus", "Earth", "Mercury", "Mars", "C", "2", ""]];

  const api = { LIMITS: LIMITS, EMPH: EMPH, readFile: async function (f) { return trim(await readFile(f)); }, parseText: function (t) { return trim(parseText(t)); }, parseTable: function (r) { return trim(parseTable(r)); },
    check: check, resolveAnswer: resolveAnswer, docxText: docxText, pdfText: pdfText, unzip: unzip, xlsxRows: xlsxRows, csvRows: csvRows, docxXmlToText: docxXmlToText, kindOf: kindOf, TEMPLATE: TEMPLATE };
  if (typeof module === "object" && module.exports) module.exports = api;
  else { root.SSCImport = api; root.SSCDocText = { docx: function (b) { return docxText(b, false); } }; }
})(typeof window !== "undefined" ? window : globalThis);

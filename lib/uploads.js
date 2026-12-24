/* Upload checks: real file type from the content (not the name), active content, size, then a ClamAV scan. */
"use strict";
const net = require("net");
const crypto = require("crypto");
const zlib = require("zlib");

const BUCKETS = {
  homework: { max: 10 * 1024 * 1024, types: ["pdf", "png", "jpeg", "webp", "txt", "docx"] },
  // Teaching materials (assignment worksheets and the Teaching Studio library). Videos up to 50 MB, everything else 20 MB.
  materials: { max: 50 * 1024 * 1024, types: ["pdf", "png", "jpeg", "webp", "txt", "docx", "xlsx", "pptx", "mp4", "webm"], kindMax: { default: 20 * 1024 * 1024, mp4: 50 * 1024 * 1024, webm: 50 * 1024 * 1024 } },
  recordings: { max: 50 * 1024 * 1024, types: ["webm", "mp4", "mp3"] }
};
const MIME = {
  pdf: "application/pdf", png: "image/png", jpeg: "image/jpeg", webp: "image/webp", txt: "text/plain",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  webm: "video/webm", mp4: "video/mp4", mp3: "audio/mpeg"
};
const EXT = { pdf: ["pdf"], png: ["png"], jpeg: ["jpg", "jpeg"], webp: ["webp"], txt: ["txt", "md", "csv"], docx: ["docx"], xlsx: ["xlsx"], pptx: ["pptx"], webm: ["webm"], mp4: ["mp4", "m4a"], mp3: ["mp3"] };

// Names inside a ZIP (central directory), with sizes, without extracting.
function zipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) { if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; } }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let e = 0; e < count && p + 46 <= buf.length; e++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) return null;
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
    out.push({ name: buf.toString("utf8", p + 46, p + 46 + nlen), method, csize, usize, local });
    p += 46 + nlen + xlen + clen;
  }
  return out;
}
function zipRead(buf, entry, cap) {
  const nlen = buf.readUInt16LE(entry.local + 26), xlen = buf.readUInt16LE(entry.local + 28);
  const start = entry.local + 30 + nlen + xlen;
  const raw = buf.subarray(start, start + entry.csize);
  if (entry.method === 0) return raw;
  if (entry.method === 8) return zlib.inflateRawSync(raw, { maxOutputLength: cap });
  throw new Error("unsupported compression");
}

function sniff(buf) {
  const h = buf.subarray(0, 16), s = (a, b) => h.toString("latin1", a, b);
  if (s(0, 5) === "%PDF-") return "pdf";
  if (h[0] === 0x89 && s(1, 4) === "PNG") return "png";
  if (h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff) return "jpeg";
  if (s(0, 4) === "RIFF" && s(8, 12) === "WEBP") return "webp";
  if (h[0] === 0x1a && h[1] === 0x45 && h[2] === 0xdf && h[3] === 0xa3) return "webm";
  if (s(4, 8) === "ftyp") return "mp4";
  if (s(0, 3) === "ID3" || (h[0] === 0xff && (h[1] & 0xe0) === 0xe0)) return "mp3";
  if (h[0] === 0x50 && h[1] === 0x4b && h[2] === 0x03 && h[3] === 0x04) {
    const names = (zipEntries(buf) || []).map((e) => e.name);
    if (names.includes("word/document.xml")) return "docx";
    if (names.includes("xl/workbook.xml")) return "xlsx";
    if (names.includes("ppt/presentation.xml")) return "pptx";
    return "zip";
  }
  if (s(0, 2) === "MZ" || (h[0] === 0x7f && s(1, 4) === "ELF") || s(0, 2) === "#!" || (h[0] === 0xcf && h[1] === 0xfa && h[2] === 0xed && h[3] === 0xfe)) return "executable";
  // Plain UTF-8 text with no control characters (other than tab, CR, LF) and no markup that a browser would run.
  const sample = buf.subarray(0, Math.min(buf.length, 65536));
  if (!sample.some((c) => c < 9 || (c > 13 && c < 32 && c !== 27))) {
    const t = sample.toString("utf8");
    if (/<\s*(script|html|svg|iframe|object|embed)\b/i.test(t)) return "markup";
    return "txt";
  }
  return "unknown";
}

// Returns { kind, mime } or throws an Error with a user-facing message (err.code = 'rejected').
function check(bucket, fileName, buf) {
  const rule = BUCKETS[bucket];
  const fail = (msg, reason) => { const e = new Error(msg); e.code = "rejected"; e.reason = reason; throw e; };
  if (!rule) fail("Unknown upload area.", "bucket");
  if (!buf.length) fail("The file is empty.", "empty");
  if (buf.length > rule.max) fail("The file is too large (limit " + Math.round(rule.max / 1048576) + " MB).", "too_big");
  const kind = sniff(buf);
  if (kind === "executable") fail("Programs and scripts can't be uploaded.", "executable");
  if (kind === "markup") fail("Web pages and SVG files can't be uploaded. Save the content as PDF instead.", "markup");
  if (!rule.types.includes(kind)) fail("This kind of file isn't allowed here. Allowed: " + rule.types.map((t) => t.toUpperCase()).join(", ") + ".", "type:" + kind);
  if (rule.kindMax) {
    const lim = rule.kindMax[kind] || rule.kindMax.default;
    if (buf.length > lim) fail("This " + kind.toUpperCase() + " file is too large (limit " + Math.round(lim / 1048576) + " MB).", "too_big");
  }
  const ext = (/\.([a-z0-9]{1,8})$/i.exec(fileName || "") || [])[1];
  if (!ext || !EXT[kind].includes(ext.toLowerCase())) fail("The file name doesn't match what the file really is (" + kind.toUpperCase() + "). Rename it or save it again.", "extension");
  if (kind === "pdf") {
    const t = buf.toString("latin1");
    if (/\/(JavaScript|JS|Launch|EmbeddedFile|RichMedia|OpenAction\s*<<[^>]*\/S\s*\/JavaScript)\b/.test(t)) fail("This PDF contains scripts or embedded files, which aren't allowed. Print it to a new PDF and upload that.", "pdf_active");
    if (/\/Encrypt\b/.test(t)) fail("Password-protected PDFs can't be checked for malware. Upload an unprotected copy.", "pdf_encrypted");
  }
  if (["docx", "xlsx", "pptx"].includes(kind)) {
    const entries = zipEntries(buf) || [];
    if (entries.length > 2000) fail("This document has too many parts.", "zip_entries");
    let total = 0;
    for (const e of entries) {
      total += e.usize;
      if (e.usize > 200 * 1024 * 1024 || total > 400 * 1024 * 1024 || (e.csize > 0 && e.usize / e.csize > 200)) fail("This document expands to far more data than expected and was refused.", "zip_bomb");
      if (/vbaProject\.bin$|\.bin$|activeX|\/embeddings\//i.test(e.name)) fail("Documents with macros, ActiveX or embedded objects aren't allowed. Save it as a normal document (.docx, .xlsx or .pptx without macros).", "office_active");
    }
    const ct = entries.find((e) => e.name === "[Content_Types].xml");
    if (ct) {
      const xml = zipRead(buf, ct, 2 * 1024 * 1024).toString("utf8");
      if (/macroEnabled|vbaProject/i.test(xml)) fail("Macro-enabled documents aren't allowed.", "office_macro");
    }
  }
  return { kind, mime: MIME[kind] };
}

// ---------- ClamAV (clamd INSTREAM over TCP) ----------
const CLAMD_HOST = process.env.CLAMD_HOST || "";
const CLAMD_PORT = Number(process.env.CLAMD_PORT) || 3310;
function clamdCommand(cmd, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (!CLAMD_HOST) return reject(new Error("scanner not configured"));
    const sock = net.createConnection({ host: CLAMD_HOST, port: CLAMD_PORT });
    let out = "";
    sock.setTimeout(timeoutMs || 3000, () => { sock.destroy(); reject(new Error("scanner timeout")); });
    sock.on("error", reject);
    sock.on("data", (d) => { out += d.toString(); });
    sock.on("end", () => resolve(out.replace(/\0/g, "").trim()));
    sock.write("z" + cmd + "\0");
  });
}
let scannerState = { ready: false, version: "", checked: 0 };
async function scannerStatus() {
  if (!CLAMD_HOST) return { state: "disabled" };
  if (Date.now() - scannerState.checked < 15000) return { state: scannerState.ready ? "ready" : "starting", version: scannerState.version };
  try {
    const v = await clamdCommand("VERSION", 2000);
    scannerState = { ready: /ClamAV/.test(v), version: v.slice(0, 80), checked: Date.now() };
  } catch (e) { scannerState = { ready: false, version: "", checked: Date.now() }; }
  return { state: scannerState.ready ? "ready" : "starting", version: scannerState.version };
}
function scan(buf) {
  return new Promise((resolve, reject) => {
    if (!CLAMD_HOST) return reject(new Error("scanner not configured"));
    const sock = net.createConnection({ host: CLAMD_HOST, port: CLAMD_PORT });
    let out = "";
    sock.setTimeout(60000, () => { sock.destroy(); reject(new Error("scanner timeout")); });
    sock.on("error", reject);
    sock.on("data", (d) => { out += d.toString(); });
    sock.on("end", () => {
      const r = out.replace(/\0/g, "").trim();
      if (/: OK$/.test(r)) resolve({ clean: true, engine: scannerState.version || "ClamAV" });
      else if (/FOUND$/.test(r)) resolve({ clean: false, signature: r.replace(/^stream: /, "").replace(/ FOUND$/, "").slice(0, 200), engine: scannerState.version || "ClamAV" });
      else reject(new Error("scanner error: " + r.slice(0, 120)));
    });
    sock.on("connect", () => {
      sock.write("zINSTREAM\0");
      for (let i = 0; i < buf.length; i += 64 * 1024) {
        const chunk = buf.subarray(i, i + 64 * 1024);
        const len = Buffer.alloc(4); len.writeUInt32BE(chunk.length);
        sock.write(len); sock.write(chunk);
      }
      sock.write(Buffer.alloc(4));
    });
  });
}
function sha256(buf) { return crypto.createHash("sha256").update(buf).digest("hex"); }

module.exports = { BUCKETS, MIME, sniff, check, scan, scannerStatus, sha256, zipEntries };

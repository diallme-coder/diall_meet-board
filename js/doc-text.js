/* Reads plain text from a Word (.docx) file in the browser, with no libraries.
 * A .docx is a ZIP archive; the text lives in word/document.xml. */
(function () {
  "use strict";
  function u16(v, o) { return v.getUint16(o, true); }
  function u32(v, o) { return v.getUint32(o, true); }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream !== "function") throw new Error("This browser can't read Word files. Save the document as PDF or paste the text.");
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function docxText(buffer) {
    const v = new DataView(buffer), n = buffer.byteLength;
    let eocd = -1;
    for (let i = n - 22; i >= Math.max(0, n - 66000); i--) { if (u32(v, i) === 0x06054b50) { eocd = i; break; } }
    if (eocd < 0) throw new Error("This doesn't look like a Word (.docx) file.");
    const entries = u16(v, eocd + 10);
    let p = u32(v, eocd + 16);
    const dec = new TextDecoder();
    for (let e = 0; e < entries && p + 46 <= n; e++) {
      if (u32(v, p) !== 0x02014b50) break;
      const method = u16(v, p + 10), csize = u32(v, p + 20), nlen = u16(v, p + 28), xlen = u16(v, p + 30), clen = u16(v, p + 32), local = u32(v, p + 42);
      const name = dec.decode(new Uint8Array(buffer, p + 46, nlen));
      if (name === "word/document.xml") {
        const start = local + 30 + u16(v, local + 26) + u16(v, local + 28);
        const raw = new Uint8Array(buffer, start, csize);
        const xml = dec.decode(method === 8 ? await inflateRaw(raw) : raw);
        return xml.replace(/<w:tab\/>/g, "\t").replace(/<\/w:p>/g, "\n").replace(/<w:br\/>/g, "\n").replace(/<[^>]+>/g, "")
          .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&")
          .replace(/\n{3,}/g, "\n\n").trim();
      }
      p += 46 + nlen + xlen + clen;
    }
    throw new Error("Couldn't find the text in this Word file.");
  }

  window.SSCDocText = { docx: docxText };
})();

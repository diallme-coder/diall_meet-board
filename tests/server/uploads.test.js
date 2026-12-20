"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const up = require("../../lib/uploads");
const { zip } = require("./helpers");

const pdf = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n");
const docx = (extra = []) => zip([
  { name: "[Content_Types].xml", data: '<?xml version="1.0"?><Types><Override ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>', deflate: true },
  { name: "word/document.xml", data: "<w:document/>", deflate: true }
].concat(extra));

const rejects = (fn, reason) => assert.throws(fn, (e) => e.code === "rejected" && (!reason || String(e.reason).startsWith(reason)));

test("accepts allowed files by their real content", () => {
  assert.equal(up.check("homework", "essay.pdf", pdf).kind, "pdf");
  assert.equal(up.check("materials", "notes.docx", docx()).kind, "docx");
  assert.equal(up.check("homework", "notes.txt", Buffer.from("My answer is 42.\n")).kind, "txt");
  assert.equal(up.check("homework", "photo.png", Buffer.concat([Buffer.from([0x89]), Buffer.from("PNG\r\n\x1a\n"), Buffer.alloc(20)])).kind, "png");
});

test("rejects programs, web pages and SVG", () => {
  rejects(() => up.check("homework", "game.pdf", Buffer.concat([Buffer.from("MZ"), Buffer.alloc(100)])), "executable");
  rejects(() => up.check("homework", "run.txt", Buffer.from("#!/bin/sh\nrm -rf /\n")), "executable");
  rejects(() => up.check("homework", "page.txt", Buffer.from("<html><script>alert(1)</script></html>")), "markup");
  rejects(() => up.check("homework", "pic.txt", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')), "markup");
});

test("rejects a file whose name hides its real type", () => {
  rejects(() => up.check("homework", "report.docx", pdf), "extension");
  rejects(() => up.check("homework", "noextension", pdf), "extension");
});

test("rejects PDFs with scripts, launch actions or embedded files", () => {
  rejects(() => up.check("homework", "a.pdf", Buffer.from("%PDF-1.4\n<< /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>")), "pdf_active");
  rejects(() => up.check("homework", "a.pdf", Buffer.from("%PDF-1.4\n<< /Launch /F (cmd.exe) >>")), "pdf_active");
  rejects(() => up.check("homework", "a.pdf", Buffer.from("%PDF-1.4\n<< /EmbeddedFile 3 0 R >>")), "pdf_active");
  rejects(() => up.check("homework", "a.pdf", Buffer.from("%PDF-1.4\ntrailer << /Encrypt 5 0 R >>")), "pdf_encrypted");
});

test("rejects Office macros, ActiveX and embedded objects", () => {
  rejects(() => up.check("materials", "m.docx", docx([{ name: "word/vbaProject.bin", data: "x" }])), "office_active");
  rejects(() => up.check("materials", "m.docx", docx([{ name: "word/embeddings/oleObject1.bin", data: "x" }])), "office_active");
  const macroCt = zip([{ name: "[Content_Types].xml", data: "<Types>application/vnd.ms-word.document.macroEnabled.main+xml</Types>" }, { name: "word/document.xml", data: "<w:document/>" }]);
  rejects(() => up.check("materials", "m.docx", macroCt), "office_macro");
});

test("rejects zip bombs", () => {
  const bomb = docx([{ name: "word/media/huge.xml", data: Buffer.alloc(30 * 1024 * 1024), deflate: true }]);
  rejects(() => up.check("materials", "b.docx", bomb), "zip_bomb");
});

test("enforces size limits and allowed types per area", () => {
  rejects(() => up.check("homework", "big.txt", Buffer.alloc(11 * 1024 * 1024, 0x61)), "too_big");
  rejects(() => up.check("homework", "sheet.xlsx", zip([{ name: "xl/workbook.xml", data: "<w/>" }])), "type:xlsx");
  rejects(() => up.check("nope", "a.pdf", pdf), "bucket");
  rejects(() => up.check("homework", "empty.pdf", Buffer.alloc(0)), "empty");
});

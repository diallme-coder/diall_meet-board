/* Meeting add-on: a host who prepared materials in the Teaching Studio can open them in the meeting.
 *  - PDFs, images and text files from the library are shared like "Share a file" (peer to peer).
 *  - Saved whiteboards replace the shared whiteboard for everyone.
 *  - Presentations open in a new tab, ready to present and share as a screen.
 * Only the meeting host sees this, and only their own materials are listed (the database allows nothing else). */
(function () {
  "use strict";
  const M = window.SSCMeet, DB = window.SSCDB, ST = window.SSCStorage, A = window.SSCAuth;
  if (!M || !DB || !ST || !A) return;
  const esc = SSC.esc;
  const panel = document.getElementById("panel-files");
  if (!panel) return;
  const MIME = function (r) {
    if (r.kind === "pdf") return "application/pdf";
    if (r.kind === "text") return "text/plain";
    if (r.kind === "image") return /\.png$/i.test(r.path) ? "image/png" : /\.webp$/i.test(r.path) ? "image/webp" : "image/jpeg";
    return null;
  };
  const box = document.createElement("section");
  box.className = "meet-materials"; box.hidden = true; box.setAttribute("aria-labelledby", "mm-h");
  box.innerHTML = '<h2 class="h4" id="mm-h">Teaching materials</h2><p class="hint">Your files, boards and presentations from the Teaching Studio.</p>' +
    '<button class="btn btn-outline btn-sm" type="button" id="mm-load">Show my materials</button><div id="mm-list" aria-live="polite"></div>';
  panel.appendChild(box);
  // Shown once you're in the meeting as its host.
  const timer = setInterval(function () {
    if (!M.joined || !M.joined()) return;
    clearInterval(timer);
    if (M.isHost && M.isHost() && A.user) box.hidden = false;
  }, 1000);
  let items = null;
  box.addEventListener("click", async function (e) {
    const list = box.querySelector("#mm-list");
    if (e.target.id === "mm-load") {
      e.target.disabled = true; list.innerHTML = '<p class="hint" role="status">Loading…</p>';
      try {
        const uid = A.user.id;
        const [res, boards, decks] = await Promise.all([
          DB.select("studio_resources", "select=id,name,kind,path,size&owner_id=eq." + uid + "&kind=in.(pdf,image,text)&order=created_at.desc&limit=200"),
          DB.select("studio_boards", "select=id,title,updated_at&owner_id=eq." + uid + "&order=updated_at.desc&limit=50"),
          DB.select("studio_presentations", "select=id,title&owner_id=eq." + uid + "&order=updated_at.desc&limit=50")]);
        items = { res: res, boards: boards };
        list.innerHTML = (res.length ? '<h3 class="h4">Files</h3><ul class="files">' + res.map(function (r) {
            return '<li><span class="f-name">' + esc(r.name) + '</span><button class="btn btn-outline btn-sm" type="button" data-mm-file="' + esc(r.id) + '" aria-label="Share ' + esc(r.name) + ' in the meeting">Share</button></li>'; }).join("") + "</ul>" : "") +
          (boards.length ? '<h3 class="h4">Saved boards</h3><ul class="files">' + boards.map(function (b) {
            return '<li><span class="f-name">' + esc(b.title) + '</span><button class="btn btn-outline btn-sm" type="button" data-mm-board="' + esc(b.id) + '" aria-label="Load ' + esc(b.title) + ' on the whiteboard">Load on whiteboard</button></li>'; }).join("") + "</ul>" : "") +
          (decks.length ? '<h3 class="h4">Presentations</h3><ul class="files">' + decks.map(function (d) {
            return '<li><span class="f-name">' + esc(d.title) + '</span><a class="btn btn-outline btn-sm" href="app.html#tutor/studio/p-' + esc(d.id) + '" target="_blank" rel="noopener" aria-label="Open ' + esc(d.title) + ' in a new tab">Open (new tab)</a></li>'; }).join("") +
            '</ul><p class="hint">Press ▶ Present there, then share that tab as your screen.</p>' : "") ||
          '<p class="hint">Nothing yet. Add files, boards and presentations in the Teaching Studio.</p>';
      } catch (x) { list.innerHTML = '<p class="hint" role="alert">Your materials couldn\'t be loaded: ' + esc(x.message) + "</p>"; e.target.disabled = false; }
      return;
    }
    const f = e.target.closest("[data-mm-file]");
    if (f) {
      const r = items.res.find(function (x) { return x.id === f.dataset.mmFile; }), mime = MIME(r);
      if (r.size > 10 * 1024 * 1024) { SSC.toast("Files shared in a meeting can be up to 10 MB. Share your screen to show bigger files."); return; }
      f.disabled = true;
      try {
        const url = await ST.signedUrl("materials", r.path, 120);
        const resp = await fetch(url, { credentials: "omit" });
        if (!resp.ok) throw new Error("download failed (" + resp.status + ")");
        M.shareFile(r.name, mime, await resp.arrayBuffer());
      } catch (x) { SSC.toast("Couldn't share it: " + x.message); }
      f.disabled = false;
      return;
    }
    const b = e.target.closest("[data-mm-board]");
    if (b) {
      if (!window.confirm("Load this board? It replaces the whiteboard for everyone in the meeting.")) return;
      try {
        const [row] = await DB.select("studio_boards", "select=strokes&id=eq." + b.dataset.mmBoard);
        if (row && M.loadBoard(row.strokes || [])) M.announce("Board loaded on the whiteboard.");
      } catch (x) { SSC.toast("Couldn't load it: " + x.message); }
    }
  });
})();

/* Meeting add-on: live PDF sharing and interactive blackboard.
 * The tutor (meeting host) shares a PDF from their library with one Study Circle. The database decides who
 * may open the PDF (teach_session_for and the storage rule): the circle's students and their parents.
 * Everyone else in the meeting sees nothing of it.
 * Sync ("lpdf" messages over the meeting's data channels or LiveKit):
 *   from the host only: hello/sync (state for newcomers), nav, board, clear, mode, end, start
 *   from the host or a student with the pen: stroke, remove (students only their own strokes)
 * Who sent a message is checked against what the meeting server says about them (host, user id), never
 * against what the message claims. Revoking the pen takes effect immediately for everyone. */
(function () {
  "use strict";
  const M = window.SSCMeet, DB = window.SSCDB, ST = window.SSCStorage, A = window.SSCAuth;
  if (!M || !DB || !ST || !window.TeachBoard) return;
  const esc = SSC.esc;
  const focus = document.getElementById("focus"), controls = document.querySelector(".controls"), leave = document.getElementById("ctl-leave");
  if (!focus || !controls) return;

  let S = null;            // session from the database
  let tb = null, ai = null, isHost = false, myUid = null, mode = "tutor", writers = new Set(), names = {}, notesId = null, saveT = null, dirty = false, seq = 0;
  const pending = {};      // strokes that arrive before the board is ready

  // ---------------- UI
  const pane = document.createElement("div");
  pane.className = "focus-pane pane-pdf"; pane.dataset.view = "pdf"; pane.hidden = true;
  pane.innerHTML = '<div class="lp-bar"><strong class="lp-title"></strong><span class="lp-status" role="status" aria-live="polite"></span><span class="lp-host"></span></div><div class="lp-board"></div>';
  focus.appendChild(pane);
  function ctl(id, label, icon) {
    const b = document.createElement("button"); b.className = "ctl"; b.type = "button"; b.id = id; b.hidden = true;
    b.innerHTML = '<span class="ctl-ico" aria-hidden="true">' + icon + "</span><span>" + label + "</span>";
    controls.insertBefore(b, leave); return b;
  }
  const btnLive = ctl("ctl-live", "Share Live", "📡"), btnPdf = ctl("ctl-pdf", "PDF", "📄"), btnBoard = ctl("ctl-tboard", "Blackboard", "▦"), btnSave = ctl("ctl-savenotes", "Save Notes", "💾");
  btnPdf.setAttribute("aria-pressed", "false");
  const tabAi = document.getElementById("tab-ai"), panelAi = document.getElementById("panel-ai");
  function status(t) { pane.querySelector(".lp-status").textContent = t; }

  // ---------------- identity checks
  function authOf(p) { return M.auth(p); }
  function fromHost(p) { const a = authOf(p); return !!(a && a.host); }
  function canWriteFrom(p) { if (fromHost(p)) return true; const a = authOf(p); return mode === "collab" && !!(a && a.uid && writers.has(a.uid)); }
  function whoKey(p) { const a = authOf(p); return a && a.host ? "host" : (a && a.uid) ? "u:" + a.uid : "p:" + p.id; }
  function nameOf(by) {
    if (!by) return null;
    if (names[by]) return names[by];
    const peer = M.peers().find(function (x) { return x.auth && ("u:" + x.auth.uid === by || (x.auth.host && by === "host")); });
    return peer ? peer.name : null;
  }
  // Big strokes are thinned for the network so they fit in one message.
  function slim(s) {
    let c = s;
    while (c.points && JSON.stringify(c).length > 14000 && c.points.length > 8) c = Object.assign({}, c, { points: c.points.filter(function (_, i) { return i % 2 === 0 || i === c.points.length - 1; }) });
    return c;
  }
  function send(msg, to) { msg.type = "lpdf"; msg.sid = S ? S.id : null; if (to) M.sendTo(to, msg); else M.sendAll(msg); }

  // ---------------- start / stop
  async function fetchSession() {
    if (!A || !A.user) return null;
    try { return await DB.rpc("teach_session_for", { p_code: M.room() }); } catch (e) { return null; }
  }
  async function begin(sess) {
    if (!sess) return;
    if (S && S.id === sess.id) return;
    stop(true);
    S = sess; isHost = !!sess.host; myUid = M.myUid(); mode = sess.mode || "tutor"; notesId = sess.notes_id || null; writers = new Set();
    if (isHost && !notesId) { try { const k = localStorage.getItem("ssc.teach.notes." + sess.id); if (/^[0-9a-f-]{36}$/.test(k || "")) notesId = k; } catch (e) {} }
    pane.querySelector(".lp-title").textContent = sess.title || "Live lesson";
    btnPdf.hidden = false; btnBoard.hidden = !isHost; btnSave.hidden = !isHost; btnLive.hidden = true;
    if (tabAi) tabAi.hidden = false;
    document.getElementById("ctl-board").hidden = true;
    let notes = null;
    if (isHost && notesId) { try { notes = (await DB.select("teach_notes", "select=pages,boards,contributors,title&id=eq." + notesId))[0] || null; } catch (e) {} }
    if (notes && notes.contributors) names = Object.assign({}, notes.contributors);
    hostBar();
    const root = pane.querySelector(".lp-board");
    tb = window.TeachBoard.create(root, {
      loadPdf: sess.file_path ? async function () {
        const url = await ST.signedUrl("materials", sess.file_path, 120);
        const r = await fetch(url, { credentials: "omit" });
        if (!r.ok) throw new Error("You don't have access to this PDF.");
        return r.arrayBuffer();
      } : null,
      notes: notes, canWrite: isHost || !!sess.can_write, follow: !isHost, author: isHost ? "host" : (myUid ? "u:" + myUid : "me"),
      labelFor: function (by) { return by === (isHost ? "host" : "u:" + myUid) ? null : nameOf(by); },
      onReady: function () {
        Object.keys(pending).forEach(function (k) { pending[k].forEach(function (s) { tb.addRemote(k, s); }); delete pending[k]; });
        if (!isHost) setTimeout(requestSync, 300); else broadcastState();
      },
      onNavigate: function (surface) { if (isHost) send({ op: "nav", surface: surface }); if (ai) ai.refresh(); },
      onStroke: function (surface, s) { send({ op: "stroke", surface: surface, stroke: slim(s) }); touched(); },
      onRemove: function (surface, id) { send({ op: "remove", surface: surface, id: id }); touched(); },
      onClear: function (surface) { if (isHost) { send({ op: "clear", surface: surface }); touched(); } },
      onBoardAdd: function (b) { if (isHost) { send({ op: "board", board: b }); touched(); } },
      onError: function (e) { status("The PDF couldn't be opened: " + (e.message || "")); }
    });
    if (panelAi && !ai) ai = window.TeachAI.mount(panelAi.querySelector(".lp-ai") || panelAi, {
      pageText: function () { return tb ? tb.pageText() : Promise.resolve(""); },
      pageNo: function () { const c = tb && tb.current(); return c && c[0] === "p" ? +c.slice(1) : 0; }
    });
    status(isHost ? "You're sharing live. Students in the circle follow your page." : sess.observer ? "You're observing." : sess.can_write ? "You can write on the board." : "Following the tutor.");
    M.setView("pdf"); btnPdf.setAttribute("aria-pressed", "true");
    M.announce((isHost ? "You're sharing " : (sess.tutor || "The tutor") + " is sharing ") + (sess.title || "a PDF"));
    if (isHost) { clearInterval(saveT); saveT = setInterval(function () { if (dirty) saveNotes(true); }, 15000); }
  }
  function stop(quiet) {
    clearInterval(saveT);
    if (tb) { tb.destroy(); tb = null; }
    S = null; writers = new Set();
    btnPdf.hidden = true; btnBoard.hidden = true; btnSave.hidden = true;
    btnLive.hidden = !(M.isHost && M.isHost() && A && A.user);
    if (tabAi) { tabAi.hidden = true; if (tabAi.getAttribute("aria-selected") === "true") M.openPanel("chat"); }
    document.getElementById("ctl-board").hidden = false;
    pane.querySelector(".lp-host").innerHTML = "";
    if (M.view() === "pdf") M.setView("grid");
    if (!quiet) { M.announce("Live PDF sharing ended."); SSC.toast("The tutor stopped sharing the PDF."); }
  }

  // ---------------- host controls: mode, writers, end
  function hostBar() {
    const box = pane.querySelector(".lp-host");
    if (!isHost) { box.innerHTML = ""; return; }
    box.innerHTML = '<label class="lp-mode">Mode <select class="input input-sm" id="lp-mode"><option value="tutor"' + (mode === "tutor" ? " selected" : "") + '>Tutor mode: only I write</option>' +
      '<option value="collab"' + (mode === "collab" ? " selected" : "") + '>Collaborative: chosen students write</option></select></label>' +
      '<button class="btn btn-outline btn-sm" type="button" id="lp-writers"' + (mode === "collab" ? "" : " hidden") + ' aria-haspopup="dialog">Who can write</button>' +
      '<button class="btn btn-ghost btn-sm" type="button" id="lp-end">End sharing</button>';
  }
  pane.addEventListener("change", async function (e) {
    if (e.target.id !== "lp-mode" || !isHost) return;
    const m = e.target.value;
    try { await DB.rpc("teach_set_mode", { _session: S.id, _mode: m }); }
    catch (x) { SSC.toast(x.message); e.target.value = mode; return; }
    mode = m; if (m === "tutor") writers = new Set();
    send({ op: "mode", mode: mode, writers: Array.from(writers) });
    hostBar(); status(m === "tutor" ? "Tutor mode: only you write." : "Collaborative mode: choose who can write.");
    if (m === "collab") writersDialog();
  });
  pane.addEventListener("click", async function (e) {
    if (e.target.id === "lp-writers") writersDialog();
    if (e.target.id === "lp-end") {
      if (!window.confirm("End live sharing? Your notes are saved first. Students keep nothing unless you share the notes.")) return;
      await saveNotes(true);
      try { await DB.rpc("teach_end", { _session: S.id, _notes: notesId }); } catch (x) { SSC.toast(x.message); return; }
      send({ op: "end" }); stop(true); SSC.toast("Live sharing ended. Your notes are saved in the Teaching Studio.");
    }
  });
  function writersDialog() {
    let dlg = document.getElementById("lp-writers-dlg");
    if (!dlg) { dlg = document.createElement("dialog"); dlg.id = "lp-writers-dlg"; dlg.className = "lp-dialog"; dlg.setAttribute("aria-labelledby", "lp-wd-h"); document.body.appendChild(dlg); }
    const members = new Set(Array.isArray(S.members) ? S.members : []);
    const students = M.peers().filter(function (p) { return p.auth && p.auth.uid && !p.auth.host && !p.auth.observer && !p.observer && members.has(p.auth.uid); });
    dlg.innerHTML = '<h2 class="h4" id="lp-wd-h">Who can write on the board</h2>' +
      (students.length ? '<ul class="lp-wlist">' + students.map(function (p) {
        const on = writers.has(p.auth.uid);
        return '<li><span>' + esc(p.name) + '</span><button type="button" class="btn btn-sm ' + (on ? "btn-outline" : "btn-primary") + '" data-uid="' + esc(p.auth.uid) + '" data-name="' + esc(p.name) + '" data-on="' + on + '">' + (on ? "Take back the pen" : "Let them write") + "</button></li>";
      }).join("") + "</ul>" : '<p>No students from this Study Circle are in the meeting yet. Parents, guests and people outside the circle can\'t be given the pen.</p>') +
      '<form method="dialog"><button class="btn btn-primary" type="submit">Done</button></form>';
    dlg.onclick = async function (e) {
      const b = e.target.closest("[data-uid]"); if (!b) return;
      const allow = b.dataset.on !== "true"; b.disabled = true;
      try { await DB.rpc("teach_grant", { _session: S.id, _user: b.dataset.uid, _allow: allow }); }
      catch (x) { SSC.toast(x.message); b.disabled = false; return; }
      if (allow) { writers.add(b.dataset.uid); names["u:" + b.dataset.uid] = b.dataset.name.slice(0, 60); } else writers.delete(b.dataset.uid);
      send({ op: "mode", mode: mode, writers: Array.from(writers) });
      M.announce(allow ? b.dataset.name + " can write now" : b.dataset.name + " can no longer write");
      writersDialog();
    };
    if (!dlg.open) dlg.showModal();
  }

  // ---------------- notes
  function touched() { if (isHost) dirty = true; }
  async function saveNotes(quiet) {
    if (!isHost || !tb) return;
    const n = tb.getNotes();
    const patch = { pages: n.pages, boards: n.boards, contributors: names };
    if (!notesId) { patch.title = (S.title || "Live lesson").replace(/\.pdf$/i, "") + " notes"; if (S.resource_id) patch.resource_id = S.resource_id; }
    try {
      const r = await DB.rpc("teach_save_notes", { _id: notesId, _patch: patch });
      notesId = r.id; dirty = false;
      try { localStorage.setItem("ssc.teach.notes." + S.id, notesId); } catch (e) {}
      if (!quiet) SSC.toast("Notes saved in your Teaching Studio.");
    } catch (e) { if (!quiet) SSC.toast("Notes not saved: " + e.message); }
  }

  // ---------------- sync
  function broadcastState(to) {
    if (!isHost || !tb) return;
    send({ op: "hello", surface: tb.current(), boards: tb.boards(), mode: mode, writers: Array.from(writers), names: names }, to);
    const notes = tb.getNotes();
    const chunks = function (surface, strokes) { for (let i = 0; i < strokes.length; i += 40) send({ op: "sync", surface: surface, strokes: strokes.slice(i, i + 40).map(slim) }, to); };
    Object.keys(notes.pages).forEach(function (p) { chunks("p" + p, notes.pages[p]); });
    notes.boards.forEach(function (b) { chunks("b" + b.id, b.strokes); });
  }
  function requestSync() { M.peers().forEach(function (p) { if (p.auth && p.auth.host) send({ op: "sync-req" }, p.id); }); }
  function addStroke(surface, s) { if (tb) tb.addRemote(surface, s); else (pending[surface] = pending[surface] || []).push(s); }

  M.on("message", async function (m, p) {
    if (!m || m.type !== "lpdf" || typeof m.op !== "string") return;
    if (m.op === "start") { if (fromHost(p)) begin(await fetchSession()); return; }
    if (!S || m.sid !== S.id) {
      // A host that started sharing after we joined: ask the database whether we may see it.
      if (fromHost(p) && m.op === "hello" && !S) begin(await fetchSession());
      return;
    }
    switch (m.op) {
      case "sync-req": if (isHost) broadcastState(p.id); break;
      case "hello":
        if (!fromHost(p) || isHost) return;
        mode = m.mode === "collab" ? "collab" : "tutor";
        writers = new Set((Array.isArray(m.writers) ? m.writers : []).filter(function (u) { return typeof u === "string" && /^[0-9a-f-]{36}$/.test(u); }));
        if (m.names && typeof m.names === "object") Object.keys(m.names).slice(0, 200).forEach(function (k) { if (typeof m.names[k] === "string") names[k] = m.names[k].slice(0, 60); });
        (Array.isArray(m.boards) ? m.boards : []).slice(0, 50).forEach(function (b) { if (b && typeof b.id === "string" && tb) tb.addBoard(b.id, String(b.title || ""), true); });
        if (tb && typeof m.surface === "string") tb.go(m.surface, true);
        applyMyPen();
        break;
      case "sync":
        if (!fromHost(p) || isHost || !Array.isArray(m.strokes)) return;
        m.strokes.slice(0, 40).forEach(function (s) { addStroke(m.surface, s); });
        break;
      case "nav": if (fromHost(p) && !isHost && tb) { tb.go(m.surface, true); if (ai) ai.refresh(); } break;
      case "board": if (fromHost(p) && tb && m.board && typeof m.board.id === "string") tb.addBoard(m.board.id, String(m.board.title || ""), true); break;
      case "clear": if (fromHost(p) && tb) tb.clear(m.surface); break;
      case "mode":
        if (!fromHost(p)) return;
        mode = m.mode === "collab" ? "collab" : "tutor";
        writers = new Set((Array.isArray(m.writers) ? m.writers : []).filter(function (u) { return typeof u === "string" && /^[0-9a-f-]{36}$/.test(u); }));
        applyMyPen();
        break;
      case "stroke": {
        if (!canWriteFrom(p) || !m.stroke || typeof m.stroke !== "object") return;
        const s = Object.assign({}, m.stroke, { by: whoKey(p) }); // the author is who sent it, not what it says
        addStroke(m.surface, s);
        if (isHost) { touched(); if (s.by !== "host" && !names[s.by]) names[s.by] = (M.peers().find(function (x) { return x.id === p.id; }) || {}).name || "Student"; }
        break;
      }
      case "remove": {
        if (!tb || typeof m.id !== "string") return;
        if (fromHost(p) || (canWriteFrom(p) && tb.surfaceStrokes(m.surface).some(function (s) { return s.id === m.id && s.by === whoKey(p); }))) { tb.remove(m.surface, m.id); touched(); }
        break;
      }
      case "end": if (fromHost(p)) stop(false); break;
    }
  });
  function applyMyPen() {
    if (!tb || isHost || !S) return;
    const can = !S.observer && mode === "collab" && !!myUid && writers.has(myUid);
    const before = pane.classList.contains("lp-can-write");
    tb.setCanWrite(can); pane.classList.toggle("lp-can-write", can);
    if (can !== before) { status(can ? "You can write on the board now." : "Following the tutor."); M.announce(can ? "The tutor gave you the pen. You can write on the board." : "The tutor took back the pen."); if (can) SSC.toast("The tutor gave you the pen ✏️"); }
  }
  // Newcomers and people who reconnect get the current page, boards and annotations from the host.
  M.on("peer", function (p) { if (isHost && S) setTimeout(function () { broadcastState(p.id); }, 400); });
  M.on("left", function (p) { if (S && !isHost && p && p.auth && p.auth.host) status("The tutor lost connection. Their page will come back when they reconnect."); });

  // ---------------- buttons
  btnPdf.addEventListener("click", function () { const on = M.view() !== "pdf"; M.setView(on ? "pdf" : "grid"); btnPdf.setAttribute("aria-pressed", String(on)); });
  btnBoard.addEventListener("click", function () { if (!tb) return; M.setView("pdf"); btnPdf.setAttribute("aria-pressed", "true"); const bs = tb.boards(); const c = tb.current(); if (c && c[0] === "b") tb.addBoard(); else if (bs.length) tb.go("b" + bs[bs.length - 1].id); else tb.addBoard(); });
  btnSave.addEventListener("click", function () { saveNotes(false); });
  btnLive.addEventListener("click", liveDialog);

  // Share Live from inside a meeting: pick a PDF from the library and the Study Circle.
  async function liveDialog() {
    let dlg = document.getElementById("lp-live-dlg");
    if (!dlg) { dlg = document.createElement("dialog"); dlg.id = "lp-live-dlg"; dlg.className = "lp-dialog"; dlg.setAttribute("aria-labelledby", "lp-ld-h"); document.body.appendChild(dlg); }
    dlg.innerHTML = '<h2 class="h4" id="lp-ld-h">Share live</h2><p role="status">Loading your PDFs and Study Circles…</p>';
    if (!dlg.open) dlg.showModal();
    let pdfs = [], circles = [];
    try {
      [pdfs, circles] = await Promise.all([
        DB.select("studio_resources", "select=id,name&owner_id=eq." + A.user.id + "&kind=eq.pdf&order=created_at.desc&limit=100"),
        DB.select("study_circles", "select=id,name,meeting_id&tutor_id=eq." + A.user.id + "&order=name.asc")]);
    } catch (e) { dlg.innerHTML = '<p role="alert">' + esc(e.message) + '</p><form method="dialog"><button class="btn btn-outline">Close</button></form>'; return; }
    if (!circles.length) { dlg.innerHTML = '<h2 class="h4" id="lp-ld-h">Share live</h2><p>Live sharing is for your Study Circles. Create one in your dashboard first.</p><form method="dialog"><button class="btn btn-outline">Close</button></form>'; return; }
    dlg.innerHTML = '<form id="lp-live-form"><h2 class="h4" id="lp-ld-h">Share live</h2>' +
      '<p class="hint">Only students in the circle you choose, and their parents, can open the PDF, even if others are in this meeting.</p>' +
      '<label for="lp-pdf">PDF</label><select class="input" id="lp-pdf"><option value="">Blackboard only (no PDF)</option>' + pdfs.map(function (r) { return '<option value="' + esc(r.id) + '">' + esc(r.name) + "</option>"; }).join("") + "</select>" +
      '<label for="lp-circle">Study Circle</label><select class="input" id="lp-circle">' + circles.map(function (c) { return '<option value="' + esc(c.id) + '" data-room="' + esc(c.meeting_id || "") + '">' + esc(c.name) + "</option>"; }).join("") + "</select>" +
      '<div class="lp-dactions"><button class="btn btn-outline" type="button" value="cancel" id="lp-ld-cancel">Cancel</button><button class="btn btn-primary" type="submit">📡 Start sharing</button></div></form>';
    dlg.querySelector("#lp-ld-cancel").addEventListener("click", function () { dlg.close(); });
    dlg.querySelector("#lp-live-form").addEventListener("submit", async function (e) {
      e.preventDefault();
      const btn = e.target.querySelector("[type=submit]"); btn.disabled = true;
      try {
        await DB.rpc("teach_start", { _circle: dlg.querySelector("#lp-circle").value, _resource: dlg.querySelector("#lp-pdf").value || null, _notes: null, _meeting_code: M.room() });
        dlg.close();
        const sess = await fetchSession();
        await begin(sess);
        send({ op: "start" });
      } catch (x) { SSC.toast(x.message); btn.disabled = false; }
    });
  }

  // Read-only state for automated tests and support.
  window.SSCTeach = { state: function () {
    return { active: !!S, host: isHost, mode: mode, writers: Array.from(writers), current: tb ? tb.current() : null, canWrite: pane.classList.contains("lp-can-write") || isHost,
      counts: tb ? (function () { const n = tb.getNotes(), c = {}; Object.keys(n.pages).forEach(function (k) { c["p" + k] = n.pages[k].length; }); n.boards.forEach(function (b) { c["b" + b.id] = b.strokes.length; }); return c; })() : {},
      authors: tb ? (function () { const n = tb.getNotes(), a = []; Object.keys(n.pages).forEach(function (k) { n.pages[k].forEach(function (s) { a.push(s.by); }); }); return a; })() : [] };
  } };

  // When joined: is there a live session here that we may see?
  const wait = setInterval(async function () {
    if (!M.joined || !M.joined()) return;
    clearInterval(wait);
    btnLive.hidden = !(M.isHost && M.isHost() && A && A.user);
    begin(await fetchSession());
  }, 700);
})();

/* Teaching Studio: PDF teaching workspace for tutors.
 * Open PDF → Share Live → Teach & Annotate → Save Notes.
 *  #tutor/studio/x-<resource id>  opens a PDF from the library with fresh notes
 *  #tutor/studio/n-<notes id>     reopens saved teaching notes (with their PDF)
 * Notes are saved apart from the PDF (teach_save_notes); Share With Students shares approved notes with a
 * Study Circle; Share Live starts a live session in a Study Circle meeting (teach_start) and opens it. */
(function () {
  "use strict";
  const APP = window.SSCApp, DB = window.SSCDB, SA = window.SSCStudioApp;
  if (!APP || !SA || !window.TeachBoard) return;
  const esc = SSC.esc, st = APP.state, fmt = APP.fmt;

  async function workspace(main, opts) {
    let res = opts.resource || null, notes = opts.notes || null, notesId = notes ? notes.id : null, dirty = false, saving = null, tb = null, ai = null, annotate = true;
    main.innerHTML = '<p><a href="#tutor/studio">← My lessons</a></p>' +
      '<div class="pw-head"><div class="field pw-title"><label for="pw-title">Notes title</label><input class="input input-lg" id="pw-title" maxlength="160"></div>' +
      '<div class="pw-actions" role="toolbar" aria-label="PDF actions">' +
        '<button class="btn btn-primary btn-sm" type="button" data-pw="live">📡 Share Live</button>' +
        '<button class="btn btn-outline btn-sm" type="button" data-pw="board">▦ Blackboard</button>' +
        '<button class="btn btn-outline btn-sm" type="button" data-pw="annotate" aria-pressed="true">✏️ Annotate</button>' +
        '<button class="btn btn-outline btn-sm" type="button" data-pw="save">💾 Save Notes</button>' +
        '<button class="btn btn-outline btn-sm" type="button" data-pw="share">📤 Share With Students</button></div>' +
      '<p class="ed-status" id="pw-status" role="status" aria-live="polite"></p></div>' +
      '<div class="pw-layout"><div class="pw-board" id="pw-board"></div><aside class="pw-side card" aria-label="AI Tutor"><div id="pw-ai"></div></aside></div>';
    const title = main.querySelector("#pw-title"), status = main.querySelector("#pw-status");
    title.value = (notes && notes.title) || (res ? res.name.replace(/\.pdf$/i, "") + " notes" : "Teaching notes");
    function say(t, err) { status.textContent = t; status.classList.toggle("st-error", !!err); }
    say(notesId ? (notes.shared_circle ? "Saved. Shared with a Study Circle." : "Saved notes, private to you.") : "New notes. Nothing is saved until you press Save Notes.");
    function changed() { dirty = true; say("Unsaved changes."); if (notesId) { clearTimeout(changed.t); changed.t = setTimeout(function () { save().catch(function () {}); }, 4000); } }
    async function save() {
      if (saving) return saving;
      const n = tb.getNotes();
      const patch = { title: title.value.trim() || "Teaching notes", pages: n.pages, boards: n.boards };
      if (!notesId && res) patch.resource_id = res.id;
      say("Saving…");
      saving = DB.rpc("teach_save_notes", { _id: notesId, _patch: patch }).then(function (r) {
        notesId = r.id; dirty = false; say("Saved at " + new Date(r.updated_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + ". Private to you until you share it.");
        return notesId;
      }).catch(function (e) { say("Not saved: " + e.message, true); throw e; }).finally(function () { saving = null; });
      return saving;
    }
    st.cleanup = function () { if (dirty && notesId) save().catch(function () {}); };
    tb = window.TeachBoard.create(main.querySelector("#pw-board"), {
      loadPdf: res ? function () { return SA.load(res); } : null, notes: notes, author: st.me.id.slice(0, 36), onChange: changed,
      onNavigate: function () { if (ai) ai.refresh(); },
      onError: function (e) { say("This PDF couldn't be opened: " + (e.message || ""), true); }
    });
    ai = window.TeachAI.mount(main.querySelector("#pw-ai"), { pageText: function () { return tb.pageText(); }, pageNo: function () { const c = tb.current(); return c && c[0] === "p" ? +c.slice(1) : 0; } });
    title.addEventListener("input", changed);
    main.addEventListener("click", async function (e) {
      const b = e.target.closest("[data-pw]"); if (!b) return;
      const a = b.dataset.pw;
      if (a === "board") { tb.addBoard(); return; }
      if (a === "annotate") { annotate = !annotate; tb.setCanWrite(annotate); b.setAttribute("aria-pressed", String(annotate)); return; }
      if (a === "save") { try { await save(); APP.toast("Notes saved."); } catch (x) {} return; }
      if (a === "share") { try { await save(); } catch (x) { return; } shareDialog(notesId); return; }
      if (a === "live") { liveDialog(res, function () { return save(); }); }
    });
  }

  async function shareDialog(notesId) {
    const [rows, circles] = await Promise.all([DB.select("teach_notes", "select=id,title,shared_circle,shared_at&id=eq." + notesId), SA.myCircles()]);
    const n = rows[0];
    if (!circles.length) { APP.toast("Create a Study Circle first."); return; }
    APP.openModal('<form id="tn-form"><h2 id="modal-title" class="h3">Share notes with students</h2>' +
      '<p>Students in the circle, and their parents, can open these notes and the PDF under them in Lesson materials. They\'re told when you share.</p>' +
      (n.shared_circle ? '<p class="notice notice-ok">Shared with ' + esc((circles.find(function (c) { return c.id === n.shared_circle; }) || { name: "a circle" }).name) + " since " + esc(fmt(n.shared_at)) + ".</p>" : "") +
      '<div class="field"><label for="tn-circle">Study Circle</label><select class="input" id="tn-circle">' + circles.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === n.shared_circle ? " selected" : "") + ">" + esc(c.name) + "</option>"; }).join("") + "</select></div>" +
      '<label class="check-row"><input type="checkbox" id="tn-ok" required> I\'ve checked these notes and they\'re ready for students</label>' +
      '<div class="dialog-actions">' + (n.shared_circle ? '<button class="btn btn-ghost text-danger" type="button" id="tn-stop">Stop sharing</button>' : "") +
      '<button class="btn btn-outline" type="button" id="tn-cancel">Cancel</button><button class="btn btn-primary" type="submit">Share notes</button></div></form>');
    const f = document.getElementById("tn-form");
    document.getElementById("tn-cancel").addEventListener("click", APP.closeModal);
    const stop = document.getElementById("tn-stop");
    if (stop) stop.addEventListener("click", async function () { if (await APP.act(function () { return DB.rpc("teach_share_notes", { _id: notesId, _circle: null, _share: false }); }, "Stopped sharing.")) APP.closeModal(); });
    f.addEventListener("submit", async function (e) {
      e.preventDefault();
      if (!f.querySelector("#tn-ok").checked) { APP.toast("Tick the box to confirm the notes are ready."); return; }
      if (await APP.act(function () { return DB.rpc("teach_share_notes", { _id: notesId, _circle: f.querySelector("#tn-circle").value, _share: true }); }, "Shared. Students have been told.")) APP.closeModal();
    });
  }

  // Share Live: choose a Study Circle and where to teach, then open the meeting with the PDF.
  async function liveDialog(res, save) {
    const [circles, meetings] = await Promise.all([SA.myCircles(), DB.select("meetings", "select=id,code,title,kind,scheduled_at&host_id=eq." + st.me.id + "&kind=neq.circle&order=scheduled_at.desc.nullslast&limit=50").catch(function () { return []; })]);
    if (!circles.length) { APP.toast("Create a Study Circle first. Live sharing is for your Study Circles."); return; }
    APP.openModal('<form id="lv-form"><h2 id="modal-title" class="h3">Share live</h2>' +
      '<p>Only students in the Study Circle you choose, and their parents as observers, can open the PDF. It stays private to everyone else, even people in the same meeting.</p>' +
      '<div class="field"><label for="lv-circle">Study Circle</label><select class="input" id="lv-circle">' + circles.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.name) + "</option>"; }).join("") + "</select></div>" +
      '<fieldset><legend>Where</legend><label class="check-row"><input type="radio" name="lv-where" value="circle" checked> Start a session in the circle\'s meeting room</label>' +
      (meetings.length ? '<label class="check-row"><input type="radio" name="lv-where" value="meeting"> Use another meeting I host</label>' +
        '<div class="field" id="lv-meet-f" hidden><label for="lv-meet">Meeting</label><select class="input" id="lv-meet">' + meetings.map(function (m) { return '<option value="' + esc(m.code) + '">' + esc(m.title) + (m.scheduled_at ? " · " + esc(fmt(m.scheduled_at)) : "") + "</option>"; }).join("") +
        '</select><p class="hint">Make sure the circle\'s students are invited to that meeting.</p></div>' : "") + "</fieldset>" +
      '<p class="hint">Your notes are saved first, and you\'ll continue them live.</p>' +
      '<div class="dialog-actions"><button class="btn btn-outline" type="button" id="lv-cancel">Cancel</button><button class="btn btn-primary" type="submit">📡 Start sharing</button></div></form>');
    const f = document.getElementById("lv-form");
    document.getElementById("lv-cancel").addEventListener("click", APP.closeModal);
    f.addEventListener("change", function (e) { if (e.target.name === "lv-where") { const mf = f.querySelector("#lv-meet-f"); if (mf) mf.hidden = e.target.value !== "meeting"; } });
    f.addEventListener("submit", async function (e) {
      e.preventDefault();
      const btn = f.querySelector("[type=submit]"); btn.disabled = true;
      const where = f.querySelector("input[name=lv-where]:checked").value;
      const ok = await APP.act(async function () {
        const nid = await save();
        const r = await DB.rpc("teach_start", { _circle: f.querySelector("#lv-circle").value, _resource: res ? res.id : null, _notes: nid, _meeting_code: where === "meeting" ? f.querySelector("#lv-meet").value : null });
        location.assign("meeting.html?room=" + encodeURIComponent(r.code));
      }, "Live session started.");
      if (!ok) btn.disabled = false;
    });
  }

  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  SA.views.pdfwork = async function (main, id) {
    if (!UUID.test(id)) throw new Error("Unknown file.");
    const rows = await DB.select("studio_resources", "select=id,name,kind,path&id=eq." + id + "&owner_id=eq." + st.me.id);
    if (!rows[0] || rows[0].kind !== "pdf") { main.innerHTML = APP.empty("This PDF wasn't found in your library."); return; }
    return workspace(main, { resource: rows[0] });
  };
  SA.views.notesedit = async function (main, id) {
    const rows = await DB.select("teach_notes", "select=*&id=eq." + id + "&owner_id=eq." + st.me.id);
    const n = rows[0];
    if (!n) { main.innerHTML = APP.empty("These notes weren't found."); return; }
    let res = null;
    if (n.resource_id) res = (await DB.select("studio_resources", "select=id,name,kind,path&id=eq." + n.resource_id))[0] || null;
    if (n.resource_id && !res) APP.toast("The PDF for these notes was deleted from your library. The blackboards are still here.");
    return workspace(main, { resource: res, notes: n });
  };
  // A list of saved teaching notes, shown under My lessons.
  SA.notesList = async function (box) {
    const rows = await DB.select("teach_notes", "select=id,title,file_name,shared_circle,updated_at&owner_id=eq." + st.me.id + "&order=updated_at.desc&limit=100");
    box.innerHTML = '<h3 class="h4">Teaching notes</h3>' + (rows.length ? '<ul class="plain-list notes-list">' + rows.map(function (n) {
      return '<li><a href="#tutor/studio/n-' + esc(n.id) + '">' + esc(n.title) + '</a> <span class="hint">' + (n.file_name ? "· " + esc(n.file_name) + " " : "") + "· " + esc(fmt(n.updated_at)) + "</span> " +
        (n.shared_circle ? '<span class="pill ok">Shared</span> ' : "") + '<button class="btn btn-ghost btn-sm text-danger" type="button" data-tn-del="' + esc(n.id) + '" aria-label="Delete ' + esc(n.title) + '">Delete</button></li>';
    }).join("") + "</ul>" : '<p class="hint">Open a PDF, write on it, and press Save Notes. Your notes appear here.</p>');
    box.addEventListener("click", async function (e) {
      const b = e.target.closest("[data-tn-del]"); if (!b) return;
      const n = rows.find(function (x) { return x.id === b.dataset.tnDel; });
      if (!(await APP.ask("Delete the notes “" + n.title + "”? The PDF stays in your library. This can't be undone.", { confirmLabel: "Delete notes" }))) return;
      if (await APP.act(function () { return DB.rpc("teach_delete_notes", { _id: n.id }); }, "Notes deleted.")) b.closest("li").remove();
    });
  };
  SA.openPdfPicker = async function () { const r = await SA.pickResource(["pdf"]); if (r) SA.go("x-" + r.id); };
})();

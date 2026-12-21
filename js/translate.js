/* SmartShare Live Translation (meeting add-on).
 *
 * How it works:
 *  1. A speaker turns on "Translate my speech". Their own browser turns their speech into text (Web Speech API),
 *     on the computer itself when the browser can; otherwise the browser's online speech service does it.
 *  2. Each finished sentence goes to our server (/api/translate/caption), which checks the person may be in this
 *     meeting and translates it with Claude into the languages the other people chose.
 *  3. The text and translations go to everyone over the meeting's data channel. Each listener sees subtitles in
 *     their own language and can hear them read by a synthetic voice (never an imitation of the speaker).
 * Nothing is saved unless the host turns on saved transcripts and the speaker agrees.
 * Everything from other people is shown with textContent only. */
(function () {
  "use strict";
  const M = window.SSCMeet;
  if (!M) return;
  const $ = function (id) { return document.getElementById(id); };
  const params = new URLSearchParams(location.search);
  const DEMO = params.get("demo") === "translation";

  // Languages: code -> native name, English name, speech tag, writing direction.
  const LANGS = {
    en: ["English", "English", "en-US"], fr: ["Français", "French", "fr-FR"], es: ["Español", "Spanish", "es-ES"],
    ar: ["العربية", "Arabic", "ar-SA", "rtl"], pt: ["Português", "Portuguese", "pt-BR"], zh: ["中文（简体）", "Chinese", "zh-CN"],
    de: ["Deutsch", "German", "de-DE"], it: ["Italiano", "Italian", "it-IT"], ru: ["Русский", "Russian", "ru-RU"], hi: ["हिन्दी", "Hindi", "hi-IN"]
  };
  const langName = function (c) { const l = LANGS[c]; return l ? (l[0] === l[1] ? l[0] : l[0] + " (" + l[1] + ")") : c; };
  const MODES = [["subtitles", "Subtitles only"], ["audio", "Translated audio"], ["both", "Subtitles + audio"], ["off", "Translation off"]];
  const SIZES = [["s", "Small"], ["m", "Medium"], ["l", "Large"], ["xl", "Extra large"]];
  const LANG_RE = /^[a-z]{2,3}$/;

  // ---------------------------------------------------------------- preferences
  const STORE = "ssc.translate.v1";
  const prefs = Object.assign({ listen: guessLang(), speak: guessLang(), mode: "subtitles", showOriginal: false, size: "m", volume: 80, muteOriginal: false, announce: false },
    (function () { try { return JSON.parse(localStorage.getItem(STORE) || "{}"); } catch (e) { return {}; } })());
  function guessLang() { const l = (navigator.language || "en").slice(0, 2).toLowerCase(); return LANGS[l] ? l : "en"; }
  let saveTimer = null;
  function savePrefs() {
    try { localStorage.setItem(STORE, JSON.stringify(prefs)); } catch (e) {}
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      if (!signedIn() || !window.SSCDB) return;
      window.SSCDB.upsert("translation_prefs", {
        listen_lang: prefs.listen, speak_lang: prefs.speak, mode: prefs.mode, show_original: prefs.showOriginal,
        subtitle_size: prefs.size, voice_volume: prefs.volume, mute_original: prefs.muteOriginal, updated_at: new Date().toISOString()
      }).catch(function () {});
    }, 1200);
  }
  // Accessible confirmation (native dialog: focus moves in, Escape cancels, focus returns to the button).
  function ask(message, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      const opener = document.activeElement;
      const d = document.createElement("dialog");
      d.className = "confirm-dialog"; d.setAttribute("role", "alertdialog");
      d.setAttribute("aria-labelledby", "xl-cf-t"); d.setAttribute("aria-describedby", "xl-cf-m");
      const h = document.createElement("h2"); h.id = "xl-cf-t"; h.className = "h-panel"; h.textContent = opts.title || "Please confirm";
      const p = document.createElement("p"); p.id = "xl-cf-m"; p.textContent = message;
      const row = document.createElement("div"); row.className = "row";
      const no = document.createElement("button"); no.type = "button"; no.className = "btn btn-outline btn-sm"; no.textContent = "Go back";
      const yes = document.createElement("button"); yes.type = "button"; yes.className = "btn btn-primary btn-sm"; yes.textContent = opts.confirmLabel || "Continue";
      row.appendChild(no); row.appendChild(yes); d.appendChild(h); d.appendChild(p); d.appendChild(row);
      document.body.appendChild(d);
      const done = function (v) { if (d.open) d.close(); d.remove(); if (opener && opener.focus) opener.focus(); resolve(v); };
      no.addEventListener("click", function () { done(false); });
      yes.addEventListener("click", function () { done(true); });
      d.addEventListener("cancel", function (e) { e.preventDefault(); done(false); });
      d.addEventListener("keydown", function (e) {
        if (e.key !== "Tab") return;
        if (e.shiftKey && document.activeElement === no) { e.preventDefault(); yes.focus(); }
        else if (!e.shiftKey && document.activeElement === yes) { e.preventDefault(); no.focus(); }
      });
      d.showModal();
      (opts.danger ? no : yes).focus();
    });
  }
  function signedIn() { return !!(window.SSCAuth && SSCAuth.session); }
  function authHeaders() {
    const h = { "Content-Type": "application/json" };
    if (signedIn()) h.Authorization = "Bearer " + SSCAuth.session.access_token;
    return h;
  }

  // ---------------------------------------------------------------- context from the server and database
  let ctx = { enabled: true, languages: Object.keys(LANGS), minor: false, speech: "on", transcripts: "unavailable", retention_days: 0, host: false, consented: false };
  let server = { configured: null, ai: "unknown" };
  async function loadContext() {
    try {
      const r = await fetch("api/translate/status", { credentials: "same-origin" });
      if (r.ok) server = await r.json();
    } catch (e) {}
    if (signedIn() && window.SSCDB) {
      try { ctx = Object.assign(ctx, await window.SSCDB.rpc("translation_context", { p_code: M.room() })); } catch (e) {}
      try {
        const rows = await window.SSCDB.select("translation_prefs", "select=*&limit=1");
        const p = rows && rows[0];
        if (p && !localStorage.getItem(STORE)) {
          Object.assign(prefs, { listen: p.listen_lang, speak: p.speak_lang, mode: p.mode, showOriginal: p.show_original, size: p.subtitle_size, volume: p.voice_volume, muteOriginal: p.mute_original });
        }
      } catch (e) {}
    }
    if (ctx.languages && ctx.languages.indexOf(prefs.listen) < 0) prefs.listen = ctx.languages[0] || "en";
  }

  // ---------------------------------------------------------------- availability, checked separately
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  const avail = {}; // code -> { speech: "device"|"online"|"download"|"none"|"unknown", translate: bool, voice: bool }
  // Speech-engine checks run only when someone opens the table (or starts speech), never on page load:
  // most people never use translation, and some browsers handle these checks poorly.
  let speechChecked = false;
  async function checkAvailability(withSpeech) {
    if (withSpeech) speechChecked = true;
    const voices = ("speechSynthesis" in window) ? speechSynthesis.getVoices() : [];
    for (const code of Object.keys(LANGS)) {
      const tag = LANGS[code][2];
      const a = { speech: SR ? "unknown" : "none", translate: !!server.configured && server.ai !== "key_rejected" && (ctx.languages || []).indexOf(code) >= 0,
        voice: voices.some(function (v) { return (v.lang || "").toLowerCase().replace("_", "-").indexOf(code) === 0; }) };
      if (!speechChecked) a.speech = SR ? "unchecked" : "none";
      else if (SR && typeof SR.available === "function") {
        try {
          const local = await SR.available({ langs: [tag], processLocally: true });
          if (local === "available") a.speech = "device";
          else {
            const online = await SR.available({ langs: [tag], processLocally: false });
            a.speech = local === "downloadable" || local === "downloading" ? (online === "available" ? "online+download" : "download") : (online === "available" ? "online" : "none");
          }
        } catch (e) { a.speech = "online"; }
      } else if (SR) a.speech = "online"; // older browsers: only the online service, availability per language can't be checked
      avail[code] = a;
    }
  }
  if ("speechSynthesis" in window) speechSynthesis.onvoiceschanged = function () { checkAvailability(speechChecked).then(renderAvailability); };

  // ---------------------------------------------------------------- who needs which language
  const listeners = new Map(); // peer id -> { listen, mode }
  const speakers = new Map();  // peer id -> { local: bool } for people whose speech is being processed
  function myXlang() {
    return { type: "xlang", listen: prefs.mode === "off" ? null : prefs.listen, speaking: rec.on, local: rec.local };
  }
  function shareMine(id) { if (!M.joined()) return; const m = myXlang(); if (id) M.sendTo(id, m); else M.sendAll(m); }
  function targets() {
    const s = new Set();
    listeners.forEach(function (v) { if (v.listen && v.listen !== prefs.speak) s.add(v.listen); });
    return Array.from(s).filter(function (c) { return LANGS[c]; }).slice(0, 10);
  }

  // ---------------------------------------------------------------- speech recognition (my own speech)
  const rec = { on: false, local: false, engine: null, restarts: 0, interimAt: 0, seg: 0, lastDetectHint: 0 };
  function speechAllowed() {
    if (!signedIn()) return { ok: false, why: "Sign in to translate your speech." };
    if (!SR) return { ok: false, why: "This browser can't turn speech into text. Use Chrome, Edge or Safari." };
    if (ctx.enabled === false) return { ok: false, why: "Live translation is turned off on this platform." };
    const me = M.me();
    if (me.observer && !me.canSpeak) return { ok: false, why: "Observers can't speak unless the host allows it." };
    if (ctx.minor && ctx.speech === "off") return { ok: false, why: "Your parent has turned off translation of your speech." };
    return { ok: true };
  }
  async function startSpeech() {
    const ok = speechAllowed();
    if (!ok.ok) { SSC.toast(ok.why); return false; }
    const tag = LANGS[prefs.speak][2];
    let local = false;
    if (typeof SR.available === "function") {
      try { local = (await SR.available({ langs: [tag], processLocally: true })) === "available"; } catch (e) {}
    }
    if (ctx.minor && ctx.speech === "on_device" && !local) {
      SSC.toast("Your parent allows speech translation only when it can run on this computer, and this browser can't do that for " + LANGS[prefs.speak][1] + " yet.", 8000);
      return false;
    }
    if (!local) {
      // Before the first use of the browser's online service, say plainly who hears the audio.
      const KEY = "ssc.translate.onlineOk";
      if (!localStorage.getItem(KEY)) {
        const yes = await ask("To turn your speech into text, your browser sends your voice to its maker's speech service (Google for Chrome, Microsoft for Edge, Apple for Safari). SmartShare doesn't save it. Continue?", { title: "Use your browser's speech service?", confirmLabel: "Continue" });
        if (!yes) return false;
        try { localStorage.setItem(KEY, "1"); } catch (e) {}
      }
    }
    const r = new SR();
    r.lang = tag; r.continuous = true; r.interimResults = true; r.maxAlternatives = 1;
    if (local && "processLocally" in r) r.processLocally = true;
    r.onresult = onResult;
    r.onerror = function (e) {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") { stopSpeech(); SSC.toast("Microphone access for speech translation was blocked."); }
      else if (e.error === "network") { setStatus("Speech service unreachable. Retrying…"); }
      else if (e.error === "language-not-supported") { stopSpeech(); SSC.toast(langName(prefs.speak) + " speech isn't supported in this browser."); }
    };
    r.onend = function () { // the browser stops after silence or errors: start again while still on, with a growing pause
      rec.running = false;
      if (!rec.on || rec.engine !== r) return;
      const wait = Math.min(8000, 300 * Math.pow(2, Math.min(rec.restarts++, 5)));
      setTimeout(function () { if (rec.on && rec.engine === r && micOn()) { try { r.start(); } catch (e) {} } }, wait);
    };
    r.onstart = function () { rec.running = true; setStatus(""); };
    r.onspeechstart = function () { rec.restarts = 0; };
    rec.engine = r; rec.on = true; rec.local = local;
    if (micOn()) { try { r.start(); } catch (e) {} }
    shareMine();
    M.systemChat("You turned on translation of your speech" + (local ? " (processed on this computer)." : " (your browser's speech service)."));
    renderPanel();
    return true;
  }
  function stopSpeech() {
    rec.on = false;
    if (rec.engine) { const r = rec.engine; rec.engine = null; try { r.abort(); } catch (e) {} }
    shareMine();
    renderPanel();
  }
  function micOn() { return !!M.me().mic; }
  // Speech is only turned into text while the person's microphone is on in the meeting.
  setInterval(function () {
    if (!rec.on || !rec.engine) return;
    if (!micOn()) { try { rec.engine.abort(); } catch (e) {} }
    else if (!rec.running) { try { rec.engine.start(); } catch (e) {} }
  }, 1500);
  document.addEventListener("click", function (e) { if (e.target.closest && e.target.closest("#ctl-mic")) setTimeout(function () { if (rec.on && !micOn() && rec.engine) try { rec.engine.abort(); } catch (x) {} }, 200); }, true);

  function onResult(e) {
    rec.running = true;
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i], text = (res[0] && res[0].transcript || "").trim();
      if (!text) continue;
      if (res.isFinal) finalLine(text); else interim += (interim ? " " : "") + text;
    }
    const now = Date.now();
    if (interim && now - rec.interimAt > 700) { // live preview of the original words, throttled
      rec.interimAt = now;
      const m = { type: "caption", seg: "s" + rec.seg, lang: prefs.speak, orig: interim.slice(0, 600), final: false };
      M.sendAll(m); showCaption(M.me().id, m, true);
    }
  }

  // Finished sentences are translated in order; each one is retried once if the service hiccups.
  let chain = Promise.resolve();
  function finalLine(text) {
    const parts = text.match(/[\s\S]{1,580}(\s|$)/g) || [text];
    parts.forEach(function (part) {
      const seg = "s" + (rec.seg++);
      const orig = part.trim();
      if (!orig) return;
      chain = chain.then(function () { return translateAndSend(seg, orig); }).catch(function () {});
      saveTranscript(orig);
    });
  }
  async function translateAndSend(seg, orig) {
    const from = prefs.speak, to = targets();
    let msg = { type: "caption", seg, lang: from, orig, final: true, t: {} };
    if (to.length) {
      const res = await callTranslate(from, to, orig);
      if (res.ok) {
        msg.t = res.t || {};
        if (res.detected && res.detected !== from && LANGS[res.detected] && Date.now() - rec.lastDetectHint > 60000) {
          rec.lastDetectHint = Date.now();
          SSC.toast("It sounds like you're speaking " + LANGS[res.detected][1] + ". If so, change \"I speak\" in Translate.", 7000);
        }
        if (Object.keys(msg.t).length < to.length) msg.partial = true;
      } else { msg.failed = res.reason || "unavailable"; setStatus(res.error || "Translation unavailable. Others see your original words."); }
    }
    M.sendAll(msg);
    showCaption(M.me().id, msg, true);
  }
  async function callTranslate(from, to, text, attempt) {
    try {
      const r = await fetch("api/translate/caption", { method: "POST", credentials: "same-origin", headers: authHeaders(),
        body: JSON.stringify({ room: M.room(), from, to, text }), signal: AbortSignal.timeout(16000) });
      const d = await r.json().catch(function () { return {}; });
      if (r.ok) { setStatus(""); return { ok: true, t: d.t, detected: d.detected }; }
      if ((r.status === 502 || r.status === 503 && d.reason !== "not_configured") && !attempt) { await new Promise(function (res) { setTimeout(res, 1000); }); return callTranslate(from, to, text, 1); }
      if (r.status === 429 && !attempt) { await new Promise(function (res) { setTimeout(res, 1000 * Math.min(10, d.retryAfter || 2)); }); return callTranslate(from, to, text, 1); }
      return { ok: false, reason: d.reason, error: d.error };
    } catch (e) {
      if (!attempt) { await new Promise(function (res) { setTimeout(res, 1200); }); return callTranslate(from, to, text, 1); }
      return { ok: false, reason: "offline", error: "Can't reach the translation service. Others see your original words." };
    }
  }

  // ---------------------------------------------------------------- incoming messages
  M.on("message", function (m, p) {
    if (m.type === "xlang") {
      const listen = LANG_RE.test(m.listen || "") && LANGS[m.listen] ? m.listen : null;
      listeners.set(p.id, { listen });
      const was = speakers.has(p.id);
      if (m.speaking === true) speakers.set(p.id, { local: m.local === true }); else speakers.delete(p.id);
      if (m.speaking === true && !was) { M.systemChat(p.name + " turned on translation of their speech."); M.announce(p.name + "'s speech is now being converted to text for translation."); }
      paintNotice();
      return;
    }
    if (m.type === "caption") {
      if (typeof m.seg !== "string" || m.seg.length > 24 || !LANG_RE.test(m.lang || "") || typeof m.orig !== "string") return;
      const clean = { seg: m.seg, lang: m.lang, orig: m.orig.slice(0, 700), final: m.final === true, t: {}, failed: typeof m.failed === "string" ? m.failed.slice(0, 20) : null, partial: !!m.partial, demo: false };
      if (m.t && typeof m.t === "object") Object.keys(m.t).slice(0, 12).forEach(function (k) { if (LANGS[k] && typeof m.t[k] === "string") clean.t[k] = m.t[k].slice(0, 3000); });
      if (!speakers.has(p.id) && clean.final) { speakers.set(p.id, { local: false }); paintNotice(); }
      showCaption(p.id, clean, false);
    }
  });
  M.on("peer", function (p) { shareMine(p.id); });
  M.on("left", function (p) { listeners.delete(p.id); speakers.delete(p.id); dropSpeaker(p.id); paintNotice(); });
  M.on("joined", function () { $("xl-captions").hidden = prefs.mode === "off" || prefs.mode === "audio"; applySize(); shareMine(); paintNotice(); });

  // ---------------------------------------------------------------- subtitles
  const rows = new Map(); // speaker id -> { el, lines: [], interim, timer }
  const history = []; // finished lines for the panel (in my language), newest last
  function applySize() { $("xl-captions").dataset.size = prefs.size; }
  function rowFor(id) {
    let r = rows.get(id);
    if (!r) {
      const el = document.createElement("div");
      el.className = "xl-row";
      const who = document.createElement("div"); who.className = "xl-who";
      const body = document.createElement("div"); body.className = "xl-body";
      el.appendChild(who); el.appendChild(body);
      $("xl-lines").appendChild(el);
      r = { el, who, body, lines: [], interim: null, timer: null };
      rows.set(id, r);
      // Overlapping speech: one row per speaker, at most 4 on screen (oldest goes first).
      if (rows.size > 4) { const first = rows.keys().next().value; dropSpeaker(first); }
    }
    return r;
  }
  function dropSpeaker(id) { const r = rows.get(id); if (r) { r.el.remove(); rows.delete(id); } }
  function displayFor(c) {
    // What this listener reads: their language if possible, otherwise the original with a clear note.
    if (c.demo && c.t[prefs.listen]) return { text: c.t[prefs.listen], note: "Simulated demo" };
    if (c.lang === prefs.listen) return { text: c.orig, note: "" };
    if (c.t[prefs.listen]) return { text: c.t[prefs.listen], note: "", translated: true };
    if (!c.final) return { text: c.orig, note: "Original (" + (LANGS[c.lang] ? LANGS[c.lang][1] : c.lang) + "), translating…", interim: true };
    return { text: c.orig, note: "Translation unavailable — original " + (LANGS[c.lang] ? LANGS[c.lang][1] : c.lang), unavailable: true };
  }
  function showCaption(id, c, mine) {
    if (prefs.mode === "off") return;
    const d = displayFor(c);
    const name = mine ? "You" : M.peerName(id);
    const role = mine ? "" : (M.peers().find(function (x) { return x.id === id; }) || {}).role || "";
    if (c.final) {
      history.push({ id, name, role, lang: c.lang, orig: c.orig, text: d.text, translated: !!d.translated, demo: !!c.demo, at: Date.now() });
      if (history.length > 60) history.shift();
      renderHistory();
      if (!mine && (prefs.mode === "audio" || prefs.mode === "both") && (d.translated || c.demo) && c.lang !== prefs.listen) speak(d.text, prefs.listen);
      if (prefs.announce && !mine) M.announce(name + ": " + d.text);
    }
    if (prefs.mode === "audio") return;
    $("xl-captions").hidden = false;
    const r = rowFor(id);
    r.who.textContent = name + (role && role !== "Guest" ? " · " + role : "");
    if (c.final) {
      r.lines.push({ d, c });
      if (r.lines.length > 2) r.lines.shift();
      r.interim = null;
    } else r.interim = { d, c };
    r.body.textContent = "";
    r.lines.concat(r.interim ? [r.interim] : []).forEach(function (x) {
      const line = document.createElement("p");
      line.className = "xl-line" + (x.d.interim ? " xl-interim" : "") + (x.d.unavailable ? " xl-unavailable" : "");
      const t = document.createElement("span");
      t.className = "xl-text"; t.dir = "auto"; t.lang = x.d.translated || x.c.demo ? prefs.listen : x.c.lang;
      t.textContent = x.d.text;
      line.appendChild(t);
      if (x.d.note) { const n = document.createElement("span"); n.className = "xl-note"; n.textContent = x.d.note; line.appendChild(n); }
      if (prefs.showOriginal && (x.d.translated || x.c.demo) && x.c.orig) {
        const o = document.createElement("span"); o.className = "xl-orig"; o.dir = "auto"; o.lang = x.c.lang;
        o.textContent = (LANGS[x.c.lang] ? LANGS[x.c.lang][1] : x.c.lang) + ": " + x.c.orig;
        line.appendChild(o);
      }
      r.body.appendChild(line);
    });
    clearTimeout(r.timer);
    r.timer = setTimeout(function () { dropSpeaker(id); if (!rows.size) $("xl-captions").hidden = true; }, 12000);
  }

  // ---------------------------------------------------------------- translated audio (synthetic voices)
  const voiceQ = [];
  let dropped = 0;
  function voiceFor(code) {
    const vs = ("speechSynthesis" in window) ? speechSynthesis.getVoices() : [];
    const tag = LANGS[code][2].toLowerCase();
    return vs.find(function (v) { return (v.lang || "").toLowerCase() === tag; }) || vs.find(function (v) { return (v.lang || "").toLowerCase().indexOf(code) === 0; }) || null;
  }
  function speak(text, code) {
    if (!("speechSynthesis" in window) || !text) return;
    const v = voiceFor(code);
    if (!v) { setStatus("No " + LANGS[code][1] + " voice on this device; showing subtitles instead."); return; }
    // Keep up with the meeting: if more than 2 lines are waiting, skip the oldest ones.
    if (speechSynthesis.speaking || speechSynthesis.pending) {
      voiceQ.push({ text, code });
      while (voiceQ.length > 2) { voiceQ.shift(); dropped++; }
      if (dropped) setStatus("Skipped " + dropped + " older line" + (dropped > 1 ? "s" : "") + " to keep up. They're in the subtitles and Recent lines.");
      return;
    }
    const u = new SpeechSynthesisUtterance(text.slice(0, 1200));
    u.voice = v; u.lang = v.lang; u.volume = Math.max(0, Math.min(1, prefs.volume / 100)); u.rate = 1.05;
    u.onend = u.onerror = function () { const n = voiceQ.shift(); if (n) speak(n.text, n.code); else dropped = 0; };
    speechSynthesis.speak(u);
  }
  function applyOriginalVolume() {
    const listening = prefs.mode === "audio" || prefs.mode === "both";
    M.setOriginalVolume(listening && prefs.muteOriginal ? 0 : 1);
  }
  setInterval(function () { if (prefs.muteOriginal) applyOriginalVolume(); }, 2000); // new people's video tiles too

  // ---------------------------------------------------------------- notice: who is being processed
  function paintNotice() {
    const n = $("xl-notice");
    const names = Array.from(speakers.keys()).map(M.peerName);
    if (rec.on) names.unshift("you");
    if (!names.length) { n.hidden = true; return; }
    n.hidden = false;
    n.textContent = "🌐 Live translation: speech from " + names.slice(0, 4).join(", ") + (names.length > 4 ? " and others" : "") +
      " is turned into text and translated. Nothing is saved" + (ctx.transcripts === "consent" ? " unless the speaker agreed to a saved transcript" : "") + ".";
  }

  // ---------------------------------------------------------------- panel
  let statusMsg = "";
  function setStatus(t) { statusMsg = t; const s = document.getElementById("xl-status"); if (s) { s.textContent = t; s.hidden = !t; } }
  function el(tag, attrs, text) {
    const e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { if (k === "className") e.className = attrs[k]; else e.setAttribute(k, attrs[k]); });
    if (text != null) e.textContent = text;
    return e;
  }
  function field(label, control, hint) {
    const w = el("div", { className: "xl-field" });
    const id = control.id;
    w.appendChild(el("label", { for: id }, label));
    if (hint) { const h = el("p", { className: "hint", id: id + "-hint" }, hint); control.setAttribute("aria-describedby", h.id); w.appendChild(control); w.appendChild(h); }
    else w.appendChild(control);
    return w;
  }
  function langSelect(id, value) {
    const s = el("select", { className: "input", id });
    (ctx.languages || Object.keys(LANGS)).filter(function (c) { return LANGS[c]; }).forEach(function (c) {
      const o = el("option", { value: c }, langName(c)); if (c === value) o.selected = true; s.appendChild(o);
    });
    return s;
  }
  function renderPanel() {
    const P = $("panel-translate");
    P.textContent = "";
    P.appendChild(el("h2", { className: "h-panel" }, "Live Translation"));
    if (DEMO) P.appendChild(el("p", { className: "notice notice-warn xl-demo-flag" }, "Simulated demo: the sample lesson below uses pre-written translations, not the live service."));
    if (server.configured === false) P.appendChild(el("p", { className: "notice notice-warn" }, "The translation service isn't set up on this server yet. You can still see other people's original words."));
    if (ctx.enabled === false) P.appendChild(el("p", { className: "notice notice-warn" }, "Live translation is turned off on this platform."));
    const st = el("p", { className: "notice notice-info", id: "xl-status", role: "status" }, statusMsg); st.hidden = !statusMsg; P.appendChild(st);

    // My language and mode
    const listen = langSelect("xl-listen", prefs.listen);
    listen.addEventListener("change", function () { prefs.listen = listen.value; savePrefs(); shareMine(); rerenderCaptions(); renderAvailability(); });
    P.appendChild(field("My language", listen, "Subtitles and translated audio come in this language."));

    const fs = el("fieldset", { className: "xl-modes" });
    fs.appendChild(el("legend", {}, "Translation mode"));
    MODES.forEach(function (m) {
      const id = "xl-mode-" + m[0];
      const lab = el("label", { className: "xl-radio", for: id });
      const r = el("input", { type: "radio", name: "xl-mode", id, value: m[0] }); if (prefs.mode === m[0]) r.checked = true;
      r.addEventListener("change", function () {
        prefs.mode = m[0]; savePrefs(); shareMine(); applyOriginalVolume();
        if (m[0] === "off" || m[0] === "audio") { $("xl-captions").hidden = true; } else if (rows.size) $("xl-captions").hidden = false;
        if (m[0] === "off" && "speechSynthesis" in window) speechSynthesis.cancel();
        renderPanel(); $(id).focus();
      });
      lab.appendChild(r); lab.appendChild(document.createTextNode(" " + m[1])); fs.appendChild(lab);
    });
    P.appendChild(fs);

    // Display and audio controls
    const box = function (id, label, key, after) {
      const lab = el("label", { className: "xl-check", for: id });
      const c = el("input", { type: "checkbox", id }); c.checked = !!prefs[key];
      c.addEventListener("change", function () { prefs[key] = c.checked; savePrefs(); if (after) after(); });
      lab.appendChild(c); lab.appendChild(document.createTextNode(" " + label)); return lab;
    };
    P.appendChild(box("xl-orig", "Show the original words under translations", "showOriginal", rerenderCaptions));
    const size = el("select", { className: "input", id: "xl-size" });
    SIZES.forEach(function (s) { const o = el("option", { value: s[0] }, s[1]); if (prefs.size === s[0]) o.selected = true; size.appendChild(o); });
    size.addEventListener("change", function () { prefs.size = size.value; savePrefs(); applySize(); });
    P.appendChild(field("Subtitle size", size));
    if (prefs.mode === "audio" || prefs.mode === "both") {
      const vol = el("input", { type: "range", id: "xl-vol", min: "0", max: "100", step: "5", value: String(prefs.volume), "aria-valuetext": prefs.volume + "%" });
      vol.addEventListener("input", function () { prefs.volume = Number(vol.value); vol.setAttribute("aria-valuetext", prefs.volume + "%"); savePrefs(); });
      P.appendChild(field("Translated audio volume", vol, "Translated audio uses a computer voice, not the speaker's real voice."));
      P.appendChild(box("xl-mute", "Mute other people's original voices while I listen to translations", "muteOriginal", applyOriginalVolume));
    }
    P.appendChild(box("xl-announce", "Read new subtitles to my screen reader", "announce"));

    // My speech
    const sp = el("section", { className: "xl-section", "aria-labelledby": "xl-sp-h" });
    sp.appendChild(el("h3", { className: "h-sub", id: "xl-sp-h" }, "My speech"));
    const speakSel = langSelect("xl-speak", prefs.speak);
    speakSel.addEventListener("change", function () { prefs.speak = speakSel.value; savePrefs(); if (rec.on) { stopSpeech(); startSpeech(); } });
    sp.appendChild(field("I speak", speakSel));
    const allowed = speechAllowed();
    const tbtn = el("button", { type: "button", className: "btn " + (rec.on ? "btn-outline" : "btn-primary") + " btn-sm", id: "xl-speech-btn", "aria-pressed": String(rec.on) },
      rec.on ? "Stop translating my speech" : "Translate my speech");
    if (!allowed.ok && !rec.on) { tbtn.disabled = true; tbtn.setAttribute("aria-describedby", "xl-speech-why"); }
    tbtn.addEventListener("click", function () { if (rec.on) stopSpeech(); else startSpeech(); });
    sp.appendChild(tbtn);
    if (!allowed.ok && !rec.on) sp.appendChild(el("p", { className: "hint", id: "xl-speech-why" }, allowed.why));
    else sp.appendChild(el("p", { className: "hint" }, rec.on ? (rec.local ? "Your speech is turned into text on this computer." : "Your browser's speech service turns your speech into text.") + " Only while your microphone is on." :
      "Others see your words in their language. Your microphone must be on."));
    if (ctx.minor) sp.appendChild(el("p", { className: "hint" }, ctx.speech === "on_device" ? "Your parent allows this only when your speech can be processed on this computer." : ctx.speech === "on" ? "Your parent allows speech translation." : "Your parent has turned this off."));
    P.appendChild(sp);

    renderTranscriptControls(P);
    P.appendChild(el("div", { id: "xl-avail" }));
    renderAvailability();
    P.appendChild(el("div", { id: "xl-learn" }));
    renderLearning();
    if (DEMO) {
      const d = el("button", { type: "button", className: "btn btn-outline btn-sm", id: "xl-demo" }, "Play sample lesson (simulated)");
      d.addEventListener("click", playDemo);
      P.appendChild(d);
    }
  }
  function rerenderCaptions() {
    rows.forEach(function (r, id) { const last = r.lines.concat(r.interim ? [r.interim] : []); r.lines = []; r.interim = null; last.forEach(function (x) { showCaption(id, x.c, id === M.me().id); }); });
  }
  function renderAvailability() {
    const box = $("xl-avail"); if (!box) return;
    const hadFocus = box.contains(document.activeElement);
    box.textContent = "";
    const det = el("details", { className: "xl-avail" });
    if (speechChecked) det.open = true;
    det.addEventListener("toggle", function () { if (det.open && !speechChecked) checkAvailability(true).then(renderAvailability); });
    det.appendChild(el("summary", {}, "What works for each language on this device"));
    const tbl = el("table", { className: "xl-table" });
    tbl.appendChild(el("caption", { className: "sr-only" }, "Speech, translation and voice availability by language"));
    const head = el("tr"); ["Language", "Speech to text", "Translation", "Voice"].forEach(function (h) { head.appendChild(el("th", { scope: "col" }, h)); });
    const thead = el("thead"); thead.appendChild(head); tbl.appendChild(thead);
    const tb = el("tbody");
    Object.keys(LANGS).forEach(function (c) {
      const a = avail[c] || {};
      const tr = el("tr");
      tr.appendChild(el("th", { scope: "row" }, LANGS[c][1]));
      tr.appendChild(el("td", {}, { device: "Yes, on this device", online: "Yes, online", "online+download": "Yes, online (on-device pack can be downloaded)", download: "Pack can be downloaded", none: "No", unknown: "Checking…", unchecked: "Open this list to check" }[a.speech] || "Checking…"));
      tr.appendChild(el("td", {}, a.translate ? "Yes" : server.configured === false ? "Not set up" : "No"));
      tr.appendChild(el("td", {}, a.voice ? "Yes" : "No voice installed"));
      tb.appendChild(tr);
    });
    tbl.appendChild(tb);
    const wrap = el("div", { className: "table-wrap", tabindex: "0", role: "region", "aria-label": "Language availability" }); wrap.appendChild(tbl);
    det.appendChild(wrap);
    const mine = avail[prefs.speak];
    if (SR && typeof SR.install === "function" && mine && /download/.test(mine.speech)) {
      const b = el("button", { type: "button", className: "btn btn-outline btn-sm" }, "Download " + LANGS[prefs.speak][1] + " speech pack for this device");
      b.addEventListener("click", async function () {
        b.disabled = true; b.textContent = "Downloading…";
        try { await SR.install({ langs: [LANGS[prefs.speak][2]], processLocally: true }); } catch (e) {}
        await checkAvailability(true); renderAvailability();
      });
      det.appendChild(b);
    }
    box.appendChild(det);
    if (hadFocus) det.querySelector("summary").focus(); // the list was rebuilt; keep the keyboard user's place
  }

  // ---------------------------------------------------------------- learning: recent lines, AI Tutor, documents, practice, words
  function renderHistory() { const h = document.getElementById("xl-history"); if (h) fillHistory(h); }
  function fillHistory(list) {
    list.textContent = "";
    const items = history.slice(-12).reverse();
    if (!items.length) { list.appendChild(el("li", { className: "hint" }, "Translated lines appear here.")); return; }
    items.forEach(function (h, i) {
      const li = el("li", { className: "xl-hist" });
      const who = el("span", { className: "xl-hist-who" }, h.name + (h.demo ? " (simulated)" : ""));
      const tx = el("span", { className: "xl-hist-text", dir: "auto" }, h.text);
      li.appendChild(who); li.appendChild(tx);
      const acts = el("div", { className: "xl-hist-acts" });
      const ask = el("button", { type: "button", className: "btn btn-ghost btn-sm", "data-xl-ask": String(history.indexOf(h)) }, "Ask AI");
      ask.setAttribute("aria-label", "Ask AI about: " + h.text.slice(0, 60));
      const save = el("button", { type: "button", className: "btn btn-ghost btn-sm", "data-xl-save": String(history.indexOf(h)) }, "Save");
      save.setAttribute("aria-label", "Save to my words: " + h.text.slice(0, 60));
      const say = el("button", { type: "button", className: "btn btn-ghost btn-sm", "data-xl-practice": String(history.indexOf(h)) }, "Practise");
      say.setAttribute("aria-label", "Practise saying: " + h.orig.slice(0, 60));
      acts.appendChild(ask); acts.appendChild(save); acts.appendChild(say);
      li.appendChild(acts);
      list.appendChild(li);
    });
  }
  function renderLearning() {
    const box = $("xl-learn"); if (!box) return;
    box.textContent = "";
    const sec = el("section", { className: "xl-section", "aria-labelledby": "xl-recent-h" });
    sec.appendChild(el("h3", { className: "h-sub", id: "xl-recent-h" }, "Recent lines"));
    const list = el("ul", { className: "xl-history", id: "xl-history" });
    fillHistory(list); sec.appendChild(list);
    sec.appendChild(el("div", { id: "xl-tutor", "aria-live": "polite" }));
    box.appendChild(sec);

    const doc = el("section", { className: "xl-section", "aria-labelledby": "xl-doc-h" });
    doc.appendChild(el("h3", { className: "h-sub", id: "xl-doc-h" }, "Translate material"));
    const src = el("select", { className: "input", id: "xl-doc-src" });
    src.appendChild(el("option", { value: "" }, "Text I paste or select"));
    M.docs().forEach(function (d) { if (/pdf|text/.test(d.mime)) src.appendChild(el("option", { value: d.id }, d.name)); });
    doc.appendChild(field("Source", src, "Shared PDF and text files, or text you paste. Text inside a shared screen or a picture can't be read yet: ask the tutor to share the file in Files."));
    const ta = el("textarea", { className: "input", id: "xl-doc-text", rows: "4", maxlength: "12000" });
    doc.appendChild(field("Text to translate", ta));
    const go = el("button", { type: "button", className: "btn btn-primary btn-sm", id: "xl-doc-go" }, "Translate into " + LANGS[prefs.listen][1]);
    doc.appendChild(go);
    const out = el("div", { id: "xl-doc-out", "aria-live": "polite" });
    doc.appendChild(out);
    const sel = String(window.getSelection ? window.getSelection() : "").trim();
    if (sel) ta.value = sel.slice(0, 12000);
    go.addEventListener("click", function () { translateMaterial(src.value, ta, out, go); });
    box.appendChild(doc);

    const words = el("section", { className: "xl-section", "aria-labelledby": "xl-words-h" });
    words.appendChild(el("h3", { className: "h-sub", id: "xl-words-h" }, "My words"));
    const wl = el("ul", { className: "xl-words", id: "xl-words" });
    loadWords().slice(-20).reverse().forEach(function (w) { const li = el("li", { dir: "auto" }, w.a + (w.b ? " — " + w.b : "")); wl.appendChild(li); });
    if (!wl.childNodes.length) wl.appendChild(el("li", { className: "hint" }, "Save lines and words to review after the lesson. They stay on this device."));
    words.appendChild(wl);
    const dl = el("button", { type: "button", className: "btn btn-outline btn-sm" }, "Download my words");
    dl.addEventListener("click", function () {
      const blob = new Blob([loadWords().map(function (w) { return w.a + (w.b ? "\t" + w.b : ""); }).join("\n")], { type: "text/plain;charset=utf-8" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "my-words.txt"; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    });
    words.appendChild(dl);
    box.appendChild(words);
  }
  const WORDS = "ssc.translate.words";
  function loadWords() { try { return JSON.parse(localStorage.getItem(WORDS) || "[]"); } catch (e) { return []; } }
  function addWord(a, b) { const w = loadWords(); w.push({ a: String(a).slice(0, 300), b: String(b || "").slice(0, 300) }); try { localStorage.setItem(WORDS, JSON.stringify(w.slice(-300))); } catch (e) {} }

  $("panel-translate").addEventListener("click", function (e) {
    const t = e.target.closest("button"); if (!t) return;
    if (t.dataset.xlSave) { const h = history[Number(t.dataset.xlSave)]; if (h) { addWord(h.text, h.translated ? h.orig : ""); SSC.toast("Saved to My words"); renderLearning(); } }
    if (t.dataset.xlAsk) { const h = history[Number(t.dataset.xlAsk)]; if (h) askTutorForm(h); }
    if (t.dataset.xlPractice) { const h = history[Number(t.dataset.xlPractice)]; if (h) practice(h.orig, h.lang, t); }
    if (t.dataset.xlWord) { addWord(t.dataset.xlWord, t.dataset.xlMeaning || ""); SSC.toast("Saved to My words"); }
    if (t.dataset.xlSay) practice(t.dataset.xlSay, t.dataset.xlLang, t);
  });

  function askTutorForm(h) {
    const box = $("xl-tutor"); box.textContent = "";
    const f = el("form", { className: "xl-tutor-form" });
    f.appendChild(el("p", { className: "hint", dir: "auto" }, "About: " + h.text));
    const mode = el("select", { className: "input", id: "xl-tutor-mode" });
    [["explain", "Explain this"], ["simpler", "Explain more simply"], ["vocab", "Hard words"], ["bilingual", "Examples in both languages"], ["pronounce", "Pronunciation practice"]].forEach(function (m) { mode.appendChild(el("option", { value: m[0] }, m[1])); });
    f.appendChild(field("What would help?", mode));
    const b = el("button", { type: "submit", className: "btn btn-primary btn-sm" }, "Ask the AI Tutor");
    f.appendChild(b);
    const out = el("div", { className: "xl-tutor-out" }); f.appendChild(out);
    f.addEventListener("submit", async function (e) {
      e.preventDefault();
      if (!signedIn()) { out.textContent = "Sign in to use the AI Tutor."; return; }
      b.disabled = true; out.textContent = "Thinking…";
      try {
        const r = await fetch("api/translate/tutor", { method: "POST", credentials: "same-origin", headers: authHeaders(),
          body: JSON.stringify({ room: M.room(), mode: mode.value, lang: prefs.listen, from: h.lang, caption: h.orig }) });
        const d = await r.json().catch(function () { return {}; });
        out.textContent = "";
        if (!r.ok) { out.appendChild(el("p", { className: "notice notice-warn", role: "alert" }, d.error || "The AI Tutor couldn't answer.")); return; }
        out.appendChild(el("p", { dir: "auto" }, d.answer || ""));
        if (d.items && d.items.length) {
          const ul = el("ul", { className: "xl-items" });
          d.items.forEach(function (it) {
            const li = el("li", { dir: "auto" });
            li.appendChild(el("strong", { dir: "auto" }, it.a)); if (it.b) li.appendChild(document.createTextNode(" — " + it.b));
            const s = el("button", { type: "button", className: "btn btn-ghost btn-sm", "data-xl-word": it.a, "data-xl-meaning": it.b }, "Save");
            s.setAttribute("aria-label", "Save " + it.a);
            li.appendChild(s);
            if (mode.value === "pronounce") { const p = el("button", { type: "button", className: "btn btn-ghost btn-sm", "data-xl-say": it.a, "data-xl-lang": h.lang }, "Practise"); p.setAttribute("aria-label", "Practise saying " + it.a); li.appendChild(p); }
            ul.appendChild(li);
          });
          out.appendChild(ul);
        }
        out.appendChild(el("p", { className: "hint" }, "AI answers can be wrong. Check with your tutor." + (typeof d.remaining === "number" ? " AI questions left today: " + d.remaining + "." : "")));
      } catch (err) { out.textContent = "The AI Tutor couldn't answer right now."; }
      finally { b.disabled = false; }
    });
    box.appendChild(f);
    mode.focus();
  }

  async function translateMaterial(docId, ta, out, btn) {
    out.textContent = "";
    let text = ta.value.trim();
    if (docId) {
      const d = M.docs().find(function (x) { return x.id === docId; });
      try {
        if (d && d.buffer && /pdf/.test(d.mime) && window.SSCImport) text = (await SSCImport.pdfText(d.buffer)).replace(/\u0001|\u0002/g, "");
        else if (d && d.buffer) text = new TextDecoder().decode(d.buffer);
        else if (d && d.url) { const r = await fetch(d.url); const buf = await r.arrayBuffer(); text = /pdf/.test(d.mime) && window.SSCImport ? await SSCImport.pdfText(buf) : new TextDecoder().decode(buf); }
      } catch (e) { text = ""; }
      if (!text || text.replace(/\s/g, "").length < 3) { out.appendChild(el("p", { className: "notice notice-warn", role: "alert" }, "No text found in this file. It may be a scanned page or a picture; reading text from images isn't supported yet.")); return; }
    }
    if (!text) { out.appendChild(el("p", { className: "notice notice-warn", role: "alert" }, "Paste or select some text first.")); ta.focus(); return; }
    if (!signedIn()) { out.appendChild(el("p", { className: "notice notice-warn", role: "alert" }, "Sign in to translate material.")); return; }
    btn.disabled = true; out.appendChild(el("p", { className: "hint" }, "Translating…"));
    try {
      const r = await fetch("api/translate/document", { method: "POST", credentials: "same-origin", headers: authHeaders(),
        body: JSON.stringify({ room: M.room(), to: prefs.listen, text: text.slice(0, 12000) }) });
      const d = await r.json().catch(function () { return {}; });
      out.textContent = "";
      if (!r.ok) { out.appendChild(el("p", { className: "notice notice-warn", role: "alert" }, d.error || "Couldn't translate this.")); return; }
      const pre = el("div", { className: "xl-doc-result", dir: "auto", lang: prefs.listen, tabindex: "0", role: "region", "aria-label": "Translation" }, d.text);
      out.appendChild(pre);
      if (text.length >= 12000) out.appendChild(el("p", { className: "hint" }, "Only the first 12,000 characters were translated."));
      const cp = el("button", { type: "button", className: "btn btn-outline btn-sm" }, "Copy translation");
      cp.addEventListener("click", function () { navigator.clipboard && navigator.clipboard.writeText(d.text).then(function () { SSC.toast("Copied"); }); });
      out.appendChild(cp);
    } catch (e) { out.textContent = "Couldn't reach the translation service."; }
    finally { btn.disabled = false; }
  }

  // Pronunciation practice: hear the phrase in a computer voice, say it, see which words matched.
  async function practice(phrase, lang, btn) {
    if (!LANGS[lang]) return;
    const box = $("xl-tutor"); box.textContent = "";
    const wrap = el("div", { className: "xl-practice" });
    wrap.appendChild(el("p", { dir: "auto", lang }, phrase));
    const hear = el("button", { type: "button", className: "btn btn-outline btn-sm" }, "Hear it");
    hear.addEventListener("click", function () { speakNow(phrase, lang); });
    const say = el("button", { type: "button", className: "btn btn-primary btn-sm" }, "Say it");
    const res = el("p", { role: "status" });
    say.addEventListener("click", async function () {
      if (!SR) { res.textContent = "This browser can't listen to speech."; return; }
      if (ctx.minor && ctx.speech === "off") { res.textContent = "Your parent has turned off speech processing."; return; }
      const r = new SR(); r.lang = LANGS[lang][2]; r.interimResults = false; r.continuous = false;
      let local = false;
      if (typeof SR.available === "function") { try { local = (await SR.available({ langs: [r.lang], processLocally: true })) === "available"; } catch (e) {} }
      if (ctx.minor && ctx.speech === "on_device" && !local) { res.textContent = "Practice needs on-device speech for " + LANGS[lang][1] + ", which this browser doesn't have."; return; }
      if (local && "processLocally" in r) r.processLocally = true;
      res.textContent = "Listening…"; say.disabled = true;
      r.onresult = function (e) { res.textContent = score(phrase, (e.results[0][0] || {}).transcript || ""); };
      r.onerror = function () { res.textContent = "Didn't catch that. Try again."; };
      r.onend = function () { say.disabled = false; if (res.textContent === "Listening…") res.textContent = "Didn't catch that. Try again."; };
      try { r.start(); } catch (e) { say.disabled = false; }
    });
    wrap.appendChild(hear); wrap.appendChild(say); wrap.appendChild(res);
    box.appendChild(wrap);
    hear.focus();
  }
  function norm(s) { return String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean); }
  function score(target, said) {
    const t = norm(target), s = norm(said);
    if (!t.length) return "";
    const seen = s.slice();
    const hit = t.filter(function (w) { const i = seen.indexOf(w); if (i >= 0) { seen.splice(i, 1); return true; } return false; });
    const missed = t.filter(function (w) { return hit.indexOf(w) < 0; });
    const pct = Math.round(100 * hit.length / t.length);
    return "You said: \"" + said + "\". " + pct + "% of the words matched." + (missed.length ? " Practise: " + missed.slice(0, 6).join(", ") + "." : " Great!");
  }
  function speakNow(text, code) { if ("speechSynthesis" in window) { speechSynthesis.cancel(); voiceQ.length = 0; speak(text, code); } }

  // ---------------------------------------------------------------- saved transcripts (off unless everyone involved agrees)
  function renderTranscriptControls(P) {
    if (ctx.transcripts === "unavailable" || !signedIn()) return;
    const s = el("section", { className: "xl-section", "aria-labelledby": "xl-tr-h" });
    s.appendChild(el("h3", { className: "h-sub", id: "xl-tr-h" }, "Saved transcript"));
    const days = ctx.retention_days;
    if (ctx.host) {
      const on = ctx.transcripts === "consent";
      s.appendChild(el("p", { className: "hint" }, on ? "On: lines from people who agree are kept for " + days + " days, then deleted. Only people in this meeting (and parents of children in it) can read them." :
        "Off: nothing is saved. You can ask everyone to agree to save their lines for " + days + " days."));
      const b = el("button", { type: "button", className: "btn btn-outline btn-sm" }, on ? "Stop saving" : "Ask to save the transcript");
      b.addEventListener("click", async function () {
        try {
          await window.SSCDB.rpc("set_meeting_transcripts_by_code", { p_code: M.room(), _mode: on ? "off" : "consent" });
          ctx.transcripts = on ? "off" : "consent"; renderPanel();
        } catch (e) { SSC.toast(e.message || "Couldn't change this."); }
      });
      s.appendChild(b);
      if (on) {
        const del = el("button", { type: "button", className: "btn btn-outline btn-sm" }, "Delete saved transcript");
        del.addEventListener("click", async function () {
          if (!(await ask("Delete every saved line of this meeting's transcript? This can't be undone.", { confirmLabel: "Delete", danger: true }))) return;
          try { await window.SSCDB.rpc("delete_transcript_by_code", { p_code: M.room() }); SSC.toast("Transcript deleted"); } catch (e) { SSC.toast(e.message || "Couldn't delete it."); }
        });
        s.appendChild(del);
      }
    } else if (ctx.transcripts === "consent") {
      s.appendChild(el("p", { className: "hint" }, ctx.consented ? "You agreed: your translated lines are kept for " + days + " days. Withdrawing deletes them." :
        "The host asks to save the text of what people say for " + days + " days. Only your own lines are saved, and only if you agree."));
      const b = el("button", { type: "button", className: "btn btn-outline btn-sm" }, ctx.consented ? "Withdraw and delete my lines" : "I agree to save my lines");
      b.addEventListener("click", async function () {
        try { await window.SSCDB.rpc("set_transcript_consent", { p_code: M.room(), p_yes: !ctx.consented }); ctx.consented = !ctx.consented; renderPanel(); }
        catch (e) { SSC.toast(e.message || "Couldn't save your choice."); }
      });
      s.appendChild(b);
    }
    if (ctx.transcripts === "consent" && (ctx.host || ctx.consented)) {
      const dl = el("button", { type: "button", className: "btn btn-ghost btn-sm" }, "Download saved transcript");
      dl.addEventListener("click", async function () {
        try {
          const lines = await window.SSCDB.rpc("meeting_transcript_by_code", { p_code: M.room() });
          const txt = (lines || []).map(function (l) { return new Date(l.created_at).toLocaleTimeString() + "  " + l.speaker + " (" + l.lang + "): " + l.body; }).join("\n");
          const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([txt || "No saved lines."], { type: "text/plain;charset=utf-8" })); a.download = "transcript-" + M.room() + ".txt"; a.click();
          setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
        } catch (e) { SSC.toast(e.message || "Couldn't load the transcript."); }
      });
      s.appendChild(dl);
    }
    P.appendChild(s);
  }
  function saveTranscript(text) {
    if (ctx.transcripts !== "consent" || !ctx.consented || !window.SSCDB) return;
    window.SSCDB.rpc("save_transcript_line", { p_code: M.room(), p_lang: prefs.speak, p_body: text.slice(0, 1000) }).catch(function () {});
  }

  // ---------------------------------------------------------------- simulated demo (clearly labelled)
  const DEMO_LINES = [
    { en: "Today, we are learning how to solve quadratic equations.", fr: "Aujourd'hui, nous allons apprendre à résoudre des équations du second degré.", es: "Hoy aprenderemos a resolver ecuaciones cuadráticas." },
    { en: "Take x squared plus 5x plus 6 equals 0.", fr: "Prenons x au carré plus 5x plus 6 égale 0.", es: "Tomemos x al cuadrado más 5x más 6 igual a 0." },
    { en: "We factor it as (x + 2)(x + 3) = 0, so x is minus 2 or minus 3.", fr: "On le factorise en (x + 2)(x + 3) = 0, donc x vaut moins 2 ou moins 3.", es: "Lo factorizamos como (x + 2)(x + 3) = 0, así que x es menos 2 o menos 3." }
  ];
  function playDemo() {
    $("xl-captions").hidden = prefs.mode === "off" || prefs.mode === "audio";
    DEMO_LINES.forEach(function (l, i) {
      setTimeout(function () {
        const t = {}; Object.keys(l).forEach(function (k) { if (k !== "en") t[k] = l[k]; });
        showCaption("demo-tutor", { seg: "d" + i, lang: "en", orig: l.en, final: true, t, demo: true }, false);
      }, 400 + i * 4500);
    });
  }
  const _peerName = M.peerName;
  M.peerName = function (id) { return id === "demo-tutor" ? "Ms. Rivera (demo tutor)" : _peerName(id); };

  // ---------------------------------------------------------------- start
  $("ctl-translate").addEventListener("click", function () {
    M.togglePanel("translate");
    const open = !$("panel-translate").hidden && !$("side").hidden;
    $("ctl-translate").setAttribute("aria-pressed", String(open));
    if (open) renderPanel();
  });
  $("tab-translate").addEventListener("click", function () { renderPanel(); });
  window.addEventListener("online", function () { setStatus(""); shareMine(); });
  window.addEventListener("offline", function () { setStatus("You're offline. Translation will resume when you reconnect."); });

  loadContext().then(function () { return checkAvailability(false); }).then(function () { applySize(); renderPanel(); });
  window.SSCTranslate = { prefs, avail, showCaption, targets, listeners, _score: score, _playDemo: playDemo };
})();

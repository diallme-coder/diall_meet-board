/* SmartShare Classroom — meeting room.
 *
 * How people end up in the same room:
 *   - Online mode (served by server.js): everyone who opens the same meeting code is
 *     introduced through the server's signaling relay, from any device or network.
 *   - Local mode (static hosting, no server): BroadcastChannel connects tabs of the same browser.
 *
 * Media and data:
 *   - With LiveKit set up on the server (LIVEKIT_URL/KEY/SECRET), everyone connects to the
 *     LiveKit media server with a short-lived token the server signs after checking the database.
 *     Permissions (observers, parental limits) are part of that token.
 *   - Without it, everything is peer to peer over WebRTC: media tracks for audio, camera and
 *     screen; one data channel for chat, whiteboard, hand raises and files.
 */
(function () {
  "use strict";

  const APP_TYPES = ["state", "chat", "stroke", "board-remove", "board-clear", "doc-start", "doc-end", "doc-remove", "speak-request", "xlang", "caption", "lpdf"];
  const RELAY_TYPES = ["state", "chat", "stroke", "board-remove", "board-clear", "doc-remove", "xlang", "caption", "lpdf"]; // never files
  // Add-ons (Live Translation) listen for their own message types and for people joining or leaving.
  const addons = { message: [], peer: [], left: [], joined: [] };
  function emit(kind, a, b) { addons[kind].forEach(function (fn) { try { fn(a, b); } catch (e) { console.warn(e); } }); }
  let iceServers = []; // filled from /api/config in online mode
  const CHUNK = 16 * 1024;
  const MAX_FILE_BYTES = 10 * 1024 * 1024;
  const MAX_CHAT = 1000;
  const ALLOWED_MIME = {
    "application/pdf": "pdf",
    "image/png": "image", "image/jpeg": "image", "image/gif": "image", "image/webp": "image",
    "text/plain": "text", "text/markdown": "text", "text/csv": "text"
  };
  const EXT_MIME = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", txt: "text/plain", md: "text/markdown", csv: "text/csv" };

  const $ = function (id) { return document.getElementById(id); };
  const esc = SSC.esc;

  // ---------- Room code ----------
  const params = new URLSearchParams(location.search);
  let code = SSC.cleanRoomCode(params.get("room"));
  if (!code) {
    code = SSC.roomCode();
    history.replaceState(null, "", "meeting.html?room=" + code);
  }
  const watching = params.get("watch") === "1"; // a parent observing a child's session
  const inviteLink = location.origin + location.pathname + "?room=" + code;

  // ---------- Identity ----------
  const myId = (function () {
    const b = new Uint8Array(8);
    crypto.getRandomValues(b);
    return Array.from(b, function (x) { return x.toString(16).padStart(2, "0"); }).join("");
  })();
  const me = { id: myId, name: "", role: "Student", mic: false, cam: false, hand: false, sharing: false, observer: false, canSpeak: false };

  // ---------- Local media ----------
  const local = { audio: null, video: null, screen: null };

  // ---------- Peers ----------
  const peers = new Map(); // id -> peer

  // ---------- UI refs ----------
  const lobbyVideo = $("lobby-video");
  const stage = $("stage");
  const tiles = $("tiles");
  let joined = false;
  let currentView = "grid";
  let presenterId = null;
  let activeDocId = null;
  const docs = [];
  let unread = 0;
  let timerStart = 0, timerHandle = 0;

  function announce(text) {
    const el = $("sr-announcer");
    el.textContent = "";
    setTimeout(function () { el.textContent = text; }, 50);
  }
  function initials(name) {
    const parts = String(name || "?").trim().split(/\s+/);
    return ((parts[0] || "?")[0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
  }
  function cleanName(n) { return String(n || "Guest").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 40) || "Guest"; }
  function cleanRole(r) {
    if (r === "Tutor" || r === "Professional") r = "Professional (Tutor)"; // older clients
    return ["Student", "Parent", "Professional (Tutor)", "Parent (observer)", "Guest"].indexOf(r) >= 0 ? r : "Guest";
  }
  function fmtBytes(n) { return n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / 1048576).toFixed(1) + " MB"; }
  function icon(name) { return '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#' + name + '"/></svg>'; }

  // =====================================================================
  // Signaling: only introductions and WebRTC setup (hello, welcome, signal, bye).
  // =====================================================================
  function accept(m, onMessage) {
    if (!m || typeof m !== "object" || typeof m.from !== "string" || m.from === myId) return;
    if (m.to && m.to !== myId) return;
    onMessage(m);
  }

  // Same-browser tabs only (used when there is no server, e.g. GitHub Pages).
  function LocalSignal() {
    let ch = null;
    return {
      mode: "local",
      open: function (onMessage, onReady) {
        if (!("BroadcastChannel" in window)) return false;
        ch = new BroadcastChannel("ssc-room-" + code);
        ch.onmessage = function (e) { accept(e.data, onMessage); };
        onReady();
        return true;
      },
      send: function (msg) {
        if (!ch) return;
        msg.from = myId;
        try { ch.postMessage(msg); } catch (err) { console.warn("Signal send failed", err); }
      },
      close: function () { if (ch) { ch.postMessage({ type: "bye", from: myId }); ch.close(); } ch = null; }
    };
  }

  // Any device: Server-Sent Events in, POST out, through server.js.
  function ServerSignal() {
    let es = null, secret = null, outbox = [], readyCount = 0, closed = false, chain = Promise.resolve();
    // One request at a time, so the other person receives setup messages in order.
    function post(msg) {
      chain = chain.then(function () { return postNow(msg); });
      return chain;
    }
    function postNow(msg) {
      return fetch("api/signal/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        keepalive: true,
        body: JSON.stringify({ room: code, id: myId, secret: secret, msg: msg })
      }).then(function (r) {
        if (r.status === 429) return new Promise(function (res) { setTimeout(res, 500); }).then(function () { return postNow(msg); });
      }).catch(function (err) { console.warn("Signal send failed", err); });
    }
    return {
      mode: "online",
      open: function (onMessage, onReady) {
        let warned = false;
        async function connect() { // (re)open the event stream with a fresh one-time ticket
        let t;
        try { t = await fetchTicket(); } catch (err) { t = null; }
        if (closed) return;
        if (!t || !t.ticket) {
          setConnStatus(false);
          if (t && (t.status === "denied" || t.status === "signin")) { SSC.toast("You no longer have access to this meeting."); return; }
          setTimeout(function () { if (!closed) connect(); }, 4000);
          return;
        }
        es = new EventSource("api/signal/stream?room=" + encodeURIComponent(code) + "&id=" + myId + "&ticket=" + encodeURIComponent(t.ticket));
        es.addEventListener("ready", function (e) {
          try { secret = JSON.parse(e.data).secret; } catch (err) { return; }
          readyCount++;
          setConnStatus(true);
          outbox.splice(0).forEach(post);
          onReady(readyCount > 1); // true = reconnected, introduce ourselves again
        });
        es.onmessage = function (e) {
          let m; try { m = JSON.parse(e.data); } catch (err) { return; }
          accept(m, onMessage);
        };
        es.onerror = function () {
          if (closed) return;
          secret = null;
          setConnStatus(false);
          if (es.readyState === 2) { // closed for good (e.g. room full): retry ourselves
            if (!warned) { warned = true; SSC.toast("Can't reach the meeting server. Retrying…"); }
            setTimeout(function () { if (!closed) connect(); }, 4000);
          }
        };
        }
        connect();
        return true;
      },
      send: function (msg) {
        if (secret) post(msg); else if (outbox.length < 200) outbox.push(msg);
      },
      close: function () { closed = true; if (es) es.close(); es = null; }
    };
  }

  let Signal = LocalSignal();
  const signal = function (msg) { Signal.send(msg); };

  function setConnStatus(ok) {
    const el = $("conn-status");
    if (!el) return;
    el.textContent = ok ? "Online" : "Reconnecting…";
    el.className = "conn " + (ok ? "conn-ok" : "conn-bad");
  }

  // =====================================================================
  // LiveKit engine (used when the server has LiveKit set up).
  // Identity = this tab's random id. Name, role and "observer" come from the token the server signed.
  // =====================================================================
  const LK = {
    enabled: false, room: null, lib: null, chain: Promise.resolve(),
    load: function () {
      if (window.LivekitClient) return Promise.resolve(window.LivekitClient);
      return new Promise(function (resolve, reject) {
        const sc = document.createElement("script");
        sc.src = "js/livekit-client.umd.js";
        sc.onload = function () { resolve(window.LivekitClient); };
        sc.onerror = function () { reject(new Error("Couldn't load the meeting library.")); };
        document.head.appendChild(sc);
      });
    },
    token: async function () {
      const headers = { "Content-Type": "application/json" };
      const A = window.SSCAuth;
      if (A && A.session) { try { await A.getUser(); } catch (e) {} if (A.session) headers.Authorization = "Bearer " + A.session.access_token; }
      const r = await fetch("api/livekit/token", { method: "POST", headers: headers, credentials: "same-origin",
        body: JSON.stringify({ room: code, id: myId, name: me.name, role: me.role, watch: watching }) });
      let body = {}; try { body = await r.json(); } catch (e) {}
      if (!r.ok) throw new Error(body.error || (body.status === "denied" ? "You don't have access to this meeting." : "Couldn't join the meeting."));
      return body;
    },
    info: function (part) {
      let meta = {}; try { meta = JSON.parse(part.metadata || "{}"); } catch (e) {}
      return { name: part.name || "Guest", role: meta.role || "Guest", observer: !!meta.observer, auth: verified(meta) };
    },
    peer: function (part) {
      const inf = LK.info(part);
      const p = ensurePeer(part.identity);
      p.name = cleanName(inf.name);
      if (inf.observer) { p.observer = true; p.fixedRole = true; p.role = "Parent (observer)"; }
      p.conn = "connected"; p.route = "server"; p.lk = true;
      p.auth = inf.auth; // LiveKit metadata is set by our server and can't be changed by the participant
      return p;
    },
    connect: async function () {
      const L = LK.lib = await LK.load();
      const t = await LK.token();
      me.observer = !!t.observer;
      if (t.perms) access.perms = t.perms;
      const room = new L.Room({ adaptiveStream: false, dynacast: true });
      const E = L.RoomEvent;
      room.on(E.ParticipantConnected, function (part) {
        const p = LK.peer(part);
        updateTile(p); renderPeople();
        systemChat(p.name + (p.observer ? " (parent) started watching" : " joined"));
        announce(p.name + (p.observer ? " is watching as an observer" : " joined the meeting"));
        catchUp(p);
      });
      room.on(E.ParticipantDisconnected, function (part) {
        const p = peers.get(part.identity);
        if (p && p.observer) systemChat(p.name + " (parent) stopped watching");
        removePeer(part.identity);
      });
      room.on(E.TrackSubscribed, function (track, pub, part) {
        const p = LK.peer(part);
        const screen = pub.source === L.Track.Source.ScreenShare || pub.source === L.Track.Source.ScreenShareAudio;
        (screen ? p.screenStream : p.camStream).addTrack(track.mediaStreamTrack);
        updateTile(p);
        if (p.sharing) pickPresenter();
      });
      room.on(E.TrackUnsubscribed, function (track, pub, part) {
        const p = peers.get(part.identity);
        if (!p) return;
        [p.camStream, p.screenStream].forEach(function (s) { try { s.removeTrack(track.mediaStreamTrack); } catch (e) {} });
        updateTile(p);
      });
      room.on(E.DataReceived, function (payload, part, kind, topic) {
        if (!part) return;
        const p = LK.peer(part);
        if (topic === "doc") { onDocChunk(p, payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength)); return; }
        try { onData(p, new TextDecoder().decode(payload)); } catch (e) {}
      });
      room.on(E.ParticipantPermissionsChanged, function () {
        const perm = room.localParticipant.permissions || {};
        const could = me.canSpeak;
        me.canSpeak = me.observer && !!perm.canPublish;
        if (me.observer && me.canSpeak !== could) {
          if (me.canSpeak) { SSC.toast("You can speak now. Turn on your microphone when you're ready."); me.hand = false; }
          else { SSC.toast("The host turned off speaking for observers."); stopTrack("audio"); me.mic = false; pushTracks(); }
          refreshLocalUI(); broadcastState();
        }
      });
      room.on(E.ConnectionStateChanged, function (st) { setConnStatus(st === "connected"); });
      room.on(E.Disconnected, function () { if (joined) { setConnStatus(false); SSC.toast("Disconnected from the meeting."); } });
      await room.connect(t.url, t.token);
      LK.room = room;
      setConnStatus(true);
      room.remoteParticipants.forEach(function (part) { const p = LK.peer(part); updateTile(p); });
      renderPeople();
      LK.syncTracks();
      broadcastState();
      applyObserverUI();
    },
    send: function (msg, to) {
      const room = LK.room; if (!room) return;
      const data = new TextEncoder().encode(JSON.stringify(msg));
      if (data.byteLength > 60000) return;
      room.localParticipant.publishData(data, { reliable: true, topic: "app", destinationIdentities: to ? [to] : undefined }).catch(function () {});
    },
    sendDoc: async function (p, d) {
      const lp = LK.room && LK.room.localParticipant; if (!lp) return;
      const opts = { reliable: true, destinationIdentities: [p.id] };
      await lp.publishData(new TextEncoder().encode(JSON.stringify({ type: "doc-start", doc: { id: d.id, name: d.name, mime: d.mime, size: d.size, byName: me.name } })), Object.assign({ topic: "app" }, opts));
      for (let off = 0; off < d.buffer.byteLength; off += 14000) {
        if (!LK.room) return;
        await lp.publishData(new Uint8Array(d.buffer.slice(off, off + 14000)), Object.assign({ topic: "doc" }, opts));
      }
      await lp.publishData(new TextEncoder().encode(JSON.stringify({ type: "doc-end", id: d.id })), Object.assign({ topic: "app" }, opts));
    },
    // Publish exactly the local tracks we have; one change at a time.
    syncTracks: function () {
      LK.chain = LK.chain.then(async function () {
        const room = LK.room, L = LK.lib; if (!room) return;
        const lp = room.localParticipant;
        const pairs = [["audio", L.Track.Source.Microphone], ["video", L.Track.Source.Camera], ["screen", L.Track.Source.ScreenShare]];
        for (const pr of pairs) {
          const want = local[pr[0]], pub = lp.getTrackPublication(pr[1]);
          const cur = pub && pub.track && pub.track.mediaStreamTrack;
          if (want === (cur || null)) continue;
          try {
            if (pub && pub.track) await lp.unpublishTrack(pub.track, false);
            if (want) await lp.publishTrack(want, { source: pr[1] });
          } catch (err) {
            SSC.toast(pr[0] === "screen" ? "Screen sharing isn't allowed for you here." : "Couldn't share your " + (pr[0] === "audio" ? "microphone" : "camera") + ": it isn't allowed here.");
            stopTrack(pr[0]);
            if (pr[0] === "audio") me.mic = false; else if (pr[0] === "video") me.cam = false; else { me.sharing = false; }
            refreshLocalUI(); broadcastState();
          }
        }
      }).catch(function () {});
      return LK.chain;
    },
    close: function () {
      if (LK.room) { try { LK.room.disconnect(); } catch (e) {} }
      LK.room = null;
    },
    permit: async function (identity, allow, kind) {
      const A = window.SSCAuth;
      const headers = { "Content-Type": "application/json" };
      if (A && A.session) headers.Authorization = "Bearer " + A.session.access_token;
      const r = await fetch("api/livekit/permit", { method: "POST", headers: headers, credentials: "same-origin", body: JSON.stringify({ room: code, identity: identity, allow: allow, kind: kind || "mic" }) });
      let b = {}; try { b = await r.json(); } catch (e) {}
      if (!r.ok) throw new Error(b.error || "Couldn't change that.");
    }
  };

  // Observers: no camera, microphone (until allowed), screen sharing, drawing or files.
  function applyObserverUI() {
    const obs = me.observer;
    [["ctl-cam", true], ["ctl-share", true], ["ctl-files", true], ["ctl-mic", !me.canSpeak]].forEach(function (x) {
      const b = $(x[0]); if (!b) return;
      if (obs && x[1]) b.setAttribute("aria-disabled", "true"); else b.removeAttribute("aria-disabled");
    });
    const hand = $("ctl-hand");
    if (obs) hand.querySelector("span").textContent = me.canSpeak ? "You can speak" : (me.hand ? "Asked to speak" : "Ask to speak");
    document.body.classList.toggle("is-observer", obs);
  }

  // Detect whether the signaling server is available.
  const modeReady = fetch("api/config", { cache: "no-store" })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (cfg) {
      if (cfg && cfg.signaling && typeof EventSource === "function") {
        Signal = ServerSignal();
        if (Array.isArray(cfg.iceServers)) iceServers = cfg.iceServers;
        LK.enabled = !!cfg.livekit;
      }
    })
    .catch(function () {})
    .then(paintMode);

  function paintMode() {
    const online = Signal.mode === "online";
    $("mode-online").hidden = !online;
    $("mode-local").hidden = online;
    if (!online) {
      $("conn-status").textContent = "This browser only";
      $("conn-status").className = "conn conn-bad";
    }
  }

  // =====================================================================
  // Peer data channels: chat, whiteboard, state and files.
  // =====================================================================
  function sendTo(p, msg) {
    if (LK.room) { LK.send(msg, p.id); return; }
    if (p.dc && p.dc.readyState === "open") {
      try { p.dc.send(JSON.stringify(msg)); } catch (err) { console.warn("Data send failed", err); }
    } else if (p.relay && RELAY_TYPES.indexOf(msg.type) >= 0) {
      // No direct link: pass chat/whiteboard through the meeting server (not stored).
      const body = JSON.stringify(msg);
      if (body.length < 60000) signal({ type: "relay", to: p.id, payload: msg });
    } else if (p.queue.length < 500) {
      p.queue.push(msg);
    }
  }
  function useRelay(p) {
    if (p.relay || (p.dc && p.dc.readyState === "open")) return;
    p.relay = true;
    const pending = p.queue.splice(0);
    pending.forEach(function (m) { if (RELAY_TYPES.indexOf(m.type) >= 0) sendTo(p, m); });
    sendTo(p, { type: "state", state: stateMsg() });
    board.getState().forEach(function (st) { sendTo(p, { type: "stroke", stroke: st }); });
    paintConn(p);
  }
  function sendAll(msg) {
    if (LK.room) { LK.send(msg); return; }
    peers.forEach(function (p) { sendTo(p, msg); });
  }
  // Bring one newcomer up to date: our state, our whiteboard strokes and the files we shared.
  function catchUp(p) {
    sendTo(p, { type: "state", state: stateMsg() });
    board.getState().forEach(function (s) { sendTo(p, { type: "stroke", stroke: s }); });
    docs.filter(function (d) { return d.by === myId; }).forEach(function (d) { queueDoc(p, d); });
  }

  function setupChannel(p, dc) {
    p.dc = dc;
    dc.binaryType = "arraybuffer";
    dc.bufferedAmountLowThreshold = 1024 * 1024;
    dc.onopen = function () {
      p.relay = false;
      paintConn(p);
      p.queue.splice(0).forEach(function (m) { sendTo(p, m); });
      catchUp(p); // bring the other person up to date
    };
    dc.onmessage = function (e) { onData(p, e.data); };
  }

  function onData(p, data) {
    if (typeof data !== "string") { onDocChunk(p, data); return; }
    if (data.length > 300000) return;
    let m; try { m = JSON.parse(data); } catch (err) { return; }
    if (!m || typeof m !== "object") return;
    if (APP_TYPES.indexOf(m.type) < 0) return;
    m.from = p.id; // identity comes from the connection, not the message
    onMessage(m);
  }

  // Files are sent in 16 KB chunks, one file at a time per person.
  function queueDoc(p, d) {
    p.sendChain = (p.sendChain || Promise.resolve()).then(function () { return sendDoc(p, d); }).catch(function (err) { console.warn(err); });
  }
  async function sendDoc(p, d) {
    if (LK.room) { await LK.sendDoc(p, d); return; }
    const dc = p.dc;
    if (!dc || dc.readyState !== "open") return;
    dc.send(JSON.stringify({ type: "doc-start", doc: { id: d.id, name: d.name, mime: d.mime, size: d.size, byName: me.name } }));
    for (let off = 0; off < d.buffer.byteLength; off += CHUNK) {
      if (dc.readyState !== "open") return;
      if (dc.bufferedAmount > 4 * 1024 * 1024) {
        await new Promise(function (resolve) { dc.addEventListener("bufferedamountlow", resolve, { once: true }); });
      }
      dc.send(d.buffer.slice(off, off + CHUNK));
    }
    dc.send(JSON.stringify({ type: "doc-end", id: d.id }));
  }
  function onDocChunk(p, buf) {
    const inc = p.incoming;
    if (!inc || !(buf instanceof ArrayBuffer)) return;
    inc.received += buf.byteLength;
    if (inc.received > inc.meta.size || inc.received > MAX_FILE_BYTES) { p.incoming = null; return; }
    inc.parts.push(buf);
  }

  // =====================================================================
  // Media helpers
  // =====================================================================
  function mediaError(err, what) {
    const name = err && err.name;
    if (name === "NotAllowedError" || name === "SecurityError") return what + " permission was blocked. Allow it in your browser's site settings.";
    if (name === "NotFoundError" || name === "OverconstrainedError") return "No " + what.toLowerCase() + " was found on this device.";
    if (name === "NotReadableError") return "Your " + what.toLowerCase() + " is being used by another app.";
    if (!navigator.mediaDevices) return "This page must be opened over https (or localhost) to use the " + what.toLowerCase() + ".";
    return "Could not start the " + what.toLowerCase() + ".";
  }

  async function startMic() {
    const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
    local.audio = s.getAudioTracks()[0];
  }
  async function startCam() {
    const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    local.video = s.getVideoTracks()[0];
  }
  function stopTrack(kind) {
    if (local[kind]) { local[kind].stop(); local[kind] = null; }
  }

  // ---------- Meeting access (checked by the server against the database) ----------
  // access.status: "open" (quick room), "allowed" (host/invited), "signin" or "denied".
  let access = { status: "open", title: null };
  let waitTimer = null;
  async function fetchTicket() {
    const headers = { "Content-Type": "application/json" };
    const A = window.SSCAuth;
    if (A && A.session) {
      try { await A.getUser(); } catch (e) {}
      if (A.session) headers.Authorization = "Bearer " + A.session.access_token;
    }
    const r = await fetch("api/signal/ticket", { method: "POST", headers: headers, credentials: "same-origin", body: JSON.stringify({ room: code, watch: watching }) });
    let body = {};
    try { body = await r.json(); } catch (e) {}
    if (!r.ok && !body.status) throw new Error(body.error || "Couldn't reach the meeting server.");
    return body;
  }
  async function checkAccess() {
    if (Signal.mode !== "online") return;
    try { access = await fetchTicket(); }
    catch (err) { access = { status: "error", error: err.message }; }
    applyAccess();
  }
  function applyAccess() {
    const msg = $("lobby-locked");
    const joinBtn = $("lobby-form").querySelector('button[type="submit"]');
    const next = encodeURIComponent("meeting.html?room=" + code);
    let text = "", html = "";
    if (access.status === "signin") html = 'This is a private meeting. <a href="auth.html?next=' + next + '">Sign in</a> with an invited account to join.';
    else if (access.status === "denied" && watching && access.reason === "plan") html = 'Watch Live is part of the Family Basic and Family Premium plans, for the children your plan covers. <a href="app.html#parent/payments">See plans</a>';
    else if (access.status === "denied" && watching) text = "Watch Live is only for verified parents of a student in this lesson or Study Circle.";
    else if (access.status === "signin" && watching) html = 'Sign in with your parent account to watch. <a href="auth.html?next=' + next + '">Sign in</a>';
    else if (access.status === "waiting") html = '<span class="spinner" aria-hidden="true"></span> Waiting for the host to let you in. Keep this page open; it updates by itself.';
    else if (access.status === "denied" && access.reason === "host") text = "The host didn't let you into this meeting.";
    else if (access.status === "denied" && access.reason === "minor") text = "Students under 18 can join only their Study Circles and lessons. Open your dashboard to find them.";
    else if (access.status === "denied" && access.reason === "parent") text = "Your parent hasn't approved this meeting yet, or meetings are turned off in your parental settings.";
    else if (access.status === "denied") text = "This is a private meeting and your account isn't invited. Ask the host to invite you.";
    else if (access.status === "error") text = access.error;
    msg.hidden = !(text || html);
    if (html) msg.innerHTML = html; else msg.textContent = text;
    joinBtn.disabled = !!(text || html);
    msg.setAttribute("role", access.status === "waiting" ? "status" : "alert");
    clearTimeout(waitTimer);
    if (access.status === "waiting") waitTimer = setTimeout(checkAccess, 5000);
    // Recording needs everyone's agreement; the lobby asks before anyone joins.
    const rec = access.meeting && access.meeting.recording === "consent";
    const box = $("lobby-consent");
    if (box) {
      box.hidden = !rec || access.host;
      if (rec && !access.host) $("consent-check").checked = !!access.meeting.consented;
    }
    if (access.observer) {
      me.observer = true;
      $("lobby-observer").hidden = false;
      $("lobby-mic").hidden = true; $("lobby-cam").hidden = true;
      $("role-select").value = "Parent (observer)"; $("role-select").disabled = true;
      joinBtn.textContent = "Start watching";
    }
    // Signed in: use the account name (the user record is loaded by the access check).
    const u = window.SSCAuth && SSCAuth.user;
    if (u && !$("display-name").value) {
      const meta = u.user_metadata || {};
      $("display-name").value = (meta.full_name || meta.name || "").slice(0, 40);
      refreshLocalUI();
    }
    if (access.title) {
      $("lobby-title").textContent = access.title;
      $("lobby-private").hidden = false;
    }
  }

  // Parental limits for students under 18 (also enforced on the server in a later stage).
  function blocked(key, label) {
    if (me.observer && key !== "chat" && !(key === "microphone" && me.canSpeak)) {
      SSC.toast(key === "microphone" ? "Ask to speak first. The professional can allow it." : "Observers can watch but can't share.");
      return true;
    }
    if (key === "screen" && !access.host && access.meeting && access.meeting.screenShare === "host" && !me.screenAllowed) { SSC.toast("Only the host can share a screen in this meeting. Ask them to let you present."); return true; }
    if (access.perms && access.perms[key] === false) { SSC.toast(label + " is turned off by your parent."); return true; }
    return false;
  }
  async function toggleMic() {
    if (!local.audio && blocked("microphone", "Your microphone")) return;
    try {
      if (local.audio) stopTrack("audio"); else await startMic();
    } catch (err) { SSC.toast(mediaError(err, "Microphone")); return; }
    me.mic = !!local.audio;
    pushTracks();
    refreshLocalUI();
    broadcastState();
    announce(me.mic ? "Microphone on" : "Microphone muted");
  }
  async function toggleCam() {
    if (!local.video && blocked("camera", "Your camera")) return;
    try {
      if (local.video) stopTrack("video"); else await startCam();
    } catch (err) { SSC.toast(mediaError(err, "Camera")); return; }
    me.cam = !!local.video;
    pushTracks();
    refreshLocalUI();
    broadcastState();
    announce(me.cam ? "Camera on" : "Camera off");
  }

  async function toggleShare() {
    if (!local.screen && blocked("screen", "Screen sharing")) return;
    if (local.screen) { stopShare(); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      SSC.toast("Screen sharing isn't supported in this browser.");
      return;
    }
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });
      local.screen = s.getVideoTracks()[0];
      local.screen.addEventListener("ended", stopShare);
    } catch (err) {
      if (err && err.name !== "NotAllowedError") SSC.toast("Could not start screen sharing.");
      return;
    }
    me.sharing = true;
    presenterId = myId;
    $("screen-video").srcObject = new MediaStream([local.screen]);
    $("screen-label").textContent = "You are presenting";
    pushTracks();
    refreshLocalUI();
    broadcastState();
    setView("screen");
    announce("You started sharing your screen");
  }
  function stopShare() {
    if (!local.screen) return;
    stopTrack("screen");
    me.sharing = false;
    if (presenterId === myId) { presenterId = null; pickPresenter(); }
    pushTracks();
    refreshLocalUI();
    broadcastState();
    announce("You stopped sharing your screen");
  }

  // =====================================================================
  // WebRTC
  // Each connection carries 3 transceivers in fixed order: [audio, camera, screen].
  // Tracks are swapped with replaceTrack, so turning devices on/off never renegotiates.
  // =====================================================================
  function ensurePeer(id, info) {
    let p = peers.get(id);
    if (!p) {
      p = { id: id, name: "Guest", role: "Guest", mic: false, cam: false, hand: false, sharing: false,
            pc: null, pending: [], dc: null, queue: [], incoming: null, camStream: new MediaStream(), screenStream: new MediaStream(), tile: null,
            observer: false, fixedRole: false, canSpeak: false };
      peers.set(id, p);
      setTimeout(function () { if (peers.get(id) === p) emit("peer", p); }, 800);
    }
    if (info) applyState(p, info);
    if (!p.tile && joined) p.tile = makeTile(p.id, false);
    return p;
  }
  function applyState(p, s) {
    if (!s || typeof s !== "object") return;
    if ("name" in s) p.name = cleanName(s.name);
    if ("role" in s && !p.fixedRole) p.role = cleanRole(s.role);
    ["mic", "cam", "hand", "sharing"].forEach(function (k) { if (k in s) p[k] = !!s[k]; });
    if (s.observer && !p.lk) p.observer = true;
  }

  function attachLocal(pc) {
    const t = pc.getTransceivers();
    if (t.length < 3) return;
    t[0].sender.replaceTrack(local.audio || null).catch(function () {});
    t[1].sender.replaceTrack(local.video || null).catch(function () {});
    t[2].sender.replaceTrack(local.screen || null).catch(function () {});
  }
  function pushTracks() {
    if (LK.room) { LK.syncTracks(); return; }
    peers.forEach(function (p) { if (p.pc) attachLocal(p.pc); });
  }

  function createPC(peer, initiator) {
    if (peer.pc) { try { peer.pc.close(); } catch (e) {} }
    const pc = new RTCPeerConnection({ iceServers: iceServers });
    peer.pc = pc;
    peer.camStream = new MediaStream();
    peer.screenStream = new MediaStream();
    pc.onicecandidate = function (e) {
      if (e.candidate) signal({ type: "signal", to: peer.id, candidate: e.candidate.toJSON() });
    };
    pc.ontrack = function (e) {
      const idx = pc.getTransceivers().indexOf(e.transceiver);
      if (idx === 2) peer.screenStream.addTrack(e.track);
      else peer.camStream.addTrack(e.track);
      updateTile(peer);
      if (peer.sharing) pickPresenter();
    };
    peer.conn = "connecting";
    clearTimeout(peer.relayTimer);
    // If no direct link within 10 s, keep chat and the whiteboard working through the server.
    peer.relayTimer = setTimeout(function () { if (peer.pc === pc && peer.conn !== "connected") useRelay(peer); }, 10000);
    pc.onconnectionstatechange = function () {
      if (peer.pc !== pc) return;
      const st = pc.connectionState;
      if (st === "connected") { peer.conn = "connected"; peer.retries = 0; describeRoute(peer); }
      else if (st === "failed") {
        // The person with the smaller id retries the call (twice), so both sides don't call at once.
        peer.retries = peer.retries || 0;
        if (myId < peer.id && peer.retries < 2) {
          peer.retries++;
          peer.conn = "retrying";
          setTimeout(function () { if (peers.get(peer.id) === peer) callPeer(peer).catch(function () {}); }, 800);
        } else {
          peer.conn = "failed";
          useRelay(peer);
          if (!peer.warned) {
            peer.warned = true;
            SSC.toast("Video with " + peer.name + " is blocked by a network. Chat and the whiteboard still work.", 7000);
          }
        }
      } else if (st === "disconnected") peer.conn = "reconnecting";
      paintConn(peer);
    };
    pc.ondatachannel = function (e) { if (e.channel.label === "app") setupChannel(peer, e.channel); };
    if (initiator) {
      pc.addTransceiver("audio", { direction: "sendrecv" });
      pc.addTransceiver("video", { direction: "sendrecv" });
      pc.addTransceiver("video", { direction: "sendrecv" });
      attachLocal(pc);
      setupChannel(peer, pc.createDataChannel("app", { ordered: true }));
    }
    return pc;
  }

  async function callPeer(peer) {
    const pc = createPC(peer, true);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    signal({ type: "signal", to: peer.id, sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
  }

  async function flushCandidates(peer) {
    const list = peer.pending.splice(0);
    for (const c of list) { try { await peer.pc.addIceCandidate(c); } catch (e) {} }
  }

  // Handle each person's setup messages strictly one after another.
  function onSignal(m) {
    const peer = ensurePeer(m.from);
    peer.sigChain = (peer.sigChain || Promise.resolve()).then(function () { return handleSignal(peer, m); });
  }
  async function handleSignal(peer, m) {
    try {
      if (m.sdp && typeof m.sdp.sdp === "string") {
        if (m.sdp.type === "offer") {
          // Both called at the same moment: the larger id keeps its own call and ignores this one.
          if (peer.pc && peer.pc.signalingState === "have-local-offer" && myId > peer.id) return;
          const pc = createPC(peer, false);
          await pc.setRemoteDescription(m.sdp);
          pc.getTransceivers().forEach(function (t) { t.direction = "sendrecv"; });
          attachLocal(pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          signal({ type: "signal", to: peer.id, sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
          await flushCandidates(peer);
        } else if (m.sdp.type === "answer" && peer.pc && peer.pc.signalingState === "have-local-offer") {
          await peer.pc.setRemoteDescription(m.sdp);
          await flushCandidates(peer);
        }
      } else if (m.candidate) {
        if (peer.pc && peer.pc.remoteDescription) await peer.pc.addIceCandidate(m.candidate);
        else peer.pending.push(m.candidate);
      }
    } catch (err) {
      console.warn("Signaling error", err);
    }
  }

  function removePeer(id) {
    const p = peers.get(id);
    if (!p) return;
    clearTimeout(p.relayTimer);
    if (p.pc) { try { p.pc.close(); } catch (e) {} }
    if (p.tile) p.tile.remove();
    peers.delete(id);
    emit("left", p);
    if (presenterId === id) { presenterId = null; pickPresenter(); }
    renderPeople();
    systemChat(p.name + " left");
    announce(p.name + " left the meeting");
  }

  // =====================================================================
  // Messages
  // =====================================================================
  function stateMsg() {
    return { name: me.name, role: me.observer ? "Parent (observer)" : me.role, mic: me.mic, cam: me.cam, hand: me.hand, sharing: me.sharing, observer: me.observer };
  }
  function broadcastState() { if (joined) sendAll({ type: "state", state: stateMsg() }); }

  // What the meeting server says about a person (from the database): host, observer, user id.
  // It arrives only with introductions from the server, never from another participant.
  function verified(a) {
    if (!a || typeof a !== "object") return null;
    return { host: a.host === true, observer: a.observer === true, uid: typeof a.uid === "string" && /^[0-9a-f-]{36}$/.test(a.uid) ? a.uid : null };
  }
  function onMessage(m) {
    if (!joined) return;
    switch (m.type) {
      case "hello": {
        const p = ensurePeer(m.from, m.state);
        p.auth = verified(m.auth);
        renderPeople();
        updateTile(p);
        systemChat(p.name + " joined");
        announce(p.name + " joined the meeting");
        signal({ type: "welcome", to: m.from, state: stateMsg() });
        // The whiteboard and shared files follow over the data channel once it opens.
        callPeer(p).catch(function (err) { console.warn(err); });
        break;
      }
      case "welcome": {
        const p = ensurePeer(m.from, m.state);
        p.auth = verified(m.auth);
        renderPeople();
        updateTile(p);
        break;
      }
      case "state": {
        const p = ensurePeer(m.from, m.state);
        const handBefore = p._hand;
        p._hand = p.hand;
        if (p.hand && !handBefore) { SSC.toast(p.name + " raised their hand"); announce(p.name + " raised their hand"); }
        updateTile(p);
        renderPeople();
        pickPresenter();
        break;
      }
      case "signal": onSignal(m); break;
      case "relay": {
        const p = peers.get(m.from), pl = m.payload;
        if (!p || !pl || typeof pl !== "object" || RELAY_TYPES.indexOf(pl.type) < 0) return;
        if (!p.relay && !(p.dc && p.dc.readyState === "open")) useRelay(p);
        pl.from = p.id;
        onMessage(pl);
        break;
      }
      case "bye": removePeer(m.from); break;
      case "chat": {
        const p = ensurePeer(m.from);
        if (typeof m.text !== "string") return;
        addChat(p.name, m.text.slice(0, MAX_CHAT), false, m.ts);
        break;
      }
      case "stroke": board.addRemote(m.stroke); break;
      case "board-remove": if (typeof m.id === "string") board.remove(m.id); break;
      case "board-clear": board.clear(); SSC.toast(ensurePeer(m.from).name + " cleared the whiteboard"); break;
      case "doc-start": {
        const p = peers.get(m.from), d = m.doc;
        if (!p || !d || typeof d !== "object") return;
        if (!ALLOWED_MIME[d.mime] || typeof d.size !== "number" || d.size <= 0 || d.size > MAX_FILE_BYTES) return;
        p.incoming = { meta: d, parts: [], received: 0 };
        break;
      }
      case "doc-end": {
        const p = peers.get(m.from), inc = p && p.incoming;
        if (!inc || inc.meta.id !== m.id) return;
        p.incoming = null;
        if (inc.received !== inc.meta.size) return;
        const buf = new Uint8Array(inc.received);
        let off = 0;
        inc.parts.forEach(function (part) { buf.set(new Uint8Array(part), off); off += part.byteLength; });
        receiveDoc(m.from, Object.assign({}, inc.meta, { buffer: buf.buffer }));
        break;
      }
      case "doc-remove": removeDoc(m.id, m.from); break;
      case "xlang": case "caption": case "lpdf": {
        const p = peers.get(m.from);
        if (p) emit("message", m, p);
        break;
      }
      case "speak-request": {
        const p = peers.get(m.from);
        if (!p || !p.observer || !access.host) return;
        p.wantsToSpeak = true;
        renderPeople();
        SSC.toast(p.name + " asks to speak. Open People to allow it.", 7000);
        announce(p.name + " asks to speak");
        break;
      }
    }
  }

  // =====================================================================
  // Tiles & people
  // =====================================================================
  function makeTile(id, isMe) {
    const t = document.createElement("div");
    t.className = "tile";
    t.dataset.id = id;
    t.innerHTML = '<video autoplay playsinline' + (isMe ? " muted" : "") + '></video>' +
      '<div class="tile-avatar" aria-hidden="true"></div>' +
      '<div class="tile-name"></div>' +
      '<div class="tile-hand" hidden>✋ Hand raised</div>';
    if (isMe) t.querySelector("video").classList.add("mirror");
    tiles.appendChild(t);
    return t;
  }
  function paintTile(tile, info, isMe) {
    const v = tile.querySelector("video");
    tile.classList.toggle("has-video", !!info.cam);
    tile.querySelector(".tile-avatar").textContent = initials(info.name);
    tile.querySelector(".tile-name").innerHTML =
      (info.mic ? "" : icon("i-mic-off")) + esc(info.name) + (isMe ? " (you)" : "");
    tile.querySelector(".tile-hand").hidden = !info.hand;
    let ob = tile.querySelector(".tile-observer");
    if (info.observer && !ob) { ob = document.createElement("div"); ob.className = "tile-observer"; ob.textContent = "👀 Watching"; tile.appendChild(ob); }
    if (ob) ob.hidden = !info.observer;
    tile.setAttribute("aria-label", info.name + (isMe ? " (you)" : "") + ", " + (info.cam ? "camera on" : "camera off") + ", " + (info.mic ? "microphone on" : "muted") + (info.hand ? ", hand raised" : ""));
    return v;
  }
  function paintConn(p) {
    if (!p.tile) return;
    let b = p.tile.querySelector(".tile-conn");
    if (!b) { b = document.createElement("div"); b.className = "tile-conn"; p.tile.appendChild(b); }
    const text = { connecting: "Connecting…", retrying: "Retrying…", reconnecting: "Reconnecting…", failed: "Video blocked by network" }[p.conn] || "";
    b.textContent = p.relay && p.conn !== "connected" ? (p.conn === "failed" ? "Chat only: video blocked by network" : "Chat works · still trying video…") : text;
    b.hidden = !b.textContent;
    b.classList.toggle("bad", p.conn === "failed");
  }
  // Records whether the call is direct or goes through a relay server (shown in Info).
  async function describeRoute(p) {
    try {
      const stats = await p.pc.getStats();
      let pair = null, types = {};
      stats.forEach(function (r) { if (r.type === "transport" && r.selectedCandidatePairId) pair = stats.get(r.selectedCandidatePairId); });
      if (!pair) stats.forEach(function (r) { if (r.type === "candidate-pair" && r.nominated && r.state === "succeeded") pair = r; });
      if (pair) { const l = stats.get(pair.localCandidateId); types = { local: l && l.candidateType }; }
      p.route = types.local === "relay" ? "relay" : "direct";
      renderPeople();
    } catch (e) {}
  }

  function updateTile(p) {
    if (!p.tile) { if (!joined) return; p.tile = makeTile(p.id, false); }
    const v = paintTile(p.tile, p, false);
    if (v.srcObject !== p.camStream) v.srcObject = p.camStream;
    v.play().catch(function () {});
    paintConn(p);
  }
  let myTile = null;
  function refreshLocalUI() {
    // Lobby preview
    lobbyVideo.srcObject = local.video ? new MediaStream([local.video]) : null;
    lobbyVideo.parentElement.classList.toggle("has-video", !!local.video);
    $("lobby-avatar").textContent = initials($("display-name").value || "?");
    lobbyVideo.parentElement.querySelector(".tile-name").textContent = local.video ? "Camera preview" : "Camera is off";
    setCtl($("lobby-mic"), !!local.audio, "Mic on", "Mic off", "i-mic", "i-mic-off");
    setCtl($("lobby-cam"), !!local.video, "Camera on", "Camera off", "i-cam", "i-cam-off");
    // Room
    setCtl($("ctl-mic"), !!local.audio, "Mute", "Unmute", "i-mic", "i-mic-off");
    setCtl($("ctl-cam"), !!local.video, "Stop video", "Start video", "i-cam", "i-cam-off");
    $("ctl-share").setAttribute("aria-pressed", String(!!local.screen));
    $("ctl-share").querySelector("span").textContent = local.screen ? "Stop sharing" : "Share screen";
    $("ctl-hand").setAttribute("aria-pressed", String(me.hand));
    $("ctl-hand").querySelector("span").textContent = me.hand ? "Lower hand" : "Raise hand";
    if (me.observer) applyObserverUI();
    if (myTile) {
      const v = paintTile(myTile, me, true);
      const want = local.video || null;
      const cur = v.srcObject && v.srcObject.getVideoTracks()[0];
      if (cur !== want) v.srcObject = want ? new MediaStream([want]) : null;
    }
    renderPeople();
  }
  function setCtl(btn, on, onLabel, offLabel, onIcon, offIcon) {
    btn.setAttribute("aria-pressed", String(on));
    btn.classList.toggle("off", !on);
    btn.querySelector("use").setAttribute("href", "#" + (on ? onIcon : offIcon));
    btn.querySelector("span").textContent = on ? onLabel : offLabel;
  }

  function renderPeople() {
    const list = $("people-list");
    if (!list) return;
    const all = [Object.assign({ me: true }, me)].concat(Array.from(peers.values()));
    $("people-count").textContent = String(all.length);
    // Everyone can always see who is observing.
    const watchers = all.filter(function (p) { return p.observer; });
    const banner = $("observer-banner");
    if (banner) {
      banner.hidden = !watchers.length;
      banner.textContent = watchers.length ? "👀 " + watchers.map(function (w) { return w.me ? "You are" : w.name + " (parent) is"; }).join(", ").replace(/ is, /g, ", ") + " watching" : "";
    }
    list.innerHTML = all.map(function (p) {
      return '<li><span class="avatar" aria-hidden="true">' + esc(initials(p.name)) + "</span>" +
        '<span class="p-name">' + esc(p.name) + (p.me ? " (you)" : "") + '<span class="p-role">' + esc(p.role) +
          (p.me ? "" : " · " + esc(p.conn === "connected" ? (p.route === "server" ? "connected" : p.route === "relay" ? "connected via relay" : "connected directly") : p.relay ? "chat only (network blocks video)" : "connecting")) +
          (p.wantsToSpeak && !p.canSpeak ? " · asks to speak" : "") + "</span></span>" +
          (!p.me && p.observer && access.host && LK.room ? '<button type="button" class="btn btn-outline btn-sm p-permit" data-permit="' + esc(p.id) + '" data-allow="' + (p.canSpeak ? "0" : "1") + '">' + (p.canSpeak ? "Mute" : "Let speak") + "</button>" : "") +
          (!p.me && !p.observer && access.host && LK.room && access.meeting && access.meeting.screenShare === "host" ? '<button type="button" class="btn btn-outline btn-sm p-permit" data-permit="' + esc(p.id) + '" data-kind="screen" data-allow="' + (p.canShare ? "0" : "1") + '">' + (p.canShare ? "Stop their sharing" : "Let present") + "</button>" : "") +
        '<span class="p-icons">' +
          (p.hand ? '<span title="Hand raised">✋<span class="sr-only">Hand raised</span></span>' : "") +
          (p.sharing ? icon("i-screen") + '<span class="sr-only">Presenting</span>' : "") +
          (p.mic ? icon("i-mic") + '<span class="sr-only">Microphone on</span>' : icon("i-mic-off") + '<span class="sr-only">Muted</span>') +
          (p.cam ? icon("i-cam") + '<span class="sr-only">Camera on</span>' : icon("i-cam-off") + '<span class="sr-only">Camera off</span>') +
        "</span></li>";
    }).join("");
  }

  // =====================================================================
  // Stage views
  // =====================================================================
  function pickPresenter() {
    // Prefer an existing presenter; otherwise the first remote peer that is sharing.
    if (presenterId && presenterId !== myId) {
      const cur = peers.get(presenterId);
      if (!cur || !cur.sharing) presenterId = null;
    }
    if (!presenterId) {
      if (me.sharing) presenterId = myId;
      else {
        const sharer = Array.from(peers.values()).find(function (p) { return p.sharing; });
        if (sharer) {
          presenterId = sharer.id;
          SSC.toast(sharer.name + " is presenting");
          announce(sharer.name + " started presenting their screen");
        }
      }
    }
    const btn = document.querySelector('.view-btn[data-view="screen"]');
    btn.disabled = !presenterId;
    if (presenterId && presenterId !== myId) {
      const p = peers.get(presenterId);
      const sv = $("screen-video");
      if (sv.srcObject !== p.screenStream) sv.srcObject = p.screenStream;
      sv.play().catch(function () {});
      $("screen-label").textContent = p.name + " is presenting";
      if (currentView === "grid") setView("screen");
    } else if (!presenterId) {
      $("screen-video").srcObject = null;
      if (currentView === "screen") setView("grid");
    }
  }

  function setView(view) {
    if (view === "screen" && !presenterId) view = "grid";
    if (view === "doc" && !activeDocId) view = "grid";
    currentView = view;
    stage.dataset.mode = view;
    $("pane-screen").hidden = view !== "screen";
    $("pane-board").hidden = view !== "board";
    $("pane-doc").hidden = view !== "doc";
    document.querySelectorAll(".focus-pane[data-view]").forEach(function (el) { el.hidden = el.dataset.view !== view; });
    document.querySelectorAll(".view-btn").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.view === view));
    });
    $("ctl-board").setAttribute("aria-pressed", String(view === "board"));
  }

  // =====================================================================
  // Side panel
  // =====================================================================
  const TABS = ["chat", "people", "files", "translate", "ai", "info"];
  const shownTabs = function () { return TABS.filter(function (t) { return $("tab-" + t) && !$("tab-" + t).hidden; }); };
  function openPanel(name) {
    $("side").hidden = false;
    TABS.forEach(function (t) {
      const on = t === name;
      $("tab-" + t).setAttribute("aria-selected", String(on));
      $("tab-" + t).tabIndex = on ? 0 : -1;
      $("panel-" + t).hidden = !on;
    });
    if (name === "chat") { unread = 0; paintUnread(); setTimeout(function () { $("chat-input").focus(); }, 0); }
  }
  function panelOpen(name) { return !$("side").hidden && !$("panel-" + name).hidden; }
  function togglePanel(name) { if (panelOpen(name)) $("side").hidden = true; else openPanel(name); }
  function paintUnread() { $("unread").hidden = unread === 0; $("unread").textContent = String(unread); }

  // Escape closes the side panel and returns focus to the toolbar button for it.
  $("side").addEventListener("keydown", function (e) {
    if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open]")) return;
    const open = TABS.find(function (t) { return !$("panel-" + t).hidden; });
    $("side").hidden = true;
    const btn = $(open === "translate" ? "ctl-translate" : open === "files" ? "ctl-files" : "ctl-chat");
    if (btn) { if (btn.hasAttribute("aria-pressed") && open === "translate") btn.setAttribute("aria-pressed", "false"); btn.focus(); }
  });
  // Arrow-key navigation between tabs (WAI-ARIA tabs pattern).
  document.querySelector(".side-tabs").addEventListener("keydown", function (e) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const T = shownTabs();
    const i = T.findIndex(function (t) { return $("tab-" + t).getAttribute("aria-selected") === "true"; });
    const next = T[(i + (e.key === "ArrowRight" ? 1 : T.length - 1)) % T.length];
    openPanel(next);
    $("tab-" + next).focus();
  });
  TABS.forEach(function (t) { $("tab-" + t).addEventListener("click", function () { openPanel(t); }); });
  $("side-close").addEventListener("click", function () { $("side").hidden = true; });

  // =====================================================================
  // Chat
  // =====================================================================
  function addChat(name, text, mine, ts) {
    const li = document.createElement("li");
    li.className = "chat-msg" + (mine ? " mine" : "");
    const time = new Date(typeof ts === "number" ? ts : Date.now()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const who = document.createElement("span"); who.className = "who"; who.textContent = mine ? "You" : name;
    const when = document.createElement("span"); when.className = "when"; when.textContent = time;
    const body = document.createElement("div"); body.className = "text"; body.textContent = text;
    li.append(who, when, body);
    const log = $("chat-log");
    log.appendChild(li);
    log.scrollTop = log.scrollHeight;
    if (!mine) {
      if (!panelOpen("chat")) { unread++; paintUnread(); }
      announce("Message from " + name + ": " + text.slice(0, 140));
    }
  }
  function systemChat(text) {
    const li = document.createElement("li");
    li.className = "chat-msg system";
    li.textContent = text;
    $("chat-log").appendChild(li);
  }
  $("chat-form").addEventListener("submit", function (e) {
    e.preventDefault();
    const input = $("chat-input");
    const text = input.value.trim().slice(0, MAX_CHAT);
    if (!text || blocked("chat", "Chat")) return;
    const ts = Date.now();
    sendAll({ type: "chat", text: text, ts: ts });
    addChat(me.name, text, true, ts);
    input.value = "";
  });

  // =====================================================================
  // Whiteboard
  // =====================================================================
  const board = Whiteboard.create($("board"), {
    author: myId,
    onStroke: function (s) { sendAll({ type: "stroke", stroke: s }); }
  });
  const COLORS = [["#0b1f3a", "navy", "Navy"], ["#2563eb", "blue", "Blue"], ["#dc2626", "red", "Red"],
                  ["#059669", "green", "Green"], ["#ea580c", "orange", "Orange"], ["#7c3aed", "purple", "Purple"]];
  $("color-group").innerHTML = COLORS.map(function (c, i) {
    return '<button type="button" role="radio" class="swatch swatch-' + c[1] + '" data-color="' + c[0] + '" aria-checked="' + (i === 0) + '" aria-label="' + c[2] + '" tabindex="' + (i === 0 ? 0 : -1) + '"></button>';
  }).join("");
  $("color-group").addEventListener("click", function (e) {
    const b = e.target.closest(".swatch"); if (!b) return;
    selectColor(b);
  });
  $("color-group").addEventListener("keydown", function (e) {
    if (["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown"].indexOf(e.key) < 0) return;
    e.preventDefault();
    const all = Array.from(document.querySelectorAll(".swatch"));
    const i = all.findIndex(function (b) { return b.getAttribute("aria-checked") === "true"; });
    const n = all[(i + (e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length];
    selectColor(n); n.focus();
  });
  function selectColor(btn) {
    document.querySelectorAll(".swatch").forEach(function (s) {
      const on = s === btn;
      s.setAttribute("aria-checked", String(on));
      s.tabIndex = on ? 0 : -1;
    });
    board.settings.color = btn.dataset.color;
  }
  document.querySelectorAll(".tool[data-tool]").forEach(function (b) {
    b.addEventListener("click", function () {
      document.querySelectorAll(".tool[data-tool]").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      board.settings.tool = b.dataset.tool;
    });
  });
  $("board-size").addEventListener("input", function (e) { board.settings.size = Number(e.target.value); });
  $("board-undo").addEventListener("click", function () {
    const id = board.undoMine();
    if (id) sendAll({ type: "board-remove", id: id });
  });
  $("board-clear").addEventListener("click", function () {
    if (!window.confirm("Clear the whiteboard for everyone?")) return;
    board.clear();
    sendAll({ type: "board-clear" });
  });
  $("board-export").addEventListener("click", function () { board.exportPNG("whiteboard-" + code + ".png"); });

  // =====================================================================
  // Documents
  // =====================================================================
  function newDocId() { return myId + "-" + Date.now().toString(36); }
  function mimeFor(file) {
    if (ALLOWED_MIME[file.type]) return file.type;
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    return EXT_MIME[ext] || "";
  }
  $("file-input").addEventListener("change", async function (e) {
    if (blocked("files", "File sharing")) { e.target.value = ""; return; }
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const mime = mimeFor(file);
    if (!mime) { SSC.toast("That file type isn't supported. Use PDF, an image, or a text file."); return; }
    if (file.size > MAX_FILE_BYTES) { SSC.toast("Files must be 10 MB or smaller."); return; }
    const buffer = await file.arrayBuffer();
    const doc = addDoc({ id: newDocId(), name: file.name.slice(0, 120), mime: mime, size: file.size, buffer: buffer, by: myId, byName: me.name });
    peers.forEach(function (p) { if (LK.room || (p.dc && p.dc.readyState === "open")) queueDoc(p, doc); });
    openDoc(doc.id);
    announce("You shared " + doc.name);
  });
  function receiveDoc(from, d) {
    if (!d || typeof d !== "object" || !(d.buffer instanceof ArrayBuffer)) return;
    if (!ALLOWED_MIME[d.mime] || d.buffer.byteLength > MAX_FILE_BYTES) return;
    if (typeof d.id !== "string" || d.id.indexOf(from) !== 0 || docs.some(function (x) { return x.id === d.id; })) return;
    const doc = addDoc({ id: d.id, name: String(d.name || "file").slice(0, 120), mime: d.mime, size: d.buffer.byteLength, buffer: d.buffer, by: from, byName: cleanName(d.byName) });
    SSC.toast(doc.byName + " shared " + doc.name);
    announce(doc.byName + " shared a file: " + doc.name);
    openDoc(doc.id);
  }
  function addDoc(d) {
    d.url = URL.createObjectURL(new Blob([d.buffer], { type: d.mime }));
    docs.push(d);
    renderFiles();
    return d;
  }
  function removeDoc(id, by) {
    const i = docs.findIndex(function (d) { return d.id === id && d.by === by; });
    if (i < 0) return;
    URL.revokeObjectURL(docs[i].url);
    docs.splice(i, 1);
    if (activeDocId === id) { activeDocId = null; document.querySelector('.view-btn[data-view="doc"]').disabled = true; if (currentView === "doc") setView("grid"); }
    renderFiles();
  }
  function renderFiles() {
    $("file-list").innerHTML = docs.map(function (d) {
      return '<li><span><span class="f-name">' + esc(d.name) + '</span><span class="f-meta">' + esc(fmtBytes(d.size)) + " · shared by " + esc(d.by === myId ? "you" : d.byName) + "</span></span>" +
        '<span class="row"><button type="button" class="btn btn-outline btn-sm" data-open="' + esc(d.id) + '">Open</button>' +
        (d.by === myId ? '<button type="button" class="btn btn-outline btn-sm" data-remove="' + esc(d.id) + '" aria-label="Stop sharing ' + esc(d.name) + '">Remove</button>' : "") +
        "</span></li>";
    }).join("") || '<li class="muted">No files shared yet.</li>';
  }
  $("file-list").addEventListener("click", function (e) {
    const o = e.target.closest("[data-open]");
    if (o) openDoc(o.dataset.open);
    const r = e.target.closest("[data-remove]");
    if (r) { removeDoc(r.dataset.remove, myId); sendAll({ type: "doc-remove", id: r.dataset.remove }); }
  });
  function openDoc(id) {
    const d = docs.find(function (x) { return x.id === id; });
    if (!d) return;
    activeDocId = id;
    $("doc-title").textContent = d.name;
    $("doc-meta").textContent = fmtBytes(d.size) + " · " + (d.by === myId ? "shared by you" : "shared by " + d.byName);
    $("doc-download").href = d.url;
    $("doc-download").setAttribute("download", d.name);
    const view = $("doc-view");
    view.textContent = "";
    const kind = ALLOWED_MIME[d.mime];
    if (kind === "image") {
      const img = document.createElement("img");
      img.src = d.url; img.alt = d.name;
      view.appendChild(img);
    } else if (kind === "pdf") {
      const f = document.createElement("iframe");
      f.src = d.url; f.title = d.name;
      view.appendChild(f);
    } else {
      const pre = document.createElement("pre");
      pre.textContent = new TextDecoder().decode(d.buffer).slice(0, 500000);
      view.appendChild(pre);
    }
    document.querySelector('.view-btn[data-view="doc"]').disabled = false;
    setView("doc");
  }

  // =====================================================================
  // Join / leave
  // =====================================================================
  function join() {
    joined = true;
    $("lobby").hidden = true;
    $("room").hidden = false;
    $("site-header").hidden = true;
    $("room-code").textContent = code;
    document.title = "Meeting " + code + " — SmartShare Classroom";
    myTile = makeTile(myId, true);
    refreshLocalUI();
    renderFiles();
    systemChat("You joined as " + me.name);
    timerStart = Date.now();
    timerHandle = setInterval(function () {
      const s = Math.floor((Date.now() - timerStart) / 1000);
      const h = Math.floor(s / 3600), mm = String(Math.floor(s / 60) % 60).padStart(2, "0"), ss = String(s % 60).padStart(2, "0");
      $("room-timer").textContent = (h ? h + ":" : "") + mm + ":" + ss;
    }, 1000);
    const openP2P = function () {
      const opened = Signal.open(onMessage, function () {
        // First connect, and again after any reconnect: introduce ourselves to the room.
        signal({ type: "hello", state: stateMsg() });
      });
      if (!opened) SSC.toast("This browser can't connect tabs. You can still use the room on your own.");
      applyObserverUI();
    };
    if (LK.enabled) {
      LK.connect().catch(function (err) {
        console.warn("LiveKit failed, using peer-to-peer", err);
        if (!joined) return;
        if (/access/i.test(err.message)) { SSC.toast(err.message); leave(); return; }
        SSC.toast("Couldn't reach the media server. Connecting directly instead.");
        LK.close(); openP2P();
      });
    } else openP2P();
    announce("You joined meeting " + code);
    emit("joined");
    $("ctl-mic").focus();
    presence("join");
    clearInterval(presenceTimer);
    presenceTimer = setInterval(function () { presence("ping"); }, 60000);
  }

  // Attendance for scheduled meetings (lessons, Study Circles). The database records only the
  // signed-in user themselves and tells linked parents when a student joins or leaves.
  let presenceTimer = null;
  function presence(ev) {
    const A = window.SSCAuth, cfg = window.SSC_CONFIG;
    if (access.status !== "allowed" || !A || !A.session || !cfg) return;
    if (ev === "leave") { // must survive the page closing
      try {
        fetch(cfg.supabaseUrl + "/rest/v1/rpc/session_presence", {
          method: "POST", keepalive: true,
          headers: { apikey: cfg.supabaseKey, Authorization: "Bearer " + A.session.access_token, "Content-Type": "application/json" },
          body: JSON.stringify({ p_code: code, _event: "leave" })
        }).catch(function () {});
      } catch (e) {}
      return;
    }
    window.SSCDB.rpc("session_presence", { p_code: code, _event: ev }).catch(function () {});
  }

  function leave() {
    clearInterval(presenceTimer);
    presence("leave");
    Signal.close(); // the others are told we left
    LK.close();
    peers.forEach(function (p) { if (p.pc) { try { p.pc.close(); } catch (e) {} } });
    peers.clear();
    ["audio", "video", "screen"].forEach(stopTrack);
    docs.forEach(function (d) { URL.revokeObjectURL(d.url); });
    clearInterval(timerHandle);
    joined = false;
    $("room").hidden = true;
    $("site-header").hidden = false;
    $("ended").hidden = false;
    $("rejoin-link").href = "meeting.html?room=" + code;
    $("ended-title").focus();
  }
  window.addEventListener("pagehide", function () {
    if (joined) { presence("leave"); Signal.close(); LK.close(); }
    ["audio", "video", "screen"].forEach(stopTrack);
  });

  // ---------- Waiting room (host) ----------
  // People waiting are listed for the host, who lets each one in or not. The database keeps the decision.
  let waitPoll = null;
  function startWaitingPanel() {
    if (waitPoll || !window.SSCDB) return;
    const panel = document.createElement("section");
    panel.id = "waiting-panel"; panel.className = "waiting-panel"; panel.hidden = true;
    panel.setAttribute("aria-label", "People waiting to join");
    document.body.appendChild(panel);
    async function poll() {
      let rows = [];
      try { rows = await window.SSCDB.rpc("meeting_waiting", { p_code: code }); } catch (e) { return; }
      const before = panel.dataset.n || "0";
      panel.hidden = !rows.length;
      panel.dataset.n = String(rows.length);
      // Built with DOM nodes and textContent, so names are never parsed as HTML.
      panel.replaceChildren();
      if (rows.length) {
        const h = document.createElement("h2"); h.className = "h3"; h.textContent = "Waiting to join (" + rows.length + ")";
        const ul = document.createElement("ul");
        rows.forEach(function (r) {
          const li = document.createElement("li"), name = document.createElement("span"), acts = document.createElement("span");
          name.textContent = r.name || "Someone"; acts.className = "row";
          [["1", "Let in", "btn btn-primary btn-sm"], ["0", "Deny", "btn btn-outline btn-sm"]].forEach(function (x) {
            const b = document.createElement("button");
            b.type = "button"; b.className = x[2]; b.textContent = x[1]; b.dataset.admit = r.user_id; b.dataset.yes = x[0];
            acts.appendChild(b);
          });
          li.append(name, acts); ul.appendChild(li);
        });
        panel.append(h, ul);
      }
      if (rows.length > Number(before)) announce(rows.length === 1 ? "Someone is waiting to join" : rows.length + " people are waiting to join");
    }
    panel.addEventListener("click", async function (e) {
      const b = e.target.closest("[data-admit]"); if (!b) return;
      b.disabled = true;
      try { await window.SSCDB.rpc("admit_to_meeting", { p_code: code, _user: b.dataset.admit, _admit: b.dataset.yes === "1" }); }
      catch (err) { SSC.toast(err.message); }
      poll();
    });
    poll();
    waitPoll = setInterval(poll, 5000);
  }

  // ---------- Lobby ----------
  $("lobby-code").textContent = code;
  $("display-name").value = SSC.store("name") || "";
  $("role-select").value = cleanRole(SSC.store("role") || "Student");
  $("display-name").addEventListener("input", refreshLocalUI);
  $("lobby-mic").addEventListener("click", toggleMic);
  $("lobby-cam").addEventListener("click", toggleCam);
  $("lobby-form").addEventListener("submit", async function (e) {
    e.preventDefault();
    const name = cleanName($("display-name").value);
    if (!$("display-name").value.trim()) {
      $("name-error").textContent = "Please enter your name so others know who you are.";
      $("display-name").setAttribute("aria-invalid", "true");
      $("display-name").focus();
      return;
    }
    me.name = name;
    me.role = cleanRole($("role-select").value);
    SSC.store("name", name);
    SSC.store("role", me.role);
    await modeReady;
    if (Signal.mode === "online" && access.status !== "open" && access.status !== "allowed") { applyAccess(); return; }
    const box = $("lobby-consent");
    if (box && !box.hidden && window.SSCDB) {
      const yes = $("consent-check").checked;
      if (yes !== !!(access.meeting && access.meeting.consented)) {
        try { await window.SSCDB.rpc("give_recording_consent", { p_code: code, _consent: yes }); access.meeting.consented = yes; }
        catch (err) { SSC.toast(err.message); }
      }
    }
    join();
    if (access.host && access.meeting && access.meeting.waitingRoom) startWaitingPanel();
  });
  function copyLink() {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(inviteLink).then(function () { SSC.toast("Invite link copied"); }, function () { SSC.toast(inviteLink, 8000); });
    } else SSC.toast(inviteLink, 8000);
  }
  $("copy-link-lobby").addEventListener("click", copyLink);
  $("copy-link-room").addEventListener("click", copyLink);
  if (!navigator.mediaDevices) $("lobby-device-msg").textContent = "Camera and microphone need https or localhost. You can still join with chat, whiteboard and files.";

  // ---------- Room controls ----------
  $("ctl-mic").addEventListener("click", toggleMic);
  $("ctl-cam").addEventListener("click", toggleCam);
  $("ctl-share").addEventListener("click", toggleShare);
  $("ctl-board").addEventListener("click", function () { setView(currentView === "board" ? (presenterId ? "screen" : "grid") : "board"); });
  $("ctl-files").addEventListener("click", function () { togglePanel("files"); });
  $("ctl-chat").addEventListener("click", function () { togglePanel("chat"); });
  $("ctl-hand").addEventListener("click", function () {
    if (me.observer) {
      if (me.canSpeak) return;
      me.hand = true;
      sendAll({ type: "speak-request" });
      applyObserverUI();
      SSC.toast("Asked the professional for permission to speak.");
      broadcastState();
      return;
    }
    me.hand = !me.hand;
    refreshLocalUI();
    broadcastState();
    announce(me.hand ? "You raised your hand" : "You lowered your hand");
  });
  $("ctl-record").addEventListener("click", function () {
    SSC.toast("Recording needs a backend: a media server to capture the call and storage to keep it.");
  });
  $("ctl-leave").addEventListener("click", leave);
  document.querySelectorAll(".view-btn").forEach(function (b) {
    b.addEventListener("click", function () { if (!b.disabled) setView(b.dataset.view); });
  });
  $("ended-title").tabIndex = -1;
  $("people-list").addEventListener("click", async function (e) {
    const b = e.target.closest("[data-permit]"); if (!b) return;
    const p = peers.get(b.dataset.permit); if (!p) return;
    b.disabled = true;
    try {
      if (b.dataset.kind === "screen") {
        await LK.permit(p.id, b.dataset.allow === "1", "screen");
        p.canShare = b.dataset.allow === "1";
        SSC.toast(p.canShare ? p.name + " can share their screen now" : p.name + " can't share their screen");
      } else {
        await LK.permit(p.id, b.dataset.allow === "1");
        p.canSpeak = b.dataset.allow === "1"; p.wantsToSpeak = false;
        SSC.toast(p.canSpeak ? p.name + " can speak now" : p.name + " is muted");
      }
    } catch (err) { SSC.toast(err.message); }
    renderPeople();
  });

  // A narrow interface for add-ons. Identity of a message's sender always comes from the connection.
  window.SSCMeet = {
    on: function (kind, fn) { if (addons[kind]) addons[kind].push(fn); },
    sendAll: function (msg) { if (joined && msg && APP_TYPES.indexOf(msg.type) >= 0) sendAll(msg); },
    sendTo: function (id, msg) { const p = peers.get(id); if (joined && p && msg && APP_TYPES.indexOf(msg.type) >= 0) sendTo(p, msg); },
    peers: function () { return Array.from(peers.values()).map(function (p) { return { id: p.id, name: p.name, role: p.role, observer: !!p.observer, auth: p.auth || null }; }); },
    peerName: function (id) { const p = peers.get(id); return p ? p.name : "Someone"; },
    me: function () { return { id: myId, name: me.name, role: me.observer ? "Parent (observer)" : me.role, observer: me.observer, mic: me.mic, canSpeak: me.canSpeak }; },
    room: function () { return code; },
    joined: function () { return joined; },
    access: function () { return access; },
    micTrack: function () { return local.audio || null; },
    docs: function () { return docs.map(function (d) { return { id: d.id, name: d.name, mime: d.mime, buffer: d.buffer || null, url: d.url }; }); },
    // Volume of other people's original voices (0 to 1), for "mute original audio while listening to translations".
    setOriginalVolume: function (v) {
      document.querySelectorAll('#room .tile video:not(.mirror), #room audio').forEach(function (el) { el.volume = Math.max(0, Math.min(1, v)); });
    },
    systemChat: function (t) { systemChat(String(t).slice(0, 300)); },
    togglePanel: function (name) { if (TABS.indexOf(name) >= 0) togglePanel(name); },
    openPanel: function (name) { if (TABS.indexOf(name) >= 0) openPanel(name); },
    announce: function (t) { announce(String(t).slice(0, 300)); },
    isHost: function () { return !!access.host; },
    // Server-checked identity of a participant (null in same-browser test mode).
    auth: function (p) { return (p && p.auth) || null; },
    myUid: function () { return (window.SSCAuth && SSCAuth.user && SSCAuth.user.id) || null; },
    myName: function () { return me.name; },
    isObserver: function () { return !!me.observer; },
    setView: function (v) { setView(v); },
    view: function () { return currentView; },
    // Teaching Studio: the host shares a prepared file (PDF, image or text) exactly like "Share a file".
    shareFile: function (name, mime, buffer) {
      if (!joined || !access.host || blocked("files", "File sharing")) return false;
      if (!ALLOWED_MIME[mime] || !(buffer instanceof ArrayBuffer) || buffer.byteLength > MAX_FILE_BYTES) { SSC.toast("Only PDF, image and text files up to 10 MB can be shared in a meeting."); return false; }
      const doc = addDoc({ id: newDocId(), name: String(name || "file").slice(0, 120), mime: mime, size: buffer.byteLength, buffer: buffer, by: myId, byName: me.name });
      peers.forEach(function (p) { if (LK.room || (p.dc && p.dc.readyState === "open")) queueDoc(p, doc); });
      openDoc(doc.id); announce("You shared " + doc.name);
      return true;
    },
    // The host loads a saved board: it replaces the shared whiteboard for everyone.
    loadBoard: function (strokes) {
      if (!joined || !access.host || !Array.isArray(strokes)) return false;
      board.clear(); sendAll({ type: "board-clear" });
      strokes.filter(Whiteboard.validStroke).slice(0, 5000).forEach(function (s) { const c = Object.assign({}, s, { by: myId }); board.addRemote(c); sendAll({ type: "stroke", stroke: c }); });
      setView("board"); return true;
    }
  };

  refreshLocalUI();
  modeReady.then(checkAccess);
  // Prefill the name of a signed-in user.
  if (window.SSCAuth && SSCAuth.user && !$("display-name").value) {
    const meta = SSCAuth.user.user_metadata || {};
    $("display-name").value = (meta.full_name || meta.name || "").slice(0, 40);
    refreshLocalUI();
  }
})();

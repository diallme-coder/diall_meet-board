/* SmartShare Classroom — meeting room.
 *
 * WORKS NOW (browser only):
 *   - Camera / microphone capture with mute, screen sharing (getUserMedia / getDisplayMedia)
 *   - Peer-to-peer WebRTC audio/video/screen between tabs on the same device
 *   - Chat, whiteboard, raise hand, document sharing between those tabs
 *
 * NEEDS BACKEND:
 *   Signaling here uses BroadcastChannel, which only reaches tabs of the same browser.
 *   Swap `Signal` for a WebSocket client (see README "Backend integration plan") and add
 *   STUN/TURN servers to ICE_SERVERS to let people join from other devices.
 */
(function () {
  "use strict";

  const ICE_SERVERS = []; // e.g. [{ urls: "stun:stun.example.org" }, { urls: "turn:turn.example.org", username, credential }]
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
  const inviteLink = location.origin + location.pathname + "?room=" + code;

  // ---------- Identity ----------
  const myId = (function () {
    const b = new Uint8Array(8);
    crypto.getRandomValues(b);
    return Array.from(b, function (x) { return x.toString(16).padStart(2, "0"); }).join("");
  })();
  const me = { id: myId, name: "", role: "Student", mic: false, cam: false, hand: false, sharing: false };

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
  function cleanRole(r) { return ["Student", "Tutor", "Professional", "Guest"].indexOf(r) >= 0 ? r : "Guest"; }
  function fmtBytes(n) { return n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / 1048576).toFixed(1) + " MB"; }
  function icon(name) { return '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#' + name + '"/></svg>'; }

  // =====================================================================
  // Signaling (BroadcastChannel). Replace with WebSocket for cross-device.
  // =====================================================================
  const Signal = (function () {
    let ch = null;
    return {
      open: function (onMessage) {
        if (!("BroadcastChannel" in window)) return false;
        ch = new BroadcastChannel("ssc-room-" + code);
        ch.onmessage = function (e) {
          const m = e.data;
          if (!m || typeof m !== "object" || typeof m.from !== "string" || m.from === myId) return;
          if (m.to && m.to !== myId) return;
          onMessage(m);
        };
        return true;
      },
      send: function (msg) {
        if (!ch) return;
        msg.from = myId;
        try { ch.postMessage(msg); } catch (err) { console.warn("Signal send failed", err); }
      },
      close: function () { if (ch) ch.close(); ch = null; }
    };
  })();
  const send = Signal.send;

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

  async function toggleMic() {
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
            pc: null, pending: [], camStream: new MediaStream(), screenStream: new MediaStream(), tile: null };
      peers.set(id, p);
    }
    if (info) applyState(p, info);
    if (!p.tile && joined) p.tile = makeTile(p.id, false);
    return p;
  }
  function applyState(p, s) {
    if (!s || typeof s !== "object") return;
    if ("name" in s) p.name = cleanName(s.name);
    if ("role" in s) p.role = cleanRole(s.role);
    ["mic", "cam", "hand", "sharing"].forEach(function (k) { if (k in s) p[k] = !!s[k]; });
  }

  function attachLocal(pc) {
    const t = pc.getTransceivers();
    if (t.length < 3) return;
    t[0].sender.replaceTrack(local.audio || null).catch(function () {});
    t[1].sender.replaceTrack(local.video || null).catch(function () {});
    t[2].sender.replaceTrack(local.screen || null).catch(function () {});
  }
  function pushTracks() { peers.forEach(function (p) { if (p.pc) attachLocal(p.pc); }); }

  function createPC(peer, initiator) {
    if (peer.pc) { try { peer.pc.close(); } catch (e) {} }
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    peer.pc = pc;
    peer.camStream = new MediaStream();
    peer.screenStream = new MediaStream();
    pc.onicecandidate = function (e) {
      if (e.candidate) send({ type: "signal", to: peer.id, candidate: e.candidate.toJSON() });
    };
    pc.ontrack = function (e) {
      const idx = pc.getTransceivers().indexOf(e.transceiver);
      if (idx === 2) peer.screenStream.addTrack(e.track);
      else peer.camStream.addTrack(e.track);
      updateTile(peer);
      if (peer.sharing) pickPresenter();
    };
    pc.onconnectionstatechange = function () {
      if (pc.connectionState === "failed") SSC.toast("Connection to " + peer.name + " failed.");
    };
    if (initiator) {
      pc.addTransceiver("audio", { direction: "sendrecv" });
      pc.addTransceiver("video", { direction: "sendrecv" });
      pc.addTransceiver("video", { direction: "sendrecv" });
      attachLocal(pc);
    }
    return pc;
  }

  async function callPeer(peer) {
    const pc = createPC(peer, true);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    send({ type: "signal", to: peer.id, sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
  }

  async function flushCandidates(peer) {
    const list = peer.pending.splice(0);
    for (const c of list) { try { await peer.pc.addIceCandidate(c); } catch (e) {} }
  }

  async function onSignal(m) {
    const peer = ensurePeer(m.from);
    try {
      if (m.sdp && typeof m.sdp.sdp === "string") {
        if (m.sdp.type === "offer") {
          const pc = createPC(peer, false);
          await pc.setRemoteDescription(m.sdp);
          pc.getTransceivers().forEach(function (t) { t.direction = "sendrecv"; });
          attachLocal(pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          send({ type: "signal", to: peer.id, sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
          await flushCandidates(peer);
        } else if (m.sdp.type === "answer" && peer.pc) {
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
    if (p.pc) { try { p.pc.close(); } catch (e) {} }
    if (p.tile) p.tile.remove();
    peers.delete(id);
    if (presenterId === id) { presenterId = null; pickPresenter(); }
    renderPeople();
    systemChat(p.name + " left");
    announce(p.name + " left the meeting");
  }

  // =====================================================================
  // Messages
  // =====================================================================
  function stateMsg() {
    return { name: me.name, role: me.role, mic: me.mic, cam: me.cam, hand: me.hand, sharing: me.sharing };
  }
  function broadcastState() { if (joined) send({ type: "state", state: stateMsg() }); }

  function onMessage(m) {
    if (!joined) return;
    switch (m.type) {
      case "hello": {
        const p = ensurePeer(m.from, m.state);
        renderPeople();
        updateTile(p);
        systemChat(p.name + " joined");
        announce(p.name + " joined the meeting");
        send({ type: "welcome", to: m.from, state: stateMsg() });
        // Existing participants send what a newcomer needs.
        if (!board.isEmpty()) send({ type: "board-state", to: m.from, strokes: board.getState() });
        docs.filter(function (d) { return d.by === myId; }).forEach(function (d) {
          send({ type: "doc", to: m.from, doc: { id: d.id, name: d.name, mime: d.mime, size: d.size, buffer: d.buffer, byName: me.name } });
        });
        callPeer(p).catch(function (err) { console.warn(err); });
        break;
      }
      case "welcome": {
        const p = ensurePeer(m.from, m.state);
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
      case "board-state": if (board.isEmpty()) board.setState(m.strokes); break;
      case "doc": receiveDoc(m.from, m.doc); break;
      case "doc-remove": removeDoc(m.id, m.from); break;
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
    tile.setAttribute("aria-label", info.name + (isMe ? " (you)" : "") + ", " + (info.cam ? "camera on" : "camera off") + ", " + (info.mic ? "microphone on" : "muted") + (info.hand ? ", hand raised" : ""));
    return v;
  }
  function updateTile(p) {
    if (!p.tile) { if (!joined) return; p.tile = makeTile(p.id, false); }
    const v = paintTile(p.tile, p, false);
    if (v.srcObject !== p.camStream) v.srcObject = p.camStream;
    v.play().catch(function () {});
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
    list.innerHTML = all.map(function (p) {
      return '<li><span class="avatar" aria-hidden="true">' + esc(initials(p.name)) + "</span>" +
        '<span class="p-name">' + esc(p.name) + (p.me ? " (you)" : "") + '<span class="p-role">' + esc(p.role) + "</span></span>" +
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
    document.querySelectorAll(".view-btn").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.view === view));
    });
    $("ctl-board").setAttribute("aria-pressed", String(view === "board"));
  }

  // =====================================================================
  // Side panel
  // =====================================================================
  const TABS = ["chat", "people", "files", "info"];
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

  // Arrow-key navigation between tabs (WAI-ARIA tabs pattern).
  document.querySelector(".side-tabs").addEventListener("keydown", function (e) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const i = TABS.findIndex(function (t) { return $("tab-" + t).getAttribute("aria-selected") === "true"; });
    const next = TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length];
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
    if (!text) return;
    const ts = Date.now();
    send({ type: "chat", text: text, ts: ts });
    addChat(me.name, text, true, ts);
    input.value = "";
  });

  // =====================================================================
  // Whiteboard
  // =====================================================================
  const board = Whiteboard.create($("board"), {
    author: myId,
    onStroke: function (s) { send({ type: "stroke", stroke: s }); }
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
    if (id) send({ type: "board-remove", id: id });
  });
  $("board-clear").addEventListener("click", function () {
    if (!window.confirm("Clear the whiteboard for everyone?")) return;
    board.clear();
    send({ type: "board-clear" });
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
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const mime = mimeFor(file);
    if (!mime) { SSC.toast("That file type isn't supported. Use PDF, an image, or a text file."); return; }
    if (file.size > MAX_FILE_BYTES) { SSC.toast("Files must be 10 MB or smaller."); return; }
    const buffer = await file.arrayBuffer();
    const doc = addDoc({ id: newDocId(), name: file.name.slice(0, 120), mime: mime, size: file.size, buffer: buffer, by: myId, byName: me.name });
    send({ type: "doc", doc: { id: doc.id, name: doc.name, mime: doc.mime, size: doc.size, buffer: buffer, byName: me.name } });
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
    if (r) { removeDoc(r.dataset.remove, myId); send({ type: "doc-remove", id: r.dataset.remove }); }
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
    if (!Signal.open(onMessage)) SSC.toast("This browser can't connect tabs. You can still use the room on your own.");
    send({ type: "hello", state: stateMsg() });
    announce("You joined meeting " + code);
    $("ctl-mic").focus();
  }

  function leave() {
    send({ type: "bye" });
    Signal.close();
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
    if (joined) send({ type: "bye" });
    ["audio", "video", "screen"].forEach(stopTrack);
  });

  // ---------- Lobby ----------
  $("lobby-code").textContent = code;
  $("display-name").value = SSC.store("name") || "";
  $("role-select").value = SSC.store("role") || "Student";
  $("display-name").addEventListener("input", refreshLocalUI);
  $("lobby-mic").addEventListener("click", toggleMic);
  $("lobby-cam").addEventListener("click", toggleCam);
  $("lobby-form").addEventListener("submit", function (e) {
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
    join();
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

  refreshLocalUI();
})();

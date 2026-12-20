/* Passkeys: a phishing-resistant check for privileged actions (Super Admin tools).
 * The browser signs a one-time challenge for this exact site; our server checks the signature.
 * A passkey made on one web address works only there (preview and live site have separate passkeys). */
(function () {
  "use strict";
  const S = window.SSCServer;
  const b64u = {
    enc: function (buf) { const b = new Uint8Array(buf); let s = ""; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); },
    dec: function (s) { s = String(s).replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out.buffer; }
  };
  function supported() { return !!(window.PublicKeyCredential && navigator.credentials && navigator.credentials.create); }
  function friendly(err) {
    if (!err) return "The passkey check didn't finish.";
    if (err.name === "NotAllowedError") return "The passkey check was cancelled or timed out.";
    if (err.name === "InvalidStateError") return "This device already has a passkey for your account.";
    if (err.name === "SecurityError") return "Passkeys need the site's secure address (https).";
    return err.message || "The passkey check didn't finish.";
  }

  async function register(name) {
    if (!supported()) throw new Error("This browser can't use passkeys. Try an up-to-date Chrome, Edge, Safari or Firefox.");
    const o = await S.call("/api/passkeys/register/options", { json: {} });
    let cred;
    try {
      cred = await navigator.credentials.create({ publicKey: {
        challenge: b64u.dec(o.challenge), rp: o.rp, user: { id: b64u.dec(o.user.id), name: o.user.name, displayName: o.user.displayName },
        pubKeyCredParams: o.pubKeyCredParams, authenticatorSelection: o.authenticatorSelection, attestation: o.attestation, timeout: o.timeout,
        excludeCredentials: (o.excludeCredentials || []).map(function (c) { return { type: "public-key", id: b64u.dec(c.id) }; })
      } });
    } catch (e) { throw new Error(friendly(e)); }
    await S.call("/api/passkeys/register/verify", { json: { name: name || "", response: {
      clientDataJSON: b64u.enc(cred.response.clientDataJSON), attestationObject: b64u.enc(cred.response.attestationObject) } } });
    return true;
  }

  async function assert() {
    const o = await S.call("/api/passkeys/stepup/options", { json: {} });
    let cred;
    try {
      cred = await navigator.credentials.get({ publicKey: {
        challenge: b64u.dec(o.challenge), rpId: o.rpId, userVerification: o.userVerification, timeout: o.timeout,
        allowCredentials: o.allowCredentials.map(function (c) { return { type: "public-key", id: b64u.dec(c.id) }; })
      } });
    } catch (e) { throw new Error(friendly(e)); }
    return S.call("/api/passkeys/stepup/verify", { json: { id: cred.id, response: {
      clientDataJSON: b64u.enc(cred.response.clientDataJSON), authenticatorData: b64u.enc(cred.response.authenticatorData), signature: b64u.enc(cred.response.signature) } } });
  }

  // Ask the person to confirm with their passkey. The browser prompt opens from their click (Safari requires that).
  // Resolves true when the check passed, false when they cancel.
  function stepUp(reason) {
    return new Promise(function (resolve) {
      const d = document.createElement("dialog");
      d.className = "stepup-dialog";
      d.setAttribute("aria-labelledby", "su-title");
      d.innerHTML = '<div class="dialog-body"><h2 id="su-title">Confirm it\'s you</h2>' +
        "<p>" + SSC.esc(reason || "This is a privileged action.") + " Use the passkey on this device (fingerprint, face, PIN or security key). The check lasts a few minutes.</p>" +
        '<p class="su-msg" role="alert" hidden></p>' +
        '<div class="dialog-actions"><button class="btn btn-outline" type="button" data-su="cancel">Cancel</button><button class="btn btn-primary" type="button" data-su="go">Use passkey</button></div>' +
        '<p class="hint mb-0">No passkey yet? Add one in <a href="#account/passkeys" data-su="cancel">Account &amp; security</a>.</p></div>';
      document.body.appendChild(d);
      const done = function (v) { d.close(); d.remove(); resolve(v); };
      d.addEventListener("cancel", function (e) { e.preventDefault(); done(false); });
      d.addEventListener("click", async function (e) {
        const b = e.target.closest("[data-su]");
        if (!b) return;
        if (b.dataset.su === "cancel") return done(false);
        b.disabled = true;
        const msg = d.querySelector(".su-msg");
        try { await assert(); done(true); }
        catch (err) { msg.textContent = err.message; msg.hidden = false; b.disabled = false; }
      });
      d.showModal();
      d.querySelector('[data-su="go"]').focus();
    });
  }

  window.SSCPasskeys = { supported: supported, register: register, stepUp: stepUp };
})();

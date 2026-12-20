/* Passkeys (WebAuthn) for privileged step-up. Registration and assertion verification with Node's crypto only.
 * Phishing resistance comes from the browser binding each signature to the site's origin and RP ID,
 * which we check here together with the challenge, user presence and user verification. */
"use strict";
const crypto = require("crypto");

const b64u = {
  enc: (buf) => Buffer.from(buf).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_"),
  dec: (s) => Buffer.from(String(s).replace(/-/g, "+").replace(/_/g, "/"), "base64")
};

// ---------- minimal CBOR decoder (what attestation objects and COSE keys use) ----------
function cborDecode(buf) {
  let pos = 0;
  function readLen(info) {
    if (info < 24) return info;
    if (info === 24) return buf[pos++];
    if (info === 25) { const v = buf.readUInt16BE(pos); pos += 2; return v; }
    if (info === 26) { const v = buf.readUInt32BE(pos); pos += 4; return v; }
    if (info === 27) { const v = Number(buf.readBigUInt64BE(pos)); pos += 8; return v; }
    throw new Error("CBOR: indefinite lengths not supported");
  }
  function item(depth) {
    if (depth > 16) throw new Error("CBOR: too deep");
    if (pos >= buf.length) throw new Error("CBOR: truncated");
    const b = buf[pos++], major = b >> 5, info = b & 31;
    switch (major) {
      case 0: return readLen(info);
      case 1: return -1 - readLen(info);
      case 2: { const n = readLen(info); if (pos + n > buf.length) throw new Error("CBOR: truncated"); const v = buf.subarray(pos, pos + n); pos += n; return Buffer.from(v); }
      case 3: { const n = readLen(info); if (pos + n > buf.length) throw new Error("CBOR: truncated"); const v = buf.toString("utf8", pos, pos + n); pos += n; return v; }
      case 4: { const n = readLen(info); if (n > 1000) throw new Error("CBOR: too long"); const a = []; for (let i = 0; i < n; i++) a.push(item(depth + 1)); return a; }
      case 5: { const n = readLen(info); if (n > 1000) throw new Error("CBOR: too long"); const m = new Map(); for (let i = 0; i < n; i++) { const k = item(depth + 1); m.set(k, item(depth + 1)); } return m; }
      case 6: readLen(info); return item(depth + 1);
      case 7: if (info === 20) return false; if (info === 21) return true; if (info === 22 || info === 23) return null; throw new Error("CBOR: unsupported simple value");
    }
    throw new Error("CBOR: bad item");
  }
  const v = item(0);
  return { value: v, length: pos };
}

// ---------- authenticator data ----------
function parseAuthData(buf) {
  if (buf.length < 37) throw new Error("authenticator data too short");
  const out = { rpIdHash: buf.subarray(0, 32), flags: buf[32], signCount: buf.readUInt32BE(33) };
  out.up = !!(out.flags & 0x01); out.uv = !!(out.flags & 0x04); out.at = !!(out.flags & 0x40);
  if (out.at) {
    let p = 37 + 16; // aaguid
    const len = buf.readUInt16BE(p); p += 2;
    out.credentialId = buf.subarray(p, p + len); p += len;
    const cose = cborDecode(buf.subarray(p));
    out.coseKey = cose.value;
  }
  return out;
}

// COSE key -> { alg, spki (base64 DER) }
function coseToKey(cose) {
  if (!(cose instanceof Map)) throw new Error("bad key");
  const kty = cose.get(1), alg = cose.get(3);
  let jwk;
  if (kty === 2 && alg === -7 && cose.get(-1) === 1) jwk = { kty: "EC", crv: "P-256", x: b64u.enc(cose.get(-2)), y: b64u.enc(cose.get(-3)) };
  else if (kty === 3 && alg === -257) jwk = { kty: "RSA", n: b64u.enc(cose.get(-1)), e: b64u.enc(cose.get(-2)) };
  else if (kty === 1 && alg === -8 && cose.get(-1) === 6) jwk = { kty: "OKP", crv: "Ed25519", x: b64u.enc(cose.get(-2)) };
  else throw new Error("unsupported passkey type");
  const key = crypto.createPublicKey({ key: jwk, format: "jwk" });
  return { alg, spki: key.export({ type: "spki", format: "der" }).toString("base64") };
}

function checkClientData(clientDataJSON, type, challenge, origins) {
  let cd;
  try { cd = JSON.parse(Buffer.from(clientDataJSON).toString("utf8")); } catch (e) { throw new Error("bad client data"); }
  if (cd.type !== type) throw new Error("wrong ceremony type");
  if (cd.challenge !== challenge) throw new Error("challenge mismatch");
  if (!origins.includes(cd.origin)) throw new Error("origin not allowed");
  if (cd.crossOrigin === true) throw new Error("cross-origin use not allowed");
  return cd;
}

// Registration: returns { credentialId, publicKey, alg, signCount }.
function verifyRegistration({ clientDataJSON, attestationObject }, { challenge, origins, rpId }) {
  const cdj = b64u.dec(clientDataJSON);
  checkClientData(cdj, "webauthn.create", challenge, origins);
  const att = cborDecode(b64u.dec(attestationObject)).value;
  if (!(att instanceof Map) || !Buffer.isBuffer(att.get("authData"))) throw new Error("bad attestation");
  const ad = parseAuthData(att.get("authData"));
  if (!crypto.timingSafeEqual(ad.rpIdHash, crypto.createHash("sha256").update(rpId).digest())) throw new Error("wrong site (RP ID)");
  if (!ad.up) throw new Error("user presence missing");
  if (!ad.uv) throw new Error("user verification (PIN or biometric) missing");
  if (!ad.at || !ad.credentialId) throw new Error("no credential in attestation");
  const k = coseToKey(ad.coseKey);
  return { credentialId: b64u.enc(ad.credentialId), publicKey: k.spki, alg: k.alg, signCount: ad.signCount };
}

// Assertion: returns { signCount } when the signature is valid.
function verifyAssertion({ clientDataJSON, authenticatorData, signature }, { challenge, origins, rpId, publicKey, alg, storedCount }) {
  const cdj = b64u.dec(clientDataJSON);
  checkClientData(cdj, "webauthn.get", challenge, origins);
  const adBuf = b64u.dec(authenticatorData);
  const ad = parseAuthData(adBuf);
  if (!crypto.timingSafeEqual(ad.rpIdHash, crypto.createHash("sha256").update(rpId).digest())) throw new Error("wrong site (RP ID)");
  if (!ad.up) throw new Error("user presence missing");
  if (!ad.uv) throw new Error("user verification (PIN or biometric) missing");
  const data = Buffer.concat([adBuf, crypto.createHash("sha256").update(cdj).digest()]);
  const key = crypto.createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" });
  const sig = b64u.dec(signature);
  const ok = alg === -8 ? crypto.verify(null, data, key, sig) : crypto.verify("sha256", data, key, sig);
  if (!ok) throw new Error("signature invalid");
  if (storedCount > 0 && ad.signCount > 0 && ad.signCount <= storedCount) throw new Error("passkey counter went backwards (possible clone)");
  return { signCount: ad.signCount };
}

// One-time challenges kept in memory for 5 minutes.
const challenges = new Map();
function newChallenge(key) {
  const c = b64u.enc(crypto.randomBytes(32));
  challenges.set(key, { c, exp: Date.now() + 5 * 60 * 1000 });
  return c;
}
function useChallenge(key) {
  const v = challenges.get(key);
  challenges.delete(key);
  return v && v.exp > Date.now() ? v.c : null;
}
setInterval(() => { const now = Date.now(); challenges.forEach((v, k) => { if (v.exp < now) challenges.delete(k); }); }, 60 * 1000).unref();

module.exports = { b64u, cborDecode, parseAuthData, coseToKey, verifyRegistration, verifyAssertion, newChallenge, useChallenge };

"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const wa = require("../../lib/webauthn");
const { authenticator } = require("./helpers");

const rpId = "diallmeet-board.vercel.app", origin = "https://" + rpId;

function register(a) {
  const challenge = wa.newChallenge("t1");
  const resp = a.create({ challenge, origin });
  return wa.verifyRegistration(resp, { challenge: wa.useChallenge("t1"), origins: [origin], rpId });
}

test("registers a passkey and verifies a sign-in with it", () => {
  const a = authenticator(rpId);
  const reg = register(a);
  assert.equal(reg.credentialId, a.credId);
  assert.equal(reg.alg, -7);
  const challenge = wa.newChallenge("s1");
  const v = wa.verifyAssertion(a.get({ challenge, origin }), { challenge, origins: [origin], rpId, publicKey: reg.publicKey, alg: reg.alg, storedCount: 0 });
  assert.equal(v.signCount, 1);
});

test("refuses a passkey answer for another site (phishing page)", () => {
  const a = authenticator(rpId);
  const reg = register(a);
  const challenge = "abc";
  assert.throws(() => wa.verifyAssertion(a.get({ challenge, origin: "https://diallmeet-board.vercel.app.evil.example" }),
    { challenge, origins: [origin], rpId, publicKey: reg.publicKey, alg: -7, storedCount: 0 }), /origin/);
  const evil = authenticator("evil.example");
  assert.throws(() => wa.verifyRegistration(evil.create({ challenge, origin }), { challenge, origins: [origin], rpId }), /RP ID/);
});

test("refuses a replayed or wrong challenge", () => {
  const a = authenticator(rpId);
  const reg = register(a);
  const resp = a.get({ challenge: "old-challenge", origin });
  assert.throws(() => wa.verifyAssertion(resp, { challenge: "new-challenge", origins: [origin], rpId, publicKey: reg.publicKey, alg: -7, storedCount: 0 }), /challenge/);
  wa.newChallenge("once");
  assert.ok(wa.useChallenge("once"));
  assert.equal(wa.useChallenge("once"), null, "a challenge can be used only once");
});

test("requires user verification (PIN or biometric)", () => {
  const a = authenticator(rpId);
  assert.throws(() => wa.verifyRegistration(a.create({ challenge: "c", origin, uv: false }), { challenge: "c", origins: [origin], rpId }), /verification/);
  const reg = register(a);
  assert.throws(() => wa.verifyAssertion(a.get({ challenge: "c", origin, uv: false }), { challenge: "c", origins: [origin], rpId, publicKey: reg.publicKey, alg: -7, storedCount: 0 }), /verification/);
});

test("detects a cloned passkey by its counter", () => {
  const a = authenticator(rpId);
  const reg = register(a);
  assert.throws(() => wa.verifyAssertion(a.get({ challenge: "c", origin, counter: 3 }), { challenge: "c", origins: [origin], rpId, publicKey: reg.publicKey, alg: -7, storedCount: 5 }), /counter/);
});

test("refuses a forged signature", () => {
  const a = authenticator(rpId), b = authenticator(rpId);
  const reg = register(a);
  assert.throws(() => wa.verifyAssertion(b.get({ challenge: "c", origin }), { challenge: "c", origins: [origin], rpId, publicKey: reg.publicKey, alg: -7, storedCount: 0 }), /signature/);
});

test("CBOR decoder rejects truncated and oversized input", () => {
  assert.throws(() => wa.cborDecode(Buffer.from([0x5a, 0xff, 0xff, 0xff, 0xff])), /truncated/);
  assert.throws(() => wa.cborDecode(Buffer.from([0x9a, 0x00, 0x10, 0x00, 0x00])), /too long/);
});

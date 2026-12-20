"use strict";
// Test helpers: a tiny CBOR encoder, a ZIP writer and a fake authenticator.
const crypto = require("crypto");
const zlib = require("zlib");

function cbor(v) {
  const head = (major, n) => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    if (n < 65536) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b; }
    const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(n, 1); return b;
  };
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === "string") { const b = Buffer.from(v); return Buffer.concat([head(3, b.length), b]); }
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length)].concat(v.map(cbor)));
  if (v instanceof Map) { const parts = [head(5, v.size)]; v.forEach((val, k) => { parts.push(cbor(k), cbor(val)); }); return Buffer.concat(parts); }
  throw new Error("cbor: unsupported");
}

// files: [{ name, data: Buffer, deflate? }]
function zip(files) {
  const locals = [], centrals = [];
  let off = 0;
  for (const f of files) {
    const name = Buffer.from(f.name), raw = Buffer.from(f.data);
    const comp = f.deflate ? zlib.deflateRawSync(raw) : raw;
    const crc = zlib.crc32 ? zlib.crc32(raw) : 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(f.deflate ? 8 : 0, 8);
    lh.writeUInt32LE(crc >>> 0, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(f.deflate ? 8 : 0, 10);
    ch.writeUInt32LE(crc >>> 0, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, name, comp); centrals.push(ch, name);
    off += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat(locals.concat([cd, end]));
}

const b64u = (b) => Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

// A software passkey (P-256) that answers create() and get() like a browser would.
function authenticator(rpId) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const credId = crypto.randomBytes(16);
  let count = 0;
  const rpHash = () => crypto.createHash("sha256").update(rpId).digest();
  return {
    credId: b64u(credId),
    create({ challenge, origin, uv = true, flags }) {
      const cose = new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, "base64url")], [-3, Buffer.from(jwk.y, "base64url")]]);
      const len = Buffer.alloc(2); len.writeUInt16BE(credId.length);
      const cnt = Buffer.alloc(4); cnt.writeUInt32BE(count);
      const authData = Buffer.concat([rpHash(), Buffer.from([flags !== undefined ? flags : (0x01 | (uv ? 0x04 : 0) | 0x40)]), cnt, Buffer.alloc(16), len, credId, cbor(cose)]);
      const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge, origin, crossOrigin: false }));
      const attestationObject = cbor(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
      return { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(attestationObject) };
    },
    get({ challenge, origin, uv = true, counter }) {
      count = counter !== undefined ? counter : count + 1;
      const cnt = Buffer.alloc(4); cnt.writeUInt32BE(count);
      const authData = Buffer.concat([rpHash(), Buffer.from([0x01 | (uv ? 0x04 : 0)]), cnt]);
      const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin }));
      const sig = crypto.sign("sha256", Buffer.concat([authData, crypto.createHash("sha256").update(clientDataJSON).digest()]), privateKey);
      return { clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authData), signature: b64u(sig) };
    }
  };
}

module.exports = { cbor, zip, b64u, authenticator };

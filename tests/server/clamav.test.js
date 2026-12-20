"use strict";
// Starts a private clamd with a test signature and checks that uploads are scanned for real.
// Skipped when clamd isn't installed. In production, clamd uses the full ClamAV signature set.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), net = require("net");

const has = spawnSync("sh", ["-c", "command -v clamd"]).status === 0;
const EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

test("ClamAV blocks a known-bad file and passes a clean one", { skip: !has && "clamd not installed", timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clam-"));
  const port = 33100 + Math.floor(Math.random() * 500);
  fs.writeFileSync(path.join(dir, "test.ndb"), "SSC.Test.EICAR:0:*:" + Buffer.from("EICAR-STANDARD-ANTIVIRUS-TEST-FILE").toString("hex") + "\n");
  const conf = path.join(dir, "clamd.conf");
  fs.writeFileSync(conf, ["TCPSocket " + port, "TCPAddr 127.0.0.1", "DatabaseDirectory " + dir, "Foreground yes", "LogFile " + path.join(dir, "log"), "User " + os.userInfo().username].join("\n") + "\n");
  const clamd = spawn("clamd", ["-c", conf], { stdio: "ignore" });
  try {
    for (let i = 0; i < 100; i++) {
      const up = await new Promise((r) => { const s = net.connect(port, "127.0.0.1", () => { s.end(); r(true); }); s.on("error", () => r(false)); });
      if (up) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    process.env.CLAMD_HOST = "127.0.0.1"; process.env.CLAMD_PORT = String(port);
    delete require.cache[require.resolve("../../lib/uploads")];
    const up = require("../../lib/uploads");
    assert.equal((await up.scannerStatus()).state, "ready");
    const bad = await up.scan(Buffer.from(EICAR));
    assert.equal(bad.clean, false);
    assert.match(bad.signature, /SSC\.Test\.EICAR/);
    const good = await up.scan(Buffer.from("A normal homework answer.\n"));
    assert.equal(good.clean, true);
    // Larger than one 64 KB chunk, with the bad bytes at the end.
    const big = await up.scan(Buffer.concat([Buffer.alloc(300 * 1024, 0x61), Buffer.from(EICAR)]));
    assert.equal(big.clean, false);
  } finally {
    clamd.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

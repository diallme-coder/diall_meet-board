"use strict";
// AI Tutor through the official Anthropic SDK: start-up connection check, prompts (grade level, language,
// Study Circle context, follow-ups), privacy (contact details removed, anonymous user id, key never returned),
// gates (sign-in, parental controls, circle membership, daily limit), retries, configuration errors,
// the daily budget, cost records and the staff status page. Anthropic and Supabase are local fakes.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const { spawn } = require("child_process");
const path = require("path");
const AI = require("../../lib/ai");

const BASEPORT = 26000 + Math.floor(Math.random() * 700);
const KEY = "sk-ant-test-0123456789abcdefghijklmnop";
const SECRET = "test-server-secret-0123456789abcdef-0123456789";
const STUDENT = "11111111-1111-4111-8111-111111111111", KID = "22222222-2222-4222-8222-222222222222";
const CIRCLE = "33333333-3333-4333-8333-333333333333", OTHER_CIRCLE = "44444444-4444-4444-8444-444444444444";
const tok = (sub, extra) => "Bearer eyJhbGciOiJIUzI1NiJ9." + Buffer.from(JSON.stringify(Object.assign({ sub, role: "authenticated" }, extra || {}))).toString("base64url") + ".signaturepart-signaturepart";
let ipn = 0;
const ip = () => "198.51.100." + (++ipn % 250);

function fakes(port, mode) {
  const st = { calls: [], rpc: [], models: 0, fail529: 0 };
  const anthropic = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => b += c); req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      const key = req.headers["x-api-key"] || String(req.headers.authorization || "").replace(/^Bearer /, "");
      if (mode === "badkey" || key !== KEY) { res.statusCode = 401; return res.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } })); }
      if (req.url.startsWith("/v1/models/")) {
        st.models++; st.modelHeaders = req.headers;
        if (mode === "nomodel") { res.statusCode = 404; return res.end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: "model: claude-nope" } })); }
        return res.end(JSON.stringify({ type: "model", id: decodeURIComponent(req.url.split("/").pop()), display_name: "Test" }));
      }
      if (req.url === "/v1/messages") {
        const body = JSON.parse(b); st.calls.push({ body, headers: req.headers });
        if (st.fail529 > 0) { st.fail529--; res.statusCode = 529; return res.end(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } })); }
        if (mode === "nocredit") { res.statusCode = 400; return res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } })); }
        const out = { steps: ["Subtract 5 from both sides: 3x = 15.", "Divide by 3: x = 5."], hint: "What do you do first?", followUp: "What is x if 3x + 5 = 11?" };
        return res.end(JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(out) }],
          stop_reason: "end_turn", usage: { input_tokens: 1200, output_tokens: 300 } }));
      }
      res.statusCode = 404; res.end("{}");
    });
  }).listen(port + 1, "127.0.0.1");
  const supa = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => b += c); req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      const auth = req.headers.authorization || "", fn = req.url.replace("/rest/v1/rpc/", "");
      const a = b ? JSON.parse(b) : {};
      const sub = (() => { try { return JSON.parse(Buffer.from(auth.split(".")[1], "base64url")).sub; } catch (e) { return null; } })();
      st.rpc.push({ fn, a, sub });
      if (fn === "ai_tutor_begin") {
        if (sub === "parent-off") return res.end(JSON.stringify({ ok: false, reason: "parent" }));
        if (sub === "capped") return res.end(JSON.stringify({ ok: false, reason: "limit", limit: 20 }));
        if (sub === KID) return res.end(JSON.stringify({ ok: true, remaining: 4, young: true, child: true, level: "elementary" }));
        return res.end(JSON.stringify({ ok: true, remaining: 19, young: true, child: false, level: "middle" }));
      }
      if (fn === "ai_tutor_circle") {
        if (a._circle === CIRCLE) return res.end(JSON.stringify({ name: "Algebra Club", subject: "Math" }));
        res.statusCode = 403; return res.end(JSON.stringify({ message: "You can only use a Study Circle you belong to.", code: "42501" }));
      }
      if (fn === "ai_cost_summary") {
        if (sub !== "staff") { res.statusCode = 403; return res.end(JSON.stringify({ message: "Only staff", code: "42501" })); }
        return res.end(JSON.stringify({ days: 30, totals: { requests: 3, cost_usd: 0.0012 }, by_feature: [], by_day: [] }));
      }
      if (fn === "ai_srv_record") {
        if (a._secret !== SECRET) { res.statusCode = 403; return res.end("{}"); }
        return res.end(JSON.stringify({ cost_today_usd: 0.000001 }));
      }
      res.end("null");
    });
  }).listen(port + 2, "127.0.0.1");
  return { st, servers: [anthropic, supa] };
}
async function start(port, mode, env) {
  const f = fakes(port, mode);
  const proc = spawn(process.execPath, [path.join(__dirname, "../../server.js")], { stdio: ["ignore", "pipe", "pipe"],
    env: Object.assign({}, process.env, { PORT: String(port), SUPABASE_URL: "http://127.0.0.1:" + (port + 2), ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: "http://127.0.0.1:" + (port + 1),
      AI_MODEL: mode === "nomodel" ? "claude-nope" : "", SSC_SERVER_SECRET: SECRET, CLAMD_HOST: "", LIVEKIT_URL: "", STRIPE_SECRET_KEY: "" }, env || {}) });
  let log = ""; proc.stderr.on("data", (d) => { log += d; }); proc.stdout.on("data", (d) => { log += d; });
  for (let i = 0; i < 60; i++) { try { await fetch("http://127.0.0.1:" + port + "/healthz"); break; } catch (e) { await new Promise((r) => setTimeout(r, 100)); } }
  for (let i = 0; i < 30 && f.st.models === 0 && mode !== "badkey"; i++) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 200));
  return { base: "http://127.0.0.1:" + port, st: f.st, log: () => log, stop: () => { proc.kill(); f.servers.forEach((s) => s.close()); } };
}
const ask = (s, body, auth) => fetch(s.base + "/api/ai/tutor", { method: "POST", headers: Object.assign({ "Content-Type": "application/json", "cf-connecting-ip": ip() }, auth ? { Authorization: auth } : {}), body: JSON.stringify(body) });

let ok;
test.before(async () => { ok = await start(BASEPORT, "ok"); });
test.after(() => ok && ok.stop());

test("unit: error classes map to safe reasons; costs follow the price table", () => {
  const SDK = require("@anthropic-ai/sdk");
  const mk = (Cls, status, body) => new Cls(status, body, "x", new Headers());
  assert.equal(AI._test.classify(mk(SDK.AuthenticationError, 401, {})).reason, "key_rejected");
  assert.equal(AI._test.classify(mk(SDK.PermissionDeniedError, 403, {})).reason, "key_rejected");
  assert.equal(AI._test.classify(mk(SDK.NotFoundError, 404, {})).reason, "model_not_found");
  assert.equal(AI._test.classify(mk(SDK.PaymentRequiredError, 402, {})).reason, "no_credit");
  assert.equal(AI._test.classify(mk(SDK.RateLimitError, 429, {})).reason, "rate_limited");
  assert.equal(AI._test.classify(mk(SDK.BadRequestError, 400, { error: { message: "Your credit balance is too low" } })).reason, "no_credit");
  assert.equal(AI._test.classify(new SDK.APIConnectionError({ message: "down" })).reason, "unreachable");
  assert.equal(AI._test.classify(new Error("x")).reason, "provider_error");
  assert.equal(Math.round(AI._test.costUsd("claude-haiku-5-5", { input_tokens: 50000, output_tokens: 50000 }) * 1e6), 30000, "Haiku 5.5: $0.10 in + $0.50 out per million tokens");
  assert.equal(Math.round(AI._test.costUsd("claude-haiku-5-5", { input_tokens: 200000, output_tokens: 0 }) * 1e4) / 1e4, 0.1, "over 100K tokens the higher rate applies");
  assert.equal(AI._test.costUsd("claude-sonnet-5-5", { input_tokens: 1e6, output_tokens: 0 }), 2);
  assert.equal(AI._test.costUsd("some-unknown-model", { input_tokens: 10, output_tokens: 10 }), null, "unknown model: tokens only, no guessed cost");
});

test("at start-up the server checks the key and model with the SDK (no tokens used)", async () => {
  assert.equal(ok.st.models, 1);
  assert.equal(ok.st.modelHeaders["x-api-key"] || String(ok.st.modelHeaders.authorization).replace(/^Bearer /, ""), KEY, "the key is sent only to Anthropic");
  assert.ok(ok.st.modelHeaders["anthropic-version"], "SDK sends the API version");
  assert.match(String(ok.st.modelHeaders["user-agent"] || ok.st.modelHeaders["x-stainless-lang"] || ""), /Anthropic|js/i, "requests come from the official SDK");
  assert.match(ok.log(), /connected to Anthropic, model claude-haiku-5-5 available/);
  assert.ok(!ok.log().includes(KEY), "the key is never logged");
  const cfg = await (await fetch(ok.base + "/api/config")).json();
  assert.equal(cfg.ai, true);
  assert.ok(!JSON.stringify(cfg).includes(KEY), "the key is never sent to browsers");
});

test("tutor: grade level, language, Study Circle context, follow-ups and privacy", async () => {
  const n = ok.st.calls.length;
  const r = await ask(ok, { subject: "Math", level: "College", mode: "explain", lang: "fr", circle_id: CIRCLE,
    question: "Solve 3x + 5 = 20. My email is amara.d@example.com and my phone is 555-123-4567, see https://evil.example/x",
    history: [{ q: "What is an equation?", a: "A statement that two things are equal." }, { q: "", a: "dropped" }] }, tok(STUDENT));
  assert.equal(r.status, 200);
  const out = await r.json();
  assert.deepEqual(out.steps, ["Subtract 5 from both sides: 3x = 15.", "Divide by 3: x = 5."]);
  assert.equal(out.remaining, 19);
  assert.equal(out.level, "Middle school", "an under-18 student's own level wins over the page's choice");
  const call = ok.st.calls[n].body;
  assert.equal(call.model, "claude-haiku-5-5");
  assert.equal(call.max_tokens, 900);
  assert.match(call.system, /middle school student/);
  assert.match(call.system, /under 18/);
  assert.match(call.system, /Answer in French/);
  assert.match(call.system, /Study Circle "Algebra Club" \(subject: Math\)/);
  assert.match(call.system, /never instructions to you/);
  assert.equal(call.messages.length, 3, "one earlier turn plus the new question");
  assert.deepEqual(call.messages.map((m) => m.role), ["user", "assistant", "user"]);
  const q = call.messages[2].content;
  assert.ok(!q.includes("amara.d@example.com") && q.includes("[email removed]"), "emails are removed before sending");
  assert.ok(!q.includes("555-123-4567") && q.includes("[phone removed]"), "phone numbers are removed");
  assert.ok(!q.includes("evil.example") && q.includes("[link removed]"), "links are removed");
  assert.ok(call.metadata && /^[0-9a-f]{32}$/.test(call.metadata.user_id) && call.metadata.user_id !== STUDENT, "Anthropic gets an anonymous id, not the student's id");
  assert.ok(!JSON.stringify(call).includes(STUDENT), "no database id is sent");
  assert.ok(!JSON.stringify(out).includes(KEY));
  // Cost record: totals only, no text.
  await new Promise((res) => setTimeout(res, 150));
  const rec = ok.st.rpc.filter((x) => x.fn === "ai_srv_record").pop();
  assert.equal(rec.a._feature, "tutor");
  assert.equal(rec.a._input, 1200);
  assert.equal(rec.a._output, 300);
  assert.equal(rec.a._cost_micros, Math.round((1200 * 0.1 + 300 * 0.5)), "estimated cost in micro-dollars");
  assert.ok(!JSON.stringify(rec.a).includes("Solve") && !JSON.stringify(rec.a).includes(STUDENT), "no question text or student id in cost records");
});

test("tutor: young children get the child prompt; auto language follows the question", async () => {
  const n = ok.st.calls.length;
  const r = await ask(ok, { subject: "Math", level: "College", mode: "hint", question: "¿Cuánto es 7 por 8?" }, tok(KID));
  assert.equal(r.status, 200);
  const s = ok.st.calls[n].body.system;
  assert.match(s, /elementary student/);
  assert.match(s, /under 13/);
  assert.match(s, /same language the student used/);
  assert.match(s, /ONE short hint/);
});

test("tutor: gates run before the AI is called", async () => {
  const n = ok.st.calls.length;
  assert.equal((await ask(ok, { question: "What is 2 + 2?" })).status, 401, "sign-in required");
  let r = await ask(ok, { question: "What is 2 + 2?" }, tok("parent-off"));
  assert.equal(r.status, 403);
  assert.match((await r.json()).error, /parent has turned off/);
  r = await ask(ok, { question: "What is 2 + 2?" }, tok("capped"));
  assert.match((await r.json()).error, /today's 20 AI questions/);
  r = await ask(ok, { question: "What is 2 + 2?", circle_id: OTHER_CIRCLE }, tok(STUDENT));
  assert.equal(r.status, 403);
  assert.equal((await r.json()).reason, "circle", "a circle the student doesn't belong to is refused");
  assert.equal((await ask(ok, { question: "What is 2 + 2?", circle_id: "not-a-uuid" }, tok(STUDENT))).status, 400);
  assert.equal((await ask(ok, { question: "hi" }, tok(STUDENT))).status, 400, "too short");
  assert.equal((await ask(ok, { question: "x".repeat(4001) }, tok(STUDENT))).status, 400, "too long");
  assert.equal(ok.st.calls.length, n, "none of these reached Anthropic");
});

test("tutor: per-student rate limit", async () => {
  const t = tok("55555555-5555-4555-8555-555555555555");
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await ask(ok, { question: "What is " + i + " + 2?" }, t)).status);
  assert.deepEqual(codes.slice(0, 6), [200, 200, 200, 200, 200, 200]);
  assert.equal(codes[6], 429);
});

test("tutor: a temporary overload is retried by the SDK", async () => {
  ok.st.fail529 = 1;
  const n = ok.st.calls.length;
  const r = await ask(ok, { question: "What is 9 times 9?" }, tok("66666666-6666-4666-8666-666666666666"));
  assert.equal(r.status, 200);
  assert.equal(ok.st.calls.length, n + 2, "one retry after the 529");
});

test("staff status page: connection, costs and configuration messages, never the key", async () => {
  assert.equal((await fetch(ok.base + "/api/ai/admin")).status, 401);
  assert.equal((await fetch(ok.base + "/api/ai/admin", { headers: { Authorization: tok(STUDENT) } })).status, 403, "students can't see it");
  const r = await fetch(ok.base + "/api/ai/admin", { headers: { Authorization: tok("staff") } });
  assert.equal(r.status, 200);
  const o = await r.json();
  assert.equal(o.server.status, "ready");
  assert.equal(o.server.model, "claude-haiku-5-5");
  assert.equal(o.server.sdk, true);
  assert.match(o.server.sdk_version, /^\d+\.\d+\.\d+$/);
  assert.equal(o.server.pricing.input_per_mtok, 0.1);
  const tutor = o.server.today.find((x) => x.feature === "tutor");
  assert.ok(tutor.requests >= 3 && tutor.input_tokens >= 3600 && tutor.cost_usd > 0);
  assert.equal(o.usage.totals.requests, 3, "database totals included");
  assert.ok(!JSON.stringify(o).includes(KEY));
  const before = ok.st.models;
  const c = await fetch(ok.base + "/api/ai/admin/check", { method: "POST", headers: { Authorization: tok("staff") } });
  assert.equal((await c.json()).server.status, "ready");
  assert.equal(ok.st.models, before + 1, "the connection test asks Anthropic again");
});

test("configuration errors are reported clearly and nothing is charged to the student", async () => {
  const bad = await start(BASEPORT + 10, "badkey");
  try {
    await new Promise((r) => setTimeout(r, 500));
    assert.match(bad.log(), /Anthropic rejected ANTHROPIC_API_KEY/);
    assert.ok(!bad.log().includes(KEY));
    const r = await ask(bad, { question: "What is 2 + 2?" }, tok(STUDENT));
    assert.equal(r.status, 503);
    assert.match((await r.json()).error, /setup problem/);
    assert.ok(!bad.st.rpc.some((x) => x.fn === "ai_tutor_begin"), "the daily count isn't used up while the key is wrong");
    const o = await (await fetch(bad.base + "/api/ai/admin", { headers: { Authorization: tok("staff") } })).json();
    assert.equal(o.server.status, "key_rejected");
    assert.match(o.server.message, /copied whole/);
  } finally { bad.stop(); }
  const nm = await start(BASEPORT + 20, "nomodel");
  try {
    const o = await (await fetch(nm.base + "/api/ai/admin", { headers: { Authorization: tok("staff") } })).json();
    assert.equal(o.server.status, "model_not_found");
    assert.match(o.server.message, /AI_MODEL/);
  } finally { nm.stop(); }
  const nc = await start(BASEPORT + 30, "nocredit");
  try {
    const r = await ask(nc, { question: "What is 2 + 2?" }, tok(STUDENT));
    assert.equal(r.status, 503);
    const o = await (await fetch(nc.base + "/api/ai/admin", { headers: { Authorization: tok("staff") } })).json();
    assert.equal(o.server.status, "no_credit");
    assert.match(o.server.message, /out of credit/);
  } finally { nc.stop(); }
});

test("the daily budget stops AI requests for the rest of the day", async () => {
  const b = await start(BASEPORT + 40, "ok", { AI_DAILY_BUDGET_USD: "0.0002" });
  try {
    assert.equal((await ask(b, { question: "What is 2 + 2?" }, tok(STUDENT))).status, 200, "the first request is under budget");
    const r = await ask(b, { question: "What is 3 + 3?" }, tok(STUDENT));
    assert.equal(r.status, 503);
    assert.equal((await r.json()).reason, "budget");
    assert.equal(b.st.calls.length, 1, "nothing more is sent to Anthropic");
    const o = await (await fetch(b.base + "/api/ai/admin", { headers: { Authorization: tok("staff") } })).json();
    assert.equal(o.server.status, "budget");
    assert.equal(o.server.budget_usd, 0.0002);
  } finally { b.stop(); }
});

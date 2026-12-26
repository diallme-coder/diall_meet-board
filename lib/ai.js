/* The one place that talks to Anthropic (official SDK, @anthropic-ai/sdk).
 *
 * Configuration (Render → Environment, never in the code or the browser):
 *   ANTHROPIC_API_KEY      required to turn AI features on
 *   AI_MODEL               optional, default claude-haiku-5-5
 *   AI_DAILY_BUDGET_USD    optional spending cap per UTC day for all AI features (estimated from token usage)
 *   AI_PRICE_INPUT_PER_MTOK / AI_PRICE_OUTPUT_PER_MTOK  optional price override (USD per million tokens)
 *   ANTHROPIC_BASE_URL     tests only (http://127.0.0.1:<port>)
 *
 * What it does for every feature (homework tutor, quiz generator, lesson assistant, translation, PDF help):
 *  - one SDK client with a timeout and automatic retries for temporary errors;
 *  - turns provider errors into a short, safe message for users, and a clear configuration message in the logs
 *    and the Security Center (key rejected, model not found, out of credit, unreachable) — never the key itself;
 *  - counts tokens and estimated cost per feature and per day (no question or answer text, no student details),
 *    stores the daily totals in the database when the server secret is set, and stops at the daily budget.
 */
"use strict";
const crypto = require("crypto");
const sec = require("./security");

let SDK = null;
try { SDK = require("@anthropic-ai/sdk"); } catch (e) { SDK = null; }

const KEY = (process.env.ANTHROPIC_API_KEY || "").trim();
const DEFAULT_MODEL = "claude-haiku-5-5";
const RAW_MODEL = (process.env.AI_MODEL || "").trim();
const MODEL = /^[a-z0-9][a-z0-9.@:_-]{2,80}$/.test(RAW_MODEL) ? RAW_MODEL : DEFAULT_MODEL;
const BASE = (function () {
  const v = (process.env.ANTHROPIC_BASE_URL || "").replace(/\/$/, "");
  return /^https:\/\/[a-z0-9.-]+$/i.test(v) || /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(v) ? v : "https://api.anthropic.com";
})();
const BUDGET = (function () { const n = Number(process.env.AI_DAILY_BUDGET_USD); return isFinite(n) && n > 0 ? n : null; })();

// USD per million tokens, from Anthropic's pricing page (Dec 2026). Haiku 5.5 costs more above 100K-token prompts.
const PRICES = [
  { re: /haiku-5-5/, in: 0.10, out: 0.50, longIn: 0.50, longOut: 2.50 },
  { re: /haiku-4-5/, in: 1, out: 5 },
  { re: /sonnet-5-5/, in: 2, out: 10 },
  { re: /opus-5-5/, in: 4, out: 20 },
  { re: /fable-5-1|mythos-5-1/, in: 10, out: 50 }
];
function price(model) {
  const pi = Number(process.env.AI_PRICE_INPUT_PER_MTOK), po = Number(process.env.AI_PRICE_OUTPUT_PER_MTOK);
  if (isFinite(pi) && pi > 0 && isFinite(po) && po > 0) return { in: pi, out: po, source: "env" };
  const p = PRICES.find((x) => x.re.test(model));
  return p ? Object.assign({ source: "table" }, p) : null;
}
function costUsd(model, usage) {
  const p = price(model);
  if (!p || !usage) return null;
  const inTok = (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) * 1.25 + (usage.cache_read_input_tokens || 0) * 0.1;
  const long = p.longIn && (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0) > 100000;
  return (inTok * (long ? p.longIn : p.in) + (usage.output_tokens || 0) * (long ? p.longOut : p.out)) / 1e6;
}

const client = KEY && SDK ? new (SDK.default || SDK)({ apiKey: KEY, baseURL: BASE, maxRetries: 2, timeout: 60000 }) : null;

// ---------- status (shown in logs and to staff; never contains the key) ----------
const CONFIG_MESSAGES = {
  not_configured: "ANTHROPIC_API_KEY is not set on this server, so AI features are off. Add it in Render → Environment.",
  sdk_missing: "The Anthropic SDK isn't installed. Set the Render build command to: npm ci --omit=dev",
  key_rejected: "Anthropic rejected ANTHROPIC_API_KEY. Check it was copied whole, has no spaces, and is still active in the Claude Console.",
  no_credit: "The Anthropic account is out of credit or billing isn't set up. Add credit in the Claude Console.",
  model_not_found: "The model in AI_MODEL wasn't found (or this key can't use it). Fix AI_MODEL or remove it to use " + DEFAULT_MODEL + ".",
  unreachable: "This server couldn't reach the Anthropic API (network or timeout). It will retry on the next request.",
  rate_limited: "Anthropic is rate-limiting this account. Requests will work again shortly; consider raising the account's limits.",
  provider_error: "Anthropic returned an unexpected error. Requests will be retried.",
  budget: "Today's AI budget (AI_DAILY_BUDGET_USD) has been reached. AI features resume tomorrow (UTC)."
};
const state = { status: !KEY ? "not_configured" : !SDK ? "sdk_missing" : "checking", checkedAt: null, lastError: null, lastErrorAt: null };
if (RAW_MODEL && RAW_MODEL !== MODEL) console.warn("ai: AI_MODEL has characters that aren't allowed; using " + DEFAULT_MODEL);
if (state.status !== "checking") console.warn("ai: " + CONFIG_MESSAGES[state.status]);
function setStatus(s, detail) {
  const changed = state.status !== s;
  state.status = s;
  if (s === "ready") state.checkedAt = new Date().toISOString();
  else { state.lastError = s; state.lastErrorAt = new Date().toISOString(); }
  if (changed) console[s === "ready" ? "log" : "warn"]("ai: " + (s === "ready" ? "connected to Anthropic, model " + MODEL + " available" : CONFIG_MESSAGES[s] || s) + (detail ? " (" + detail + ")" : ""));
}

// Which kind of problem an SDK error is. Only the class and HTTP status are used, never the message body.
function classify(e) {
  const E = SDK || {};
  const is = (name) => E[name] && e instanceof E[name];
  if (is("AuthenticationError") || is("PermissionDeniedError")) return { reason: "key_rejected", config: true };
  if (is("PaymentRequiredError")) return { reason: "no_credit", config: true };
  if (is("NotFoundError")) return { reason: "model_not_found", config: true };
  if (is("RateLimitError")) return { reason: "rate_limited" };
  if (is("APIConnectionTimeoutError") || is("APIConnectionError")) return { reason: "unreachable" };
  if (is("BadRequestError")) {
    const msg = String((e && e.error && e.error.error && e.error.error.message) || e.message || "");
    if (/credit balance|billing/i.test(msg)) return { reason: "no_credit", config: true };
    if (/model/i.test(msg) && /not|invalid|unknown/i.test(msg)) return { reason: "model_not_found", config: true };
    return { reason: "bad_request" };
  }
  return { reason: "provider_error" };
}
class AiError extends Error {
  constructor(reason, status) { super("ai " + reason); this.reason = reason; this.status = status; }
}
const USER_MESSAGES = {
  not_configured: [503, "The AI Tutor isn't set up yet. Ask the platform owner to add the AI key."],
  sdk_missing: [503, "The AI Tutor isn't set up yet. Ask the platform owner to finish the server setup."],
  key_rejected: [503, "The AI Tutor is unavailable because of a setup problem. The team has been told."],
  no_credit: [503, "The AI Tutor is unavailable right now. The team has been told."],
  model_not_found: [503, "The AI Tutor is unavailable because of a setup problem. The team has been told."],
  budget: [503, "The AI Tutor has reached today's limit for the whole platform. Please try again tomorrow."],
  rate_limited: [503, "The AI Tutor is very busy. Please try again in a minute."],
  unreachable: [503, "The AI Tutor couldn't be reached. Please try again in a minute."],
  bad_request: [400, "That question is too long or couldn't be read. Try a shorter question."],
  provider_error: [502, "The AI Tutor couldn't answer right now. Please try again."]
};
function userError(e) {
  const r = (e && e.reason) || "provider_error";
  const m = USER_MESSAGES[r] || USER_MESSAGES.provider_error;
  return { status: m[0], body: { error: m[1], reason: r === "budget" ? "budget" : "unavailable" } };
}

// ---------- usage and cost ----------
const day = () => new Date().toISOString().slice(0, 10);
const usage = { day: day(), byFeature: {}, costToday: 0, dbCostToday: 0 };
function bucket(feature) {
  if (usage.day !== day()) { usage.day = day(); usage.byFeature = {}; usage.costToday = 0; usage.dbCostToday = 0; }
  return usage.byFeature[feature] || (usage.byFeature[feature] = { requests: 0, errors: 0, input_tokens: 0, output_tokens: 0, cost_usd: 0 });
}
function record(feature, u, ok, reason) {
  const b = bucket(feature);
  b.requests++; if (!ok) b.errors++;
  const c = ok ? costUsd(MODEL, u) : 0;
  if (u) { b.input_tokens += (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0); b.output_tokens += u.output_tokens || 0; }
  if (c) { b.cost_usd += c; usage.costToday += c; }
  if (process.env.SSC_SERVER_SECRET) {
    sec.serverRpc("ai_srv_record", { _feature: feature, _model: MODEL, _input: u ? (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) : 0,
      _output: u ? u.output_tokens || 0 : 0, _cost_micros: c ? Math.round(c * 1e6) : 0, _error: ok ? null : String(reason || "error").slice(0, 30) })
      .then((r) => { if (r && typeof r.cost_today_usd === "number") usage.dbCostToday = r.cost_today_usd; })
      .catch((e) => console.warn("ai: usage not stored:", e.message));
  }
}
function spentToday() { bucket("_"); return Math.max(usage.costToday, usage.dbCostToday); }
function overBudget() { return BUDGET !== null && spentToday() >= BUDGET; }

// An anonymous, stable id for Anthropic's abuse monitoring: no name, email or database id leaves the server.
function opaqueUser(id) {
  if (!id) return undefined;
  return crypto.createHmac("sha256", process.env.IP_HASH_SALT || process.env.SSC_SERVER_SECRET || "ssc-ai").update(String(id)).digest("hex").slice(0, 32);
}

/* Send one request. opts: { feature, system, messages, maxTokens, temperature, timeoutMs, userId }
 * Returns { text, usage, stopReason }. Throws AiError (reason in USER_MESSAGES). */
async function ask(opts) {
  if (state.status === "not_configured" || state.status === "sdk_missing") { record(opts.feature, null, false, state.status); throw new AiError(state.status); }
  if (overBudget()) { record(opts.feature, null, false, "budget"); throw new AiError("budget"); }
  const params = { model: MODEL, max_tokens: opts.maxTokens || 1024, system: opts.system, messages: opts.messages };
  if (typeof opts.temperature === "number") params.temperature = opts.temperature;
  const uid = opaqueUser(opts.userId);
  if (uid) params.metadata = { user_id: uid };
  try {
    const msg = await client.messages.create(params, { timeout: opts.timeoutMs || 60000 });
    const text = (msg.content || []).filter((c) => c && c.type === "text").map((c) => c.text).join("\n");
    record(opts.feature, msg.usage, true);
    if (state.status !== "ready") setStatus("ready");
    return { text, usage: msg.usage || null, stopReason: msg.stop_reason || null };
  } catch (e) {
    const k = classify(e);
    record(opts.feature, null, false, k.reason);
    if (k.config || k.reason === "unreachable" || k.reason === "rate_limited") setStatus(k.reason, e && e.status ? "HTTP " + e.status : undefined);
    else console.warn("ai: " + opts.feature + " request failed: " + k.reason + (e && e.status ? " HTTP " + e.status : ""));
    throw new AiError(k.reason, e && e.status);
  }
}

// Ask Anthropic whether the key works and the model exists (no tokens are used).
async function check() {
  if (!client) return state.status;
  try { await client.models.retrieve(MODEL, { timeout: 10000, maxRetries: 1 }); setStatus("ready"); }
  catch (e) { const k = classify(e); setStatus(k.config ? k.reason : k.reason === "rate_limited" ? "ready" : k.reason, e && e.status ? "HTTP " + e.status : undefined); }
  return state.status;
}
if (client) check();

function parseJson(text) {
  let t = String(text || "").trim();
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  try { return JSON.parse(t); } catch (e) { return null; }
}

function report() {
  bucket("_");
  const p = price(MODEL);
  return { configured: !!KEY, sdk: !!SDK, sdk_version: SDK ? (function () { try { return require("@anthropic-ai/sdk/version").VERSION; } catch (e) { return null; } })() : null,
    status: overBudget() ? "budget" : state.status, message: overBudget() ? CONFIG_MESSAGES.budget : state.status === "ready" || state.status === "checking" ? null : CONFIG_MESSAGES[state.status] || null,
    model: MODEL, checked_at: state.checkedAt, last_error: state.lastError, last_error_at: state.lastErrorAt,
    budget_usd: BUDGET, spent_today_usd: Math.round(spentToday() * 1e6) / 1e6, pricing: p ? { input_per_mtok: p.in, output_per_mtok: p.out, source: p.source } : null,
    today: Object.keys(usage.byFeature).filter((k) => k !== "_").map((k) => Object.assign({ feature: k }, usage.byFeature[k], { cost_usd: Math.round(usage.byFeature[k].cost_usd * 1e6) / 1e6 })) };
}

module.exports = {
  enabled: () => !!client, status: () => (overBudget() ? "budget" : state.status), model: MODEL,
  ask, check, report, userError, parseJson, AiError, opaqueUser,
  _test: { classify, costUsd, price }
};

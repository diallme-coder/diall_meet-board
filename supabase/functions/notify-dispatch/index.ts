// SmartShare Classroom: sends queued notifications by email (Resend), SMS (Twilio) and browser push.
// Woken by pg_cron (private.kick_dispatch) with a shared secret that lives in Supabase Vault.
//
// Secrets you set in Supabase → Edge Functions → Secrets (all optional; a channel without them is skipped):
//   RESEND_API_KEY, RESEND_FROM (e.g. "SmartShare <notify@yourdomain.com>")
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM (e.g. +12125551234)
//   SITE_URL (defaults to the Render site), VAPID_SUBJECT (mailto: address for push services)
// Push keys are created on first use and kept in Vault; nobody has to copy them.
import webpush from "npm:web-push@3.6.7";

const SUPA = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SITE = (Deno.env.get("SITE_URL") || "https://smartshare-classroom.onrender.com").replace(/\/$/, "");

async function rpc(fn: string, args: Record<string, unknown> = {}) {
  const r = await fetch(`${SUPA}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${fn}: HTTP ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

let vapidCache: { publicKey: string; privateKey: string } | null = null;
async function vapid() {
  if (vapidCache) return vapidCache;
  let k = await rpc("get_vapid_keys");
  if (!k) {
    await rpc("store_vapid_keys", { _keys: webpush.generateVAPIDKeys() });
    k = await rpc("get_vapid_keys");
  }
  vapidCache = k;
  return k;
}

const esc = (s: string) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const appLink = (link: string) => `${SITE}/app.html${/^#[a-z_]+(\/[a-z_]+)?$/.test(link || "") ? link : ""}`;

type Item = { id: number; channel: "email" | "push" | "sms"; title: string; body: string; link: string; kind: string;
  email: string; name: string; phone: string | null; subs?: { id: string; endpoint: string; p256dh: string; auth: string }[] };

async function sendEmail(it: Item) {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) return { skip: true, error: "Email isn't set up (RESEND_API_KEY missing)." };
  const from = Deno.env.get("RESEND_FROM") || "SmartShare Classroom <onboarding@resend.dev>";
  const url = appLink(it.link);
  const html = `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#0b1b3a">
  <div style="background:#0b1b3a;color:#fff;padding:14px 20px;border-radius:12px 12px 0 0;font-weight:bold">SmartShare Classroom</div>
  <div style="border:1px solid #e2e8f0;border-top:0;padding:20px;border-radius:0 0 12px 12px">
    <h1 style="font-size:18px;margin:0 0 8px">${esc(it.title)}</h1>
    <p style="margin:0 0 18px;line-height:1.5">${esc(it.body)}</p>
    <a href="${url}" style="background:#2563eb;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;display:inline-block">Open SmartShare</a>
    <p style="color:#64748b;font-size:12px;margin-top:22px">You get this because of your notification settings. <a href="${SITE}/app.html#notifications">Change them</a>.</p>
  </div></div>`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `ssc-${it.id}` },
    body: JSON.stringify({ from, to: [it.email], subject: it.title, html, text: `${it.title}\n\n${it.body}\n\n${url}` }),
  });
  if (!r.ok) return { error: `Resend HTTP ${r.status}: ${(await r.text()).slice(0, 200)}` };
  return { ok: true };
}

async function sendSms(it: Item) {
  const sid = Deno.env.get("TWILIO_ACCOUNT_SID"), token = Deno.env.get("TWILIO_AUTH_TOKEN"), from = Deno.env.get("TWILIO_FROM");
  if (!sid || !token || !from) return { skip: true, error: "SMS isn't set up (Twilio secrets missing)." };
  if (!it.phone) return { skip: true, error: "No phone number." };
  const body = new URLSearchParams({ To: it.phone, From: from, Body: `SmartShare: ${it.title}. ${it.body}`.slice(0, 320) });
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: { Authorization: "Basic " + btoa(`${sid}:${token}`), "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!r.ok) return { error: `Twilio HTTP ${r.status}: ${(await r.text()).slice(0, 200)}` };
  return { ok: true };
}

async function sendPush(it: Item) {
  const subs = it.subs || [];
  if (!subs.length) return { skip: true, error: "No browser subscribed." };
  const k = await vapid();
  webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT") || "mailto:notifications@smartshare.invalid", k.publicKey, k.privateKey);
  const payload = JSON.stringify({ title: it.title, body: it.body, url: appLink(it.link), tag: `${it.kind}` });
  let sent = 0, lastErr = "";
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600 });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await rpc("drop_push_subscription", { _id: s.id }).catch(() => {});
      else lastErr = `Push ${code ?? ""} ${(e as Error).message}`.slice(0, 200);
    }
  }
  return sent ? { ok: true } : lastErr ? { error: lastErr } : { skip: true, error: "All subscriptions expired." };
}

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type", "Content-Type": "application/json" };

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  // Public: make sure push keys exist and return the public half (not a secret).
  if (url.searchParams.get("init") === "1") {
    try { const k = await vapid(); return new Response(JSON.stringify({ publicKey: k.publicKey }), { headers: cors }); }
    catch (e) { return new Response(JSON.stringify({ error: (e as Error).message }), { status: 500, headers: cors }); }
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!(await rpc("dispatch_secret_ok", { _s: req.headers.get("x-dispatch-secret") || "" }))) {
    return new Response("Unauthorized", { status: 401 });
  }

  const items: Item[] = await rpc("claim_deliveries", { _limit: 50 });
  const tally = { sent: 0, skipped: 0, failed: 0 };
  await Promise.all(items.map(async (it) => {
    let res: { ok?: boolean; skip?: boolean; error?: string };
    try {
      res = it.channel === "email" ? await sendEmail(it) : it.channel === "sms" ? await sendSms(it) : await sendPush(it);
    } catch (e) { res = { error: (e as Error).message }; }
    await rpc("finish_delivery", { _id: it.id, _ok: !!res.ok, _error: res.error || "", _skip: !!res.skip });
    if (res.ok) tally.sent++; else if (res.skip) tally.skipped++; else tally.failed++;
  }));
  return new Response(JSON.stringify(tally), { headers: { "Content-Type": "application/json" } });
});

# Vercel Firewall rules (prepared, not applied)

Apply only after Super Admin approval (Vercel dashboard › Project › Firewall, or the Vercel API). These protect the static site and the `/api/*` rewrite. Sign-in, passkey and upload calls go straight to the Render server (its own limits apply there).

1. **Rate limit the API rewrite** — Path starts with `/api/` → Rate limit 300 requests / 60 s per IP → Deny (429).
2. **Meeting tickets** — Path equals `/api/signal/ticket` or starts with `/api/livekit/` → 60 / 60 s per IP → Deny.
3. **AI endpoints** — Path starts with `/api/ai/` → 20 / 60 s per IP → Deny.
4. **Block probes** — Path matches `\.(env|git|sql|bak|ini|php|aspx?)$` or starts with `/wp-` or `/.git` → Deny.
5. **Block non-browser methods** — Method not in GET, HEAD, POST, OPTIONS → Deny.
6. **Bot protection** — Turn on Vercel's Bot Protection (challenge) for `/auth.html` and `/app.html` in "log" mode for a week, then "challenge".
7. **Attack Challenge Mode** — Keep available; turn on during an active attack.

Test each rule in **Log** mode first and check the Security Center and Vercel logs before switching to **Deny**.

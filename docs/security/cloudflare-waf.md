# Cloudflare WAF rules (prepared for when SmartShare has its own domain)

With a domain on Cloudflare (for example `smartshare.example` for the site and `api.smartshare.example` for the Render server):

## Managed rules
- Cloudflare Managed Ruleset: on. OWASP Core Ruleset: on, paranoia level 2, action Block, score threshold Medium.
- Leaked credentials detection: on (adds a header the sign-in proxy can use to force a reset).

## Custom rules (expressions in Cloudflare's rule language)
1. Block probes: `(http.request.uri.path matches "(?i)\\.(env|git|sql|bak|ini|php)$") or starts_with(http.request.uri.path, "/.git")` → Block.
2. Only expected methods on the API: `starts_with(http.request.uri.path, "/api/") and not http.request.method in {"GET" "POST" "OPTIONS"}` → Block.
3. Browser-only sign-in: `http.request.uri.path eq "/api/auth/sign-in" and not any(http.request.headers["origin"][*] in {"https://smartshare.example"})` → Block.
4. Challenge bad bots on sign-in: `http.request.uri.path eq "/api/auth/sign-in" and cf.bot_management.score lt 30` → Managed Challenge.
5. Countries: only if your users are in known countries — `not ip.geoip.country in {"US" "GN" "FR" "CA"}` on `/api/auth/` → Managed Challenge.

## Rate limiting rules
| Path | Limit | Action |
|---|---|---|
| `/api/auth/sign-in` | 10 / minute per IP | Block 10 minutes |
| `/api/passkeys/` | 20 / minute per IP | Block 10 minutes |
| `/api/files/upload` | 30 / 10 minutes per IP | Block 10 minutes |
| `/api/signal/ticket`, `/api/livekit/` | 60 / minute per IP | Block 1 minute |
| `/api/` (everything else) | 300 / minute per IP | Block 1 minute |

## Also
- Put Supabase Auth behind the custom domain (Supabase custom domain add-on) so the WAF covers direct sign-in calls too; this closes the sign-in proxy gap.
- Set `CLIENT_IP_HEADER=cf-connecting-ip` on the server (default) and keep the server reachable only through Cloudflare (Render: restrict inbound to Cloudflare IP ranges with a private network or an origin certificate check).

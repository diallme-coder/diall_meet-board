# SmartShare Classroom security

How the platform protects students, parents, professionals and administrators, what each part does, and how to run it.
Status words used here: **built and tested** (code exists and automated tests pass), **ready, switched off** (built and tested, waiting for a Super Admin to turn it on), **prepared** (configuration written, not applied), **not done**.

## Layers

| Layer | What it does | Status |
|---|---|---|
| Database (Supabase Postgres) | Row Level Security on every table; all changes go through checked functions; roles and scopes checked there | Built and tested (71 database tests) |
| Web server (Render, Docker) | Sign-in proxy with lockouts, rate limits, origin checks, upload checks and virus scanning, passkey checks, meeting tokens, security event reporting, SIEM feed | Built and tested (30 server tests) |
| Browser (Vercel static site) | Strict Content Security Policy, no inline scripts, short download links, previews before publishing | Built and tested (49 UI checks, accessibility scan) |
| Edge (WAF) | Vercel Firewall now; Cloudflare once there's a custom domain | Prepared (see `vercel-firewall.md`, `cloudflare-waf.md`) |

## Identity

- **Sign-in proxy** (`POST /api/auth/sign-in`): every password sign-in from our pages goes through the server. It locks an account after 5 wrong passwords in 15 minutes (15-minute lock), blocks a network after 30 failures across accounts, flags sign-ins after several failures or many accounts from one network, and tells the user about new devices. Email addresses and IPs are stored only as hashes (IP also as a /24 prefix). The password is forwarded to Supabase and never logged.
  *Limit:* Supabase's own sign-in API stays reachable directly with the public key, so a scripted attacker can skip the proxy; Supabase's built-in rate limits still apply there. Closing this needs the Supabase Teams plan (password verification hook) or a custom domain with a WAF rule. See "Unresolved" below.
- **Email verification** (`email_verified` switch): accounts must confirm their email before any data access.
- **Two-factor**: required for administrators (already enforced); for professionals with the `mfa_tutors` switch.
- **Passkeys (WebAuthn)** for privileged actions (`priv_stepup` switch): changing roles, admin scopes, security settings, platform settings or another user's sessions needs a passkey check in the last 10 minutes. The server verifies the signature, origin, site (RP ID), user verification and the counter. Passkeys can't be phished because the browser binds them to the site address.
  *Note:* a passkey belongs to one web address; passkeys made on a preview address don't work on the live site.
- **Sessions**: everyone can see their signed-in devices and sign any of them out. With `session_check` on, a signed-out session stops working immediately instead of when its token expires (up to an hour).
- **No self-promotion**: nobody can grant themselves Admin or Super Admin; there is no public sign-up for staff roles; the first Super Admin can only be set from the database console.

## Access (five roles)

- **Students** see only their own work, their active Study Circles, and published assignments, quizzes and announcements sent to them. Under-18 students need a parent link (and under-13 parent consent) first.
- **Parents** see only children whose link they confirmed; they approve Study Circles and professionals; Watch Live works only for their child's sessions and everyone sees the observer.
- **Professionals** work only with their own students and circles. Assignments, quizzes and announcements are drafts until published; the database refuses recipients outside their lessons and circles.
- **Admins** get scopes (Users, Families, Support, Reports, Security) with the `admin_scopes` switch. No admin can read private lessons, messages, homework, grades or recordings.
- **Super Admins** need two-factor and (with `priv_stepup`) a passkey for privileged changes. Every change is written to a tamper-evident audit log.

## Files

Uploads go through `POST /api/files/upload`: the server checks the real file type from its content (not the name), rejects programs, HTML/SVG, PDFs with JavaScript, launch actions or embedded files, encrypted PDFs, Office files with macros, ActiveX or embedded objects, and zip bombs; then scans the file with ClamAV. Only then is the file stored, with the uploader's own permissions. Buckets are private; links last 60 seconds and non-viewable files download instead of opening. With `file_scan` on, nobody but the uploader can open a file that hasn't passed the scan (this also covers anyone who uploads straight to storage, skipping the server).

## Meetings

LiveKit tokens last 15 minutes and are made per person after the database confirms access. Hosts can turn on a waiting room, allow screen sharing only for themselves (they can let individuals present), and require everyone's consent before recording. Parents who observe are shown to everyone and can't publish without the host's permission. In peer-to-peer mode (no LiveKit), screen-share limits are enforced in the browser only.

## Monitoring

The **Security Center** (Super Admin, and Admins with the Security scope) shows failed sign-ins, blocked requests, refused access, lockouts, file alerts, privilege changes and incidents. Incidents open automatically for malware, lockouts, suspicious sign-ins, privilege changes, brute force, credential stuffing, unusual blocked traffic and audit-log problems; staff are notified. Each incident has status, assignee and a timeline; closing it needs a note. Events keep no passwords, tokens, email addresses or full IPs, and are deleted after 180 days unless they belong to an incident (the period is a setting). See `siem.md` for exporting to Microsoft Sentinel or another SIEM, and `incident-runbook.md` for what to do.

## Switching protections on

All new protections start **off** so nothing changes for current users. In Security Center › Settings, set each to **Pilot users**, add test accounts as pilot users, check that each role still works, then set it to **Everyone**. Recommended order: `session_check`, `email_verified`, `file_scan`, `recording_consent`, `mfa_tutors`, `admin_scopes`, then `priv_stepup` (add your own passkey first; the switch refuses otherwise).

## Server settings (Render environment)

| Variable | Purpose |
|---|---|
| `SSC_SERVER_SECRET` | Lets the server record sign-ins, scans and events (its SHA-256 is stored in the database) |
| `SSC_SIEM_SECRET`, `SIEM_FEED_TOKEN` | SIEM feed: the server's database secret and the token your SIEM sends |
| `IP_HASH_SALT` | Salt for IP hashing |
| `ALLOWED_ORIGINS` | Exact site addresses allowed to call the API, e.g. `https://diallmeet-board.vercel.app`. A `*` may stand for one label, but avoid it on shared domains like vercel.app, where anyone can create a matching name |
| `PUBLIC_API_ORIGIN` | This server's https address, for direct sign-in, passkey and upload calls |
| `CLAMD_HOST`, `CLAMD_PORT`, `REQUIRE_FILE_SCAN` | Set by the Docker image (ClamAV on 127.0.0.1:3310, uploads refused without a scanner) |

## Unresolved and limits

- Direct calls to Supabase's sign-in API bypass the proxy's lockouts (see Identity).
- The audit log is tamper-evident, not tamper-proof: a database superuser could rewrite the whole chain. Export the chain head regularly (Security Center › Audit trail) or stream events to a SIEM for an independent copy.
- No custom domain yet, so Cloudflare WAF rules are prepared but not applied.
- Peer-to-peer meetings can't enforce screen-share limits on the server.
- **An independent penetration test is required before production** (`approval-checklist.md`).

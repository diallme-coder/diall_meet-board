# Test report: security and navigation stage

Branch `security-ux-upgrade`. Nothing in this stage is on the live site.

## Automated results

| Suite | Result | What it covers |
|---|---|---|
| Database tests (`tests/db`, run on the real project inside rolled-back transactions) | 71 / 71 pass | RLS per role, recipients only in authorized circles, quiz confidentiality, parent verification, admin scopes, passkey step-up gate, role self-escalation blocked, session revocation, lockouts, audit chain tamper detection, file access only after scan |
| Server tests (`npm test`) | 30 / 30 pass | Sign-in validation and per-account limits, origin blocking, CORS allow-list, spoofed IP headers ignored, security headers, no server files served, upload type/macro/script/zip-bomb checks, real ClamAV scan, passkey registration and sign-in (phishing origin, wrong site, replay, missing user verification, cloned key, forged signature), SIEM feed token |
| Browser tests (`tests/ui/test_security_ui.py`) | 51 / 51 pass, no script errors | Security Center tabs and incident workflow, passkey prompt on privileged change, devices and passkeys, preview-before-publish for assignments, announcements, quizzes/exams, circle check, meeting safety settings, waiting room (guest and host), recording consent, search, breadcrumbs, help, tour, collapsible menu, scoped admin menu, professional two-factor gate, sign-in through the server, phone layout |
| Role dashboards (`tests/ui/test_roles.py`, stages 1–8) | pass, no script errors | Existing features unchanged |
| Accessibility (axe-core, WCAG 2.0–2.2 A/AA rules) | 0 violations on 11 screens | Fixed one existing issue (menu divider broke list semantics) |
| GitHub Actions | all 7 jobs green | Above suites plus CodeQL, Semgrep (OWASP, Node.js, secrets), gitleaks, npm audit, Trivy |

The database job in GitHub Actions passes by skipping until a `SUPABASE_DB_URL` secret for a test database is added; the 71 database tests were run directly against the project instead.

## Not yet verified (needs the preview server)
- ClamAV with the full signature set inside the Docker image on Render (tested locally with a test signature).
- Passkeys with a real device on the preview address (tested with a software authenticator).
- Sign-in proxy lockouts end to end with the database secret configured.
- LiveKit screen-share permission changes against a real LiveKit room.

## Known limits (see README.md › Unresolved)
Direct Supabase sign-in bypasses lockouts; audit log is tamper-evident not tamper-proof; peer-to-peer meetings enforce screen-share limits in the browser only; WAF rules prepared, not applied; independent penetration test still required.

## Accessibility (WCAG 2.1 AA) — December 21, 2026
* axe-core on every admin and Super Admin page, dark and light, 1280px and 320px: 0 violations, 0 script errors.
* Interface tests: 69/69 pass, including the confirmation dialog (focus, Tab trap, Escape, focus return), form
  error handling (aria-invalid, linked messages, announced summary) and the footer statement.
* Role tests pass; server tests 30/30 pass.
* Findings, fixes and the manual checklist: `docs/accessibility.md`. The manual screen-reader and 400% zoom
  checks have NOT been done yet.

## Live Translation — December 21, 2026
* Server 14/14, database 35/35 (rolled back), browser three-person meeting 38/38, settings 6/6. Details and what is
  not yet measured: `docs/live-translation.md`.
* Supabase security advisor: no new anonymous-callable functions and no tables without access rules.
* Found and fixed while testing: the browser's speech-language check crashed the test browser when called on page
  load; it now runs only when someone opens Translate.

# OWASP ASVS 4.0.3 baseline (Level 2) — mapping

Where each control lives and how it's tested. "Partial" items are explained under Gaps.

| ASVS | Control | Where | Tested by |
|---|---|---|---|
| V1.4 | Access control enforced on a trusted layer | Postgres RLS and SECURITY DEFINER functions with `search_path=''`; server checks tokens with Supabase | `tests/db/*`, `tests/ui/test_roles.py` |
| V2.1.1 | Passwords at least 10 characters (UI) | `auth.js`; Supabase password policy | manual |
| V2.2.1 | Anti-automation: lockout and rate limits | Sign-in proxy, `auth_login_result`, token buckets | `tests/server/http.test.js`, `security_core_test.sql` — **partial** (direct Supabase sign-in) |
| V2.2.2/V2.8 | Second factor (TOTP) for staff, professionals optional/required | `assert_staff`, `has_role` with `mfa_tutors` | db tests |
| V2.2.3 | Notify on sign-in from new device / after lockout | `auth_login_result` notifications | db tests |
| V2.7/V2.9 | Phishing-resistant authenticator for privileged actions | WebAuthn step-up `lib/webauthn.js`, `require_stepup` | `tests/server/webauthn.test.js`, db tests |
| V3.3 | Session termination, revoke other sessions | `revoke_my_sessions`, `admin_revoke_sessions`, `session_ok` | db tests, UI test |
| V3.4 | Tokens not in cookies; bearer tokens only | supa.js (localStorage), server ignores cookies | design |
| V4.1.3 | Least privilege; admin scopes | `require_scope`, scoped menus | db tests, UI test |
| V4.1.5 | Access control fails securely | functions raise 42501; unknown API routes 404 | server + db tests |
| V4.2.1 | IDOR protection | RLS on ids; recipients checked on publish | db tests |
| V4.3.1 | Admin interfaces need MFA | `staffGuard`, `assert_staff` | UI + db tests |
| V5.1/V5.2 | Input validation, output encoding | parameterized RPCs (PostgREST), `SSC.esc` on every insertion | code review, CodeQL/Semgrep in CI |
| V5.3.3 | XSS: CSP without unsafe-inline/eval | `SECURITY_HEADERS`, vercel.json, meta CSP | `http.test.js` |
| V7.1 | No credentials or personal data in logs | `clean_details`, hashed email/IP | `security_core_test.sql` |
| V7.2 | Security events logged | `security_events`, server `report()` | db + server tests |
| V7.3 | Log integrity | Hash-chained audit log, update/delete blocked | db tests |
| V8.3 | Sensitive data: short-lived download links | 60 s signed URLs, download disposition | UI |
| V9.1 | TLS everywhere, HSTS | Render/Vercel TLS, HSTS header | `http.test.js` |
| V10.3 | Dependency integrity | zero runtime deps; Dependabot, Trivy, npm audit | CI |
| V12.1/12.2 | File type by content, size limits | `lib/uploads.js` | `uploads.test.js` |
| V12.4 | Files not executable, stored outside web root | private buckets; server never serves uploads | design, `http.test.js` |
| V12.6 | Malware scanning | ClamAV INSTREAM, fail closed | `clamav.test.js` |
| V13.1 | API origin checks, CORS allow-list | `originAllowed`, `cors()` | `http.test.js` |
| V13.2.3 | CSRF | No cookie auth; Origin check on POST | `http.test.js` |
| V14.2 | Dependency/secret scanning in CI | `.github/workflows/security.yml` | CI |
| V14.4 | Security headers | CSP, nosniff, XFO, CORP, COOP, Referrer, Permissions | `http.test.js` |

## Gaps (to close or accept before production)

1. V2.2.1: Supabase's sign-in endpoint is public; lockouts apply only through our proxy. Options: Supabase Teams plan (password verification hook), or a custom auth domain behind the WAF.
2. V7.3: Audit log is tamper-evident against everyone except the database superuser; ship events to a SIEM for an independent copy.
3. V1.14/V14: No independent penetration test yet (required).

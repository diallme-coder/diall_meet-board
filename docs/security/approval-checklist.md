# Production approval checklist

Nothing reaches the live site until a **Super Admin** signs off here. The work is on branch `security-ux-upgrade` with its own preview.

## Before approval
- [ ] Preview site and preview server open and work (sign in, dashboards for all five roles).
- [ ] Automated checks green in GitHub Actions (server, UI, accessibility, CodeQL, Semgrep, gitleaks, dependencies).
- [ ] Database tests pass on a test database (`node scripts/run-db-tests.js`).
- [ ] Each role tested by hand on the preview: student (minor and adult), parent, professional, admin, Super Admin.
- [ ] Publishing tested: assignment with a file, announcement (now and scheduled), quiz and exam.
- [ ] Upload a clean file and the EICAR test file on the preview: the test file must be refused and an incident must open.
- [ ] Waiting room, host-only screen share and recording consent tested in a real meeting.
- [ ] Existing features still work: meetings, Watch Live, notifications, calendar, quizzes, payments, AI tutor.
- [ ] Super Admin has added a passkey on the **production** address.
- [ ] **Independent penetration test** done and High/Critical findings fixed.
- [ ] Legal review of consent wording (recording, under-13 consent).

## Go-live steps (after approval)
1. Merge `security-ux-upgrade` into `main` (Vercel deploys the site).
2. Before merging, point `vercel.json` (rewrite and Content-Security-Policy) and the CSP in `app.html` and `auth.html` back from the preview server `smartshare-secure.onrender.com` to `smartshare-classroom.onrender.com`. The live server picks up the new code from `main` automatically.
   On the live server set `ALLOWED_ORIGINS=https://diallmeet-board.vercel.app`, `PUBLIC_API_ORIGIN=https://smartshare-classroom.onrender.com`, and generate `SSC_SERVER_SECRET`, `SSC_SIEM_SECRET`, `SIEM_FEED_TOKEN`, `IP_HASH_SALT` in Render; then register the logged secret fingerprints in the database.
   Virus scanning stays off on the free plan (option chosen 2026-12-20); add it later with the Docker image on a 2 GB plan.
3. Turn protections on in pilot, then for everyone (order in `README.md`).
4. Apply the Vercel Firewall rules in Log mode, then Deny.

Approved by (Super Admin): Mahmoud Diallo, in chat   Date: 2026-12-21
Go-live done: URLs switched to smartshare-classroom, live server ALLOWED_ORIGINS / PUBLIC_API_ORIGIN / NODE_VERSION set, merged to main.
Still open from "Before approval": hand tests per role, EICAR upload test, passkey on production, penetration test, legal review of consent wording; the four security secrets and ANTHROPIC_API_KEY on the live server.

Teaching Studio and Live PDF Teaching: approved by (Super Admin) Mahmoud Diallo, in chat, 2026-12-25 ("Make it live").
Go-live done: URLs switched back to smartshare-classroom, merged to main, deployed to Vercel production and the live Render server.

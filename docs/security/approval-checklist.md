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
2. Point production `/api` to the new Docker server and set its environment.
3. Turn protections on in pilot, then for everyone (order in `README.md`).
4. Apply the Vercel Firewall rules in Log mode, then Deny.

Approved by (Super Admin): ____________________   Date: __________

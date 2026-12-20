# SmartShare Classroom

An all-in-one online classroom: homework help, tutoring, video meetings, screen sharing, a shared whiteboard, document sharing, and dashboards for students, parents, professionals (tutors), admins and super admins.

The site is plain HTML, CSS and JavaScript. A small Node server (`server.js`) introduces people who open the same meeting code. It has no dependencies and no build step.

## Run it

```bash
node server.js          # Node 18+, no npm install needed
# open http://localhost:8080
```

Click **Start Meeting** and share the code or invite link. **Anyone who opens the same code joins the same room, from any device.**

Camera, microphone and screen sharing need **https** (or localhost), so deploy behind https. Render works out of the box: create a **Web Service** with start command `node server.js`.

### How joining works

1. Everyone who opens `meeting.html?room=<code>` connects to the server's signaling relay for that code.
2. The server introduces them to each other and passes WebRTC setup messages. That is all it does.
3. Audio, video and screen share run over WebRTC media tracks. Chat, whiteboard, hand raises and files run over a WebRTC data channel, directly between participants. **The server never sees media, messages or files.**

If the site is opened without the server (for example on GitHub Pages), meetings fall back to **This browser only** mode, which connects tabs in the same browser. The lobby and room show which mode is active.

### When people can't see or hear each other

Calls connect directly between participants. Some networks block that: mobile data, school and office Wi-Fi, and strict firewalls. When a direct connection fails:
- Each side retries twice. The person with the smaller ID makes the call, so both sides never call at once.
- After 10 seconds, **chat, the whiteboard and hand raises automatically go through the meeting server** (passed along, never stored). The tile shows "Chat only".
- **Video and audio need a TURN relay** on those networks. To turn it on (free tier):
  1. In the Cloudflare dashboard, open **Realtime → TURN Server → Create**. Copy the **Turn Token ID** and **API Token**.
  2. In the Render dashboard, open service `smartshare-classroom` → **Environment**. Add `CF_TURN_KEY_ID` and `CF_TURN_API_TOKEN`, then save. Render redeploys automatically.
  3. In a meeting, open **People**. Each person shows "connected directly" or "connected via relay".

### Server settings (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8080` | Port to listen on |
| `LIVEKIT_URL` | LiveKit server, e.g. `wss://your-project.livekit.cloud` |
| `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | From LiveKit Cloud → Settings → Keys. Enter them in Render yourself. |
| `STUN_URLS` | `stun:stun.l.google.com:19302` | STUN servers, comma-separated |
| `CF_TURN_KEY_ID`, `CF_TURN_API_TOKEN` | (none) | **Recommended.** Cloudflare Realtime TURN relay. Short-lived credentials are generated on the server |
| `METERED_DOMAIN`, `METERED_API_KEY` | (none) | Alternative: Metered TURN relay |
| `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` | (none) | Any other TURN server (static credentials) |
| `MAX_PEERS` | `12` | People per room. Mesh calls work best with up to about 6 on video |
| `ANTHROPIC_API_KEY` | (none) | Turns on the AI tutor (homework help). Enter it in Render yourself; it never reaches the browser |
| `AI_MODEL` | `claude-haiku-5-5` | Model the AI tutor uses |

## Feature status

| Feature | Status | Notes |
|---|---|---|
| Homepage with Start Meeting, Join Meeting, Find Tutor, AI Homework Help | ✅ Works now | |
| Camera and microphone with mute and preview | ✅ Works now | Devices stay off until the user turns them on |
| Screen sharing with presenter view | ✅ Works now | `getDisplayMedia` |
| Joining the same room with a code, from any device | ✅ Works now | Needs `server.js` running. Falls back to same-browser tabs without it |
| Peer-to-peer video and audio | ✅ Works now | WebRTC, with STUN by default. Add TURN for strict networks |
| Whiteboard (pen, highlighter, text, eraser, colors, undo, clear, PNG export) | ✅ Works now | Live sync. Late joiners get the current board |
| Meeting chat, raise hand, participant list | ✅ Works now | Over the WebRTC data channel |
| Document sharing (PDF, images, text, up to 10 MB) | ✅ Works now | Sent peer to peer in chunks and never uploaded |
| Math step solver (linear equations, fractions) | ✅ Works now | Runs in the browser, no `eval` |
| Tutor directory | ✅ Works now | Approved tutors from the database |
| TURN relay for very strict networks | 🟧 Needs a TURN provider | Set the `TURN_*` variables |
| Large meetings (more than ~6 cameras) | 🟧 Needs a media server (SFU) | |
| AI tutor answers | 🟧 Needs backend | Server-side AI API (`HOMEWORK_API` in `js/homework.js`) |
| Bookings sent to tutors, payments, email | 🟧 Needs backend | |
| Recording, transcripts, captions | 🟧 Needs backend | Media server plus storage |
| Waiting room, host controls, saved chat | 🟧 Needs backend | |
| Sign-up, login, Google, email verification, password reset, profile, two-factor | ✅ Works now | Supabase Auth (complete the setup steps below) |
| 5 roles with separate dashboards, enforced by Row Level Security | ✅ Works now | Student, Parent, Professional (Tutor), Admin, Super Admin |
| Tutor approval, tutoring requests, lessons, homework, recordings | ✅ Works now | Private Storage buckets |
| Private meetings (invited and signed-in users only) | ✅ Works now | Checked by the server through the database |

In the interface, every feature carries one of the badges **Works now**, **Needs backend** or **Sample data**.

## Accounts, roles and security (Supabase)

Sign-in and permissions run on **Supabase Auth + PostgreSQL with Row Level Security** (project `smartshare-classroom`). The rules live in the database, so hiding a button is never the only protection. Schema and policies: `supabase/migrations/`.

| Role | Dashboard and permissions |
|---|---|
| **Student** | Request tutoring (any professional or a chosen one), join private lessons and invited meetings, upload homework (private files), read feedback, link parents with a one-time code, apply to become a professional |
| **Parent** | Sees nothing until the child confirms the link. Then: the child's lessons, requests, Study Circles and homework status with feedback; books tutoring; approves or rejects Study Circle invitations; creates circles with a chosen professional; sets Single/Multiple circle mode, allowed subjects and meeting permissions. Never sees homework files or recordings |
| **Professional (Tutor)** | Only after an admin approves their application. Accept or decline requests, schedule lessons (each creates a private meeting), keep lesson notes, review homework sent to them, host meetings and presentations, upload recordings, edit their public profile |
| **Admin** | Users (search, add or remove Student/Parent/Professional roles, suspend or reactivate), professional approvals, operations overview, audit log, CSV export. **Two-factor sign-in required** |
| **Super Admin** | Everything an admin can do, plus grant or remove Admin and Super Admin access. There is always at least one super admin |

**Notifications.** Parents get alerts when a child joins, leaves or misses a session, submits homework or gets feedback, and when a Study Circle needs approval. Everyone gets reminders 30 minutes before lessons. Channels: in-app (bell and Notification Center), email (Resend), browser push and optional SMS (Twilio). Each person chooses per type and channel. Events are recorded in Supabase; pg_cron runs reminders and missed-session checks every 5 minutes and wakes the `notify-dispatch` Edge Function, which sends the queue. Duplicates are blocked by a unique key per person and event. Notifications link into the signed-in app, never to a meeting code.

To turn on email and SMS, add these in Supabase → Edge Functions → Secrets: `RESEND_API_KEY`, `RESEND_FROM` (a sender on a domain you verified in Resend), and for SMS `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`. Without them those channels are skipped; in-app and browser push work already.

**Live sessions on LiveKit.** When `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` are set on the server (Render → Environment), every meeting runs on LiveKit, a media server that also works on networks that block direct connections. The server signs a short-lived token per person per room only after the database allows entry, and the token carries the permissions: parents watching are observers who can't publish; students under 18 get camera, microphone and screen sharing only as their parent allows. Without these variables, meetings keep using direct peer-to-peer connections. LiveKit's browser library (Apache-2.0) is included as `js/livekit-client.umd.js`.

**Watch Live.** A verified parent of a student in a lesson or Study Circle sees a 🟢 In session status and a Watch Live button. They join as an observer with microphone and camera off; everyone sees a banner and a badge on their tile; the professional and the child get a notification; the observer can ask to speak and only the host can allow it. Recording stays off: it needs consent from everyone in the session and a recording service, which are not set up.

**Progress, calendar and scheduling.** Students and parents see attendance, homework completion (assignments submitted ÷ assigned), average lesson rating, progress by subject, professionals' feedback and next-step recommendations, with charts and a report to download (CSV) or print/save as PDF. A month calendar shows lessons and Study Circle sessions. Parents approve lessons for children under 18 before they happen; parents, adult students and professionals can cancel or propose a new time, and the other side accepts or keeps the old time. Professionals finish a lesson with a short report (1–5 progress, feedback, recommendation), set assignments for a student or a whole circle, and schedule circle sessions. Reminders go out 30 minutes before both kinds of session.

**How it is enforced:**
- Every table has RLS. Roles, statuses, approvals and feedback can only change through `SECURITY DEFINER` functions that check the caller, never by direct writes.
- **No self-escalation.** Sign-up can only create Student or Parent, or a *pending* Professional (Tutor) application. Nobody can change their own roles. Only super admins grant admin access. Professional access requires an approved application.
- **Parents need the child's confirmation.** A parent asks to link a child by email (the reply never says whether the email exists); the child confirms from their own account. Students under 18 can't remove a parent link themselves; an admin can.
- **Minors (under 18, or no birth date yet).** Tutoring only inside Study Circles a parent approved and lessons a parent booked. They can't send tutoring requests, join quick rooms, accept invitations or be invited to other meetings. Until a parent is linked, tutoring tools stay locked.
- **Study Circles.** A professional's small group with its own private meeting. Professionals propose students; a minor becomes a member only after a parent approves. Parents choose Single or Multiple circles per child, allowed subjects, and whether the child may join sessions, use camera, microphone, screen sharing, chat and files. Admins can't read circles or parental settings.
- **Two-factor sign-in for admins.** Admin functions and admin reads require a session verified with two-factor sign-in (JWT `aal2`). A stolen admin password alone isn't enough.
- **Admins can't see private content.** Meetings, lessons, homework files and recordings are readable only by the people involved. Admins see accounts, roles and counts only. Super admins can't see this content either.
- **Private meetings.** The meeting server asks the database (`join_meeting`) as the signed-in user before handing out a one-time entry ticket. Uninvited or signed-out people can't connect. Quick rooms started from the homepage stay open to anyone with the code.
- **Private files.** Homework and recordings are kept in private Storage buckets, with folder-based policies, size limits and file type allow-lists. Files are opened through 2-minute signed links.
- Every admin action is written to the audit log. Profile columns users can edit are limited to their name, bio, school and subjects.
- Helper functions that take another user's ID are kept in a non-API `private` schema.

Verified with 41 database tests run as each role. Some examples: a student can't insert an admin role, an admin without two-factor sign-in is blocked, an admin can't grant admin, an admin with two-factor sees 0 homework, lessons and recordings, and uninvited users are denied a meeting.

### One-time setup in the Supabase dashboard (project `smartshare-classroom`)

1. **Authentication → URL Configuration:** set Site URL to `https://smartshare-classroom.onrender.com` and add `https://smartshare-classroom.onrender.com/**` to Redirect URLs. Without this, email links point to localhost.
2. **Authentication → Emails → SMTP Settings:** add your own SMTP provider (for example Resend, SendGrid or Gmail). Supabase's built-in email only reaches your team members' addresses and is heavily rate-limited, so other users won't receive verification or reset emails until this is set.
3. **Authentication → Sign In / Providers → Google:** turn it on and paste a Google OAuth client ID and secret from Google Cloud Console. The authorized redirect URI is `https://jictreknoeqqfnzwzpvy.supabase.co/auth/v1/callback`.
4. **Authentication → Sign In / Providers → Email:** keep "Confirm email" on, set the minimum password length to 10, and turn on leaked-password protection if your plan has it.
5. **Make yourself super admin.** Register on the site, then run this in the SQL editor:
   `select public.bootstrap_super_admin('you@example.com');`
   It only works while no super admin exists, and the app can't call it. Then sign in and turn on two-factor under **Account & security**.

## Support, payments, reports and platform settings

- **Help & support:** every user can send a request (account, payments, technical, safety, other) and follow the conversation. Safety reports are marked high priority. Admins answer in **Support**, assign requests to themselves and mark them resolved. Each step notifies the other side.
- **Invoices:** professionals bill a student for a lesson or a month. Parents get the invoices for children under 18, and adults get their own. The payer pays the professional directly, then presses "I've paid", and the professional confirms. No card or bank numbers are stored. Online card payments need a payment provider, which isn't connected.
- **Study Circle messages:** the circle's professional, its students and their parents can talk inside the circle. Students under 18 can post only if their parent allows chat. Administrators can't read these messages.
- **AI tutor:** `POST /api/ai/tutor` checks the user's sign-in and daily limit in Supabase (`ai_tutor_begin`), then asks the AI provider. Questions and answers aren't stored, only a daily count. Parents can switch it off for a child. Super admins set the daily limit or turn it off.
- **Reports (admins):** weekly lessons, new accounts, support requests and AI use. Also homework, invoices and Study Circle totals, with CSV download. Counts only, no private content.
- **Super admin:** Plans & subscriptions (plans are assigned by hand), Security (2FA status of every admin and a checklist), and Platform settings (announcement banner, professional applications on/off, AI tutor, invoices, currency, support email, plans, integration status).

## School levels, parental consent and family plans

- **School levels:** students choose Elementary, Middle school, High school or College at sign-up (a parent can change it for a child). Elementary children get a simpler "My day" dashboard; college students get an independent account. The AI tutor starts at the student's level. Safety rules always follow the date of birth, never the level.
- **Parental consent (under 13):** a child under 13 (or with no birth date) can't join Study Circles or sessions, or use the AI tutor, until a linked parent gives permission (`give_consent`, recorded with a version and date, and withdrawable). This is enforced in the database through `private.has_parent()`. New links for children under 13 start with the AI tutor and chat off, and phone numbers aren't collected for them.
- **Family plans:** a plan can include several children with a price for each extra child and a maximum. Parents see the price for their number of children and request a plan; adult students and professionals see their own plans. Requests arrive in Support (card payments aren't connected), and a super admin sets the plan and the number of children it covers.

## Quizzes, grading and the gradebook

- **Quiz Management Center (professionals):** three ways to start (🤖 Generate with AI, ✍️ Create Manually, 🔄 Hybrid Quiz). Questions are multiple choice (2–6 options) or true/false, each with points and an optional explanation. Settings cover the Study Circle (everyone or selected students), deadline, time limit, attempts, passing score, shuffled order, when scores appear (right away, after the deadline, or when released), and whether answers and explanations are shown. Quizzes can be saved as drafts, previewed, published now or scheduled, closed, duplicated and deleted (only while there are no grades).
- **AI generator:** `POST /api/ai/quiz` takes pasted text, a Word file (text read in the browser, `js/doc-text.js`) or a PDF up to about 3 MB (sent to the model as a document). It checks in Supabase that the caller is a professional and within the daily AI limit (`ai_quiz_begin`). Only lesson material is sent. Generated questions are marked AI and saved as unchecked, and the database refuses to publish until the professional has checked every one.
- **Question bank:** professionals save questions (☆ in the editor, or New question) and add them to any quiz, or start a quiz from selected bank questions.
- **Taking a quiz:** `start_quiz` returns the questions without answers or explanations. Answers autosave every few seconds (`save_answers`), a timer submits automatically when time runs out, and a background job grades attempts left open past their time.
- **Grading:** `grade_attempt` runs in the database: weighted points, percent, pass/fail. Results go to the gradebook; students and parents see scores and answers only when the quiz's release rule allows (`quiz_result`, `gradebook`). Parents get a notification when a result is released.
- **Analytics:** average, highest and lowest scores, pass rate, correct answers by question (most-missed list), score distribution, a gradebook across all quizzes with each student's change from first to latest score, and CSV downloads.
- Administrators can't read quiz content, attempts or grades.

## Question import

The Quiz Builder has four ways to add questions: 📁 Upload File, 📋 Paste Questions, 🤖 Generate with AI and ✍️ Add Manually. Any mix works in one quiz.

- **Files read in the browser** (`js/quiz-import.js`, no libraries): Word (.docx, including automatic numbering, tables and bold or highlighted answers), PDF (text PDFs, including compressed object streams), Excel (.xlsx), CSV (comma, semicolon or tab) and text. Files are never uploaded. Limits: 10 MB (2 MB for CSV and text), 100 questions per quiz. File type is checked by content, not just by name, and compressed files are capped to stop zip bombs.
- **Detection:** numbered questions; lettered, bulleted or numbered choices; inline choices ("A) 3 B) 4"); `Answer:` lines; `*`, `[x]` or ✓ marks; answer keys at the end ("1. B", "1-B, 2-C"); `(T/F)` and True/False choices; `(2 points)`; `Explanation:` lines; English and French keywords. Spreadsheets are matched by column headers (Question, Type, Option A–F, Answer, Points, Explanation, or Correct answer + Wrong answer columns). A template is available from the upload panel.
- **Review before adding:** each question is marked ✓ ready, ⚠ check (duplicate questions or choices, answer taken from bold text) or ✕ fix (no correct answer, an answer that matches no choice, more than one correct answer, too few or too many choices, an empty question). Professionals edit questions and choices, pick the answer, set points, untick questions they don't want, and see lines that weren't used. Questions marked ✕ can't be added until they're fixed.
- **Scanned PDFs:** when a PDF has no readable text, the AI can read it (`POST /api/ai/quiz` with `mode: "extract"`). It copies the existing questions and never guesses an answer. Questions it reads count as AI questions, so the professional must check each one before publishing.
- **Editor:** drag ⠿ (mouse or touch) or use the arrow keys to reorder, duplicate, delete, save one or all to the question bank. Problems are listed in red, and publishing is blocked until they're fixed.
- **Notifications and progress (migration 0011):** parents linked to an assigned student get a notification when a quiz opens. Progress dashboards and CSV reports include released quiz results (average, scores over time, average by subject).

## Project structure

```
server.js         Web server + meeting signaling relay (zero dependencies)
index.html        Homepage
meeting.html      Lobby, meeting room, and the screen shown after leaving
tutors.html       Find a tutor
homework.html     Math step solver and AI tutor
css/styles.css    Design system (navy, blue, white)
css/meeting.css   Meeting room styles
js/common.js      Header, footer, toasts, escaping, secure room codes
js/meeting.js     Media, WebRTC, chat, files, stage views
js/whiteboard.js  Whiteboard engine
js/solver.js      Equation and fraction solver
js/homework.js    Homework page and AI endpoint hook
js/tutors.js      Tutor search and booking
auth.html         Login, registration, Google, email links, password reset, two-factor
app.html          Signed-in app: separate dashboard and menu per role, Account & security
js/config.js      Supabase URL and publishable key (public by design)
js/supa.js        Small dependency-free Supabase client (Auth, REST/RPC, Storage, MFA)
js/auth.js        Login page logic
js/app.js         Role dashboards
supabase/migrations/  Database schema, RLS policies, secure functions, storage policies
```

## Security and privacy

The full security design, status of each protection, switches, server settings, SIEM export, firewall rules, incident runbook, OWASP ASVS mapping and the production approval checklist are in [`docs/security/`](docs/security/README.md). In short:

- **Sign-in** goes through our server, which locks accounts after repeated wrong passwords, flags suspicious sign-ins and new devices, and records events without storing emails or IP addresses in clear.
- **Passkeys** (fingerprint, face, PIN or security key) confirm privileged administrator actions; everyone can see and sign out their devices.
- **Uploads** are checked for their real type, macros and scripts, and scanned with ClamAV before they're stored; downloads use 60-second links.
- **Preview before publishing**: assignments, announcements, quizzes and exams are drafts until a final check passes.
- **Security Center** for incidents, events, lockouts, audit-log integrity, settings and admin scopes.
- New protections start off and are turned on per user group (pilot first) by a Super Admin.

- A strict Content Security Policy on every page: scripts and styles load only from this site. There is no inline script and no `eval`.
- No analytics, trackers, CDNs or web fonts are loaded from other sites. The referrer policy is `no-referrer`.
- Room codes come from `crypto.getRandomValues` and are checked against a strict pattern, in the browser and on the server.
- Signaling server: each connection gets a random secret that is required to send; the sender's identity is set by the server, not the message. Messages are size-limited (64 KB) and rate-limited, rooms are capped, and only whitelisted site files are served (no path traversal).
- All user text (names, chat, file names) is written as text or escaped before it is shown.
- Whiteboard strokes and files from other participants are validated (type allow-list, size limit, shape checks) before use.
- Camera and microphone tracks are stopped, not just muted, so the device light turns off. All media stops when you leave or close the tab.
- Shared files stay in memory and are never uploaded.

## Accessibility

- Skip link, landmarks, and visible focus on every control
- Keyboard support: arrow keys move between tabs (meeting panel, dashboard roles) and whiteboard colors
- Live announcements for joins, leaves, chat messages, raised hands and presenting
- Labeled controls with `aria-pressed` state, and contrast that meets WCAG AA
- Supports `prefers-reduced-motion` and adapts to phones, tablets and desktops

## Backend integration plan

1. **Cross-device meetings: done** (`server.js`). Next steps: add a TURN provider (`TURN_*` variables) and, for more than about 6 people on video, an SFU such as LiveKit, mediasoup or Janus. To run several server instances, move room membership into Redis pub/sub.
2. **Auth and roles: done** (Supabase, see above).
3. **AI tutor.** Create `POST /api/homework-help` that accepts `{ subject, level, mode, question }` and returns `{ steps: [], hint }`. Set `HOMEWORK_API = "/api/homework-help"` in `js/homework.js`. Keep the AI provider key on the server, and add rate limiting and content filtering.
4. **Data: done** for tutors, requests, lessons, homework, meetings and recordings. Next: payments for tutoring sessions.
5. **Recording and storage.** Add a media server for recording, object storage with signed URLs, and retention rules from the admin settings.
6. **Headers: done.** `server.js` sends CSP, HSTS, `nosniff`, `Referrer-Policy` and `Permissions-Policy` on every response.

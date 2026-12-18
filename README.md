# SmartShare Classroom

An all-in-one online classroom: homework help, tutoring, video meetings, screen sharing, a shared whiteboard, document sharing, and dashboards for students, tutors, professionals and administrators.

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

### Server settings (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8080` | Port to listen on |
| `STUN_URLS` | `stun:stun.l.google.com:19302` | STUN servers, comma-separated |
| `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` | (none) | TURN relay for strict networks (some school and office Wi-Fi). Without it, a few networks can't connect directly |
| `MAX_PEERS` | `12` | People per room. Mesh calls work best with up to about 6 on video |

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
| Tutor search and filters | ✅ Works now | Uses sample tutor profiles |
| Booking requests, homework history | ✅ Works now (this tab only) | Stored in `sessionStorage` |
| Dashboards for all 4 roles | 🟦 Sample data | Layout and interactions are done; data comes from `js/data.js` |
| TURN relay for very strict networks | 🟧 Needs a TURN provider | Set the `TURN_*` variables |
| Large meetings (more than ~6 cameras) | 🟧 Needs a media server (SFU) | |
| Sign-in, accounts, role-based access | 🟧 Needs backend | |
| AI tutor answers | 🟧 Needs backend | Server-side AI API (`HOMEWORK_API` in `js/homework.js`) |
| Bookings sent to tutors, payments, email | 🟧 Needs backend | |
| Recording, transcripts, captions | 🟧 Needs backend | Media server plus storage |
| Waiting room, host controls, saved chat | 🟧 Needs backend | |
| Admin console: enable/disable users and each of their roles, role permissions, admins, reports | ✅ Works now (this browser) | Admin and super admin rules, live enforcement, Preview as |
| Real admin sign-in and server-side enforcement of roles | 🟧 Needs backend | |
| Admin security policies (MFA, retention, consent) | 🟧 Needs backend | Shown read-only until enforced on the server |

In the interface, every feature carries one of the badges **Works now**, **Needs backend** or **Sample data**.

## Roles and permissions (Admin console)

Open **Admin** in the menu (`admin.html`).

| Who | Can do |
|---|---|
| **Simple user** | Holds any mix of the Student, Tutor and Professional roles. Can do what those roles allow |
| **Admin** | Turn simple users' accounts and each of their roles on or off (one at a time, **All on / All off**, or in bulk), edit Student/Tutor/Professional permissions, run reports. Cannot touch admins or super admins |
| **Super admin** | Everything an admin can, plus: manage admins and super admins, turn a role off for the whole platform, decide what admins may do (delegation), super-admin-only reports, reset. There is always at least one super admin |

A user can do something only if their account is enabled, they hold a role that is on (for them and platform-wide), and that role has the permission. Permissions: start/join meetings, share screen, camera and mic, draw on the whiteboard, share files, chat, AI Homework Help, book tutors, appear in tutor search, view recordings.

Changes apply straight away across the site, including **inside a running meeting**: turn off screen sharing or camera and it stops. Use **Preview as** on any user to browse the site exactly as they would.

**Reports** (ideas adapted from directory-management report tools such as ManageEngine ADManager Plus):
- A searchable library of 19 reports in 5 categories: Users, Roles, Permissions, Administrators, and Access reviews. Examples: inactive users, never signed in, no MFA, users with no active role, who can / who is blocked from a permission, privileged access review, and disabled accounts that still hold roles
- Filters on each report, for example the inactive period, role or permission
- Act from the report: select users and enable or disable their accounts or all their roles
- Export to CSV (protected against spreadsheet formula injection), or Print / Save as PDF
- Schedules (daily, weekly or monthly to an email address) are saved now; sending them needs email on the server
- Delegation: super admins choose whether admins may run reports, and some reports are super admin only
- Every change is recorded in the **Activity log**

> **Needs backend:** real sign-in for admins and super admins, and enforcing these rules on the server. In this preview, the policy is stored in the browser (`localStorage`, see `js/policy.js`) and "Signed in as Admin / Super admin" is a switch. The server should expose the same model (`GET/PATCH /api/users/:id`, `/api/roles`, with checks on every request) and the client should load it instead.

## Project structure

```
server.js         Web server + meeting signaling relay (zero dependencies)
index.html        Homepage
meeting.html      Lobby, meeting room, and the screen shown after leaving
tutors.html       Find a tutor
homework.html     Math step solver and AI tutor
dashboard.html    Student / Tutor / Professional / Admin dashboards (#student, #tutor, ...)
css/styles.css    Design system (navy, blue, white)
css/meeting.css   Meeting room styles
js/common.js      Header, footer, toasts, escaping, secure room codes
js/meeting.js     Media, WebRTC, chat, files, stage views
js/whiteboard.js  Whiteboard engine
js/solver.js      Equation and fraction solver
js/homework.js    Homework page and AI endpoint hook
js/tutors.js      Tutor search and booking
js/dashboard.js   Role dashboards
js/policy.js      Roles, permissions, admin vs super admin rules, checks used by every page
js/admin.js       Admin console: users, role permissions, administrators, activity log
js/admin-reports.js  Admin console: report library, actions, export, schedules
admin.html        Admin console
js/data.js        SAMPLE DATA (replace with API calls)
```

## Security and privacy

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
2. **Auth and roles.** Add sign-in with sessions in secure, HttpOnly cookies, require MFA for tutors and admins, and enforce roles on the server. Then gate `dashboard.html` behind it.
3. **AI tutor.** Create `POST /api/homework-help` that accepts `{ subject, level, mode, question }` and returns `{ steps: [], hint }`. Set `HOMEWORK_API = "/api/homework-help"` in `js/homework.js`. Keep the AI provider key on the server, and add rate limiting and content filtering.
4. **Data.** Replace `js/data.js` with API calls for tutors, sessions, assignments, bookings, users, verification and reports.
5. **Recording and storage.** Add a media server for recording, object storage with signed URLs, and retention rules from the admin settings.
6. **Headers: done.** `server.js` sends CSP, HSTS, `nosniff`, `Referrer-Policy` and `Permissions-Policy` on every response.

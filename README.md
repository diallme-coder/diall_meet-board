# SmartShare Classroom

An all-in-one online classroom: homework help, tutoring, video meetings, screen sharing, a shared whiteboard, document sharing, and dashboards for students, tutors, professionals and administrators.

The site is plain HTML, CSS and JavaScript. It has no build step, no dependencies and no third-party scripts.

## Run it

```bash
python3 -m http.server 8080
# open http://localhost:8080
```

Camera, microphone and screen sharing need **https** or **localhost**. Any static host works: GitHub Pages, Vercel, Netlify, or a Render static site.

**Try a meeting:** click **Start Meeting**, then open the same meeting link in a second browser tab. Video, audio, screen sharing, chat, whiteboard and files all work between the two tabs.

## Feature status

| Feature | Status | Notes |
|---|---|---|
| Homepage with Start Meeting, Join Meeting, Find Tutor, AI Homework Help | ✅ Works now | |
| Camera and microphone with mute and preview | ✅ Works now | Devices stay off until the user turns them on |
| Screen sharing with presenter view | ✅ Works now | `getDisplayMedia` |
| Peer-to-peer video and audio | ✅ Works now (same device) | WebRTC. Signaling uses `BroadcastChannel`, which only reaches tabs in the same browser |
| Whiteboard (pen, highlighter, text, eraser, colors, undo, clear, PNG export) | ✅ Works now | Live sync between tabs |
| Meeting chat, raise hand, participant list | ✅ Works now | Between tabs |
| Document sharing (PDF, images, text, up to 10 MB) | ✅ Works now | Files are sent peer to peer and never uploaded |
| Math step solver (linear equations, fractions) | ✅ Works now | Runs in the browser, no `eval` |
| Tutor search and filters | ✅ Works now | Uses sample tutor profiles |
| Booking requests, homework history | ✅ Works now (this tab only) | Stored in `sessionStorage` |
| Dashboards for all 4 roles | 🟦 Sample data | Layout and interactions are done; data comes from `js/data.js` |
| Meetings across devices | 🟧 Needs backend | WebSocket signaling server plus STUN/TURN |
| Sign-in, accounts, role-based access | 🟧 Needs backend | |
| AI tutor answers | 🟧 Needs backend | Server-side AI API (`HOMEWORK_API` in `js/homework.js`) |
| Bookings sent to tutors, payments, email | 🟧 Needs backend | |
| Recording, transcripts, captions | 🟧 Needs backend | Media server plus storage |
| Waiting room, host controls, saved chat | 🟧 Needs backend | |
| Admin security policies (MFA, retention, consent) | 🟧 Needs backend | Shown read-only until enforced on the server |

In the interface, every feature carries one of the badges **Works now**, **Needs backend** or **Sample data**.

## Project structure

```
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
js/data.js        SAMPLE DATA (replace with API calls)
```

## Security and privacy

- A strict Content Security Policy on every page: scripts and styles load only from this site. There is no inline script and no `eval`.
- No analytics, trackers, CDNs or web fonts are loaded from other sites. The referrer policy is `no-referrer`.
- Room codes come from `crypto.getRandomValues` and are checked against a strict pattern.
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

1. **Signaling and cross-device calls.** Replace the `Signal` object in `js/meeting.js` with a WebSocket client that has the same `open` / `send` / `close` interface. Messages are already plain JSON (`hello`, `welcome`, `signal`, `state`, `chat`, `stroke`, `doc`, `bye`). Add STUN/TURN servers to `ICE_SERVERS` and issue TURN credentials from the server. For more than about 6 people, use an SFU such as LiveKit, mediasoup or Janus.
2. **Auth and roles.** Add sign-in with sessions in secure, HttpOnly cookies, require MFA for tutors and admins, and enforce roles on the server. Then gate `dashboard.html` behind it.
3. **AI tutor.** Create `POST /api/homework-help` that accepts `{ subject, level, mode, question }` and returns `{ steps: [], hint }`. Set `HOMEWORK_API = "/api/homework-help"` in `js/homework.js`. Keep the AI provider key on the server, and add rate limiting and content filtering.
4. **Data.** Replace `js/data.js` with API calls for tutors, sessions, assignments, bookings, users, verification and reports.
5. **Recording and storage.** Add a media server for recording, object storage with signed URLs, and retention rules from the admin settings.
6. **Headers.** When served from a real backend, send the CSP as an HTTP header as well, together with `Strict-Transport-Security`, `X-Content-Type-Options: nosniff` and `Permissions-Policy: camera=(self), microphone=(self), display-capture=(self)`.

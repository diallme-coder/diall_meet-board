# Live PDF teaching and the interactive blackboard

Tutors can open a PDF, write on it, show it live to a Study Circle and save their notes for students afterwards. The workflow is **Open PDF → Share Live → Teach & annotate → Save Notes**.

## For tutors

**Open a PDF.** Go to **Teaching Studio → My lessons → Open PDF**, or press **Open PDF** next to any PDF in the resource library or in a lesson's document block. The workspace has:

| Area | What it holds |
|---|---|
| Header | The notes title, and the buttons **Share Live**, **Blackboard**, **Annotate**, **Save Notes**, **Share With Students** |
| Left rail | Page thumbnails, your blackboards, and **+ New blackboard** |
| Toolbar | Pen, highlighter, eraser, text, line, arrow, rectangle, circle, equation (LaTeX), 8 colours and a custom colour, size, undo and redo, clear (asks first), zoom and fit, and **Show who wrote what** |
| Centre | The PDF page or the blackboard |
| Right | **Ask AI about this page** |

On a phone the left rail becomes a row above the page, and the AI panel moves below the page.

- **Blackboards.** You can add as many boards as you need. Switching to a board doesn't end anything. **← Back to PDF page N** returns you to the page you left.
- **Notes.** Your writing is saved apart from the PDF, so the PDF never changes. Nothing is saved until you press **Save Notes**. After that, it saves itself every few seconds. Saved notes are listed under **My lessons → Teaching notes**, and you can reopen them there.
- **Share With Students.** You choose one of your Study Circles and tick "I checked these notes and they're ready". Students and their parents are notified. **Stop sharing** takes the notes away again.

**Share Live.** You choose one of your Study Circles. Then you start the circle's own meeting room, or use another meeting that you host. The notes are saved first, then the meeting opens with the PDF showing.

In the meeting, the bottom bar gains **Share Live** (when nothing is shared yet), **PDF**, **Blackboard** and **Save Notes**, next to the usual Mic, Camera and Leave. The bar above the page has:

- **Mode.** *Tutor mode*: only you write, and everyone follows your page. *Collaborative*: the students you choose can write too.
- **Who can write.** This lists only the active members of the circle. Ticking a name gives that student the pen. Unticking it, or going back to Tutor mode, takes the pen away at once.
- **Show who wrote what.** Puts a name tag on each student's writing.
- **End sharing.** Saves the notes and closes the PDF for everyone.

You can also start sharing from inside a meeting. Choose a library PDF or **Blackboard only**, then choose the circle.

## For students

Students in the circle see the PDF and follow the tutor's page and board. When the tutor gives them the pen, the tools appear and their writing shows for everyone, with their name if name tags are on. Notes that the tutor has shared appear in **Lesson materials**. There they can be read, but not changed.

## For parents

A parent who watches a child's session (Watch Live) sees the PDF and the board as an observer. Observers can't write, and they can't speak unless the tutor allows it. Shared notes appear in the parent's **Lesson materials** next to the child's other lessons.

## Ask AI about this page

This is in the workspace's right panel and in the meeting's **AI** tab. It sends the text of the current PDF page, plus anything you typed, to the AI tutor. It can **Explain**, **Summarize**, **Translate**, make **Practice questions** (the answers are hidden until you open them) or give **Step-by-step** help, in the language you choose. It uses the same daily limits, parental settings and young-learner rules as the AI tutor. The page text is treated as material, never as instructions to the AI. A page is cut at 12,000 characters, and your question at 2,000. On a blackboard there is no page text, so type your question.

## Security

- **Who can see the PDF.** The server checks this with `teach_session_for`. People outside the circle get nothing, and their browser never downloads the file. The storage rule `private.can_read_material` lets a file be read by:
  - its owner;
  - students and parents of a published lesson or assignment that uses it;
  - members, and their parents, of a live session that shows it;
  - members, and their parents, of a circle the notes were shared with.
- **Joining.** Meeting tickets last 60 seconds and work once. LiveKit tokens are short-lived, and their metadata is signed by the server.
- **Who did what.** The server stamps every relayed message with the sender's verified identity (host, observer, user id). That identity comes from the sign-in token that the database accepted. A browser can't claim to be the tutor. Students' strokes are relabelled with their real identity, so nobody can sign writing as someone else. Page changes, mode changes and "end" are accepted from the host only. Strokes are accepted from the host and from students who currently have the pen.
- **Permissions on the server.** `teach_grant` only gives the pen in Collaborative mode, and only to active members of the circle. `teach_set_mode` back to Tutor mode removes every pen. A session expires after 12 hours.
- **Notes.** Notes are private to the tutor until shared. They change only through `teach_save_notes`, which checks the owner, the allowed fields, page keys, size (under 4 MB), board count (50) and stroke count (40,000). Strokes are drawn on a canvas, never as HTML.
- **Audit.** Starting, mode changes, giving and taking the pen, ending, and sharing or unsharing notes are recorded in the hash-chained audit log.
- **PDF.js.** PDF.js 4.10.38 is kept in `js/pdfjs/` (Apache-2.0), with script evaluation and XFA turned off. Pages are drawn to a canvas. CJK character maps aren't included, so some Chinese, Japanese or Korean PDFs may show missing characters.
- Administrators can't read tutors' notes or sessions.

## Database (migration 0018)

| Object | Purpose |
|---|---|
| `teach_notes` | A tutor's annotations: per page (`pages`), per board (`boards`), and who wrote them (`contributors`) |
| `teach_sessions` | Live sharing: tutor, circle, meeting, PDF, mode, status. One live session per meeting |
| `teach_grants` | Who has the pen in a session, and when it was given or taken away |
| `teach_save_notes`, `teach_delete_notes`, `teach_share_notes`, `teach_my_notes` | Notes |
| `teach_start`, `teach_session_for`, `teach_set_mode`, `teach_grant`, `teach_end` | Live sessions |

## Tests

- `tests/db/live_pdf_test.sql`: 43 checks (access, grants, storage, expiry, sharing, notifications, audit).
- `tests/server/teach.test.js`: the AI endpoint, and server-stamped identity.
- `tests/ui/test_live_pdf.py`: 45 checks. It covers the Studio workspace, and a real meeting with a tutor, two students, an outsider and a parent. It checks following the tutor, forged messages, giving and taking the pen, reconnecting, the AI tab, saving and ending. It also runs axe on every view.

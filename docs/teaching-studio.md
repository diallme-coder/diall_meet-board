# Teaching Studio

The Teaching Studio is a workspace inside the professional (tutor) dashboard, under **Teaching Studio** in the menu. Tutors use it to create, prepare, preview and publish lessons. Students and parents find published lessons under **Lesson materials**.

The workflow is **Create → Prepare → Preview → Publish**. Each step is shown at the top of the page.

## For tutors

| Section | What it does |
|---|---|
| My lessons, Drafts | Search, filter, duplicate, archive and delete lessons. A lesson that students can still open can't be deleted: unpublish it first, or archive it. |
| Create new lesson | A guided form with four templates: blank, standard, worked examples, flipped classroom. |
| AI lesson assistant | Takes a subject, topic, grade, length, objectives and language. Drafts an outline, explanations, worked examples, practice, a quiz, homework and follow-ups. Every AI part stays marked **AI draft** until the tutor ticks **Reviewed**. Nothing is published before then. |
| Lesson editor | Sections and blocks: heading, paragraph, equation (LaTeX shown as MathML), image with alt text, table, video, document, question, objectives, summary, and a private teacher note. You can reorder sections and blocks with buttons or by dragging. Includes undo and redo, autosave, version history (latest 60) and a copy kept on the device when offline. A save from an out-of-date window is refused and you choose which version to keep. |
| Resource library | Upload Word, PDF, PowerPoint, Excel, images, video (50 MB) and text, or add https links. Folders, tags, search and previews. Files are private until they're used in a published lesson. |
| Homework & assignments, Quiz builder | Make homework or a quiz from a lesson's questions. These are linked to the lesson and finished in the usual Assignments and Quiz center pages, with their own preview and checks. |
| Presentation studio | Slides with speaker notes, built from a lesson or from scratch. Present full screen with presenter view. PDF presentation mode. A screen-share checklist. |
| Whiteboard | Saved boards with pen, highlighter, text, line, rectangle, circle, grid and axes. |
| Translations (editor tab) | AI or manual translation, reviewed side by side. Equations are never sent for translation. Only reviewed translations are published. |
| Preview as Student | Phone, tablet and computer widths, a language switch and an answer-key check. Shows the server's checks: errors block publishing, warnings don't. |
| Publishing center | Publish to one of your Study Circles, to all students or chosen ones, now or on a schedule, with optional availability dates. You can update the content, change dates or unpublish. Students are notified and parents can see the lesson. |
| Student progress | Who opened each lesson, how many questions they got right, and who finished it. |

In a meeting, the host can share library PDFs, images and text files, or load a saved board, from **Files → Teaching materials**.

## For students and parents

**Lesson materials** lists the lessons published to you (students) or to your children (parents). Students answer questions; the answer is checked on the server and the explanation is shown afterwards. Only the first answer counts towards progress. Students can switch language, open files, and mark the lesson finished. Parents see the same lessons read-only, along with their child's progress.

## Security

- Drafts, versions, the library, presentations and boards are readable only by their owner (RLS). Administrators can't read them.
- Lessons change only through `studio_save_lesson`, which checks the owner, the revision, the allowed fields, size limits and runnable content. A table check refuses runnable content written directly into lessons.
- Publishing (`studio_publish`) re-runs every check on the server: the circle must be the tutor's own, chosen students must be active members, and AI parts must be reviewed. Students get a copy without answer keys, explanations or teacher notes. Answer keys stay in `private.studio_answer_keys`.
- Students can open a file only if it belongs to a lesson that is live for them (storage policy). Uploads go through the server's file checks (type sniffing, and a malware scan when that's turned on).
- Pages show lesson text only through an allow-list sanitiser, in an inert template, so no `<script>`, styles, event handlers or `javascript:` links get through. Files are shown from local `blob:` copies. The CSP allows `media-src` and `frame-src` from `'self' blob:` only.
- AI requests are limited to tutors: 6 per minute per server, and 60 requests and 400,000 characters per day. The AI prompts treat tutor input as data (prompt-injection guard).
- Publishing and deleting are recorded in the hash-chained audit log.

## Database

Migrations `0016_teaching_studio.sql` and `0017_teaching_studio_lifecycle.sql`. Both are additive: no existing data is changed. Tests are in `tests/db/teaching_studio_test.sql` (54 checks, rolled back after running), `tests/server/studio.test.js` and `tests/ui/test_studio.py`.

# Course Library

The Course Library is in **Professional Tutor → Teaching Studio → Course library**. It holds 7 ready-to-teach courses with 10 lessons each:

| Course | Level | Grade | Subject |
|---|---|---|---|
| Kindergarten Mathematics: Numbers, Shapes and Patterns | Kindergarten | K | Mathematics |
| Grade 4 Fractions | Elementary | 4 | Mathematics |
| Grade 7 Pre-Algebra | Middle school | 7 | Mathematics |
| Grade 10 Biology: Cells, Energy and Genetics | High school | 10 | Biology |
| Introductory College Statistics | College | College | Statistics |
| Adult Digital Literacy: Everyday Skills and Online Safety | Adult education | Adult | Digital Literacy |
| Adult English for Everyday Life | Adult education | Adult | English (ESL) |

Every lesson has the following parts:

- a title and number
- level and subject
- learning objectives
- recommended time
- a full explanation
- at least two worked examples
- guided practice (with answers)
- an interactive activity
- five homework exercises (with an answer key)
- five automatically graded quiz questions (multiple choice or true/false, each with its answer and explanation)
- tutor notes
- a summary for families (K–12 only)
- links to free resources

## For tutors

- **Search and filter** by level, grade, subject, course, language and difficulty. The search box looks in titles, summaries, objectives and course names.
- **Preview** a lesson in the tutor view. It shows the answers, explanations, homework key and tutor notes, which are marked *Tutor only*.
- **Add to My lessons** copies a lesson, or a whole course, into your private drafts. You can also make a **graded quiz draft** from the lesson's five questions and choose when students see their results:
  - when you release them (the default);
  - right after they submit;
  - after the due date.
- **Review before publishing.** The lessons were written with AI, so every part arrives marked **AI draft**, and the quiz questions arrive unchecked. Read and correct each part, then tick *Reviewed*. **Mark section reviewed** does this for a whole section once you've read it. The server refuses to publish a lesson or quiz until every part has been reviewed.
- After that, a copy is an ordinary Studio lesson. You can:
  - **edit** it;
  - **duplicate** it;
  - **translate** it in the editor's Translations tab (AI or manual, only reviewed translations are published);
  - add your own **PDFs and presentations** from the Resource library;
  - make **homework** or a **quiz**;
  - **publish** it to one of your Study Circles.
- **Generate another lesson with AI** opens the AI lesson assistant, filled in with the course's subject, grade and a list of the existing lessons.
- **Course progress** shows, for each student who received published lessons from the course: lessons opened and finished, in-lesson answers, and graded quiz attempts and average.

Students and parents never see the library. They see only what a tutor publishes: the lesson without answers, explanations or notes, and quizzes graded on the server, with results shown when the tutor allows. Parents are notified about new lessons and released quiz results, as before.

## Sources and licensing

All lesson text, examples, exercises and questions are original, written for SmartShare Classroom. Nothing is copied from other providers.

Each lesson links to free resources that open in a new tab and keep their own terms of use:

- OpenStax (Prealgebra 2e, Biology 2e, Introductory Statistics 2e)
- OpenIntro Statistics
- CK-12
- OER Commons
- Illustrative Mathematics
- Khan Academy
- LearnFree (formerly GCFGlobal)
- DigitalLearn
- the FTC's scam alerts
- CISA's *Secure Our World*
- USA Learns
- VOA Learning English

## Security

- `library_courses` and `library_lessons` are readable only by tutors (RLS). Students, parents, administrators and signed-out visitors can't read them, so the answer keys and tutor notes stay private.
- No one can write to the catalogue through the API. It changes only through migrations. A table check refuses anything that could run in a browser, the same rule used for Studio lessons. The pages also clean all lesson text before showing it.
- `library_use` and `library_use_course` copy a lesson into the caller's own `studio_lessons`, with a first version in the history. A tutor can copy at most 150 lessons an hour.
- Quiz drafts go through `save_quiz`. They are graded on the server, answer keys are hidden, results appear in the Gradebook only when released, and parents are notified on release.
- `library_course_progress` returns only students who are in the caller's own published audiences.

## For maintainers

- **Sources:** `curriculum/src/<course>.json`. The authoring format is described in `curriculum/README.md`.
- **Build:** `python3 curriculum/build.py`. It checks every lesson's parts, answer indexes, safe HTML and links, and spreads correct answers across positions. It writes:
  - `supabase/migrations/0020_course_library_*.sql` (seed migrations);
  - `curriculum/build/seed-*.json` (data files);
  - `curriculum/build/SHA256SUMS`.
- CI rebuilds and fails if the committed output is out of date.
- **Schema:** `supabase/migrations/0019_course_library.sql`.
- **Tests:**
  - `tests/db/course_library_test.sql` (36 checks: access, copying, review before publishing, hidden answers, grading, results release, Gradebook, parent notification, progress);
  - `tests/ui/test_course_library.py` (57 browser checks using the real curriculum).
- **Loading the catalogue into a database:** run the seed migrations, or load the data files (rows only, never SQL) after checking their SHA-256 against `SHA256SUMS`.

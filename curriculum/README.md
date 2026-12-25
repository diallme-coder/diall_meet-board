# Curriculum sources

Each file in `src/` is one course. Run `python3 curriculum/build.py` after any change. It checks everything and regenerates the seed files. Use `--check` to validate without writing anything.

## Course

```json
{ "id": "g4-fractions", "title": "…", "level": "elementary", "grade": "4", "subject": "Mathematics",
  "difficulty": "intermediate", "language": "en", "description": "…",
  "resources": [["Title", "https://…"]], "lessons": [ … 10 lessons … ] }
```

- **level:** one of kindergarten, elementary, middle, high, college, adult.
- **grade:** one of k, 1–12, college, adult.
- **difficulty:** one of beginner, intermediate, advanced.

## Lesson

| Key | What it holds |
|---|---|
| `n`, `t`, `dur`, `diff` | Number (1–10), title, minutes, difficulty |
| `obj` | 2–8 learning objectives (plain text) |
| `sum` | One-sentence summary |
| `learn` | The explanation. Each item is a paragraph (simple HTML: b, i, u, ul, ol, li, https links, sub, sup), `"## Heading"`, or `"$…"` for an equation (simple LaTeX) |
| `ex` | At least 2 worked examples: `{"t": title, "s": [steps], "a": answer, "tex": optional equation}` |
| `gp` | Guided practice: `{"i": intro, "q": [questions], "a": [answers]}` (at least 3) |
| `act` | Activity: `{"t": title, "m": materials, "s": [steps]}` (at least 3 steps) |
| `hw` | Homework: `{"q": [5 exercises], "a": [5 answers]}` |
| `quiz` | Exactly 5 questions: `{"q", "o": [choices], "c": index, "e": explanation}`, or `{"q", "tf": true, "c": 0 for True / 1 for False, "e"}` |
| `notes` | Tutor notes (plain text) |
| `parent` | Summary for families. Required for K–12; not allowed for college or adult courses |
| `res` | Resources for this lesson (defaults to the course's) |

Write a less-than sign followed by a letter (as in "< and") in words instead, because the checker treats `<` followed by a letter as a tag. Don't write correct answers in a fixed position: the build moves each correct choice to a rotating position, so they are evenly spread.

# `.quiz.json` format

One file = one problem set. The app has no AI: everything the learner sees (questions, hints, wrong-answer nudges, study notes) comes from this file.

Check a file any time with `npm run check -- path/to/file.quiz.json`. The app runs the same checks when you drop a file in and tells you exactly what's wrong.

## Top level

```json
{
  "title": "Basic Probability",
  "description": "One line about the set.",
  "sections": [ ... ],
  "questions": [ ... ]
}
```

| Field | Required | Notes |
|---|---|---|
| `title` | yes | Shown on the library card and the top bar. |
| `description` | no | One line on the library card. |
| `sections` | yes | The concepts or chapters the set covers. 3–6 for a short set; a big exam-prep set can have more (one per chapter or lecture). |
| `questions` | yes | Any number. In **Test me** they play in file order; **Study** groups them by section. |

## Sections

```json
{ "id": "counting", "title": "Counting", "review": "2–3 sentence study note shown on the results page when the learner scores under 75% here." }
```

Sections drive the "Where you struggle" ranking (weakest first), the "Practice weak sections" round, and the units **Study** mode works through one at a time. Name each after one specific concept ("Conditional probability", not "Part 2"). `review` is a short reteach of the concept, not "review this section".

## Questions

Every question has:

| Field | Required | Notes |
|---|---|---|
| `id` | yes | Unique within the file. |
| `section` | yes | Must match a `sections[].id`. |
| `type` | yes | `choice`, `multi`, `truefalse`, `number` or `text`. |
| `prompt` | yes | Stands on its own. Supports `` `code` ``, `**bold**`, `*italic*` and line breaks (`\n`). |
| `hints` | recommended | 2–3 strings that escalate: the idea → the method → one step from the answer. Never the answer itself. |
| `explanation` | recommended | 1–3 sentences on *why*, shown once the question is answered or revealed. |
| `context` | no | Extra: shared scenario text shown in a box above the prompt (e.g. a case study). |
| `source` | no | Extra: where it came from (e.g. "Lecture 3, slide 21"), shown under the explanation. |

### `choice`: one right answer

```json
{
  "id": "c1", "section": "counting", "type": "choice",
  "prompt": "How many ways can 5 different books be arranged on a shelf?",
  "choices": [
    { "text": "120", "correct": true },
    { "text": "25", "feedback": "That's 5 × 5, but once a book is placed there's one fewer left for the next spot." }
  ],
  "hints": ["How many books could go in the first spot? And then the second?", "Multiply 5 × 4 × 3 × 2 × 1."],
  "explanation": "There are 5 choices for the first spot, 4 for the second and so on: 5! = 120."
}
```

Exactly one `"correct": true`. Every wrong choice gets a `feedback` that names the misconception without giving the answer. The app **doesn't shuffle** choices, so vary where the right one sits.

### `multi`: select all that apply

Same shape as `choice`, with two or more `"correct": true`. Wrong choices get `feedback`.

### `truefalse`

```json
{ "id": "t1", "section": "basics", "type": "truefalse", "prompt": "A probability can be greater than 1.", "answer": false,
  "feedback": { "true": "Even a certain event has probability exactly 1." } }
```

`answer` is a real boolean (no quotes). `feedback.true` is shown when the learner wrongly picks True, `feedback.false` when they wrongly pick False.

### `number`

```json
{ "id": "n1", "section": "basics", "type": "number", "prompt": "P(rolling > 4 on a die)?",
  "answer": 0.3333333, "tolerance": 0.005, "unit": "",
  "mistakes": [{ "match": ["1/2"], "feedback": "That counts 4 as well." }] }
```

`answer` is a plain number. Learners can type `42`, `0.25`, `1/4`, `2 1/2` or `1,200`. Set `tolerance` whenever rounding is reasonable (1/3 typed as 0.33 needs `0.005`). `unit` is shown next to the box and ignored if the learner types it. `mistakes` gives targeted nudges for predictable wrong answers (matched numerically).

### `text`

```json
{ "id": "x1", "section": "basics", "type": "text", "prompt": "What's the name of P(not A) = 1 − P(A)?",
  "answer": "complement rule", "accept": ["complement", "rule of complements"] }
```

Matching ignores case, punctuation, accents and a leading "a/an/the", nothing else. Use only when the answer is a single unambiguous word or short phrase. `mistakes` works here too.

## How the app uses it

- **Wrong answer:** shows that choice's `feedback` (or the matching `mistakes` entry), reveals the next hint, and lets the learner try again. Wrong choices are crossed out.
- **Show answer:** unlocks after the first miss. Revealing scores 0.
- **Scoring:** first try with no hints = 1 point. Each miss −0.3, each hint asked for −0.15, minimum 0.2 once correct.
- **Results:** sections ranked weakest first, `review` notes for sections under 75%, then "Practice weak sections" or "Retry missed or skipped".
- Progress saves in the browser, so a refresh doesn't lose your place.

## Study mode

**Test me** plays every question once, like an exam. **Study** drills one section at a time:

- Each section's questions are shuffled, with 2 questions from earlier sections mixed in (ones you've missed before come first).
- A question you get right on the first try, with no hints, is mastered, except multiple choice and true/false, which could be lucky guesses: those come back once more and need a second clean answer (these re-asks don't count toward the pause below). If you miss it (or ask for a hint, or reveal the answer), it goes into your **missed pile**. It comes back 2–4 questions later and keeps coming back until you get it right **3 times in a row**. A question is asked at most 8 times per session.
- **When the missed pile reaches 5, new questions pause.** You drill only those 5, rotating, never the same one twice in a row, until every one is mastered. Then new questions resume. This keeps what you're learning small enough to hold in short-term memory.
- A question you get right but have flagged as **unsure** (an educated guess) doesn't count toward mastery: it comes back 3–5 questions later, but doesn't count toward the pause. Once you unflag it, it needs the usual clean answers: 1 (2 for multiple choice and true/false) if you've never missed it, otherwise 3 in a row.
- When a question comes back, its choices are shuffled so you can't answer from their position.
- After each section there's a checkpoint with the section's `review` note. **Skip section for now** moves a section to the end of the order.
- After the last section there's a final mixed review of every question that isn't mastered, with skipped sections' questions first.
- **Mastery fades.** A mastered question comes due for review 1 day later. Each clean review pushes the next one further out: 1, 3, 7, then 14 days, and it stays at 14. A miss on a review un-masters it, and it needs 3 in a row again.
- **Sessions ask only what needs work:** new questions, ones you're still learning, and ones due for review. Mastered questions that aren't due are skipped (they can still appear as one of the mixed-in questions). Sections with nothing to ask are left out, and if nothing is due at all, the session tells you when the next review is.
- Mastery is saved between sessions. Your first session goes in file order. After that: sections with questions you're still learning (weakest first), then sections with questions due for review (most due first), then ones you haven't started.
- **Exam date (optional, in the Study sidebar):** no review is scheduled after the day before the exam, and on that day every mastered question comes due once more, as a final pass. Once the exam day is over, reviews go back to the normal schedule.
- **Test me answers count too.** Each question you finish in Test mode is scored for mastery the same way (a wrong try followed by the right answer, a hint or Show answer counts as a miss).

Study mode needs nothing extra in the file. It works best when each section is one chapter or concept and has at least 4–5 questions. Uploading a new version of a file resets its mastery. To add to a set without losing progress, use **Add questions** (below).

## Adding questions to a set

Every set in the library has an **Add questions** button. Paste JSON into the box, choose a file, or drop one on the box. The panel shows what will change before you add anything. Three shapes work:

```json
{ "sections": [ ... ], "questions": [ ... ] }
```

- `sections` is optional. Include it only when a new question needs a section the set doesn't have yet.
- A whole `.quiz.json` file works too. Its `title` and `description` are ignored.
- So does a bare array of questions: `[ { ... }, { ... } ]`.

The questions use the same format and checks as a full file.

- **New id:** the question is added. If the section is the one you're studying, it's mixed into what's left of that section. Otherwise it comes up when its section starts, or first in the final review. A test in progress on the full set gets it at the end.
- **Id already in the set:** the new version replaces the old one. Its mastery and flag are kept. A test in progress asks it again, and Study uses the new version from then on.
- **Section id already in the set:** updates that section's title and review note.

Mastery, flags and notes are all kept. Additions to an uploaded set are saved with that set in this browser. Additions to a built-in set from `/quizzes` are also saved only in this browser. To make them permanent for everyone, put the questions in the file in `/quizzes`. If the file later gets a question with the same id as one you added, the file's version wins.

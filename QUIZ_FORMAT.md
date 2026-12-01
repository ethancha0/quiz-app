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
| `sections` | yes | 3–6 concepts the learner might struggle with. |
| `questions` | yes | Any number. They play in file order. |

## Sections

```json
{ "id": "counting", "title": "Counting", "review": "2–3 sentence study note shown on the results page when the learner scores under 75% here." }
```

Sections drive the "Where you struggle" ranking (weakest first) and the "Practice weak sections" round. Name each after one specific concept ("Conditional probability", not "Part 2"). `review` is a short reteach of the concept, not "review this section".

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

# Problem Set

A lightweight quiz app (Vite + React + TypeScript, no backend) that plays `.quiz.json` problem sets: instant feedback on wrong answers, escalating hints, partial credit, a "where you struggle" ranking by section, study notes and practice rounds.

Every set has two modes:

- **Study:** one section at a time. Missed questions come back, spaced out, until you get them right 3 times in a row. Once 5 are waiting, new questions pause until you've cleared them. A final mixed review comes last. Mastery is saved between sessions (Test answers count too) and fades: mastered questions come due for review after 1, 3, 7, then 14 days, and sessions only ask what's new, weak or due. Set an exam date and reviews are timed to land before it. Details in [QUIZ_FORMAT.md](./QUIZ_FORMAT.md#study-mode).
- **Test me:** every question once, in file order, scored like an exam.

In either mode, flag a question as **unsure** (the flag button on the card, or `U`) when you're making an educated guess. Flags are shared by both modes and stay until you unflag them. In Test they don't change your score; the results screen lists them and offers a round of just those questions. In Study, a right answer on a flagged question doesn't count toward mastery, so it keeps coming back (without filling the missed pile) until you unflag it.

## Run it locally

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # scheduler tests (Vitest)
```

## Deploy to Vercel

**Option A: GitHub (recommended, redeploys on every push)**

1. Push this folder to a new GitHub repo.
2. In Vercel: **Add New → Project → Import** that repo.
3. Vercel detects Vite automatically (build `npm run build`, output `dist`). Click **Deploy**.

**Option B: CLI**

```bash
npx vercel          # preview deploy
npx vercel --prod   # production
```

No environment variables or server config are needed. The app uses hash URLs (`/#/q/...`), so links to a specific set work without rewrites.

## Adding problem sets

There are two ways, and they use the same file format ([QUIZ_FORMAT.md](./QUIZ_FORMAT.md)):

| | How | Who sees it |
|---|---|---|
| **Permanent** | Put `your-topic.quiz.json` in `/quizzes`, commit, push. Vercel rebuilds and it's in the library for everyone. | Anyone with the link |
| **Quick** | Drag the file onto the site (or click **Choose file**). | Only you, in that browser |

Before pushing, run `npm run check` to validate every file in `/quizzes`. Files with errors are skipped in the app and listed at the bottom of the library.

## Getting a new set from Claude

Ask for a problem set and say it's for this app, for example:

> Make me a problem set on Big-O notation for the Problem Set app: about 15 questions, intro level.

Claude returns a `<topic>.quiz.json`. Drop it on the site, or save it into `/quizzes` and push. If you're using Claude somewhere without the problem-set skill, paste `QUIZ_FORMAT.md` into the chat so it knows the format.

## Project layout

```
quizzes/                 *.quiz.json files bundled into the build
scripts/check-quizzes.mjs  `npm run check` validator
src/lib/validate.js      format rules (shared by the app and the check script)
src/lib/grading.ts       answer matching, scoring, section stats
src/lib/study.ts         Study mode scheduler (pure functions, tested in study.test.ts)
src/lib/mastery.ts       per-question mastery, review dates and exam date (tested in mastery.test.ts)
src/lib/library.ts       loads bundled + uploaded sets
src/components/          Library, Player (Test me), StudyPlayer, QuestionCard, Results
```

Keyboard: `1–9` pick a choice (toggle for "select all"), `T`/`F` for true/false, `H` for a hint, `U` to flag a question as unsure, `N` to show or hide the notes pad, `Enter` to check or go to the next question.

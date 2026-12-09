import { useEffect, useMemo, useRef, useState } from "react";
import { QuestionCard } from "./QuestionCard";
import { Results } from "./Results";
import { NotesPanel, NotesToggle, useNotesOpen } from "./Notes";
import { useFlags } from "./Flag";
import { freshState, grade, overrideMiss, questionScore, runScore, sectionStats } from "../lib/grading";
import { load, save } from "../lib/store";
import { examStart, getMastery, isGuessable, loadMastery, nextMastery, saveMastery, setMastery, type MasteryStore, type QuestionMastery } from "../lib/mastery";
import { attemptOutcome } from "../lib/study";
import type { Answer, LibraryEntry, Question, QuestionState, Run } from "../lib/types";

const newRun = (entry: LibraryEntry, ids?: string[], label = "Full set"): Run => ({
  quizKey: entry.key,
  label,
  questionIds: ids ?? entry.quiz.questions.map((q) => q.id),
  index: 0,
  states: {},
  finished: false,
});

/** A flagged-only test is saved apart from the full one, so starting it doesn't lose a test in progress. */
const runKey = (quizKey: string, flaggedOnly: boolean) => (flaggedOnly ? "run-flagged:" : "run:") + quizKey;

function restore(entry: LibraryEntry, onlyIds?: string[]): Run {
  const saved = load<Run | null>(runKey(entry.key, !!onlyIds), null);
  const ids = new Set(entry.quiz.questions.map((q) => q.id));
  const valid = saved && Array.isArray(saved.questionIds) && saved.questionIds.length && saved.questionIds.every((id) => ids.has(id));
  if (!onlyIds) return valid ? saved! : newRun(entry);
  // Keep a flagged test in progress if the flags haven't changed since it started.
  const same = valid && !saved!.finished && saved!.questionIds.length === onlyIds.length && onlyIds.every((id) => saved!.questionIds.includes(id));
  return same ? saved! : newRun(entry, onlyIds, "Flagged");
}

/** `onlyIds`: test just these questions (the flagged ones), saved separately from the full test. */
export function Player({ entry, onExit, onlyIds }: { entry: LibraryEntry; onExit: () => void; onlyIds?: string[] }) {
  const { quiz } = entry;
  const [run, setRun] = useState<Run>(() => restore(entry, onlyIds));
  const [notesOpen, toggleNotes, focusNotes] = useNotesOpen();
  const { flagged, toggle: toggleFlag } = useFlags(entry.key);
  // Answers here count toward Study mastery too, scored the same way.
  const [store, setStore] = useState<MasteryStore>(() => loadMastery(entry.key));
  /** Each question's mastery before it was scored in this visit, so changing its flag can re-score it. */
  const scoredFrom = useRef<Record<string, QuestionMastery>>({});
  // Flagged questions in file order (ignores flags for questions no longer in the set).
  const flaggedIds = quiz.questions.filter((x) => flagged.has(x.id)).map((x) => x.id);
  const byId = useMemo(() => new Map(quiz.questions.map((q) => [q.id, q])), [quiz]);
  const sectionTitle = useMemo(() => new Map(quiz.sections.map((s) => [s.id, s.title])), [quiz]);

  useEffect(() => save(runKey(entry.key, !!onlyIds), run), [run, entry.key, onlyIds]);
  useEffect(() => saveMastery(entry.key, store), [store, entry.key]);

  const qid = run.questionIds[run.index];
  const q = byId.get(qid) as Question;
  const st: QuestionState = run.states[qid] ?? freshState();
  const stats = sectionStats(quiz, run);
  const score = runScore(run);

  const patch = (id: string, next: QuestionState) => setRun((r) => ({ ...r, states: { ...r.states, [id]: next } }));

  /** Records a finished question in the mastery store (a right answer on a flagged question counts as unsure). */
  const recordMastery = (id: string, state: QuestionState, before: QuestionMastery, unsure: boolean) => {
    scoredFrom.current[id] = before;
    const outcome = attemptOutcome({ ...state, unsure });
    setStore((s) => setMastery(s, id, nextMastery(before, outcome, { now: Date.now(), guessable: isGuessable(byId.get(id)), examAt: examStart(s) })));
  };
  const finishQuestion = (id: string, state: QuestionState) => {
    patch(id, state);
    recordMastery(id, state, getMastery(store, id), flagged.has(id));
  };
  // Flagging or unflagging a question already scored in this visit re-scores it.
  const flag = () => {
    toggleFlag(qid);
    const before = scoredFrom.current[qid];
    if (before && st.status !== "open") recordMastery(qid, st, before, !flagged.has(qid));
  };
  // "I was right": undo the last miss. A finished question is re-scored from its mastery before this
  // visit, so only questions scored in this visit can be corrected after the fact (no double counting).
  const canOverride = st.misses > 0 && (st.status === "open" || !!scoredFrom.current[qid]);
  const override = () => {
    if (!canOverride) return;
    const next = overrideMiss(st);
    if (st.status === "open") return finishQuestion(qid, next);
    patch(qid, next);
    recordMastery(qid, next, scoredFrom.current[qid], flagged.has(qid));
  };
  const goTo = (i: number) => {
    setRun((r) => ({ ...r, index: i, finished: false }));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const submit = (answer: Answer) => {
    if (st.status !== "open") return null;
    const g = grade(q, answer);
    if (g.invalid) return g.invalid;
    if (g.correct) {
      finishQuestion(qid, { ...st, status: "correct", feedback: undefined, final: answer });
    } else {
      const hints = q.hints?.length ?? 0;
      patch(qid, {
        ...st,
        misses: st.misses + 1,
        hintsShown: Math.min(hints, st.hintsShown + 1),
        eliminated: q.type === "choice" && typeof answer === "number" ? [...st.eliminated, answer] : st.eliminated,
        feedback: g.feedback ?? "Not quite. Try again.",
        final: answer,
      });
    }
    return null;
  };

  const hint = () => {
    const total = q.hints?.length ?? 0;
    if (st.status !== "open" || st.hintsShown >= total) return;
    patch(qid, { ...st, hintsShown: st.hintsShown + 1, hintsAsked: st.hintsAsked + 1 });
  };

  const reveal = () => {
    if (st.status !== "open") return;
    finishQuestion(qid, { ...st, status: "revealed", hintsShown: q.hints?.length ?? 0 });
  };

  const finish = (r: Run) => {
    const s = runScore(r);
    if (r.label === "Full set" && s.answered === s.total && s.total > 0) {
      const pct = s.points / s.total;
      const best = load<number | null>("best:" + entry.key, null);
      if (best === null || pct > best) save("best:" + entry.key, pct);
    }
    setRun({ ...r, finished: true });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const next = () => {
    const n = run.questionIds.length;
    for (let step = 1; step <= n; step++) {
      const i = (run.index + step) % n;
      if ((run.states[run.questionIds[i]]?.status ?? "open") === "open") return goTo(i);
    }
    finish(run);
  };

  const startRound = (ids: string[], label: string) => {
    setRun(newRun(entry, ids, label));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const pct = score.total ? (score.answered / score.total) * 100 : 0;

  return (
    <div className={`page player${notesOpen && !run.finished ? " wide" : ""}`}>
      <header className="topbar">
        <button className="link" type="button" onClick={onExit}>
          ← All sets
        </button>
        <div className="topbar-title">
          <h1>{quiz.title}</h1>
          {run.label !== "Full set" && <span className="badge">{run.label}</span>}
        </div>
        <div className="topbar-end">
          {!run.finished && <NotesToggle open={notesOpen} onToggle={toggleNotes} />}
          <span className="score">
            <b>{score.points.toFixed(1).replace(/\.0$/, "")}</b> pts · {score.answered}/{score.total} done
          </span>
        </div>
        <div className="bar" aria-hidden="true">
          <i style={{ width: `${pct}%` }} />
        </div>
      </header>

      {run.finished ? (
        <Results
          quiz={quiz}
          run={run}
          stats={stats}
          flaggedIds={flaggedIds}
          onReview={() => goTo(0)}
          onRound={startRound}
          onRestart={() => startRound(quiz.questions.map((x) => x.id), "Full set")}
          onExit={onExit}
        />
      ) : (
        <div className={`layout${notesOpen ? " notes-open" : ""}`}>
          {notesOpen && <NotesPanel quizKey={entry.key} autoFocus={focusNotes} />}
          <main>
            <QuestionCard
              key={qid}
              q={q}
              state={st}
              sectionTitle={sectionTitle.get(q.section) ?? q.section}
              position={run.index + 1}
              total={run.questionIds.length}
              onSubmit={submit}
              onHint={hint}
              onReveal={reveal}
              onNext={next}
              allDone={score.answered === score.total}
              flagged={flagged.has(qid)}
              onFlag={flag}
              onOverride={canOverride ? override : undefined}
            />
          </main>
          <aside className="side">
            <section className="panel">
              <h2>Where you struggle</h2>
              {stats.every((s) => s.score === null) ? (
                <p className="muted small">Answer a few questions and your weakest topics rise to the top.</p>
              ) : null}
              <ol className="sections">
                {stats.map((s) => (
                  <li key={s.id}>
                    <div className="sec-row">
                      <span>{s.title}</span>
                      <span className="num">{s.score === null ? "–" : `${Math.round(s.score * 100)}%`}</span>
                    </div>
                    <div className={`minibar ${s.score === null ? "" : s.score >= 0.8 ? "good" : s.score >= 0.5 ? "mid" : "bad"}`}>
                      <i style={{ width: `${s.score === null ? 0 : Math.max(4, s.score * 100)}%` }} />
                    </div>
                    <span className="muted small">
                      {s.answered}/{s.total} answered
                    </span>
                  </li>
                ))}
              </ol>
            </section>
            <section className="panel">
              <h2>Questions</h2>
              <div className="qmap">
                {run.questionIds.map((id, i) => {
                  const sc = questionScore(run.states[id]);
                  const cls = sc === null ? "" : sc >= 1 ? "good" : sc > 0 ? "mid" : "bad";
                  const fl = flagged.has(id);
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`qdot ${cls} ${i === run.index ? "current" : ""} ${fl ? "flagged" : ""}`}
                      aria-label={`Question ${i + 1}${sc === null ? "" : `, ${Math.round(sc * 100)}%`}${fl ? ", flagged unsure" : ""}`}
                      aria-current={i === run.index}
                      onClick={() => goTo(i)}
                    >
                      {i + 1}
                    </button>
                  );
                })}
              </div>
              <div className="side-actions">
                <button className="btn ghost small" type="button" onClick={() => finish(run)}>
                  See results
                </button>
                <button
                  className="btn ghost small"
                  type="button"
                  onClick={() => {
                    if (score.answered === 0 || window.confirm("Start over? Your answers in this round will be cleared.")) startRound(quiz.questions.map((x) => x.id), "Full set");
                  }}
                >
                  Restart
                </button>
              </div>
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}

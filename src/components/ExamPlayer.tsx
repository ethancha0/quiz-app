import { useEffect, useMemo, useState } from "react";
import { ExamCard } from "./ExamCard";
import { ExamSetup } from "./ExamSetup";
import { Results } from "./Results";
import { NotesPanel, NotesToggle, useNotesOpen } from "./Notes";
import { useFlags } from "./Flag";
import { sectionStats } from "../lib/grading";
import { load, remove, save } from "../lib/store";
import { loadMastery, recordAttempt, saveMastery } from "../lib/mastery";
import { autoMark, buildExam, examOutcomes, examToRun, isBlank, isFinalized, isValidExam, scoreExam, toMark, type ExamConfig, type ExamRun } from "../lib/exam";
import { SelfMark } from "./SelfMark";
import type { Answer, LibraryEntry } from "../lib/types";

export function ExamPlayer({ entry, onExit, flaggedOnly = false }: { entry: LibraryEntry; onExit: () => void; flaggedOnly?: boolean }) {
  const { quiz } = entry;
  const examKey = "exam:" + entry.key;
  const settingsKey = "exam-settings:" + entry.key;
  const [exam, setExam] = useState<ExamRun | null>(() => {
    const saved = load<ExamRun | null>(examKey, null);
    return isValidExam(saved, quiz) ? saved : null;
  });
  const [notesOpen, toggleNotes, focusNotes] = useNotesOpen();
  const { flagged, toggle: toggleFlag } = useFlags(entry.key);
  const sectionTitle = useMemo(() => new Map(quiz.sections.map((s) => [s.id, s.title])), [quiz]);
  // Read fresh each time setup shows, so it reflects answers from Study or a just-submitted exam.
  const store = useMemo(() => loadMastery(entry.key), [entry.key, exam === null]);

  useEffect(() => {
    if (exam) save(examKey, exam);
    else remove(examKey);
  }, [exam, examKey]);

  const top = () => window.scrollTo({ top: 0, behavior: "smooth" });

  const start = (config: ExamConfig, label = "Exam") => {
    if (!config.ids) save(settingsKey, config);
    setExam(buildExam(quiz, entry.key, config, label, Math.random, loadMastery(entry.key)));
    top();
  };

  if (!exam) {
    return (
      <div className="page player">
        <header className="topbar">
          <button className="link" type="button" onClick={onExit}>
            ← All sets
          </button>
          <div className="topbar-title">
            <h1>{quiz.title}</h1>
            <span className="badge">Exam</span>
          </div>
        </header>
        <ExamSetup
          quiz={quiz}
          store={store}
          initial={load<ExamConfig | null>(settingsKey, null)}
          flaggedIds={quiz.questions.filter((q) => flagged.has(q.id)).map((q) => q.id)}
          flaggedOnly={flaggedOnly}
          onStart={(c, label) => start(c, label)}
        />
      </div>
    );
  }

  const total = exam.items.length;
  const item = exam.items[exam.index];
  const answered = exam.items.filter((_, i) => !isBlank(exam.answers[i])).length;
  const finalized = isFinalized(exam);
  const marking = exam.submitted && !finalized;
  const showResults = finalized && !exam.reviewing;
  const results = finalized ? scoreExam(exam) : null;
  const correct = results ? results.filter((r) => r === "correct").length : 0;

  const goTo = (i: number) => {
    setExam((e) => (e ? { ...e, index: Math.max(0, Math.min(e.items.length - 1, i)) } : e));
    top();
  };

  const setAnswer = (a: Answer | undefined) => {
    if (exam.submitted) return;
    setExam((e) => {
      if (!e) return e;
      const answers = { ...e.answers };
      if (a === undefined) delete answers[e.index];
      else answers[e.index] = a;
      return { ...e, answers };
    });
  };

  const submit = () => {
    if (exam.submitted) return;
    const blank = total - answered;
    const msg = blank > 0 ? `Submit with ${blank} question${blank === 1 ? "" : "s"} unanswered? Blank answers count as wrong.` : "Submit your exam? You can't change answers after this.";
    if (!window.confirm(msg)) return;
    const marks: Record<number, boolean> = {};
    exam.items.forEach((it, i) => {
      const m = autoMark(it, exam.answers[i]);
      if (m !== undefined) marks[i] = m;
    });
    const submitted: ExamRun = { ...exam, submitted: true, finalized: false, reviewing: false, index: 0, marks };
    // Nothing to check by hand: score it straight away.
    if (toMark(submitted).length === 0) finalize(submitted);
    else setExam(submitted);
    top();
  };

  /** Scores the exam (self-graded answers marked) and counts it toward mastery. */
  const finalize = (run: ExamRun) => {
    let s = loadMastery(entry.key);
    for (const o of examOutcomes(run, flagged)) s = recordAttempt(s, o.qid, o.outcome, { guessable: o.guessable });
    saveMastery(entry.key, s);
    setExam({ ...run, finalized: true, reviewing: false, index: 0 });
    top();
  };

  const next = () => {
    if (exam.index < total - 1) return goTo(exam.index + 1);
    if (exam.reviewing) {
      setExam({ ...exam, reviewing: false });
      return top();
    }
    submit();
  };

  const newExam = () => {
    if (!exam.submitted && answered > 0 && !window.confirm("Discard this exam and set up a new one?")) return;
    setExam(null);
    top();
  };

  const examIds = new Set(exam.items.map((it) => it.qid));
  const flaggedIds = quiz.questions.filter((q) => flagged.has(q.id) && examIds.has(q.id)).map((q) => q.id);
  const pct = total ? ((exam.submitted ? total : answered) / total) * 100 : 0;

  return (
    <div className={`page player${notesOpen && !showResults ? " wide" : ""}`}>
      <header className="topbar">
        <button className="link" type="button" onClick={onExit}>
          ← All sets
        </button>
        <div className="topbar-title">
          <h1>{quiz.title}</h1>
          <span className="badge">{exam.label}</span>
        </div>
        <div className="topbar-end">
          {!showResults && <NotesToggle open={notesOpen} onToggle={toggleNotes} />}
          <span className="score">
            {finalized ? (
              <>
                <b>{correct}</b>/{total} correct
              </>
            ) : (
              <>
                <b>{answered}</b>/{total} answered
              </>
            )}
          </span>
        </div>
        <div className="bar" aria-hidden="true">
          <i style={{ width: `${pct}%` }} />
        </div>
      </header>

      {marking ? (
        <SelfMark
          exam={exam}
          sectionTitle={(id) => sectionTitle.get(id) ?? id}
          onMark={(i, right) => setExam((e) => (e ? { ...e, marks: { ...e.marks, [i]: right } } : e))}
          onDone={() => finalize(exam)}
        />
      ) : showResults ? (
        <Results
          quiz={quiz}
          run={examToRun(exam)}
          stats={sectionStats(quiz, examToRun(exam))}
          flaggedIds={flaggedIds}
          onReview={() => {
            setExam({ ...exam, reviewing: true, index: 0 });
            top();
          }}
          onRound={(ids, label) => start({ ...exam.config, ids, count: ids.length }, label)}
          onRestart={() => setExam(null)}
          onExit={onExit}
        />
      ) : (
        <div className={`layout${notesOpen ? " notes-open" : ""}`}>
          {notesOpen && <NotesPanel quizKey={entry.key} autoFocus={focusNotes} />}
          <main>
            <ExamCard
              key={exam.index}
              item={item}
              answer={exam.answers[exam.index]}
              sectionTitle={sectionTitle.get(item.shown.section) ?? item.shown.section}
              position={exam.index + 1}
              total={total}
              review={exam.submitted}
              onAnswer={setAnswer}
              onPrev={() => exam.index > 0 && goTo(exam.index - 1)}
              onNext={next}
              isLast={exam.index === total - 1}
              flagged={flagged.has(item.qid)}
              onFlag={() => toggleFlag(item.qid)}
              mark={exam.marks?.[exam.index]}
            />
          </main>
          <aside className="side">
            <section className="panel">
              <h2>Questions</h2>
              <div className="qmap">
                {exam.items.map((it, i) => {
                  const r = results?.[i];
                  const cls = r ? (r === "correct" ? "good" : "bad") : isBlank(exam.answers[i]) ? "" : "answered";
                  const fl = flagged.has(it.qid);
                  const state = r ?? (cls ? "answered" : "unanswered");
                  return (
                    <button
                      key={i}
                      type="button"
                      className={`qdot ${cls} ${i === exam.index ? "current" : ""} ${fl ? "flagged" : ""}`}
                      aria-label={`Question ${i + 1}, ${state}${fl ? ", flagged unsure" : ""}`}
                      aria-current={i === exam.index}
                      onClick={() => goTo(i)}
                    >
                      {i + 1}
                    </button>
                  );
                })}
              </div>
              <div className="side-actions">
                {exam.submitted ? (
                  <button className="btn small" type="button" onClick={() => setExam({ ...exam, reviewing: false })}>
                    Back to results
                  </button>
                ) : (
                  <button className="btn small" type="button" onClick={submit}>
                    Submit exam
                  </button>
                )}
                <button className="btn ghost small" type="button" onClick={newExam}>
                  New exam
                </button>
              </div>
              {!exam.submitted && <p className="muted small">No feedback until you submit. You can change any answer before then.</p>}
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}

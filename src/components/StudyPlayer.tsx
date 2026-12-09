import { useEffect, useMemo, useState } from "react";
import { QuestionCard } from "./QuestionCard";
import { NotesPanel, NotesToggle, useNotesOpen } from "./Notes";
import { FlagIcon, useFlags } from "./Flag";
import { Rich } from "../lib/format";
import { grade, overrideMiss } from "../lib/grading";
import {
  daysUntilExam,
  examStart,
  getMastery,
  isDue,
  isGuessable,
  isMastered,
  loadMastery,
  masteryTarget,
  nextMastery,
  nextReviewAt,
  saveMastery,
  sectionMastery,
  setExamDate,
  setMastery,
  STREAK_TO_MASTER,
  type MasteryStore,
  type QuestionMastery,
} from "../lib/mastery";
import { advance, attemptOutcome, displayQuestion, endReview, isClean, isValidRun, missedEntries, newScopedRun, nextSection, PILE_LIMIT, scopeQuiz, skipSection, type StudyRun } from "../lib/study";
import { load, save } from "../lib/store";
import type { Answer, LibraryEntry, Question, QuestionState, Quiz } from "../lib/types";

/** Where the session is saved: a flagged-only session is kept apart, so it doesn't replace the full one. */
const runKey = (quizKey: string, only?: string[]) => (only ? "study-flagged:" : "study:") + quizKey;

const sameIds = (a: string[] = [], b: string[] = []) => a.length === b.length && a.every((id) => b.includes(id));

function restore(entry: LibraryEntry, store: MasteryStore, only?: string[]): StudyRun {
  const saved = load<StudyRun | null>(runKey(entry.key, only), null);
  const fits = isValidRun(saved, scopeQuiz(entry.quiz, only)) && (!only || sameIds(saved.only, only));
  return fits ? saved! : newScopedRun(entry.quiz, entry.key, store, only);
}

const top = () => window.scrollTo({ top: 0, behavior: "smooth" });

/** `onlyIds`: study just these questions (the flagged ones), in a separate session. */
export function StudyPlayer({ entry, onExit, onlyIds }: { entry: LibraryEntry; onExit: () => void; onlyIds?: string[] }) {
  const [store, setStore] = useState<MasteryStore>(() => loadMastery(entry.key));
  const [run, setRun] = useState<StudyRun>(() => restore(entry, store, onlyIds));
  // Every scheduling call sees only the questions in this session's scope.
  const quiz = useMemo(() => scopeQuiz(entry.quiz, run.only), [entry.quiz, run.only]);
  const [confirmNew, setConfirmNew] = useState(false);
  const [notesOpen, toggleNotes, focusNotes] = useNotesOpen();
  const { flagged, toggle: toggleFlag } = useFlags(entry.key);
  const byId = useMemo(() => new Map(quiz.questions.map((q) => [q.id, q])), [quiz]);
  const sectionTitle = useMemo(() => new Map(quiz.sections.map((s) => [s.id, s.title])), [quiz]);

  useEffect(() => save(runKey(entry.key, run.only), run), [run, entry.key]);
  useEffect(() => saveMastery(entry.key, store), [store, entry.key]);

  const now = Date.now();
  const examAt = examStart(store);
  const stats = sectionMastery(quiz, store, now);
  const masteredAll = stats.reduce((a, s) => a + s.mastered, 0);
  const dueAll = stats.reduce((a, s) => a + s.due, 0);
  const totalAll = stats.reduce((a, s) => a + s.total, 0);
  const examDays = daysUntilExam(store, now);
  /** Scores an attempt, with the question's type (guessable or not) and the exam date. */
  const score = (before: QuestionMastery, qid: string, scored: QuestionState) =>
    nextMastery(before, attemptOutcome(scored), { now: Date.now(), guessable: isGuessable(byId.get(qid)), examAt });
  const asking = run.phase === "section" || run.phase === "final";
  const item = asking ? run.current ?? undefined : undefined;
  const q = item ? displayQuestion(byId.get(item.qid) as Question, item) : undefined;
  const currentSection = run.sectionOrder[run.sectionIndex];

  const setCurrent = (state: QuestionState) => {
    if (!item) return;
    if (state.status === "open") {
      setRun((r) => ({ ...r, current: r.current ? { ...r.current, state } : r.current }));
      return;
    }
    // Finished: score it, counting a right answer on a flagged question as "unsure".
    const before = getMastery(store, item.qid);
    const scored = { ...state, unsure: flagged.has(item.qid) };
    setRun((r) => ({ ...r, current: r.current ? { ...r.current, state: scored, before } : r.current }));
    setStore((s) => setMastery(s, item.qid, score(before, item.qid, scored)));
  };

  // Flagging or unflagging after answering (before Next) re-scores the attempt.
  const flag = () => {
    if (!item) return;
    toggleFlag(item.qid);
    if (item.state.status === "open" || !item.before) return;
    const scored = { ...item.state, unsure: !flagged.has(item.qid) };
    const before = item.before;
    setRun((r) => ({ ...r, current: r.current ? { ...r.current, state: scored } : r.current }));
    setStore((s) => setMastery(s, item.qid, score(before, item.qid, scored)));
  };

  // "I was right": undo the last miss. After the question is finished (before Next) it is
  // re-scored from its mastery before this attempt, like changing the flag.
  const canOverride = !!item && item.state.misses > 0 && (item.state.status === "open" || !!item.before);
  const override = () => {
    if (!item || !canOverride) return;
    const next = overrideMiss(item.state);
    if (item.state.status === "open") return setCurrent(next);
    const scored = { ...next, unsure: flagged.has(item.qid) };
    const before = item.before as QuestionMastery;
    setRun((r) => ({ ...r, current: r.current ? { ...r.current, state: scored } : r.current }));
    setStore((s) => setMastery(s, item.qid, score(before, item.qid, scored)));
  };

  const submit = (answer: Answer) => {
    if (!item || !q || item.state.status !== "open") return null;
    const st = item.state;
    const g = grade(q, answer);
    if (g.invalid) return g.invalid;
    if (g.correct) setCurrent({ ...st, status: "correct", feedback: undefined, final: answer });
    else
      setCurrent({
        ...st,
        misses: st.misses + 1,
        hintsShown: Math.min(q.hints?.length ?? 0, st.hintsShown + 1),
        eliminated: q.type === "choice" && typeof answer === "number" ? [...st.eliminated, answer] : st.eliminated,
        feedback: g.feedback ?? "Not quite. Try again.",
        final: answer,
      });
    return null;
  };

  const hint = () => {
    if (!item || !q || item.state.status !== "open" || item.state.hintsShown >= (q.hints?.length ?? 0)) return;
    setCurrent({ ...item.state, hintsShown: item.state.hintsShown + 1, hintsAsked: item.state.hintsAsked + 1 });
  };

  const reveal = () => {
    if (!item || !q || item.state.status !== "open") return;
    setCurrent({ ...item.state, status: "revealed", hintsShown: q.hints?.length ?? 0 });
  };

  const next = () => {
    setRun(advance(run, quiz, store));
    top();
  };
  const goNextSection = () => {
    setRun(nextSection(run, quiz, store));
    top();
  };
  const skip = () => {
    setRun(skipSection(run, quiz, store));
    top();
  };
  const newSession = () => {
    setRun(newScopedRun(entry.quiz, entry.key, store, run.only));
    setConfirmNew(false);
    top();
  };

  const mastery = item ? getMastery(store, item.qid) : undefined;
  const left = run.fresh.length + (item && item.kind !== "relearn" && item.kind !== "spacer" ? 1 : 0);
  const missedCount = missedEntries(run.pile).length;
  const unsureCount = run.pile.filter((p) => p.unsure).length;
  const confirmCount = run.pile.filter((p) => p.confirm).length;
  const pileEntry = item ? run.pile.find((p) => p.qid === item.qid) : undefined;
  const progress =
    (run.phase === "final" ? `${left} left in review` : `${left} left in section`) +
    (missedCount ? ` · ${missedCount} in missed pile` : "") +
    (unsureCount ? ` · ${unsureCount} unsure` : "") +
    (confirmCount ? ` · ${confirmCount} to confirm` : "");
  const lockTotal = missedCount + run.clearedInLock.length;
  const pct = totalAll ? (masteredAll / totalAll) * 100 : 0;

  return (
    <div className={`page player${notesOpen ? " wide" : ""}`}>
      <header className="topbar">
        <button className="link" type="button" onClick={onExit}>
          ← All sets
        </button>
        <div className="topbar-title">
          <h1>{quiz.title}</h1>
          <span className="badge">{run.only ? "Study · Flagged" : "Study"}</span>
        </div>
        <div className="topbar-end">
          <NotesToggle open={notesOpen} onToggle={toggleNotes} />
          <span className="score">
            <b>{masteredAll}</b>/{totalAll} mastered{dueAll > 0 ? ` · ${dueAll} due` : ""}
            {examDays !== null && examDays >= 0 ? ` · ${examLabel(examDays)}` : ""}
          </span>
        </div>
        <div className="bar" aria-hidden="true">
          <i style={{ width: `${pct}%` }} />
        </div>
      </header>

      <div className={`layout${notesOpen ? " notes-open" : ""}`}>
        {notesOpen && <NotesPanel quizKey={entry.key} autoFocus={focusNotes} />}
        <main className="study-main">
          {item && q && (
            <>
              <div className="study-head">
                <span>
                  {run.phase === "final"
                    ? "Final mixed review"
                    : `Section ${run.sectionIndex + 1} of ${run.sectionOrder.length}: ${sectionTitle.get(currentSection) ?? currentSection}`}
                </span>
                {item.kind === "relearn" &&
                  (pileEntry?.unsure ? (
                    <span className="pill unsure">
                      <FlagIcon /> Unsure
                    </span>
                  ) : pileEntry?.confirm ? (
                    <span className="pill">One more time</span>
                  ) : (
                    <span className="pill no">Missed pile</span>
                  ))}
                {item.kind === "interleave" && <span className="pill">From an earlier section</span>}
                {item.kind === "spacer" && <span className="pill">Quick check</span>}
                {mastery && <Streak m={mastery} guessable={isGuessable(byId.get(item.qid))} examAt={examAt} />}
              </div>
              {run.locked && (
                <div className="lock-banner" role="status">
                  <strong>New questions paused.</strong> Get each missed question right {STREAK_TO_MASTER} times in a row to unlock them.{" "}
                  <span className="num">
                    {run.clearedInLock.length} of {lockTotal} cleared
                  </span>
                </div>
              )}
              {run.notice === "unlocked" && (
                <div className="unlock-note" role="status">
                  Missed pile cleared. Back to new questions.
                </div>
              )}
              <QuestionCard
                key={item.attemptId}
                q={q}
                state={item.state}
                sectionTitle={sectionTitle.get(q.section) ?? q.section}
                position={run.done.length + 1}
                total={0}
                progressLabel={progress}
                allDone={false}
                onSubmit={submit}
                onHint={hint}
                onReveal={reveal}
                onNext={next}
                flagged={flagged.has(item.qid)}
                onFlag={flag}
                onOverride={canOverride ? override : undefined}
                flagHint="Flagged as unsure, so this doesn't count toward mastery yet. Unflag it (U) once you're sure."
              />
            </>
          )}
          {run.phase === "checkpoint" && (
            <Checkpoint
              quiz={quiz}
              run={run}
              store={store}
              last={run.sectionIndex === run.sectionOrder.length - 1}
              onNext={goNextSection}
              onExit={onExit}
            />
          )}
          {run.phase === "done" && run.only && (
            <p className="muted small">
              Flagged-only session ({run.only.length} question{run.only.length === 1 ? "" : "s"}). Flagged questions you've already mastered are skipped; use Test to go over all of them.
            </p>
          )}
          {run.phase === "done" && <Summary quiz={quiz} run={run} store={store} now={now} onNew={newSession} onExit={onExit} />}
        </main>

        <aside className="side">
          {asking && run.pile.length > 0 && (
            <section className={`panel pile ${run.locked ? "locked" : ""}`}>
              <h2>
                {missedCount > 0 ? `Missed pile · ${missedCount}/${PILE_LIMIT}` : "Coming back"}
                {run.locked ? " · paused" : ""}
              </h2>
              <ul className="tries">
                {run.pile.map((p) => {
                  const m = getMastery(store, p.qid);
                  return (
                    <li key={p.qid} className={item?.qid === p.qid ? "current" : ""}>
                      <span className="tries-prompt">
                        <Rich text={byId.get(p.qid)?.prompt ?? p.qid} />
                      </span>
                      {p.unsure ? (
                        <span className="pill unsure">
                          <FlagIcon /> Unsure
                        </span>
                      ) : (
                        <Streak m={m} guessable={isGuessable(byId.get(p.qid))} examAt={examAt} />
                      )}
                    </li>
                  );
                })}
              </ul>
              {!run.locked && (
                <p className="muted small">
                  At {PILE_LIMIT} missed, new questions pause until you clear the pile.{unsureCount + confirmCount > 0 ? " Unsure and confirm ones don't count toward that." : ""}
                </p>
              )}
            </section>
          )}
          <section className="panel">
            <h2>Sections</h2>
            <ol className="sections">
              {run.sectionOrder.map((id, i) => {
                const s = stats.find((x) => x.id === id);
                if (!s) return null;
                const ratio = s.mastered / s.total;
                const here = run.phase === "section" && i === run.sectionIndex;
                return (
                  <li key={id} className={here ? "current" : ""} aria-current={here ? "step" : undefined}>
                    <div className="sec-row">
                      <span>{s.title}</span>
                      <span className="num">
                        {s.mastered}/{s.total}
                      </span>
                    </div>
                    <div className={`minibar ${s.seen === 0 ? "" : ratio >= 1 ? "good" : ratio >= 0.5 ? "mid" : "bad"}`}>
                      <i style={{ width: `${s.mastered ? Math.max(4, ratio * 100) : 0}%` }} />
                    </div>
                    <span className="muted small">
                      {here ? "Studying now" : run.skipped.includes(id) && run.phase !== "final" && run.phase !== "done" ? "Skipped for now" : i < run.sectionIndex || (i === run.sectionIndex && run.phase === "checkpoint") || run.phase === "final" || run.phase === "done" ? "Visited" : "Up next"}
                      {s.due > 0 ? ` · ${s.due} due` : ""}
                    </span>
                  </li>
                );
              })}
            </ol>
            <div className="side-actions">
              {run.phase === "section" && (
                <button className="btn ghost small" type="button" onClick={skip}>
                  Skip section for now
                </button>
              )}
              {run.phase === "final" && (
                <button className="btn ghost small" type="button" onClick={() => setRun(endReview(run))}>
                  End review
                </button>
              )}
              {run.phase !== "done" &&
                (confirmNew ? (
                  <>
                    <button className="btn danger small" type="button" onClick={newSession}>
                      Restart session
                    </button>
                    <button className="btn ghost small" type="button" onClick={() => setConfirmNew(false)}>
                      Keep going
                    </button>
                  </>
                ) : (
                  <button className="btn ghost small" type="button" onClick={() => setConfirmNew(true)}>
                    New session
                  </button>
                ))}
            </div>
            {confirmNew && <p className="muted small">Your mastery is kept; only this session's order restarts.</p>}
          </section>
          <ExamDate store={store} onChange={(date) => setStore((s) => setExamDate(s, date))} />
        </aside>
      </div>
    </div>
  );
}

function examLabel(days: number) {
  return days === 0 ? "exam today" : days === 1 ? "exam tomorrow" : `exam in ${days} days`;
}

function ExamDate({ store, onChange }: { store: MasteryStore; onChange: (date: string | null) => void }) {
  const days = daysUntilExam(store);
  return (
    <section className="panel">
      <h2>Exam date</h2>
      <div className="side-actions">
        <input className="date-input" type="date" aria-label="Exam date" value={store.examDate ?? ""} onChange={(e) => onChange(e.target.value || null)} />
        {store.examDate && (
          <button className="btn ghost small" type="button" onClick={() => onChange(null)}>
            Clear
          </button>
        )}
      </div>
      <p className="muted small">
        {days === null
          ? "Optional. With a date set, reviews are timed so nothing comes due after the exam, and everything comes up once more the day before."
          : days < 0
            ? "That date has passed, so reviews follow the normal schedule."
            : `${examLabel(days)[0].toUpperCase()}${examLabel(days).slice(1)}. Reviews are timed to land before it, with a final pass over everything the day before.`}
      </p>
    </section>
  );
}

function Streak({ m, guessable, examAt }: { m: QuestionMastery; guessable: boolean; examAt: number | null }) {
  const now = Date.now();
  if (isMastered(m, examAt, now)) return <span className="pill ok">Mastered</span>;
  if (isDue(m, examAt, now)) return <span className="pill">Due for review</span>;
  const target = masteryTarget(m, guessable);
  const n = Math.min(m.streak, target);
  return (
    <span className="streak" aria-label={`${n} of ${target} clean answers in a row`}>
      {Array.from({ length: target }, (_, i) => (
        <i key={i} className={i < n ? "on" : ""} />
      ))}
    </span>
  );
}

/** Questions that took more than one ask (or never came out clean) in this phase, most asks first. */
function struggles(run: StudyRun, store: MasteryStore, filter: (qid: string) => boolean) {
  const counts = new Map<string, { asks: number; clean: boolean }>();
  for (const it of run.done) {
    if (!filter(it.qid)) continue;
    const c = counts.get(it.qid) ?? { asks: 0, clean: true };
    counts.set(it.qid, { asks: c.asks + 1, clean: c.clean && isClean(it.state) });
  }
  return [...counts.entries()]
    .filter(([, c]) => c.asks > 1 || !c.clean)
    .map(([qid, c]) => ({ qid, asks: c.asks, mastered: isMastered(getMastery(store, qid), examStart(store), Date.now()) }))
    .sort((a, b) => b.asks - a.asks);
}

type TriesItem = { qid: string; asks: number; mastered: boolean; due?: boolean };

function TriesList({ quiz, items }: { quiz: Quiz; items: TriesItem[] }) {
  const byId = new Map(quiz.questions.map((q) => [q.id, q]));
  return (
    <ul className="tries">
      {items.map((t) => (
        <li key={t.qid}>
          <span className="tries-prompt">
            <Rich text={byId.get(t.qid)?.prompt ?? t.qid} />
          </span>
          <span className="tries-meta">
            {t.asks > 0 && (
              <span className="num muted">
                {t.asks} {t.asks === 1 ? "try" : "tries"}
              </span>
            )}
            {t.mastered ? <span className="pill ok">Mastered</span> : t.due ? <span className="pill">Due for review</span> : <span className="pill no">Still shaky</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Checkpoint({ quiz, run, store, last, onNext, onExit }: { quiz: Quiz; run: StudyRun; store: MasteryStore; last: boolean; onNext: () => void; onExit: () => void }) {
  const id = run.sectionOrder[run.sectionIndex];
  const sec = sectionMastery(quiz, store).find((s) => s.id === id);
  const inSection = new Set(quiz.questions.filter((q) => q.section === id).map((q) => q.id));
  const hard = struggles(run, store, (qid) => inSection.has(qid)).slice(0, 6);
  const shaky = run.shaky.filter((qid) => inSection.has(qid)).length;

  return (
    <div className="results">
      <section className="card">
        <div className="meta">
          <span className="tag">Section complete</span>
          <span>
            {run.sectionIndex + 1} of {run.sectionOrder.length}
          </span>
        </div>
        <h2 className="section-head">{sec?.title ?? id}</h2>
        <p className="big">
          {sec?.mastered ?? 0}/{sec?.total ?? 0}
        </p>
        <p className="muted">
          questions mastered
          {shaky > 0 ? ` · ${shaky} still shaky (they'll come back in the final review and next session)` : ""}
        </p>
        {hard.length > 0 && (
          <>
            <h3>Took the most tries</h3>
            <TriesList quiz={quiz} items={hard} />
          </>
        )}
        {sec?.review && (
          <div className="note">
            <h3>Study note</h3>
            <p>
              <Rich text={sec.review} />
            </p>
          </div>
        )}
        <div className="actions">
          <button className="btn ghost" type="button" onClick={onExit}>
            Stop here
          </button>
          <button className="btn" type="button" onClick={onNext} autoFocus>
            {last ? "Start final mixed review" : "Next section"}
          </button>
        </div>
      </section>
    </div>
  );
}

function Summary({ quiz, run, store, now, onNew, onExit }: { quiz: Quiz; run: StudyRun; store: MasteryStore; now: number; onNew: () => void; onExit: () => void }) {
  const examAt = examStart(store);
  const stats = sectionMastery(quiz, store, now);
  const mastered = stats.reduce((a, s) => a + s.mastered, 0);
  const total = stats.reduce((a, s) => a + s.total, 0);
  const shaky: TriesItem[] = quiz.questions
    .filter((q) => !isMastered(getMastery(store, q.id), examAt, now))
    .map((q) => ({ qid: q.id, asks: run.asked[q.id] ?? 0, mastered: false, due: isDue(getMastery(store, q.id), examAt, now) }));
  // Nothing was asked: everything is mastered and nothing is due yet.
  const nothingDue = Object.keys(run.asked).length === 0 && shaky.length === 0;
  const nextAt = nothingDue ? nextReviewAt(quiz, store, now) : null;

  return (
    <div className="results">
      <section className="card">
        <div className="meta">
          <span className="tag">{nothingDue ? "Nothing due" : "Session complete"}</span>
          <span>Study</span>
        </div>
        {nothingDue && <p>Everything is mastered and nothing is due for review{nextAt !== null ? `: next review ${whenLabel(nextAt, now)}` : ""}.</p>}
        <p className="big">
          {mastered}/{total}
        </p>
        <p className="muted">questions mastered across all sections</p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Section</th>
                <th className="n">Mastered</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((s) => (
                <tr key={s.id}>
                  <td>{s.title}</td>
                  <td className="n">
                    {s.mastered}/{s.total}
                  </td>
                  <td>
                    {s.mastered === s.total ? <span className="pill ok">Mastered</span> : s.due > 0 && s.mastered + s.due === s.total ? <span className="pill">{s.due} due for review</span> : s.seen === 0 ? <span className="pill">Not started</span> : <span className="pill no">Keep going</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="actions">
          <button className="btn ghost" type="button" onClick={onExit}>
            All sets
          </button>
          <button className="btn" type="button" onClick={onNew} autoFocus>
            New study session
          </button>
        </div>
      </section>
      {shaky.length > 0 && (
        <section className="card">
          <h2 className="section-head">Not mastered yet</h2>
          <p className="muted">Your next session asks only these, weakest sections first.</p>
          <TriesList quiz={quiz} items={shaky.slice(0, 15)} />
          {shaky.length > 15 && <p className="muted small">…and {shaky.length - 15} more</p>}
        </section>
      )}
    </div>
  );
}

/** "in 3 days", "tomorrow", "in 5 hours". */
function whenLabel(at: number, now: number) {
  const hours = Math.max(1, Math.round((at - now) / 3_600_000));
  if (hours < 24) return `in ${hours} ${hours === 1 ? "hour" : "hours"}`;
  const days = Math.round(hours / 24);
  return days === 1 ? "tomorrow" : `in ${days} days`;
}

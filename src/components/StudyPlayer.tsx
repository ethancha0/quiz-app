import { useEffect, useMemo, useState } from "react";
import { QuestionCard } from "./QuestionCard";
import { NotesPanel, NotesToggle, useNotesOpen } from "./Notes";
import { FlagIcon, useFlags } from "./Flag";
import { Rich } from "../lib/format";
import { grade } from "../lib/grading";
import { getMastery, loadMastery, nextMastery, saveMastery, sectionMastery, setMastery, STREAK_TO_MASTER, type MasteryStore } from "../lib/mastery";
import { advance, attemptOutcome, displayQuestion, endReview, isClean, isValidRun, missedEntries, newStudyRun, nextSection, PILE_LIMIT, skipSection, type StudyRun } from "../lib/study";
import { load, save } from "../lib/store";
import type { Answer, LibraryEntry, Question, QuestionState, Quiz } from "../lib/types";

function restore(entry: LibraryEntry, store: MasteryStore): StudyRun {
  const saved = load<StudyRun | null>("study:" + entry.key, null);
  return isValidRun(saved, entry.quiz) ? saved : newStudyRun(entry.quiz, entry.key, store);
}

const top = () => window.scrollTo({ top: 0, behavior: "smooth" });

export function StudyPlayer({ entry, onExit }: { entry: LibraryEntry; onExit: () => void }) {
  const { quiz } = entry;
  const [store, setStore] = useState<MasteryStore>(() => loadMastery(entry.key));
  const [run, setRun] = useState<StudyRun>(() => restore(entry, store));
  const [confirmNew, setConfirmNew] = useState(false);
  const [notesOpen, toggleNotes, focusNotes] = useNotesOpen();
  const { flagged, toggle: toggleFlag } = useFlags(entry.key);
  const byId = useMemo(() => new Map(quiz.questions.map((q) => [q.id, q])), [quiz]);
  const sectionTitle = useMemo(() => new Map(quiz.sections.map((s) => [s.id, s.title])), [quiz]);

  useEffect(() => save("study:" + entry.key, run), [run, entry.key]);
  useEffect(() => saveMastery(entry.key, store), [store, entry.key]);

  const stats = sectionMastery(quiz, store);
  const masteredAll = stats.reduce((a, s) => a + s.mastered, 0);
  const totalAll = stats.reduce((a, s) => a + s.total, 0);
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
    setStore((s) => setMastery(s, item.qid, nextMastery(before, attemptOutcome(scored))));
  };

  // Flagging or unflagging after answering (before Next) re-scores the attempt.
  const flag = () => {
    if (!item) return;
    toggleFlag(item.qid);
    if (item.state.status === "open" || !item.before) return;
    const scored = { ...item.state, unsure: !flagged.has(item.qid) };
    const before = item.before;
    setRun((r) => ({ ...r, current: r.current ? { ...r.current, state: scored } : r.current }));
    setStore((s) => setMastery(s, item.qid, nextMastery(before, attemptOutcome(scored))));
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
    setRun(newStudyRun(quiz, entry.key, store));
    setConfirmNew(false);
    top();
  };

  const mastery = item ? getMastery(store, item.qid) : undefined;
  const left = run.fresh.length + (item && item.kind !== "relearn" && item.kind !== "spacer" ? 1 : 0);
  const missedCount = missedEntries(run.pile).length;
  const unsureCount = run.pile.length - missedCount;
  const pileEntry = item ? run.pile.find((p) => p.qid === item.qid) : undefined;
  const progress =
    (run.phase === "final" ? `${left} left in review` : `${left} new left in section`) +
    (missedCount ? ` · ${missedCount} in missed pile` : "") +
    (unsureCount ? ` · ${unsureCount} unsure` : "");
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
          <span className="badge">Study</span>
        </div>
        <div className="topbar-end">
          <NotesToggle open={notesOpen} onToggle={toggleNotes} />
          <span className="score">
            <b>{masteredAll}</b>/{totalAll} mastered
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
                  ) : (
                    <span className="pill no">Missed pile</span>
                  ))}
                {item.kind === "interleave" && <span className="pill">From an earlier section</span>}
                {item.kind === "spacer" && <span className="pill">Quick check</span>}
                {mastery && <Streak streak={mastery.streak} mastered={mastery.mastered} />}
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
          {run.phase === "done" && <Summary quiz={quiz} run={run} store={store} onNew={newSession} onExit={onExit} />}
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
                        <Streak streak={m.streak} mastered={m.mastered} />
                      )}
                    </li>
                  );
                })}
              </ul>
              {!run.locked && (
                <p className="muted small">
                  At {PILE_LIMIT} missed, new questions pause until you clear the pile.{unsureCount > 0 ? " Unsure ones don't count toward that." : ""}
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
                const now = run.phase === "section" && i === run.sectionIndex;
                return (
                  <li key={id} className={now ? "current" : ""} aria-current={now ? "step" : undefined}>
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
                      {now ? "Studying now" : run.skipped.includes(id) && run.phase !== "final" && run.phase !== "done" ? "Skipped for now" : i < run.sectionIndex || (i === run.sectionIndex && run.phase === "checkpoint") || run.phase === "final" || run.phase === "done" ? "Visited" : "Up next"}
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
        </aside>
      </div>
    </div>
  );
}

function Streak({ streak, mastered }: { streak: number; mastered: boolean }) {
  if (mastered) return <span className="pill ok">Mastered</span>;
  const n = Math.min(streak, STREAK_TO_MASTER);
  return (
    <span className="streak" aria-label={`${n} of ${STREAK_TO_MASTER} clean answers in a row`}>
      {Array.from({ length: STREAK_TO_MASTER }, (_, i) => (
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
    .map(([qid, c]) => ({ qid, asks: c.asks, mastered: getMastery(store, qid).mastered }))
    .sort((a, b) => b.asks - a.asks);
}

function TriesList({ quiz, items }: { quiz: Quiz; items: { qid: string; asks: number; mastered: boolean }[] }) {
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
            {t.mastered ? <span className="pill ok">Mastered</span> : <span className="pill no">Still shaky</span>}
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

function Summary({ quiz, run, store, onNew, onExit }: { quiz: Quiz; run: StudyRun; store: MasteryStore; onNew: () => void; onExit: () => void }) {
  const stats = sectionMastery(quiz, store);
  const mastered = stats.reduce((a, s) => a + s.mastered, 0);
  const total = stats.reduce((a, s) => a + s.total, 0);
  const shaky = quiz.questions.filter((q) => !getMastery(store, q.id).mastered).map((q) => ({ qid: q.id, asks: run.asked[q.id] ?? 0, mastered: false }));

  return (
    <div className="results">
      <section className="card">
        <div className="meta">
          <span className="tag">Session complete</span>
          <span>Study</span>
        </div>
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
                    {s.mastered === s.total ? <span className="pill ok">Mastered</span> : s.seen === 0 ? <span className="pill">Not started</span> : <span className="pill no">Keep going</span>}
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
          <p className="muted">Your next session starts with the sections these are in.</p>
          <TriesList quiz={quiz} items={shaky.slice(0, 15)} />
          {shaky.length > 15 && <p className="muted small">…and {shaky.length - 15} more</p>}
        </section>
      )}
    </div>
  );
}

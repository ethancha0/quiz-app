// "View all": every question in a set with its answer, flag and mastery, grouped by section
// (like a Quizlet set page). Show all or just the flagged ones, then Study, Test or take an Exam on
// exactly what's shown.

import { useMemo, useState } from "react";
import { Rich } from "../lib/format";
import { correctAnswerText } from "../lib/exam";
import { examStart, getMastery, isDue, isMastered, loadMastery } from "../lib/mastery";
import { FlagButton, useFlags } from "./Flag";
import type { LibraryEntry, Question } from "../lib/types";

type StartMode = "study" | "test" | "exam";

type Props = {
  entry: LibraryEntry;
  flaggedOnly: boolean;
  onFilter: (flaggedOnly: boolean) => void;
  onStart: (mode: StartMode, flaggedOnly: boolean) => void;
  onExit: () => void;
};

const STATUS_CLASS = { New: "", Learning: "unsure", Due: "no", Mastered: "ok" } as const;
type Status = keyof typeof STATUS_CLASS;

function searchText(q: Question): string {
  const choices = q.type === "choice" || q.type === "multi" ? q.choices.map((c) => c.text).join(" ") : "";
  return `${q.prompt} ${q.context ?? ""} ${choices} ${correctAnswerText(q)}`.toLowerCase();
}

export function QuestionList({ entry, flaggedOnly, onFilter, onStart, onExit }: Props) {
  const { quiz } = entry;
  const { flagged, toggle } = useFlags(entry.key);
  const [query, setQuery] = useState("");
  const store = useMemo(() => loadMastery(entry.key), [entry.key]);
  const now = Date.now();
  const examAt = examStart(store);

  const status = (id: string): Status => {
    const m = getMastery(store, id);
    if (m.attempts === 0) return "New";
    if (isMastered(m, examAt, now)) return "Mastered";
    if (isDue(m, examAt, now)) return "Due";
    return "Learning";
  };

  const flaggedCount = quiz.questions.filter((q) => flagged.has(q.id)).length;
  const needle = query.trim().toLowerCase();
  const shown = quiz.questions.filter((q) => (!flaggedOnly || flagged.has(q.id)) && (!needle || searchText(q).includes(needle)));
  // What the Study / Test / Exam buttons cover: the filter, not the search box.
  const scopeCount = flaggedOnly ? flaggedCount : quiz.questions.length;

  return (
    <div className="page player">
      <header className="topbar">
        <button className="link" type="button" onClick={onExit}>
          ← All sets
        </button>
        <div className="topbar-title">
          <h1>{quiz.title}</h1>
          <span className="badge">Questions</span>
        </div>
        <div className="topbar-end">
          <span className="score">
            <b>{quiz.questions.length}</b> questions · {flaggedCount} flagged
          </span>
        </div>
      </header>

      <section className="card qlist-controls">
        <div className="qlist-row">
          <div className="seg" role="group" aria-label="Show">
            <button type="button" className={!flaggedOnly ? "on" : ""} aria-pressed={!flaggedOnly} onClick={() => onFilter(false)}>
              All ({quiz.questions.length})
            </button>
            <button type="button" className={flaggedOnly ? "on" : ""} aria-pressed={flaggedOnly} onClick={() => onFilter(true)}>
              Flagged ({flaggedCount})
            </button>
          </div>
          <input className="qlist-search" type="search" placeholder="Search questions and answers" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search questions" />
        </div>
        <div className="qlist-row">
          <span className="muted">
            {flaggedOnly ? `The ${scopeCount} flagged question${scopeCount === 1 ? "" : "s"}:` : `All ${scopeCount} questions:`}
          </span>
          <div className="set-actions">
            <button className="btn" type="button" disabled={scopeCount === 0} onClick={() => onStart("study", flaggedOnly)}>
              Study
            </button>
            <button className="btn ghost" type="button" disabled={scopeCount === 0} onClick={() => onStart("test", flaggedOnly)}>
              Test me
            </button>
            <button className="btn ghost" type="button" disabled={scopeCount === 0} onClick={() => onStart("exam", flaggedOnly)}>
              Exam
            </button>
          </div>
        </div>
      </section>

      {shown.length === 0 && (
        <p className="muted">
          {flaggedOnly && flaggedCount === 0 ? "No flagged questions yet. Flag questions here, or with U while you answer." : "No questions match your search."}
        </p>
      )}

      {quiz.sections.map((s) => {
        const qs = shown.filter((q) => q.section === s.id);
        if (qs.length === 0) return null;
        return (
          <section key={s.id} className="qlist-section">
            <h2 className="section-head">
              {s.title} <span className="muted small">{qs.length}</span>
            </h2>
            <ol className="qlist">
              {qs.map((q) => {
                const st = status(q.id);
                return (
                  <li key={q.id} className={`qlist-item${flagged.has(q.id) ? " flagged" : ""}`}>
                    <div className="qlist-q">
                      {q.context && (
                        <div className="context">
                          <Rich text={q.context} />
                        </div>
                      )}
                      <div className="prompt">
                        <Rich text={q.prompt} />
                      </div>
                    </div>
                    <div className="qlist-a">
                      {q.type === "choice" || q.type === "multi" ? (
                        <ul className="qlist-choices">
                          {q.choices.map((c, i) => (
                            <li key={i} className={c.correct ? "right" : "muted"}>
                              <span aria-hidden="true">{c.correct ? "✓" : "·"}</span> <Rich text={c.text} />
                              {c.correct && <span className="sr-only"> (correct)</span>}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <b>
                          <Rich text={correctAnswerText(q)} />
                        </b>
                      )}
                    </div>
                    <div className="qlist-side">
                      <span className={`pill ${STATUS_CLASS[st]}`}>{st}</span>
                      <FlagButton on={flagged.has(q.id)} onToggle={() => toggle(q.id)} />
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
    </div>
  );
}

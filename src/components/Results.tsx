import { Rich } from "../lib/format";
import { FlagIcon } from "./Flag";
import { questionScore, runScore, type SectionStat } from "../lib/grading";
import type { Quiz, Run } from "../lib/types";

type Props = {
  quiz: Quiz;
  run: Run;
  stats: SectionStat[];
  /** Questions flagged as unsure, in file order. */
  flaggedIds: string[];
  onReview: () => void;
  onRound: (ids: string[], label: string) => void;
  onRestart: () => void;
  onExit: () => void;
};

const WEAK = 0.75;

export function Results({ quiz, run, stats, flaggedIds, onReview, onRound, onRestart, onExit }: Props) {
  const s = runScore(run);
  const pct = s.total ? Math.round((s.points / s.total) * 100) : 0;
  const firstTry = run.questionIds.filter((id) => questionScore(run.states[id]) === 1).length;
  const unanswered = s.total - s.answered;

  const weak = stats.filter((st) => st.score !== null && st.score < WEAK);
  const missed = run.questionIds.filter((id) => {
    const sc = questionScore(run.states[id]);
    return sc === null || sc < 1;
  });
  // Practice round: every question in the weak sections, so the concept gets a full second pass.
  const weakIds = new Set(weak.map((w) => w.id));
  const practice = quiz.questions.filter((q) => weakIds.has(q.section)).map((q) => q.id);
  const byId = new Map(quiz.questions.map((q) => [q.id, q]));

  return (
    <div className="results">
      <section className="card">
        <div className="meta">
          <span className="tag">Results</span>
          <span>{run.label}</span>
        </div>
        <p className="big">{pct}%</p>
        <p className="muted">
          {s.points.toFixed(1).replace(/\.0$/, "")} of {s.total} points · {firstTry} right on the first try
          {unanswered > 0 ? ` · ${unanswered} not answered` : ""}
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Section</th>
                <th className="n">Score</th>
                <th className="n">Answered</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((st) => (
                <tr key={st.id}>
                  <td>{st.title}</td>
                  <td className="n">{st.score === null ? "–" : `${Math.round(st.score * 100)}%`}</td>
                  <td className="n">
                    {st.answered}/{st.total}
                  </td>
                  <td>
                    {st.score === null ? (
                      <span className="pill">Skipped</span>
                    ) : st.score < WEAK ? (
                      <span className="pill no">Review</span>
                    ) : (
                      <span className="pill ok">Solid</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="actions">
          {practice.length > 0 && (
            <button className="btn" type="button" onClick={() => onRound(practice, "Practice round")}>
              Practice weak sections ({practice.length})
            </button>
          )}
          {flaggedIds.length > 0 && (
            <button className={`btn ${practice.length ? "ghost" : ""}`} type="button" onClick={() => onRound(flaggedIds, "Unsure")}>
              <FlagIcon /> Revisit unsure ({flaggedIds.length})
            </button>
          )}
          {missed.length > 0 && (
            <button className={`btn ${practice.length ? "ghost" : ""}`} type="button" onClick={() => onRound(missed, "Retry missed")}>
              Retry missed or skipped ({missed.length})
            </button>
          )}
          <button className="btn ghost" type="button" onClick={onReview}>
            Review answers
          </button>
          <button className="btn ghost" type="button" onClick={onRestart}>
            Start over
          </button>
          <button className="btn ghost" type="button" onClick={onExit}>
            All sets
          </button>
        </div>
      </section>

      {flaggedIds.length > 0 && (
        <section className="card">
          <h2 className="section-head">Flagged as unsure</h2>
          <p className="muted">Questions you marked as an educated guess. Unflag one once you're sure of it.</p>
          <ul className="tries">
            {flaggedIds.map((id) => (
              <li key={id}>
                <span className="tries-prompt">
                  <Rich text={byId.get(id)?.prompt ?? id} />
                </span>
                <span className="tries-meta">
                  <span className="pill unsure">Unsure</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {weak.length > 0 && (
        <section className="card">
          <h2 className="section-head">Study notes</h2>
          <p className="muted">For the sections you scored under {Math.round(WEAK * 100)}% on, weakest first.</p>
          {weak.map((w) => (
            <div key={w.id} className="note">
              <h3>
                {w.title} <span className="num muted">{Math.round((w.score ?? 0) * 100)}%</span>
              </h3>
              <p>{w.review ? <Rich text={w.review} /> : "Go back over this topic, then try the practice round."}</p>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

// After an exam is submitted: the learner checks each self-graded answer against the right one
// and marks it right or wrong. The exam is scored (and counted toward mastery) once all are marked.

import { Rich } from "../lib/format";
import { answerLabel, toMark, type ExamRun } from "../lib/exam";

type Props = {
  exam: ExamRun;
  sectionTitle: (id: string) => string;
  onMark: (index: number, right: boolean) => void;
  onDone: () => void;
};

export function SelfMark({ exam, sectionTitle, onMark, onDone }: Props) {
  const indexes = toMark(exam);
  const left = indexes.filter((i) => exam.marks?.[i] === undefined).length;

  return (
    <section className="card self-mark">
      <div className="meta">
        <span className="tag">Check your answers</span>
        <span>
          {indexes.length - left}/{indexes.length} marked
        </span>
      </div>
      <h2 className="section-head">Mark your typed answers</h2>
      <p className="muted">These can't be graded automatically. Compare your answer with the right one and be honest: it counts toward mastery.</p>

      <ol className="mark-list">
        {indexes.map((i) => {
          const it = exam.items[i];
          const mark = exam.marks?.[i];
          if (it.shown.type !== "text") return null;
          return (
            <li key={i} className={`mark-row${mark === true ? " good" : mark === false ? " bad" : ""}`}>
              <div className="meta">
                <span className="tag">{sectionTitle(it.shown.section)}</span>
                <span>Question {i + 1}</span>
              </div>
              <div className="prompt">
                <Rich text={it.shown.prompt} />
              </div>
              <div className="mark-compare">
                <div>
                  <span className="muted small block">Your answer</span>
                  <b>{answerLabel(it.shown, exam.answers[i])}</b>
                </div>
                <div>
                  <span className="muted small block">Right answer</span>
                  <b>
                    <Rich text={it.shown.answer} />
                  </b>
                </div>
              </div>
              <div className="mark-buttons" role="group" aria-label={`Question ${i + 1}: did you get it right?`}>
                <button className={`btn small${mark === true ? "" : " ghost"}`} type="button" aria-pressed={mark === true} onClick={() => onMark(i, true)}>
                  I got it right
                </button>
                <button className={`btn small${mark === false ? " danger" : " ghost"}`} type="button" aria-pressed={mark === false} onClick={() => onMark(i, false)}>
                  I missed it
                </button>
              </div>
            </li>
          );
        })}
      </ol>

      <div className="actions">
        {left > 0 && <span className="muted small">Mark {left} more to see your score.</span>}
        <button className="btn" type="button" disabled={left > 0} onClick={onDone}>
          See results
        </button>
      </div>
    </section>
  );
}

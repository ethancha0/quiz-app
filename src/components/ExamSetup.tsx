import { useMemo, useState } from "react";
import { EXAM_FORMATS, examAvailability, type ExamConfig, type ExamFormat } from "../lib/exam";
import type { MasteryStore } from "../lib/mastery";
import type { Quiz } from "../lib/types";

type Props = {
  quiz: Quiz;
  store: MasteryStore;
  initial: ExamConfig | null;
  /** Questions flagged unsure, in file order. */
  flaggedIds: string[];
  /** Start with "Only flagged questions" ticked (opened from the question list's Flagged view). */
  flaggedOnly?: boolean;
  onStart: (config: ExamConfig, label?: string) => void;
};

export function ExamSetup({ quiz, store, initial, flaggedIds, flaggedOnly = false, onStart }: Props) {
  const sectionIds = quiz.sections.map((s) => s.id);
  const [sections, setSections] = useState<string[]>(() => initial?.sections.filter((id) => sectionIds.includes(id)) ?? sectionIds);
  const [formats, setFormats] = useState<ExamFormat[]>(initial?.formats ?? ["choice", "short"]);
  const [count, setCount] = useState<number | null>(initial ? initial.count : null);
  const [shuffle, setShuffle] = useState(initial?.shuffle ?? true);
  const [unmasteredOnly, setUnmasteredOnly] = useState(initial?.unmasteredOnly ?? false);
  const [onlyFlagged, setOnlyFlagged] = useState(flaggedOnly && flaggedIds.length > 0);
  const ids = onlyFlagged ? flaggedIds : undefined;
  const inScope = (id: string) => !ids || ids.includes(id);

  const { bySection } = useMemo(() => examAvailability(quiz, { sections: sectionIds, formats, unmasteredOnly, ids }, store), [quiz, formats, unmasteredOnly, store, ids]);
  const { selfGraded } = useMemo(() => examAvailability(quiz, { sections, formats, unmasteredOnly, ids }, store), [quiz, sections, formats, unmasteredOnly, store, ids]);
  const inPicked = useMemo(() => sections.reduce((a, id) => a + (bySection[id] ?? 0), 0), [sections, bySection]);
  const totalInSections = quiz.questions.filter((q) => sections.includes(q.section) && inScope(q.id)).length;
  const n = count === null ? inPicked : Math.min(count, inPicked);

  const toggle = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);

  return (
    <section className="card exam-setup">
      <div className="meta">
        <span className="tag">Exam</span>
        <span>No feedback until you submit</span>
      </div>
      <h2 className="section-head">Set up your exam</h2>

      <fieldset>
        <legend>
          Sections
          <span className="legend-actions">
            <button className="link small" type="button" onClick={() => setSections(sectionIds)}>
              All
            </button>
            <button className="link small" type="button" onClick={() => setSections([])}>
              None
            </button>
          </span>
        </legend>
        <div className="check-grid">
          {quiz.sections.map((s) => {
            const fits = bySection[s.id] ?? 0;
            return (
              <label key={s.id} className={`check${fits === 0 ? " dim" : ""}`}>
                <input type="checkbox" checked={sections.includes(s.id)} onChange={() => setSections((p) => toggle(p, s.id))} />
                <span>{s.title}</span>
                <span className="num muted small">{fits}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <fieldset>
        <legend>Question formats</legend>
        <div className="check-grid">
          {EXAM_FORMATS.map((f) => (
            <label key={f.id} className="check">
              <input type="checkbox" checked={formats.includes(f.id)} onChange={() => setFormats((p) => toggle(p, f.id))} />
              <span>
                {f.label}
                <span className="muted small block">{f.hint}</span>
              </span>
            </label>
          ))}
        </div>
        <p className="muted small">Questions are converted where they can be: a multiple-choice question can be asked as true/false, or typed when its answer is short. With short answer picked, questions that can't be graded automatically are still asked: you type your answer and mark it yourself after submitting.</p>
      </fieldset>

      <fieldset>
        <legend>Options</legend>
        <div className="exam-options">
          <label className="check">
            <span>Questions</span>
            <input
              className="count-input"
              type="number"
              min={1}
              max={Math.max(1, inPicked)}
              value={n}
              disabled={inPicked === 0}
              onChange={(e) => {
                const v = Math.floor(Number(e.target.value));
                setCount(!Number.isFinite(v) || v <= 0 || v >= inPicked ? null : v);
              }}
            />
            <span className="muted small">of {inPicked}</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={shuffle} onChange={() => setShuffle((x) => !x)} />
            <span>Shuffle question order</span>
          </label>
          {flaggedIds.length > 0 && (
            <label className="check">
              <input type="checkbox" checked={onlyFlagged} onChange={() => setOnlyFlagged((x) => !x)} />
              <span>Only flagged questions ({flaggedIds.length})</span>
            </label>
          )}
          {store.studied && (
            <label className="check">
              <input type="checkbox" checked={unmasteredOnly} onChange={() => setUnmasteredOnly((x) => !x)} />
              <span>Only questions I haven't mastered (or that are due)</span>
            </label>
          )}
        </div>
      </fieldset>

      <p className={inPicked === 0 ? "input-error" : "muted"}>
        {sections.length === 0
          ? "Pick at least one section."
          : formats.length === 0
            ? "Pick at least one format."
            : `${inPicked} of ${totalInSections} ${onlyFlagged ? "flagged " : ""}questions in these sections fit these choices${selfGraded ? ` (${selfGraded} you'll mark yourself)` : ""}.`}
      </p>
      <div className="actions">
        <button className="btn" type="button" disabled={inPicked === 0} onClick={() => onStart({ sections, formats, count: n, shuffle, unmasteredOnly, ...(ids ? { ids } : {}) }, onlyFlagged ? "Flagged exam" : undefined)}>
          Start exam ({n} question{n === 1 ? "" : "s"})
        </button>
      </div>
      <p className="muted small">Your answers count toward Study mastery when you submit.</p>
    </section>
  );
}

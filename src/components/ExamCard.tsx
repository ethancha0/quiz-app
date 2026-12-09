import { useEffect, useRef } from "react";
import { Rich } from "../lib/format";
import { answerText } from "../lib/grading";
import { answerLabel, itemResult, type ExamItem } from "../lib/exam";
import { FlagButton } from "./Flag";
import { SmoothCaret } from "./SmoothCaret";
import type { Answer } from "../lib/types";

type Props = {
  item: ExamItem;
  answer: Answer | undefined;
  sectionTitle: string;
  position: number;
  total: number;
  /** After submitting: answers are locked and the right answer is shown. */
  review: boolean;
  onAnswer: (a: Answer | undefined) => void;
  onPrev: () => void;
  onNext: () => void;
  isLast: boolean;
  flagged: boolean;
  onFlag: () => void;
  /** Self-graded items: the learner's own verdict. */
  mark?: boolean;
};

const KEYS = "123456789";

const TYPE_LABEL: Record<string, string> = {
  multi: "Select all that apply",
  number: "Enter a number",
  text: "Type your answer",
};

export function ExamCard({ item, answer, sectionTitle, position, total, review, onAnswer, onPrev, onNext, isLast, flagged, onFlag, mark }: Props) {
  const q = item.shown;
  const inputRef = useRef<HTMLInputElement>(null);
  const picked = Array.isArray(answer) ? answer : [];
  const typed = typeof answer === "string" ? answer : "";
  const result = review ? itemResult(item, answer, mark) : null;

  useEffect(() => {
    if (!review && (q.type === "number" || q.type === "text")) inputRef.current?.focus();
  }, [review, q.type, item.qid]);

  const toggle = (i: number) => {
    const next = picked.includes(i) ? picked.filter((x) => x !== i) : [...picked, i].sort((a, b) => a - b);
    onAnswer(next.length ? next : undefined);
  };

  // Keyboard: 1–9 picks a choice, T/F for true/false, U to flag, Enter or → for next, ← for previous.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (typing) return;
      const k = e.key.toLowerCase();
      if (k === "u") {
        e.preventDefault();
        return onFlag();
      }
      if (e.key === "ArrowLeft") return onPrev();
      if (e.key === "ArrowRight" || (e.key === "Enter" && !(e.target instanceof HTMLButtonElement))) {
        e.preventDefault();
        return onNext();
      }
      if (review) return;
      const n = KEYS.indexOf(e.key);
      if ((q.type === "choice" || q.type === "multi") && n >= 0 && n < q.choices.length) {
        e.preventDefault();
        if (q.type === "choice") onAnswer(answer === n ? undefined : n);
        else toggle(n);
      }
      if (q.type === "truefalse" && (k === "t" || k === "f")) onAnswer(k === "t");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const typeLabel = TYPE_LABEL[q.type] ?? null;

  return (
    <article className="card" aria-live="polite">
      <div className="meta">
        <span className="tag">{sectionTitle}</span>
        <span className="meta-end">
          <span>
            Question {position} of {total}
          </span>
          <FlagButton on={flagged} onToggle={onFlag} />
        </span>
      </div>

      {q.context && (
        <div className="context">
          <Rich text={q.context} />
        </div>
      )}
      <p className="prompt">
        <Rich text={q.prompt} />
      </p>
      {item.format === "blank" ? (
        <p className="type-label">Fill in the blank</p>
      ) : item.selfGrade ? (
        <p className="type-label">Type your answer · you'll check it yourself after submitting</p>
      ) : (
        typeLabel && <p className="type-label">{typeLabel}</p>
      )}

      {(q.type === "choice" || q.type === "multi") && (
        <div className="choices" role={q.type === "multi" ? "group" : "radiogroup"}>
          {q.choices.map((c, i) => {
            const isPicked = q.type === "multi" ? picked.includes(i) : answer === i;
            let cls = "choice";
            if (isPicked) cls += " picked";
            if (review && c.correct) cls += " right";
            if (review && isPicked && !c.correct) cls += " wrong";
            return (
              <button
                key={i}
                type="button"
                className={cls}
                disabled={review}
                role={q.type === "multi" ? undefined : "radio"}
                aria-checked={q.type === "multi" ? undefined : isPicked}
                aria-pressed={q.type === "multi" ? isPicked : undefined}
                onClick={() => (q.type === "choice" ? onAnswer(isPicked ? undefined : i) : toggle(i))}
              >
                <span className="key">{q.type === "multi" ? <span className={`box ${isPicked ? "on" : ""}`} /> : KEYS[i] ?? "•"}</span>
                <span>
                  <Rich text={c.text} />
                </span>
              </button>
            );
          })}
        </div>
      )}

      {q.type === "truefalse" && (
        <div className="tf" role="radiogroup">
          {[true, false].map((v) => {
            let cls = "choice";
            if (answer === v) cls += " picked";
            if (review && q.answer === v) cls += " right";
            if (review && answer === v && q.answer !== v) cls += " wrong";
            return (
              <button key={String(v)} type="button" role="radio" aria-checked={answer === v} className={cls} disabled={review} onClick={() => onAnswer(answer === v ? undefined : v)}>
                <span className="key">{v ? "T" : "F"}</span>
                <span>{v ? "True" : "False"}</span>
              </button>
            );
          })}
        </div>
      )}

      {(q.type === "number" || q.type === "text") && (
        <div className="typed">
          {item.scaffold && (
            <p className="scaffold" aria-label="Letters of the answer">
              {item.scaffold}
            </p>
          )}
          <div className="input-wrap">
            <input
              ref={inputRef}
              type="text"
              inputMode={q.type === "number" ? "decimal" : "text"}
              autoComplete="off"
              spellCheck={false}
              value={typed}
              disabled={review}
              placeholder={q.type === "number" ? "e.g. 42, 0.25 or 1/4" : "Your answer"}
              aria-label="Your answer"
              onChange={(e) => onAnswer(e.target.value ? e.target.value : undefined)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  onNext();
                }
              }}
            />
            <SmoothCaret target={inputRef} />
            {q.type === "number" && q.unit && <span className="unit">{q.unit}</span>}
          </div>
        </div>
      )}

      {review && (
        <div className={`fb ${result === "correct" ? "good" : "bad"}`}>
          <strong>
            {result === "correct" ? "Correct" : result === "blank" ? "Not answered" : "Incorrect"}
            {item.selfGrade && result !== "blank" && <span className="muted small"> (you marked this yourself)</span>}
          </strong>
          {result !== "correct" && (
            <span>
              Your answer: <b>{answerLabel(q, answer)}</b>
            </span>
          )}
          <span>
            Answer: <b>{answerText(q)}</b>
          </span>
          {q.explanation && (
            <span>
              <Rich text={q.explanation} />
            </span>
          )}
          {q.source && <span className="source">Source: {q.source}</span>}
        </div>
      )}

      <div className="actions">
        <button className="btn ghost" type="button" onClick={onPrev} disabled={position === 1}>
          ← Previous
        </button>
        <button className="btn" type="button" onClick={onNext}>
          {isLast ? (review ? "Back to results" : "Finish") : "Next →"}
        </button>
      </div>
    </article>
  );
}

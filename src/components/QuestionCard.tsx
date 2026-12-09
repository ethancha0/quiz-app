import { useEffect, useRef, useState, type FormEvent } from "react";
import { Rich } from "../lib/format";
import { answerText, questionScore } from "../lib/grading";
import { FlagButton } from "./Flag";
import { SmoothCaret } from "./SmoothCaret";
import type { Answer, Question, QuestionState } from "../lib/types";

type Props = {
  q: Question;
  state: QuestionState;
  sectionTitle: string;
  position: number;
  total: number;
  allDone: boolean;
  /** Replaces "Question X of Y" (Study mode, where questions repeat). */
  progressLabel?: string;
  /** Returns an error message for unusable input (e.g. "Enter a number"), otherwise null. */
  onSubmit: (a: Answer) => string | null;
  onHint: () => void;
  onReveal: () => void;
  onNext: () => void;
  /** Flagged as unsure (an educated guess). */
  flagged: boolean;
  onFlag: () => void;
  /** Extra line in the feedback when a flagged question is answered right (Study mode). */
  flagHint?: string;
  /** "I was right": undo the last miss (misclick or typo). Shown only when there is a miss to undo. */
  onOverride?: () => void;
};

const KEYS = "123456789";

export function QuestionCard({ q, state, sectionTitle, position, total, allDone, progressLabel, onSubmit, onHint, onReveal, onNext, flagged, onFlag, flagHint, onOverride }: Props) {
  const done = state.status !== "open";
  const canOverride = !!onOverride && state.misses > 0;
  const overrideBtn = canOverride && (
    <button className="btn ghost small fb-action" type="button" onClick={onOverride} title="Count it as right: misclick or typo (R)">
      I was right
    </button>
  );
  const hints = q.hints ?? [];
  const [picked, setPicked] = useState<number[]>(() => (q.type === "multi" && Array.isArray(state.final) ? state.final : []));
  const [typed, setTyped] = useState(() => (typeof state.final === "string" ? state.final : ""));
  const [inputError, setInputError] = useState<string | null>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const send = (a: Answer) => setInputError(onSubmit(a));

  useEffect(() => {
    if (done) nextRef.current?.focus();
    else if (q.type === "number" || q.type === "text") inputRef.current?.focus();
  }, [done, q.type]);

  // Keyboard: 1–9 picks a choice (toggles in "select all"), T/F for true/false, H for a hint, U to flag as unsure, Enter for next.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (typing) return;
      if (e.key.toLowerCase() === "u") {
        e.preventDefault();
        return onFlag();
      }
      if (e.key.toLowerCase() === "r" && canOverride) {
        e.preventDefault();
        return onOverride?.();
      }
      if (done) {
        if (e.key === "Enter" && document.activeElement !== nextRef.current) {
          e.preventDefault();
          onNext();
        }
        return;
      }
      const k = e.key.toLowerCase();
      if (k === "h") return onHint();
      const n = KEYS.indexOf(e.key);
      if ((q.type === "choice" || q.type === "multi") && n >= 0 && n < q.choices.length) {
        e.preventDefault();
        if (q.type === "choice") {
          if (!state.eliminated.includes(n)) send(n);
        } else setPicked((p) => (p.includes(n) ? p.filter((x) => x !== n) : [...p, n]));
      }
      if (q.type === "multi" && e.key === "Enter") {
        e.preventDefault();
        send(picked);
      }
      if (q.type === "truefalse" && (k === "t" || k === "f")) send(k === "t");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const submitTyped = (e: FormEvent) => {
    e.preventDefault();
    send(typed);
  };

  const score = questionScore(state);
  const typeLabel = q.type === "multi" ? "Select all that apply" : q.type === "number" ? "Enter a number" : q.type === "text" ? "Type your answer" : null;

  return (
    <article className="card" aria-live="polite">
      <div className="meta">
        <span className="tag">{sectionTitle}</span>
        <span className="meta-end">
          <span>{progressLabel ?? `Question ${position} of ${total}`}</span>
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
      {typeLabel && <p className="type-label">{typeLabel}</p>}

      {(q.type === "choice" || q.type === "multi") && (
        <div className="choices" role={q.type === "multi" ? "group" : undefined}>
          {q.choices.map((c, i) => {
            const isPicked = q.type === "multi" ? picked.includes(i) : false;
            let cls = "choice";
            if (q.type === "choice") {
              if (state.eliminated.includes(i)) cls += " wrong";
              if (done && c.correct) cls += " right";
            } else {
              if (isPicked) cls += " picked";
              if (done && c.correct) cls += " right";
              if (done && isPicked && !c.correct) cls += " wrong";
            }
            const disabled = done || (q.type === "choice" && state.eliminated.includes(i));
            return (
              <button
                key={i}
                id={`choice-${q.id}-${i}`}
                type="button"
                className={cls}
                disabled={disabled}
                aria-pressed={q.type === "multi" ? isPicked : undefined}
                onClick={() => (q.type === "choice" ? send(i) : setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i])))}
              >
                <span className="key">{q.type === "multi" ? <span className={`box ${isPicked ? "on" : ""}`} /> : KEYS[i] ?? "•"}</span>
                <span>
                  <Rich text={c.text} />
                </span>
              </button>
            );
          })}
          {q.type === "multi" && !done && (
            <div className="row-end">
              <button className="btn" type="button" disabled={picked.length === 0} onClick={() => send(picked)}>
                Check answer
              </button>
            </div>
          )}
        </div>
      )}

      {q.type === "truefalse" && (
        <div className="tf">
          {[true, false].map((v) => {
            let cls = "choice";
            if (done && q.answer === v) cls += " right";
            if (!done && state.final === v) cls += " wrong";
            return (
              <button key={String(v)} type="button" className={cls} disabled={done || state.final === v} onClick={() => send(v)}>
                <span className="key">{v ? "T" : "F"}</span>
                <span>{v ? "True" : "False"}</span>
              </button>
            );
          })}
        </div>
      )}

      {(q.type === "number" || q.type === "text") && (
        <form className="typed" onSubmit={submitTyped}>
          <div className="input-wrap">
            <input
              ref={inputRef}
              id={`answer-${q.id}`}
              type="text"
              inputMode={q.type === "number" ? "decimal" : "text"}
              autoComplete="off"
              spellCheck={false}
              value={typed}
              disabled={done}
              placeholder={q.type === "number" ? "e.g. 42, 0.25 or 1/4" : "Your answer"}
              aria-label="Your answer"
              onChange={(e) => {
                setTyped(e.target.value);
                setInputError(null);
              }}
            />
            <SmoothCaret target={inputRef} />
            {q.type === "number" && q.unit && <span className="unit">{q.unit}</span>}
          </div>
          {!done && (
            <button className="btn" type="submit" disabled={!typed.trim()}>
              Check answer
            </button>
          )}
        </form>
      )}

      {inputError && !done && <p className="input-error">{inputError}</p>}

      {!done && state.feedback && (
        <div className="fb bad">
          <strong>Not quite</strong>
          <span>
            <Rich text={state.feedback} />
          </span>
          {overrideBtn}
        </div>
      )}

      {state.hintsShown > 0 && (
        <ol className="hints">
          {hints.slice(0, state.hintsShown).map((h, i) => (
            <li key={i}>
              <span className="hint-label">Hint {i + 1}</span>
              <Rich text={h} />
            </li>
          ))}
        </ol>
      )}

      {done && (
        <div className={`fb ${state.status === "correct" ? "good" : "neutral"}`}>
          <strong>
            {state.status === "correct"
              ? score === 1
                ? "Correct, first try"
                : `Correct · ${Math.round((score ?? 0) * 100)}% credit`
              : "Answer revealed"}
          </strong>
          {(state.status === "revealed" || q.type === "number" || q.type === "text") && (
            <span>
              Answer: <b>{answerText(q)}</b>
            </span>
          )}
          {q.explanation && (
            <span>
              <Rich text={q.explanation} />
            </span>
          )}
          {q.source && <span className="source">Source: {q.source}</span>}
          {flagged && state.status === "correct" && flagHint && <span className="flag-note">{flagHint}</span>}
          {state.overridden ? <span className="muted small">Counted as correct by you.</span> : null}
          {overrideBtn}
        </div>
      )}

      <div className="actions">
        {!done && (
          <>
            <button className="btn ghost" type="button" onClick={onHint} disabled={state.hintsShown >= hints.length}>
              {hints.length === 0 ? "No hints" : state.hintsShown >= hints.length ? "No more hints" : `Hint (${hints.length - state.hintsShown} left)`}
            </button>
            {state.misses > 0 && (
              <button className="btn ghost" type="button" onClick={onReveal}>
                Show answer
              </button>
            )}
          </>
        )}
        {done && (
          <button ref={nextRef} className="btn" type="button" onClick={onNext}>
            {allDone ? "See results" : "Next question"}
          </button>
        )}
      </div>
    </article>
  );
}

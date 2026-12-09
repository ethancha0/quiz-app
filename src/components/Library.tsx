import { useRef, useState } from "react";
import { load } from "../lib/store";
import { runScore } from "../lib/grading";
import { loadMastery, sectionMastery } from "../lib/mastery";
import { loadFlags } from "../lib/flags";
import type { ExamRun } from "../lib/exam";
import type { Addition, BrokenFile, MergeResult } from "../lib/library";
import { AddQuestions } from "./AddQuestions";
import type { LibraryEntry, Run } from "../lib/types";

type Props = {
  entries: LibraryEntry[];
  broken: BrokenFile[];
  uploadErrors: BrokenFile[];
  missingRoute: boolean;
  onOpen: (key: string, mode?: "test" | "study" | "exam" | "cards") => void;
  onFiles: (files: File[]) => void;
  onRemove: (key: string) => void;
  onDismissErrors: () => void;
  onAddQuestions: (key: string, addition: Addition) => MergeResult | null;
};

export function Library({ entries, broken, uploadErrors, missingRoute, onOpen, onFiles, onRemove, onDismissErrors, onAddQuestions }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [added, setAdded] = useState<{ key: string; message: string } | null>(null);

  return (
    <div className="page library">
      <header className="lib-head">
        <p className="eyebrow">Problem Set</p>
        <h1>Practice sets</h1>
        <p className="lede">Answer, get a nudge when you miss, and see which topics need another look.</p>
      </header>

      {missingRoute && <div className="notice">That problem set isn't in this browser anymore. Pick one below or add the file again.</div>}

      <section className="dropzone">
        <div>
          <h2>Add a problem set</h2>
          <p>Drop a <code>.quiz.json</code> file anywhere on this page, or choose one. Ask Claude for a problem set on any topic to get a file.</p>
        </div>
        <button className="btn" type="button" onClick={() => input.current?.click()}>
          Choose file
        </button>
        <input
          ref={input}
          id="quiz-file"
          type="file"
          accept=".json,application/json"
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length) onFiles(files);
          }}
        />
      </section>

      {uploadErrors.length > 0 && (
        <section className="errors" role="alert">
          <div className="errors-head">
            <h2>Couldn't add {uploadErrors.length === 1 ? "this file" : "these files"}</h2>
            <button className="btn ghost small" type="button" onClick={onDismissErrors}>
              Dismiss
            </button>
          </div>
          {uploadErrors.map((b) => (
            <FileErrors key={b.fileName} file={b} />
          ))}
        </section>
      )}

      <section className="grid">
        {entries.length === 0 && <p className="empty">No problem sets yet. Add a .quiz.json file to start.</p>}
        {entries.map((e) => {
          const run = load<Run | null>("run:" + e.key, null);
          const best = load<number | null>("best:" + e.key, null);
          const s = run ? runScore(run) : null;
          const inProgress = s && s.answered > 0 && !run?.finished;
          const exam = load<ExamRun | null>("exam:" + e.key, null);
          const examInProgress = !!exam && !exam.submitted && Array.isArray(exam.items);
          const mastery = loadMastery(e.key);
          const inSet = new Set(e.quiz.questions.map((q) => q.id));
          const flaggedCount = loadFlags(e.key).filter((id) => inSet.has(id)).length;
          const mastered = mastery.studied ? sectionMastery(e.quiz, mastery).reduce((a, x) => a + x.mastered, 0) : null;
          return (
            <article key={e.key} className={`set-card${adding === e.key ? " adding" : ""}`}>
              <div className="set-meta">
                <span>
                  {e.quiz.questions.length} questions · {e.quiz.sections.length} sections
                </span>
                {e.origin === "uploaded" && <span className="badge">Added by you</span>}
              </div>
              <h3>{e.quiz.title}</h3>
              {e.quiz.description && <p className="desc">{e.quiz.description}</p>}
              <div className="set-stats">
                {inProgress && (
                  <span>
                    Test in progress: {s!.answered}/{s!.total}
                  </span>
                )}
                {examInProgress && (
                  <span>
                    Exam in progress: {Object.keys(exam!.answers ?? {}).length}/{exam!.items.length}
                  </span>
                )}
                {flaggedCount > 0 && <span>Flagged: {flaggedCount}</span>}
                {mastered !== null && (
                  <span>
                    Mastered: {mastered}/{e.quiz.questions.length}
                  </span>
                )}
                {best !== null && <span>Best test: {Math.round(best * 100)}%</span>}
              </div>
              {e.warnings.length > 0 && (
                <details className="warn">
                  <summary>
                    {e.warnings.length} format note{e.warnings.length === 1 ? "" : "s"}
                  </summary>
                  <ul>
                    {e.warnings.slice(0, 12).map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                    {e.warnings.length > 12 && <li>…and {e.warnings.length - 12} more</li>}
                  </ul>
                </details>
              )}
              <div className="set-actions">
                <button className="btn" type="button" onClick={() => onOpen(e.key, "study")} title="Section by section; missed questions come back until you get them right 3 times in a row">
                  {mastery.studied ? "Keep studying" : "Study"}
                </button>
                <button className="btn ghost" type="button" onClick={() => onOpen(e.key, "test")} title="Every question once, like an exam">
                  {inProgress ? "Continue test" : "Test me"}
                </button>
                <button className="btn ghost" type="button" onClick={() => onOpen(e.key, "exam")} title="Pick sections and question formats; no feedback until you submit">
                  {examInProgress ? "Continue exam" : "Exam"}
                </button>
                <button className="btn ghost" type="button" onClick={() => onOpen(e.key, "cards")} title="Every question with its answer; flag the ones to focus on">
                  View all
                </button>
                <button
                  className="btn ghost"
                  type="button"
                  aria-expanded={adding === e.key}
                  title="Paste or choose JSON with new or changed questions; your progress is kept"
                  onClick={() => {
                    setAdding(adding === e.key ? null : e.key);
                    setAdded(null);
                  }}
                >
                  Add questions
                </button>
                {e.origin === "uploaded" &&
                  (confirming === e.key ? (
                    <>
                      <button className="btn danger" type="button" onClick={() => onRemove(e.key)}>
                        Remove set
                      </button>
                      <button className="btn ghost" type="button" onClick={() => setConfirming(null)}>
                        Keep
                      </button>
                    </>
                  ) : (
                    <button className="btn ghost" type="button" onClick={() => setConfirming(e.key)}>
                      Remove
                    </button>
                  ))}
              </div>
              {added?.key === e.key && (
                <p className="add-q-done" role="status">
                  {added.message}
                </p>
              )}
              {adding === e.key && (
                <AddQuestions
                  entry={e}
                  onAdd={(addition) => onAddQuestions(e.key, addition)}
                  onDone={(message) => {
                    setAdding(null);
                    setAdded({ key: e.key, message });
                  }}
                  onCancel={() => setAdding(null)}
                />
              )}
            </article>
          );
        })}
      </section>

      {broken.length > 0 && (
        <section className="errors">
          <h2>Files in /quizzes with errors</h2>
          <p className="muted">These are skipped until they're fixed. Run <code>npm run check</code> for the same report.</p>
          {broken.map((b) => (
            <FileErrors key={b.fileName} file={b} />
          ))}
        </section>
      )}
    </div>
  );
}

function FileErrors({ file }: { file: BrokenFile }) {
  return (
    <div className="file-errors">
      <strong>{file.fileName}</strong>
      <ul>
        {file.errors.slice(0, 10).map((err, i) => (
          <li key={i}>{err}</li>
        ))}
        {file.errors.length > 10 && <li>…and {file.errors.length - 10} more</li>}
      </ul>
    </div>
  );
}

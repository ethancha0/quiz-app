// "Add questions" panel on a library card: paste JSON or pick/drop a file with new or changed
// questions for this set. Shows what would change before anything is saved; progress is kept.

import { useMemo, useRef, useState, type DragEvent } from "react";
import { SmoothCaret } from "./SmoothCaret";
import { mergeAddition, parseAddition, type Addition, type MergeResult } from "../lib/library";
import type { LibraryEntry } from "../lib/types";

const EXAMPLE = `{
  "sections": [ { "id": "new-topic", "title": "New topic", "review": "..." } ],
  "questions": [ { "id": "q-new-1", "section": "new-topic", "type": "choice", "prompt": "...", "choices": [ ... ] } ]
}`;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "Adds 2 new questions · updates 1 question · new section "Recursion"" (or "Added … updated" once done). */
export function describeChange(r: Pick<MergeResult, "added" | "updated" | "newSections">, quizSections: { id: string; title: string }[], done = false): string {
  const parts: string[] = [];
  if (r.added.length) parts.push(`${done ? "added" : "adds"} ${plural(r.added.length, "new question")}`);
  if (r.updated.length) parts.push(`${done ? "updated" : "updates"} ${plural(r.updated.length, "question")}`);
  for (const id of r.newSections) parts.push(`new section "${quizSections.find((s) => s.id === id)?.title ?? id}"`);
  const text = parts.join(" · ");
  return text ? text[0].toUpperCase() + text.slice(1) : "";
}

type Props = {
  entry: LibraryEntry;
  onAdd: (addition: Addition) => MergeResult | null;
  onDone: (message: string) => void;
  onCancel: () => void;
};

export function AddQuestions({ entry, onAdd, onDone, onCancel }: Props) {
  const [text, setText] = useState("");
  const [readError, setReadError] = useState<string | null>(null);
  const [saveErrors, setSaveErrors] = useState<string[]>([]);
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const preview = useMemo(() => {
    if (!text.trim()) return null;
    const parsed = parseAddition(text);
    if (!parsed.addition) return { errors: parsed.errors };
    return { addition: parsed.addition, ...mergeAddition(entry.quiz, parsed.addition) };
  }, [text, entry.quiz]);

  const errors = readError ? [readError] : saveErrors.length ? saveErrors : preview?.errors ?? [];
  const merged = preview && "quiz" in preview && !preview.errors.length ? preview : null;
  const summary = merged ? describeChange(merged, merged.quiz.sections) : "";
  const nothingNew = merged !== null && !summary;

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    setSaveErrors([]);
    try {
      setText(await file.text());
      setReadError(null);
    } catch {
      setReadError(`Couldn't read ${file.name}.`);
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    void readFile(e.dataTransfer.files[0]);
  };

  const add = () => {
    if (!merged || nothingNew) return;
    const result = onAdd(merged.addition);
    if (!result) return setSaveErrors(["This set isn't available anymore."]);
    if (result.errors.length) return setSaveErrors(result.errors);
    onDone(describeChange(result, result.quiz.sections, true));
  };

  return (
    <div className="add-q" data-add-questions onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <div className="add-q-head">
        <strong>Add or update questions</strong>
        <span className="muted small">Your progress is kept</span>
      </div>
      <div className="add-q-box">
        <textarea
          ref={box}
          value={text}
          autoFocus
          spellCheck={false}
          aria-label={`New questions for ${entry.quiz.title} (JSON)`}
          placeholder={'Paste JSON here, choose a file, or drop one on this box.\n\n{"questions": [ ... ]}'}
          onChange={(e) => {
            setText(e.target.value);
            setReadError(null);
            setSaveErrors([]);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") onCancel();
          }}
        />
        <SmoothCaret target={box} />
      </div>
      <details className="add-q-help">
        <summary>What to paste</summary>
        <p>
          Same format as a <code>.quiz.json</code>: a <code>"questions"</code> array, plus <code>"sections"</code> if a question needs a new one. A whole
          file or a bare array of questions works too. A question with an id that's already in the set replaces it and keeps its progress.
        </p>
        <pre>{EXAMPLE}</pre>
      </details>

      {errors.length > 0 && (
        <div className="file-errors" role="alert">
          <ul>
            {errors.slice(0, 8).map((err, i) => (
              <li key={i}>{err}</li>
            ))}
            {errors.length > 8 && <li>…and {errors.length - 8} more</li>}
          </ul>
        </div>
      )}
      {merged && (summary || nothingNew) && <p className="add-q-summary">{nothingNew ? "Nothing new: these questions are already in the set." : summary}</p>}
      {merged && merged.warnings.length > 0 && (
        <details className="warn">
          <summary>{plural(merged.warnings.length, "format note")}</summary>
          <ul>
            {merged.warnings.slice(0, 12).map((w, i) => (
              <li key={i}>{w}</li>
            ))}
            {merged.warnings.length > 12 && <li>…and {merged.warnings.length - 12} more</li>}
          </ul>
        </details>
      )}

      <div className="set-actions">
        <button className="btn" type="button" disabled={!merged || nothingNew || errors.length > 0} onClick={add}>
          Add to set
        </button>
        <button className="btn ghost" type="button" onClick={() => picker.current?.click()}>
          Choose file
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          Cancel
        </button>
        <input
          ref={picker}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            void readFile(f);
          }}
        />
      </div>
    </div>
  );
}

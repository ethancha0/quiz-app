import { useCallback, useEffect, useMemo, useState } from "react";
import { Library } from "./components/Library";
import { Player } from "./components/Player";
import { StudyPlayer } from "./components/StudyPlayer";
import { ExamPlayer } from "./components/ExamPlayer";
import { applyAddition, loadBundled, loadUploaded, readQuizFile, saveUploaded, forgetProgress, type Addition, type BrokenFile, type MergeResult } from "./lib/library";
import type { LibraryEntry } from "./lib/types";

type Mode = "test" | "study" | "exam";
type Route = { key: string; mode: Mode } | null;

function currentRoute(): Route {
  const m = window.location.hash.match(/^#\/q\/([\w-]+)(?:\/(study|exam))?/);
  return m ? { key: m[1], mode: (m[2] as Mode | undefined) ?? "test" } : null;
}

export default function App() {
  const [bundled, setBundled] = useState(loadBundled);
  const [uploaded, setUploaded] = useState<LibraryEntry[]>(loadUploaded);
  const [route, setRoute] = useState<Route>(currentRoute);
  const [uploadErrors, setUploadErrors] = useState<BrokenFile[]>([]);
  const [dragging, setDragging] = useState(false);

  const entries = useMemo(() => [...uploaded, ...bundled.entries], [uploaded, bundled]);

  useEffect(() => {
    const onHash = () => setRoute(currentRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const open = (key: string | null, mode: Mode = "test") => {
    window.location.hash = key ? `#/q/${key}${mode === "test" ? "" : `/${mode}`}` : "#/";
    window.scrollTo(0, 0);
  };

  const addFiles = useCallback(async (files: File[]) => {
    const errors: BrokenFile[] = [];
    const added: LibraryEntry[] = [];
    for (const f of files) {
      const res = await readQuizFile(f);
      if (res.entry) added.push(res.entry);
      else errors.push({ fileName: f.name, errors: res.errors });
    }
    setUploadErrors(errors);
    if (added.length) {
      setUploaded((prev) => {
        const keys = new Set(added.map((a) => a.key));
        const next = [...added, ...prev.filter((p) => !keys.has(p.key))];
        saveUploaded(next);
        return next;
      });
      added.forEach((a) => forgetProgress(a.key));
      if (added.length === 1 && errors.length === 0) open(added[0].key);
    }
  }, []);

  /** Adds or updates questions in a set, keeping progress. Returns what changed (or why it couldn't). */
  const addQuestions = (key: string, addition: Addition): MergeResult | null => {
    const entry = entries.find((e) => e.key === key);
    if (!entry) return null;
    const { entry: next, result } = applyAddition(entry, addition);
    if (!next) return result;
    if (next.origin === "uploaded") {
      setUploaded((prev) => {
        const list = prev.map((p) => (p.key === key ? next : p));
        saveUploaded(list);
        return list;
      });
    } else {
      setBundled((prev) => ({ ...prev, entries: prev.entries.map((p) => (p.key === key ? next : p)) }));
    }
    return result;
  };

  const removeUpload = (key: string) => {
    setUploaded((prev) => {
      const next = prev.filter((p) => p.key !== key);
      saveUploaded(next);
      return next;
    });
    forgetProgress(key);
  };

  // Drop a .quiz.json anywhere on the page.
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      // Dropped on a set's "Add questions" panel: that panel reads the file itself.
      if (e.target instanceof Element && e.target.closest("[data-add-questions]")) return;
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length) void addFiles(files);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [addFiles]);

  const active = route ? entries.find((e) => e.key === route.key) : undefined;

  return (
    <>
      {active && route?.mode === "study" ? (
        <StudyPlayer key={active.key} entry={active} onExit={() => open(null)} />
      ) : active && route?.mode === "exam" ? (
        <ExamPlayer key={active.key} entry={active} onExit={() => open(null)} />
      ) : active ? (
        <Player key={active.key} entry={active} onExit={() => open(null)} />
      ) : (
        <Library
          entries={entries}
          broken={bundled.broken}
          uploadErrors={uploadErrors}
          missingRoute={route !== null && !active}
          onOpen={open}
          onFiles={addFiles}
          onRemove={removeUpload}
          onAddQuestions={addQuestions}
          onDismissErrors={() => setUploadErrors([])}
        />
      )}
      {dragging && (
        <div className="drop-overlay" aria-hidden="true">
          <div>Drop your .quiz.json to add it</div>
        </div>
      )}
    </>
  );
}

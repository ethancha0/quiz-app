import { useCallback, useEffect, useMemo, useState } from "react";
import { Library } from "./components/Library";
import { Player } from "./components/Player";
import { StudyPlayer } from "./components/StudyPlayer";
import { loadBundled, loadUploaded, readQuizFile, saveUploaded, forgetProgress, type BrokenFile } from "./lib/library";
import type { LibraryEntry } from "./lib/types";

type Mode = "test" | "study";
type Route = { key: string; mode: Mode } | null;

function currentRoute(): Route {
  const m = window.location.hash.match(/^#\/q\/([\w-]+)(\/study)?/);
  return m ? { key: m[1], mode: m[2] ? "study" : "test" } : null;
}

export default function App() {
  const bundled = useMemo(loadBundled, []);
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
    window.location.hash = key ? `#/q/${key}${mode === "study" ? "/study" : ""}` : "#/";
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

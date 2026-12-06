// Notes pad shown as a left column in both players. One pad per problem set, saved in
// localStorage; whether the pad is open is remembered across sets. `N` toggles it.

import { useEffect, useRef, useState } from "react";
import { load, save } from "../lib/store";
import { SmoothCaret } from "./SmoothCaret";

const OPEN_KEY = "notes-open";

/** Returns [open, toggle, focusPad]; focusPad is true only when the user just opened the pad. */
export function useNotesOpen(): [boolean, () => void, boolean] {
  const [open, setOpen] = useState(() => load<boolean>(OPEN_KEY, false));
  const [focusPad, setFocusPad] = useState(false);
  useEffect(() => save(OPEN_KEY, open), [open]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable);
      if (typing || e.key.toLowerCase() !== "n") return;
      e.preventDefault();
      setFocusPad(true);
      setOpen((o) => !o);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const toggle = () => {
    setFocusPad(true);
    setOpen((o) => !o);
  };
  return [open, toggle, focusPad];
}

export function NotesToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button className={`btn small ${open ? "" : "ghost"}`} type="button" aria-pressed={open} aria-controls="notes-pad" title="Toggle notes (N)" onClick={onToggle}>
      Notes
    </button>
  );
}

export function NotesPanel({ quizKey, autoFocus = false }: { quizKey: string; autoFocus?: boolean }) {
  const storageKey = "notes:" + quizKey;
  const [text, setText] = useState(() => load<string>(storageKey, ""));
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => save(storageKey, text), [storageKey, text]);
  // Opening the pad (not just landing on a page where it's open) puts the cursor at the end, ready to type.
  useEffect(() => {
    const el = ref.current;
    if (!el || !autoFocus) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  return (
    <aside className="notes panel" id="notes-pad" aria-label="Notes">
      <div className="notes-head">
        <h2>Notes</h2>
        <span className="muted small">Saved in this browser</span>
      </div>
      <textarea
        ref={ref}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") e.currentTarget.blur();
        }}
        placeholder="Jot down anything worth remembering for this set. Esc leaves the pad so keyboard shortcuts work again."
        spellCheck
      />
      <SmoothCaret target={ref} />
    </aside>
  );
}

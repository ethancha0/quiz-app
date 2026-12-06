// "Unsure" flag: mark a question you answered with an educated guess so you can come back to it.

import { useEffect, useMemo, useState } from "react";
import { loadFlags, saveFlags } from "../lib/flags";

export function useFlags(quizKey: string) {
  const [ids, setIds] = useState<string[]>(() => loadFlags(quizKey));
  useEffect(() => saveFlags(quizKey, ids), [quizKey, ids]);
  const flagged = useMemo(() => new Set(ids), [ids]);
  const toggle = (qid: string) => setIds((prev) => (prev.includes(qid) ? prev.filter((x) => x !== qid) : [...prev, qid]));
  return { flagged, toggle };
}

export function FlagIcon() {
  return (
    <svg className="flag-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M3.5 1.5v13" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" />
      <path d="M4 2.5h8.2l-2 3.2 2 3.3H4z" fill="currentColor" />
    </svg>
  );
}

export function FlagButton({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      className="flag-btn"
      type="button"
      aria-pressed={on}
      title={on ? "Unflag: I'm sure now (U)" : "Flag as unsure: I'm guessing (U)"}
      onClick={onToggle}
    >
      <FlagIcon />
      {on ? "Unsure" : "Flag unsure"}
    </button>
  );
}

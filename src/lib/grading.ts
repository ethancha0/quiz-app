import type { Answer, Mistake, Question, QuestionState, Quiz, Run } from "./types";

/** Lowercase, strip accents and punctuation, collapse spaces, drop a leading article. */
export function normalizeText(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(a|an|the) /, "");
}

/** Parses "42", "-3.5", "1,200", "1/3", "2 1/2" and "50%" (with an optional trailing unit). Returns null if it can't. */
export function parseNumber(raw: string, unit?: string): number | null {
  let s = raw.trim();
  if (unit) {
    const u = unit.trim().toLowerCase();
    if (u && s.toLowerCase().endsWith(u)) s = s.slice(0, s.length - u.length).trim();
  }
  s = s.replace(/,/g, "").replace(/\s+/g, " ");
  const mixed = s.match(/^(-?\d+) (\d+)\/(\d+)$/);
  if (mixed) {
    const whole = Number(mixed[1]);
    const frac = Number(mixed[2]) / Number(mixed[3]);
    return whole < 0 ? whole - frac : whole + frac;
  }
  const frac = s.match(/^(-?\d*\.?\d+)\s*\/\s*(-?\d*\.?\d+)$/);
  if (frac) {
    const d = Number(frac[2]);
    return d === 0 ? null : Number(frac[1]) / d;
  }
  if (s.endsWith("%") && unit !== "%") s = s.slice(0, -1);
  if (!/^-?(\d+\.?\d*|\.\d+)(e-?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function matchMistake(q: Question, raw: string, mistakes?: Mistake[]): string | undefined {
  if (!mistakes) return undefined;
  const num = q.type === "number" ? parseNumber(raw, q.unit) : null;
  const norm = normalizeText(raw);
  for (const m of mistakes) {
    for (const x of m.match) {
      if (num !== null) {
        const target = typeof x === "number" ? x : parseNumber(String(x));
        if (target !== null && Math.abs(target - num) <= Math.max(q.type === "number" ? q.tolerance ?? 0 : 0, 1e-9)) return m.feedback;
      }
      if (normalizeText(String(x)) === norm) return m.feedback;
    }
  }
  return undefined;
}

export type Grade = { correct: boolean; feedback?: string; invalid?: string };

export function grade(q: Question, answer: Answer): Grade {
  switch (q.type) {
    case "choice": {
      const c = q.choices[answer as number];
      return c?.correct ? { correct: true } : { correct: false, feedback: c?.feedback };
    }
    case "multi": {
      const picked = new Set(answer as number[]);
      if (picked.size === 0) return { correct: false, invalid: "Select at least one option." };
      const ok = q.choices.every((c, i) => !!c.correct === picked.has(i));
      if (ok) return { correct: true };
      const wrongPick = q.choices.findIndex((c, i) => picked.has(i) && !c.correct);
      if (wrongPick >= 0) return { correct: false, feedback: q.choices[wrongPick].feedback ?? "At least one of your picks doesn't belong." };
      return { correct: false, feedback: "Everything you picked is right, but you're missing at least one." };
    }
    case "truefalse": {
      const v = answer as boolean;
      if (v === q.answer) return { correct: true };
      return { correct: false, feedback: q.feedback?.[v ? "true" : "false"] };
    }
    case "number": {
      const raw = String(answer);
      const n = parseNumber(raw, q.unit);
      if (n === null) return { correct: false, invalid: "Enter a number, like 42, 0.5 or 1/3." };
      const tol = q.tolerance ?? 1e-9;
      if (Math.abs(n - q.answer) <= tol) return { correct: true };
      return { correct: false, feedback: matchMistake(q, raw, q.mistakes) };
    }
    case "text": {
      const raw = String(answer);
      const norm = normalizeText(raw);
      if (!norm) return { correct: false, invalid: "Type an answer first." };
      const accepted = [q.answer, ...(q.accept ?? [])].map(normalizeText);
      if (accepted.includes(norm)) return { correct: true };
      return { correct: false, feedback: matchMistake(q, raw, q.mistakes) };
    }
  }
}

/** Human-readable correct answer, used after "Show answer" and on review. */
export function answerText(q: Question): string {
  switch (q.type) {
    case "choice":
    case "multi":
      return q.choices.filter((c) => c.correct).map((c) => c.text).join(" · ");
    case "truefalse":
      return q.answer ? "True" : "False";
    case "number":
      return `${q.answer}${q.unit ? ` ${q.unit}` : ""}`;
    case "text":
      return q.answer;
  }
}

export const freshState = (): QuestionState => ({ misses: 0, hintsShown: 0, hintsAsked: 0, status: "open", eliminated: [] });

/**
 * "I was right" (a misclick or typo): undo the most recent miss and mark the question correct.
 * Other misses still count. Crossed-out choices and the typed answer are kept. No-op without a miss.
 */
export function overrideMiss(s: QuestionState): QuestionState {
  if (s.misses === 0) return s;
  return { ...s, status: "correct", misses: s.misses - 1, feedback: undefined, overridden: (s.overridden ?? 0) + 1 };
}

/**
 * Points for one question, 0–1. First try with no hints = 1.
 * Each miss costs 0.3, each hint you ask for costs 0.15, floor 0.2 once you get it right.
 * Revealing the answer scores 0. Unanswered questions return null.
 */
export function questionScore(s: QuestionState | undefined): number | null {
  if (!s || s.status === "open") return null;
  if (s.status === "revealed") return 0;
  return Math.max(0.2, 1 - 0.3 * s.misses - 0.15 * s.hintsAsked);
}

export type SectionStat = { id: string; title: string; review?: string; answered: number; total: number; score: number | null; missed: string[] };

/** Per-section stats for a run, weakest first; sections with nothing answered go last. */
export function sectionStats(quiz: Quiz, run: Run): SectionStat[] {
  const byId = new Map(quiz.questions.map((q) => [q.id, q]));
  const stats = quiz.sections
    .map((sec) => {
      const ids = run.questionIds.filter((id) => byId.get(id)?.section === sec.id);
      const scores = ids.map((id) => questionScore(run.states[id])).filter((x): x is number => x !== null);
      const missed = ids.filter((id) => {
        const sc = questionScore(run.states[id]);
        return sc !== null && sc < 1;
      });
      return {
        id: sec.id,
        title: sec.title,
        review: sec.review,
        answered: scores.length,
        total: ids.length,
        score: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null,
        missed,
      };
    })
    .filter((s) => s.total > 0);
  return stats.sort((a, b) => {
    if (a.score === null && b.score === null) return 0;
    if (a.score === null) return 1;
    if (b.score === null) return -1;
    return a.score - b.score;
  });
}

export function runScore(run: Run): { points: number; answered: number; total: number } {
  let points = 0;
  let answered = 0;
  for (const id of run.questionIds) {
    const sc = questionScore(run.states[id]);
    if (sc !== null) {
      points += sc;
      answered++;
    }
  }
  return { points, answered, total: run.questionIds.length };
}

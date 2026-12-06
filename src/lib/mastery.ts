// Per-question mastery, kept across study sessions (localStorage "mastery:<quizKey>").

import { load, save } from "./store";
import type { Quiz } from "./types";

/** Clean answers in a row needed to master a question you've missed. */
export const STREAK_TO_MASTER = 3;
/**
 * If true, a question that has never been missed is mastered by its first clean answer: on the very
 * first attempt, or after earlier attempts that were only right-but-unsure guesses.
 */
export const FIRST_TRY_COUNTS = true;

export type QuestionMastery = {
  /** Clean answers in a row (correct, no wrong tries, no hints asked). */
  streak: number;
  attempts: number;
  everMissed: boolean;
  mastered: boolean;
  /** Timestamp of the last attempt. */
  lastSeen: number;
};

export type MasteryStore = {
  version: 1;
  /** True once any study attempt has been recorded: later sessions go weakest section first. */
  studied: boolean;
  questions: Record<string, QuestionMastery>;
};

export const emptyMastery = (): MasteryStore => ({ version: 1, studied: false, questions: {} });

const blank = (): QuestionMastery => ({ streak: 0, attempts: 0, everMissed: false, mastered: false, lastSeen: 0 });

export function getMastery(store: MasteryStore, qid: string): QuestionMastery {
  return store.questions[qid] ?? blank();
}

export function loadMastery(quizKey: string): MasteryStore {
  const m = load<MasteryStore | null>("mastery:" + quizKey, null);
  return m && m.version === 1 && m.questions ? m : emptyMastery();
}

export function saveMastery(quizKey: string, store: MasteryStore): void {
  save("mastery:" + quizKey, store);
}

/**
 * How a finished attempt went: clean (right, no wrong tries or hints), miss, or unsure
 * (right, but flagged as an educated guess, so it neither builds nor breaks the streak).
 */
export type Outcome = "clean" | "miss" | "unsure";

/** Records one finished attempt and returns a new store. */
export function recordAttempt(store: MasteryStore, qid: string, outcome: Outcome, now = Date.now()): MasteryStore {
  return setMastery(store, qid, nextMastery(getMastery(store, qid), outcome, now));
}

/** Replaces one question's record (used to re-score an attempt when its flag changes). */
export function setMastery(store: MasteryStore, qid: string, m: QuestionMastery): MasteryStore {
  return { ...store, studied: true, questions: { ...store.questions, [qid]: m } };
}

/** The record after one more attempt with the given outcome. */
export function nextMastery(prev: QuestionMastery, outcome: Outcome, now = Date.now()): QuestionMastery {
  if (outcome === "unsure") return { ...prev, attempts: prev.attempts + 1, mastered: false, lastSeen: now };
  let next: QuestionMastery;
  if (outcome === "clean") {
    const streak = prev.streak + 1;
    const firstTry = FIRST_TRY_COUNTS && !prev.everMissed;
    next = { ...prev, streak, attempts: prev.attempts + 1, mastered: prev.mastered || firstTry || streak >= STREAK_TO_MASTER, lastSeen: now };
  } else {
    next = { ...prev, streak: 0, attempts: prev.attempts + 1, everMissed: true, mastered: false, lastSeen: now };
  }
  return next;
}

export type SectionMastery = { id: string; title: string; review?: string; mastered: number; seen: number; total: number };

/** Mastery counts per section, in file order. */
export function sectionMastery(quiz: Quiz, store: MasteryStore): SectionMastery[] {
  return quiz.sections
    .map((s) => {
      const qs = quiz.questions.filter((q) => q.section === s.id);
      const recs = qs.map((q) => store.questions[q.id]);
      return {
        id: s.id,
        title: s.title,
        review: s.review,
        mastered: recs.filter((r) => r?.mastered).length,
        seen: recs.filter((r) => r && r.attempts > 0).length,
        total: qs.length,
      };
    })
    .filter((s) => s.total > 0);
}

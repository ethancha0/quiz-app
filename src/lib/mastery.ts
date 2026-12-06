// Per-question mastery, kept across study sessions and Test mode (localStorage "mastery:<quizKey>").
// Mastery fades: a mastered question comes due for review after a gap that grows with each clean
// review (REVIEW_GAPS_DAYS). With an exam date set, no review lands after the day before the exam,
// and on that day every mastered question comes due once more.

import { load, save } from "./store";
import type { Question, Quiz } from "./types";

/** Clean answers in a row needed to master a question you've missed. */
export const STREAK_TO_MASTER = 3;
/** Clean answers needed for a never-missed question you could have guessed (multiple choice, true/false). */
export const GUESSABLE_STREAK = 2;
/** Days until a mastered question is due again; each clean review moves one step along, stopping at the last. */
export const REVIEW_GAPS_DAYS = [1, 3, 7, 14];

export const DAY = 24 * 60 * 60 * 1000;

export type QuestionMastery = {
  /** Clean answers in a row (correct, no wrong tries, no hints asked). */
  streak: number;
  attempts: number;
  everMissed: boolean;
  /** Learned. Whether it still counts as mastered right now depends on `dueAt` (see isMastered). */
  mastered: boolean;
  /** Timestamp of the last attempt. */
  lastSeen: number;
  /** Index into REVIEW_GAPS_DAYS of the current gap. Missing on records saved before reviews existed. */
  level?: number;
  /** When a mastered question is due for review. Missing on old records: lastSeen + the first gap. */
  dueAt?: number;
};

export type MasteryStore = {
  version: 1;
  /** True once any attempt has been recorded: later study sessions go weakest section first. */
  studied: boolean;
  /** Exam date as YYYY-MM-DD (local), if set. */
  examDate?: string;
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

// ---------- exam date ----------

/** Local midnight at the start of the exam day, or null if no (valid) exam date is set. */
export function examStart(store: MasteryStore): number | null {
  const m = store.examDate?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const t = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  return Number.isNaN(t) ? null : t;
}

export const setExamDate = (store: MasteryStore, date: string | null): MasteryStore => {
  const { examDate: _, ...rest } = store;
  return date ? { ...rest, examDate: date } : rest;
};

/** Whole days from today until the exam (0 = today, negative = past), or null if none is set. */
export function daysUntilExam(store: MasteryStore, now = Date.now()): number | null {
  const start = examStart(store);
  if (start === null) return null;
  const d = new Date(now);
  const today = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((start - today) / DAY);
}

// ---------- due dates ----------

const gapMs = (level: number) => REVIEW_GAPS_DAYS[Math.min(level, REVIEW_GAPS_DAYS.length - 1)] * DAY;

/**
 * When a mastered question is due. With an exam coming up (until the exam day is over), a question
 * last seen before the day before the exam is due on that day at the latest: no review lands after
 * the exam, and the day before is a final pass over everything.
 */
export function dueTime(m: QuestionMastery, examAt: number | null, now: number): number {
  const due = m.dueAt ?? m.lastSeen + gapMs(0);
  if (examAt === null || now >= examAt + DAY) return due;
  const eve = examAt - DAY;
  return m.lastSeen < eve ? Math.min(due, eve) : due;
}

/** Mastered and not yet due for review. */
export function isMastered(m: QuestionMastery, examAt: number | null, now: number): boolean {
  return m.mastered && now < dueTime(m, examAt, now);
}

/** Mastered once, but due for review now. */
export function isDue(m: QuestionMastery, examAt: number | null, now: number): boolean {
  return m.mastered && now >= dueTime(m, examAt, now);
}

/** Multiple choice and true/false can be answered right by luck. */
export const isGuessable = (q: Pick<Question, "type"> | undefined) => q?.type === "choice" || q?.type === "truefalse";

/** Clean answers in a row this question needs before it's mastered. */
export const masteryTarget = (m: QuestionMastery, guessable: boolean) => (m.everMissed ? STREAK_TO_MASTER : guessable ? GUESSABLE_STREAK : 1);

// ---------- recording attempts ----------

/**
 * How a finished attempt went: clean (right, no wrong tries or hints), miss, or unsure
 * (right, but flagged as an educated guess, so it neither builds nor breaks the streak).
 */
export type Outcome = "clean" | "miss" | "unsure";

export type AttemptOptions = { now?: number; guessable?: boolean; examAt?: number | null };

/** Records one finished attempt and returns a new store. */
export function recordAttempt(store: MasteryStore, qid: string, outcome: Outcome, opts: AttemptOptions = {}): MasteryStore {
  return setMastery(store, qid, nextMastery(getMastery(store, qid), outcome, { examAt: examStart(store), ...opts }));
}

/** Replaces one question's record (used to re-score an attempt when its flag changes). */
export function setMastery(store: MasteryStore, qid: string, m: QuestionMastery): MasteryStore {
  return { ...store, studied: true, questions: { ...store.questions, [qid]: m } };
}

/**
 * The record after one more attempt with the given outcome.
 * - A miss or an unsure answer un-masters the question and resets its review gap.
 * - A clean answer on a question that isn't mastered builds the streak; at the target it's mastered, due in a day.
 * - A clean review once it's due moves it to the next gap. A clean answer before then changes no dates.
 */
export function nextMastery(prev: QuestionMastery, outcome: Outcome, opts: AttemptOptions = {}): QuestionMastery {
  const { now = Date.now(), guessable = false, examAt = null } = opts;
  const base = { ...prev, attempts: prev.attempts + 1, lastSeen: now };
  if (outcome === "unsure") return { ...base, mastered: false, level: 0, dueAt: undefined };
  if (outcome === "miss") return { ...base, streak: 0, everMissed: true, mastered: false, level: 0, dueAt: undefined };

  const streak = prev.streak + 1;
  if (prev.mastered) {
    // Keep the stored due date (old records derive it from lastSeen, which is about to change).
    if (now < dueTime(prev, examAt, now)) return { ...base, streak, dueAt: prev.dueAt ?? prev.lastSeen + gapMs(0) };
    const level = Math.min((prev.level ?? 0) + 1, REVIEW_GAPS_DAYS.length - 1);
    return { ...base, streak, level, dueAt: now + gapMs(level) };
  }
  if (streak >= masteryTarget(prev, guessable)) return { ...base, streak, mastered: true, level: 0, dueAt: now + gapMs(0) };
  return { ...base, streak };
}

// ---------- summaries ----------

export type SectionMastery = { id: string; title: string; review?: string; mastered: number; due: number; seen: number; total: number };

/** Mastery counts per section, in file order. `mastered` leaves out questions due for review. */
export function sectionMastery(quiz: Quiz, store: MasteryStore, now = Date.now()): SectionMastery[] {
  const examAt = examStart(store);
  return quiz.sections
    .map((s) => {
      const recs = quiz.questions.filter((q) => q.section === s.id).map((q) => getMastery(store, q.id));
      return {
        id: s.id,
        title: s.title,
        review: s.review,
        mastered: recs.filter((r) => isMastered(r, examAt, now)).length,
        due: recs.filter((r) => isDue(r, examAt, now)).length,
        seen: recs.filter((r) => r.attempts > 0).length,
        total: recs.length,
      };
    })
    .filter((s) => s.total > 0);
}

/** The soonest time any mastered question comes due, or null if none is mastered. */
export function nextReviewAt(quiz: Quiz, store: MasteryStore, now = Date.now()): number | null {
  const examAt = examStart(store);
  const times = quiz.questions.map((q) => getMastery(store, q.id)).filter((m) => m.mastered).map((m) => dueTime(m, examAt, now));
  return times.length ? Math.min(...times) : null;
}

// Study mode scheduler: one section at a time, misses re-asked with spacing until mastered,
// a couple of earlier questions mixed into each section, then a final mixed review.
// Everything here is pure: pass in the mastery store and a random source, get a new run back.

import { freshState } from "./grading";
import { getMastery, sectionMastery, type MasteryStore } from "./mastery";
import type { Question, QuestionState, Quiz } from "./types";

export type Rng = () => number;

/** A missed question comes back after this many other questions (inclusive range). */
export const MISS_GAP: [number, number] = [2, 4];
/** A cleanly answered but not yet mastered question comes back after this many. */
export const CLEAN_GAP: [number, number] = [3, 5];
/** Most times one question is asked in one session before it's left as "still shaky". */
export const MAX_ASKS_PER_SESSION = 8;
/** Questions from earlier sections mixed into each new section. */
export const INTERLEAVE_PER_SECTION = 2;

export type StudyKind = "new" | "relearn" | "interleave" | "final";

export type StudyItem = {
  /** Unique per attempt; used as the React key so a repeated question starts fresh. */
  attemptId: string;
  qid: string;
  kind: StudyKind;
  /** Display order of choices (indexes into the original), set when a question is seen again. */
  order?: number[];
  state: QuestionState;
};

export type StudyPhase = "section" | "checkpoint" | "final" | "done";

export type StudyRun = {
  quizKey: string;
  phase: StudyPhase;
  sectionOrder: string[];
  sectionIndex: number;
  /** queue[0] is the current question. */
  queue: StudyItem[];
  /** Finished attempts in the current phase (for the checkpoint summary). */
  done: StudyItem[];
  /** Times each question has been asked this session. */
  asked: Record<string, number>;
  skipped: string[];
  /** Questions that hit the per-session cap without being mastered. */
  shaky: string[];
  seq: number;
};

// ---------- small helpers ----------

const randInt = (rng: Rng, lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1));

export function shuffle<T>(arr: T[], rng: Rng): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Correct with no wrong tries and no hints asked for. Revealing counts as a miss. */
export const isClean = (s: QuestionState) => s.status === "correct" && s.misses === 0 && s.hintsAsked === 0;

/** A choice permutation that differs from the original order (when there's more than one choice). */
function choiceOrder(n: number, rng: Rng): number[] {
  const ident = Array.from({ length: n }, (_, i) => i);
  if (n < 2) return ident;
  for (let t = 0; t < 5; t++) {
    const p = shuffle(ident, rng);
    if (p.some((v, i) => v !== i)) return p;
  }
  return ident.map((_, i) => (i + 1) % n);
}

/** The question as it should be shown for this attempt (choices reordered on re-asks). */
export function displayQuestion(q: Question, item: StudyItem): Question {
  if (!item.order || (q.type !== "choice" && q.type !== "multi")) return q;
  return { ...q, choices: item.order.map((i) => q.choices[i]) };
}

type Ctx = { quiz: Quiz; store: MasteryStore; rng: Rng; byId: Map<string, Question> };
const ctx = (quiz: Quiz, store: MasteryStore, rng: Rng): Ctx => ({ quiz, store, rng, byId: new Map(quiz.questions.map((q) => [q.id, q])) });

/** Builds an item; questions seen before get their choices shuffled so position can't be memorised. */
function makeItem(run: StudyRun, c: Ctx, qid: string, kind: StudyKind): [StudyRun, StudyItem] {
  const q = c.byId.get(qid);
  const seen = getMastery(c.store, qid).attempts > 0 || (run.asked[qid] ?? 0) > 0;
  const order = q && (q.type === "choice" || q.type === "multi") && seen ? choiceOrder(q.choices.length, c.rng) : undefined;
  const item: StudyItem = { attemptId: `a${run.seq}`, qid, kind, state: freshState(), ...(order ? { order } : {}) };
  return [{ ...run, seq: run.seq + 1 }, item];
}

const sectionQuestionIds = (quiz: Quiz, sectionId: string) => quiz.questions.filter((q) => q.section === sectionId).map((q) => q.id);

// ---------- section order ----------

/**
 * First study session: file order. After that: sections you've tried but not mastered (lowest share
 * mastered first), then sections you haven't tried (file order), then fully mastered ones.
 */
export function orderSections(quiz: Quiz, store: MasteryStore): string[] {
  const stats = sectionMastery(quiz, store);
  if (!store.studied) return stats.map((s) => s.id);
  const rank = (s: (typeof stats)[number]) => (s.mastered === s.total ? 2 : s.seen > 0 ? 0 : 1);
  return stats
    .map((s, i) => ({ s, i }))
    .sort((a, b) => rank(a.s) - rank(b.s) || (rank(a.s) === 0 ? a.s.mastered / a.s.total - b.s.mastered / b.s.total : 0) || a.i - b.i)
    .map(({ s }) => s.id);
}

// ---------- building phases ----------

/** Up to n questions from sections already covered this session: ever-missed first, then least recently seen. */
export function pickInterleave(run: StudyRun, c: Ctx, n: number): string[] {
  const earlier = new Set(run.sectionOrder.slice(0, run.sectionIndex));
  const candidates = shuffle(
    c.quiz.questions.filter((q) => earlier.has(q.section) && getMastery(c.store, q.id).attempts > 0).map((q) => q.id),
    c.rng
  );
  return candidates
    .sort((a, b) => {
      const ma = getMastery(c.store, a);
      const mb = getMastery(c.store, b);
      return Number(mb.everMissed) - Number(ma.everMissed) || ma.lastSeen - mb.lastSeen;
    })
    .slice(0, n);
}

function startSection(run: StudyRun, c: Ctx, index: number): StudyRun {
  let r: StudyRun = { ...run, phase: "section", sectionIndex: index, queue: [], done: [] };
  const queue: StudyItem[] = [];
  for (const id of shuffle(sectionQuestionIds(c.quiz, r.sectionOrder[index]), c.rng)) {
    const [r2, item] = makeItem(r, c, id, "new");
    r = r2;
    queue.push(item);
  }
  for (const id of pickInterleave(r, c, INTERLEAVE_PER_SECTION)) {
    const [r2, item] = makeItem(r, c, id, "interleave");
    r = r2;
    const pos = queue.length ? randInt(c.rng, 1, queue.length) : 0;
    queue.splice(pos, 0, item);
  }
  return { ...r, queue };
}

function startFinal(run: StudyRun, c: Ctx): StudyRun {
  const skipped = new Set(run.skipped);
  const all = c.quiz.questions;
  const isPriority = (q: Question) => skipped.has(q.section) || !getMastery(c.store, q.id).mastered;
  const ids = [...shuffle(all.filter(isPriority), c.rng), ...shuffle(all.filter((q) => !isPriority(q)), c.rng)].map((q) => q.id);
  let r: StudyRun = { ...run, phase: "final", queue: [], done: [] };
  const queue: StudyItem[] = [];
  for (const id of ids) {
    const [r2, item] = makeItem(r, c, id, "final");
    r = r2;
    queue.push(item);
  }
  return queue.length ? { ...r, queue } : { ...r, phase: "done" };
}

export function newStudyRun(quiz: Quiz, quizKey: string, store: MasteryStore, rng: Rng = Math.random): StudyRun {
  const base: StudyRun = {
    quizKey,
    phase: "section",
    sectionOrder: orderSections(quiz, store),
    sectionIndex: 0,
    queue: [],
    done: [],
    asked: {},
    skipped: [],
    shaky: [],
    seq: 0,
  };
  if (base.sectionOrder.length === 0) return { ...base, phase: "done" };
  return startSection(base, ctx(quiz, store, rng), 0);
}

// ---------- moving through a session ----------

/** A mastered question to sit between two asks of the same question, when nothing else is left. */
function pickSpacer(run: StudyRun, c: Ctx, avoid: string): string | null {
  const queued = new Set(run.queue.map((i) => i.qid));
  const ok = (q: Question) => q.id !== avoid && !queued.has(q.id) && getMastery(c.store, q.id).mastered;
  const section = c.byId.get(avoid)?.section;
  const same = shuffle(c.quiz.questions.filter((q) => q.section === section && ok(q)), c.rng);
  if (same.length) return same[0].id;
  const any = shuffle(c.quiz.questions.filter(ok), c.rng);
  return any.length ? any[0].id : null;
}

/**
 * Called when the learner presses Next on a finished question. The mastery store must already
 * include this attempt. Re-queues the question if it isn't mastered yet, then moves on.
 */
export function advance(run: StudyRun, quiz: Quiz, store: MasteryStore, rng: Rng = Math.random): StudyRun {
  if ((run.phase !== "section" && run.phase !== "final") || run.queue.length === 0) return run;
  const c = ctx(quiz, store, rng);
  const [cur, ...rest] = run.queue;
  if (cur.state.status === "open") return run;

  const count = (run.asked[cur.qid] ?? 0) + 1;
  let r: StudyRun = { ...run, queue: rest, done: [...run.done, cur], asked: { ...run.asked, [cur.qid]: count } };
  const m = getMastery(store, cur.qid);

  if (m.mastered) {
    r = { ...r, shaky: r.shaky.filter((id) => id !== cur.qid) };
  } else if (count < MAX_ASKS_PER_SESSION) {
    const gap = randInt(rng, ...(isClean(cur.state) ? CLEAN_GAP : MISS_GAP));
    let queue = [...r.queue];
    if (queue.length === 0) {
      const spacer = pickSpacer(r, c, cur.qid);
      if (spacer) {
        const [r2, item] = makeItem(r, c, spacer, "interleave");
        r = r2;
        queue = [item];
      }
    }
    const [r2, again] = makeItem(r, c, cur.qid, r.phase === "final" ? "final" : "relearn");
    r = r2;
    const pos = Math.min(gap, queue.length);
    queue.splice(pos, 0, again);
    r = { ...r, queue };
  } else if (!r.shaky.includes(cur.qid)) {
    r = { ...r, shaky: [...r.shaky, cur.qid] };
  }

  if (r.queue.length === 0) r = { ...r, phase: r.phase === "section" ? "checkpoint" : "done" };
  return r;
}

/** From the checkpoint screen: on to the next section, or the final review after the last one. */
export function nextSection(run: StudyRun, quiz: Quiz, store: MasteryStore, rng: Rng = Math.random): StudyRun {
  const c = ctx(quiz, store, rng);
  const idx = run.sectionIndex + 1;
  return idx >= run.sectionOrder.length ? startFinal(run, c) : startSection(run, c, idx);
}

/**
 * "Skip for now": the section moves to the end of the order (once) and its questions go first
 * in the final review. Skipping it a second time, or skipping the last section, just moves on.
 */
export function skipSection(run: StudyRun, quiz: Quiz, store: MasteryStore, rng: Rng = Math.random): StudyRun {
  if (run.phase !== "section") return run;
  const c = ctx(quiz, store, rng);
  const id = run.sectionOrder[run.sectionIndex];
  const again = run.skipped.includes(id);
  const last = run.sectionIndex === run.sectionOrder.length - 1;
  let r: StudyRun = { ...run, queue: [], skipped: again ? run.skipped : [...run.skipped, id] };
  if (again || last) return nextSection(r, quiz, store, rng);
  const order = [...run.sectionOrder.slice(0, run.sectionIndex), ...run.sectionOrder.slice(run.sectionIndex + 1), id];
  r = { ...r, sectionOrder: order };
  return startSection(r, c, run.sectionIndex);
}

/** Ends the final review early. */
export const endReview = (run: StudyRun): StudyRun => ({ ...run, phase: "done", queue: [] });

/** A saved run is only reused if it still matches the quiz (the file may have changed). */
export function isValidRun(run: StudyRun | null, quiz: Quiz): run is StudyRun {
  if (!run || !Array.isArray(run.queue) || !Array.isArray(run.sectionOrder) || !Array.isArray(run.done)) return false;
  const q = new Set(quiz.questions.map((x) => x.id));
  const s = new Set(quiz.sections.map((x) => x.id));
  return run.sectionOrder.every((id) => s.has(id)) && [...run.queue, ...run.done].every((i) => q.has(i.qid));
}

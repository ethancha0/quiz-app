// Study mode scheduler: one section at a time, a couple of earlier questions mixed into each
// section, then a final mixed review. Missed questions go into a "missed pile" and come back
// spaced out; once the pile holds PILE_LIMIT questions, new questions are paused until every
// question in the pile is mastered (Quizlet Learn / Duolingo style). Questions answered right but
// flagged as unsure also come back from the pile, but they don't count toward the pause; neither do
// never-missed multiple-choice questions answered right once, which come back once to confirm.
// Each section only asks questions that aren't mastered right now: new, still being learned, or
// due for review (mastery fades; see mastery.ts). Sections with nothing to ask are left out.
// Everything here is pure: pass in the mastery store and a random source, get a new run back.

import { freshState } from "./grading";
import { examStart, getMastery, isDue, isMastered, type MasteryStore, type Outcome, type QuestionMastery } from "./mastery";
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
/** Missed questions in the pile that pause new questions until the pile is cleared. */
export const PILE_LIMIT = 5;
/** While paused, at least this many other questions sit between two asks of the same question. */
export const LOCK_MIN_GAP = 2;

/** "review": mastered before, now due for review. */
export type StudyKind = "new" | "review" | "relearn" | "interleave" | "spacer" | "final";

export type StudyItem = {
  /** Unique per attempt; used as the React key so a repeated question starts fresh. */
  attemptId: string;
  qid: string;
  kind: StudyKind;
  /** Display order of choices (indexes into the original), set when a question is seen again. */
  order?: number[];
  state: QuestionState;
  /** The question's mastery just before this attempt was recorded, so flagging it afterwards can re-score it. */
  before?: QuestionMastery;
};

export type PileEntry = {
  qid: string;
  /** Step at which it's due again (while not paused). */
  dueAt: number;
  /** Step at which it was last asked. */
  lastAsked: number;
  /** Last answered right but flagged as unsure: comes back, but doesn't count toward the pause. */
  unsure?: boolean;
  /** Never missed and answered right, but it could have been a lucky guess: comes back once to confirm. Doesn't count toward the pause. */
  confirm?: boolean;
};

export type StudyPhase = "section" | "checkpoint" | "final" | "done";

export type StudyRun = {
  version: 2;
  quizKey: string;
  phase: StudyPhase;
  sectionOrder: string[];
  sectionIndex: number;
  /** Questions asked so far in this phase. */
  step: number;
  current: StudyItem | null;
  /** Not-yet-asked items for this phase (new, mixed-in or final), in order. */
  fresh: StudyItem[];
  /** Missed questions not yet mastered. */
  pile: PileEntry[];
  /** True while new questions are paused because the pile filled up. */
  locked: boolean;
  /** Questions mastered during the current pause; used as spacers. */
  clearedInLock: string[];
  /** Set for one question after a pause ends, so the UI can say so. */
  notice?: "unlocked";
  /** Finished attempts in the current phase (for the checkpoint summary). */
  done: StudyItem[];
  /** Times each question has been asked this session. */
  asked: Record<string, number>;
  skipped: string[];
  /** Questions that hit the per-session cap without being mastered. */
  shaky: string[];
  seq: number;
  /** Limits the session to these questions (e.g. the flagged ones); pass scopeQuiz(quiz, run.only) to every call. */
  only?: string[];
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

/** How a finished attempt counts for mastery: a clean answer flagged as unsure is "unsure". */
export const attemptOutcome = (s: QuestionState): Outcome => (!isClean(s) ? "miss" : s.unsure ? "unsure" : "clean");

/** Pile entries for questions that were actually missed: only these count toward the pause. */
export const isMissedEntry = (p: PileEntry) => !p.unsure && !p.confirm;
export const missedEntries = (pile: PileEntry[]) => pile.filter(isMissedEntry);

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

type Ctx = { quiz: Quiz; store: MasteryStore; rng: Rng; byId: Map<string, Question>; now: number; examAt: number | null };
const ctx = (quiz: Quiz, store: MasteryStore, rng: Rng, now: number): Ctx => ({
  quiz,
  store,
  rng,
  byId: new Map(quiz.questions.map((q) => [q.id, q])),
  now,
  examAt: examStart(store),
});

/** Mastered and not due for review, at this context's time. */
const masteredNow = (c: Ctx, qid: string) => isMastered(getMastery(c.store, qid), c.examAt, c.now);

/** Builds an item; questions seen before get their choices shuffled so position can't be memorised. */
function makeItem(run: StudyRun, c: Ctx, qid: string, kind: StudyKind): [StudyRun, StudyItem] {
  const q = c.byId.get(qid);
  const seen = getMastery(c.store, qid).attempts > 0 || (run.asked[qid] ?? 0) > 0;
  const order = q && (q.type === "choice" || q.type === "multi") && seen ? choiceOrder(q.choices.length, c.rng) : undefined;
  const item: StudyItem = { attemptId: `a${run.seq}`, qid, kind, state: freshState(), ...(order ? { order } : {}) };
  return [{ ...run, seq: run.seq + 1 }, item];
}

/** A section's questions that need asking: everything not mastered right now. */
const sectionToAsk = (c: Ctx, sectionId: string) => c.quiz.questions.filter((q) => q.section === sectionId && !masteredNow(c, q.id)).map((q) => q.id);

// ---------- section order ----------

/**
 * Only sections with something to ask (not mastered, or due for review). First study session: file
 * order. After that: sections with questions still being learned (lowest share mastered first), then
 * sections with questions due for review (most due first), then untried sections (file order).
 */
export function orderSections(quiz: Quiz, store: MasteryStore, now = Date.now()): string[] {
  const examAt = examStart(store);
  const stats = quiz.sections
    .map((s, i) => {
      const recs = quiz.questions.filter((q) => q.section === s.id).map((q) => getMastery(store, q.id));
      return {
        id: s.id,
        i,
        total: recs.length,
        mastered: recs.filter((m) => isMastered(m, examAt, now)).length,
        learning: recs.filter((m) => m.attempts > 0 && !m.mastered).length,
        due: recs.filter((m) => isDue(m, examAt, now)).length,
      };
    })
    .filter((s) => s.total > 0 && s.mastered < s.total);
  if (!store.studied) return stats.map((s) => s.id);
  const rank = (s: (typeof stats)[number]) => (s.learning > 0 ? 0 : s.due > 0 ? 1 : 2);
  const within = (a: (typeof stats)[number], b: (typeof stats)[number]) =>
    rank(a) === 0 ? a.mastered / a.total - b.mastered / b.total : rank(a) === 1 ? b.due - a.due : 0;
  return stats
    .sort((a, b) => rank(a) - rank(b) || within(a, b) || a.i - b.i)
    .map((s) => s.id);
}

// ---------- choosing the next question ----------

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

/** A mastered question to sit between two asks of the same question. Prefers ones just cleared from the pile. */
function pickSpacer(run: StudyRun, c: Ctx, avoid: string): string | null {
  const inPile = new Set(run.pile.map((p) => p.qid));
  const ok = (id: string) => id !== avoid && !inPile.has(id) && masteredNow(c, id);
  const cleared = shuffle(run.clearedInLock.filter(ok), c.rng);
  if (cleared.length) return cleared[0];
  const section = c.byId.get(avoid)?.section;
  const same = shuffle(c.quiz.questions.filter((q) => q.section === section && ok(q.id)), c.rng);
  if (same.length) return same[0].id;
  const any = shuffle(c.quiz.questions.filter((q) => ok(q.id)), c.rng);
  return any.length ? any[0].id : null;
}

/** Asks a pile question: makes a fresh attempt and stamps when it was asked. */
function askFromPile(r: StudyRun, c: Ctx, qid: string): StudyRun {
  const [r2, item] = makeItem(r, c, qid, r.phase === "final" ? "final" : "relearn");
  return { ...r2, current: item, pile: r2.pile.map((p) => (p.qid === qid ? { ...p, lastAsked: r2.step } : p)) };
}

function askSpacerOr(r: StudyRun, c: Ctx, fallback: string, last: string | null): StudyRun {
  const spacer = pickSpacer(r, c, last ?? fallback);
  if (!spacer) return askFromPile(r, c, fallback);
  const [r2, item] = makeItem(r, c, spacer, "spacer");
  return { ...r2, current: item };
}

/** Sets `current` to the next question, or ends the phase when nothing is left. */
function pickNext(run: StudyRun, c: Ctx, last: string | null): StudyRun {
  const r: StudyRun = { ...run, current: null };
  const byLastAsked = missedEntries(r.pile).sort((a, b) => a.lastAsked - b.lastAsked);

  if (r.locked && byLastAsked.length) {
    // Unsure and confirm questions still come back when due; otherwise work through the missed ones.
    const otherDue = r.pile.filter((p) => !isMissedEntry(p) && p.dueAt <= r.step && p.qid !== last).sort((a, b) => a.dueAt - b.dueAt)[0];
    if (otherDue) return askFromPile(r, c, otherDue.qid);
    const ready = byLastAsked.find((p) => p.qid !== last && r.step - p.lastAsked - 1 >= LOCK_MIN_GAP);
    if (ready) return askFromPile(r, c, ready.qid);
    return askSpacerOr(r, c, byLastAsked.find((p) => p.qid !== last)?.qid ?? byLastAsked[0].qid, last);
  }

  const due = [...r.pile].sort((a, b) => a.dueAt - b.dueAt).find((p) => p.dueAt <= r.step && p.qid !== last);
  if (due) return askFromPile(r, c, due.qid);

  if (r.fresh.length) {
    const [item, ...rest] = r.fresh;
    return { ...r, current: item, fresh: rest };
  }

  if (r.pile.length) {
    const soonest = [...r.pile].sort((a, b) => a.dueAt - b.dueAt).find((p) => p.qid !== last);
    if (soonest) return askFromPile(r, c, soonest.qid);
    return askSpacerOr(r, c, r.pile[0].qid, last);
  }

  return { ...r, phase: r.phase === "section" ? "checkpoint" : "done" };
}

// ---------- building phases ----------

const resetPhase = (run: StudyRun): StudyRun => ({ ...run, step: 0, current: null, fresh: [], pile: [], locked: false, clearedInLock: [], notice: undefined, done: [] });

function startSection(run: StudyRun, c: Ctx, index: number): StudyRun {
  const ids = sectionToAsk(c, run.sectionOrder[index]);
  // Nothing left to ask here (it was all mastered since the order was set): move straight on.
  if (ids.length === 0) return index + 1 >= run.sectionOrder.length ? startFinal(run, c) : startSection(run, c, index + 1);
  let r: StudyRun = { ...resetPhase(run), phase: "section", sectionIndex: index };
  const fresh: StudyItem[] = [];
  for (const id of shuffle(ids, c.rng)) {
    const [r2, item] = makeItem(r, c, id, isDue(getMastery(c.store, id), c.examAt, c.now) ? "review" : "new");
    r = r2;
    fresh.push(item);
  }
  for (const id of pickInterleave(r, c, INTERLEAVE_PER_SECTION)) {
    const [r2, item] = makeItem(r, c, id, "interleave");
    r = r2;
    const pos = fresh.length ? randInt(c.rng, 1, fresh.length) : 0;
    fresh.splice(pos, 0, item);
  }
  return pickNext({ ...r, fresh }, c, null);
}

function startFinal(run: StudyRun, c: Ctx): StudyRun {
  const skipped = new Set(run.skipped);
  const all = c.quiz.questions;
  // Only questions that aren't mastered right now, those from skipped sections first.
  const toAsk = all.filter((q) => !masteredNow(c, q.id));
  const ids = [...shuffle(toAsk.filter((q) => skipped.has(q.section)), c.rng), ...shuffle(toAsk.filter((q) => !skipped.has(q.section)), c.rng)].map((q) => q.id);
  let r: StudyRun = { ...resetPhase(run), phase: "final" };
  const fresh: StudyItem[] = [];
  for (const id of ids) {
    const [r2, item] = makeItem(r, c, id, "final");
    r = r2;
    fresh.push(item);
  }
  return pickNext({ ...r, fresh }, c, null);
}

/** The set narrowed to `only` (sections with none of those questions left out); the whole set when `only` is unset. */
export function scopeQuiz(quiz: Quiz, only?: string[]): Quiz {
  if (!only) return quiz;
  const ids = new Set(only);
  const questions = quiz.questions.filter((q) => ids.has(q.id));
  const sections = new Set(questions.map((q) => q.section));
  return { ...quiz, sections: quiz.sections.filter((s) => sections.has(s.id)), questions };
}

/** A new session over just `only` (or the whole set). `quiz` is the full set. */
export function newScopedRun(quiz: Quiz, quizKey: string, store: MasteryStore, only?: string[], rng: Rng = Math.random, now = Date.now()): StudyRun {
  const run = newStudyRun(scopeQuiz(quiz, only), quizKey, store, rng, now);
  return only ? { ...run, only } : run;
}

export function newStudyRun(quiz: Quiz, quizKey: string, store: MasteryStore, rng: Rng = Math.random, now = Date.now()): StudyRun {
  const base: StudyRun = {
    version: 2,
    quizKey,
    phase: "section",
    sectionOrder: orderSections(quiz, store, now),
    sectionIndex: 0,
    step: 0,
    current: null,
    fresh: [],
    pile: [],
    locked: false,
    clearedInLock: [],
    done: [],
    asked: {},
    skipped: [],
    shaky: [],
    seq: 0,
  };
  if (base.sectionOrder.length === 0) return { ...base, phase: "done" };
  return startSection(base, ctx(quiz, store, rng, now), 0);
}

// ---------- moving through a session ----------

/**
 * Called when the learner presses Next on a finished question. The mastery store must already
 * include this attempt. Updates the missed pile (and the pause), then picks the next question.
 */
export function advance(run: StudyRun, quiz: Quiz, store: MasteryStore, rng: Rng = Math.random, now = Date.now()): StudyRun {
  const cur = run.current;
  if ((run.phase !== "section" && run.phase !== "final") || !cur || cur.state.status === "open") return run;
  const c = ctx(quiz, store, rng, now);

  const count = (run.asked[cur.qid] ?? 0) + 1;
  const step = run.step + 1;
  let r: StudyRun = { ...run, step, notice: undefined, done: [...run.done, cur], asked: { ...run.asked, [cur.qid]: count } };
  const wasInPile = r.pile.some((p) => p.qid === cur.qid);

  if (masteredNow(c, cur.qid)) {
    r = { ...r, pile: r.pile.filter((p) => p.qid !== cur.qid), shaky: r.shaky.filter((id) => id !== cur.qid) };
    if (r.locked && wasInPile) r = { ...r, clearedInLock: [...r.clearedInLock, cur.qid] };
  } else if (count < MAX_ASKS_PER_SESSION) {
    const outcome = attemptOutcome(cur.state);
    const dueAt = step + randInt(rng, ...(outcome === "miss" ? MISS_GAP : CLEAN_GAP));
    const tag = outcome === "unsure" ? { unsure: true } : outcome === "clean" && !getMastery(store, cur.qid).everMissed ? { confirm: true } : {};
    const entry: PileEntry = { qid: cur.qid, dueAt, lastAsked: run.step, ...tag };
    r = { ...r, pile: wasInPile ? r.pile.map((p) => (p.qid === cur.qid ? entry : p)) : [...r.pile, entry] };
  } else {
    r = { ...r, pile: r.pile.filter((p) => p.qid !== cur.qid), shaky: r.shaky.includes(cur.qid) ? r.shaky : [...r.shaky, cur.qid] };
  }

  const missed = missedEntries(r.pile).length;
  if (!r.locked && missed >= PILE_LIMIT) r = { ...r, locked: true, clearedInLock: [] };
  else if (r.locked && missed === 0) r = { ...r, locked: false, clearedInLock: [], notice: "unlocked" };

  return pickNext(r, c, cur.qid);
}

/** From the checkpoint screen: on to the next section, or the final review after the last one. */
export function nextSection(run: StudyRun, quiz: Quiz, store: MasteryStore, rng: Rng = Math.random, now = Date.now()): StudyRun {
  const c = ctx(quiz, store, rng, now);
  const idx = run.sectionIndex + 1;
  return idx >= run.sectionOrder.length ? startFinal(run, c) : startSection(run, c, idx);
}

/**
 * "Skip for now": the section moves to the end of the order (once) and its questions go first
 * in the final review. Skipping it a second time, or skipping the last section, just moves on.
 * Anything left in the missed pile is unmastered, so it also comes first in the final review.
 */
export function skipSection(run: StudyRun, quiz: Quiz, store: MasteryStore, rng: Rng = Math.random, now = Date.now()): StudyRun {
  if (run.phase !== "section") return run;
  const c = ctx(quiz, store, rng, now);
  const id = run.sectionOrder[run.sectionIndex];
  const again = run.skipped.includes(id);
  const last = run.sectionIndex === run.sectionOrder.length - 1;
  let r: StudyRun = { ...run, skipped: again ? run.skipped : [...run.skipped, id] };
  if (again || last) return nextSection(r, quiz, store, rng, now);
  const order = [...run.sectionOrder.slice(0, run.sectionIndex), ...run.sectionOrder.slice(run.sectionIndex + 1), id];
  r = { ...r, sectionOrder: order };
  return startSection(r, c, run.sectionIndex);
}

/**
 * Brings a saved session up to date after questions were added to or changed in the set.
 * New questions in the section being studied are mixed into what's left of it; during the final
 * review they go first. Later sections pick new questions up when they start, and new questions in
 * sections already covered are unmastered, so the final review asks them first. New sections are
 * added to the end of the order. A changed question that hasn't been answered yet starts fresh.
 */
export function addToStudyRun(run: StudyRun, quiz: Quiz, store: MasteryStore, added: string[], updated: string[], rng: Rng = Math.random, now = Date.now()): StudyRun {
  const c = ctx(quiz, store, rng, now);
  const changed = new Set(updated);
  const refresh = (it: StudyItem): StudyItem => {
    if (!changed.has(it.qid)) return it;
    // The old choice shuffle may not fit the new choices.
    const { order: _order, before: _before, ...rest } = it;
    return { ...rest, state: freshState() };
  };
  let r: StudyRun = { ...run, fresh: run.fresh.map(refresh), current: run.current && run.current.state.status === "open" ? refresh(run.current) : run.current };

  if (r.phase === "section" || r.phase === "checkpoint") {
    const listed = new Set(r.sectionOrder);
    const fresh = orderSections(quiz, store, now).filter((id) => !listed.has(id));
    if (fresh.length) r = { ...r, sectionOrder: [...r.sectionOrder, ...fresh] };
  }

  const queued = new Set([...r.fresh.map((i) => i.qid), ...(r.current ? [r.current.qid] : []), ...r.pile.map((p) => p.qid)]);
  const known = added.filter((id) => c.byId.has(id) && !queued.has(id));
  if (r.phase === "section") {
    const section = r.sectionOrder[r.sectionIndex];
    const fresh = [...r.fresh];
    for (const id of shuffle(known.filter((id) => c.byId.get(id)?.section === section), rng)) {
      const [r2, item] = makeItem(r, c, id, "new");
      r = r2;
      fresh.splice(randInt(rng, 0, fresh.length), 0, item);
    }
    r = { ...r, fresh };
  } else if (r.phase === "final") {
    const first: StudyItem[] = [];
    for (const id of shuffle(known, rng)) {
      const [r2, item] = makeItem(r, c, id, "final");
      r = r2;
      first.push(item);
    }
    r = { ...r, fresh: [...first, ...r.fresh] };
  }
  return r;
}

/** Ends the final review early. */
export const endReview = (run: StudyRun): StudyRun => ({ ...run, phase: "done", current: null, fresh: [], pile: [], locked: false });

/** A saved run is only reused if it's this version and still matches the quiz (the file may have changed). */
export function isValidRun(run: StudyRun | null, quiz: Quiz): run is StudyRun {
  if (!run || run.version !== 2 || !Array.isArray(run.fresh) || !Array.isArray(run.pile) || !Array.isArray(run.sectionOrder) || !Array.isArray(run.done)) return false;
  const q = new Set(quiz.questions.map((x) => x.id));
  const s = new Set(quiz.sections.map((x) => x.id));
  const items = [...run.fresh, ...run.done, ...(run.current ? [run.current] : [])];
  return run.sectionOrder.every((id) => s.has(id)) && items.every((i) => q.has(i.qid)) && run.pile.every((p) => q.has(p.qid));
}

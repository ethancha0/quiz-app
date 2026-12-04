import { describe, expect, it } from "vitest";
import { grade } from "./grading";
import { emptyMastery, recordAttempt, STREAK_TO_MASTER, type MasteryStore } from "./mastery";
import { advance, displayQuestion, isClean, MAX_ASKS_PER_SESSION, newStudyRun, nextSection, orderSections, skipSection, type StudyRun } from "./study";
import type { ChoiceQuestion, Quiz } from "./types";

function rngFrom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const choice = (id: string, section: string): ChoiceQuestion => ({
  id,
  section,
  type: "choice",
  prompt: id,
  choices: [{ text: "right", correct: true }, { text: "wrong 1" }, { text: "wrong 2" }, { text: "wrong 3" }],
});

const quiz: Quiz = {
  title: "T",
  sections: [
    { id: "A", title: "Section A" },
    { id: "B", title: "Section B" },
    { id: "C", title: "Section C" },
  ],
  questions: ["a1", "a2", "a3", "a4"].map((id) => choice(id, "A")).concat(["b1", "b2", "b3"].map((id) => choice(id, "B")), ["c1", "c2"].map((id) => choice(id, "C"))),
};

type Decide = (qid: string, nthAsk: number) => boolean;

/** Answers the current question (clean or revealed), records it, advances. */
function step(run: StudyRun, store: MasteryStore, clean: boolean, rng: () => number): [StudyRun, MasteryStore] {
  const cur = run.queue[0];
  const state = clean
    ? { ...cur.state, status: "correct" as const }
    : { ...cur.state, status: "revealed" as const, misses: 1 };
  const answered: StudyRun = { ...run, queue: [{ ...cur, state }, ...run.queue.slice(1)] };
  const nextStore = recordAttempt(store, cur.qid, isClean(state));
  return [advance(answered, quiz, nextStore, rng), nextStore];
}

/** Plays until the phase changes; returns the order questions were asked in. */
function playPhase(run: StudyRun, store: MasteryStore, decide: Decide, rng: () => number) {
  const phase = run.phase;
  const asked: string[] = [];
  const counts: Record<string, number> = {};
  let guard = 0;
  while (run.phase === phase && run.queue.length && guard++ < 500) {
    const qid = run.queue[0].qid;
    counts[qid] = (counts[qid] ?? 0) + 1;
    asked.push(qid);
    [run, store] = step(run, store, decide(qid, counts[qid]), rng);
  }
  return { run, store, asked, counts };
}

const allClean: Decide = () => true;

describe("mastery rules", () => {
  it("a question answered cleanly on the first try is mastered at once", () => {
    const rng = rngFrom(1);
    const run = newStudyRun(quiz, "k", emptyMastery(), rng);
    expect(run.sectionOrder).toEqual(["A", "B", "C"]);
    const res = playPhase(run, emptyMastery(), allClean, rng);
    expect(res.run.phase).toBe("checkpoint");
    expect(res.asked.sort()).toEqual(["a1", "a2", "a3", "a4"]);
    expect(Object.values(res.store.questions).every((m) => m.mastered)).toBe(true);
  });

  it(`a missed question needs ${STREAK_TO_MASTER} clean answers in a row`, () => {
    const rng = rngFrom(2);
    const run = newStudyRun(quiz, "k", emptyMastery(), rng);
    const res = playPhase(run, emptyMastery(), (qid, n) => !(qid === "a1" && n === 1), rng);
    expect(res.counts.a1).toBe(1 + STREAK_TO_MASTER);
    expect(res.store.questions.a1.mastered).toBe(true);
    expect(res.run.phase).toBe("checkpoint");
  });

  it("a miss in the middle of a streak resets it", () => {
    const rng = rngFrom(3);
    const run = newStudyRun(quiz, "k", emptyMastery(), rng);
    // miss, clean, clean, miss, then clean x3
    const res = playPhase(run, emptyMastery(), (qid, n) => !(qid === "a1" && (n === 1 || n === 4)), rng);
    expect(res.counts.a1).toBe(4 + STREAK_TO_MASTER);
    expect(res.store.questions.a1.mastered).toBe(true);
  });

  it(`stops re-asking after ${MAX_ASKS_PER_SESSION} tries and marks the question shaky`, () => {
    const rng = rngFrom(4);
    const run = newStudyRun(quiz, "k", emptyMastery(), rng);
    const res = playPhase(run, emptyMastery(), (qid) => qid !== "a1", rng);
    expect(res.counts.a1).toBe(MAX_ASKS_PER_SESSION);
    expect(res.run.shaky).toEqual(["a1"]);
    expect(res.run.phase).toBe("checkpoint");
  });
});

describe("spacing", () => {
  it("never asks the same question twice in a row when something else can go between", () => {
    for (let seed = 10; seed < 30; seed++) {
      const rng = rngFrom(seed);
      const run = newStudyRun(quiz, "k", emptyMastery(), rng);
      const res = playPhase(run, emptyMastery(), (qid, n) => !(qid === "a1" && n <= 2) && !(qid === "a2" && n === 1), rng);
      for (let i = 1; i < res.asked.length; i++) expect(res.asked[i]).not.toBe(res.asked[i - 1]);
    }
  });

  it("mixes up to 2 earlier questions into the next section, missed ones first", () => {
    const rng = rngFrom(5);
    let run = newStudyRun(quiz, "k", emptyMastery(), rng);
    const res = playPhase(run, emptyMastery(), (qid, n) => !(qid === "a3" && n === 1), rng);
    run = nextSection(res.run, quiz, res.store, rng);
    const mixed = run.queue.filter((i) => i.kind === "interleave");
    expect(mixed).toHaveLength(2);
    expect(mixed.map((i) => i.qid)).toContain("a3");
    expect(run.queue[0].kind).toBe("new");
  });
});

describe("section order", () => {
  it("uses file order first, then tried-but-weak, untried, and fully mastered", () => {
    let store = emptyMastery();
    expect(orderSections(quiz, store)).toEqual(["A", "B", "C"]);
    store = recordAttempt(store, "b1", true);
    store = recordAttempt(store, "b2", true);
    store = recordAttempt(store, "b3", true); // B fully mastered
    store = recordAttempt(store, "a1", false); // A tried, weak
    expect(orderSections(quiz, store)).toEqual(["A", "C", "B"]);
  });
});

describe("skipping", () => {
  it("moves a skipped section to the end once, then puts it first in the final review", () => {
    const rng = rngFrom(6);
    let run = newStudyRun(quiz, "k", emptyMastery(), rng);
    let store = emptyMastery();
    run = skipSection(run, quiz, store, rng);
    expect(run.sectionOrder).toEqual(["B", "C", "A"]);
    expect(run.phase).toBe("section");
    for (let i = 0; i < 2; i++) {
      const res = playPhase(run, store, allClean, rng);
      store = res.store;
      run = nextSection(res.run, quiz, store, rng);
    }
    expect(run.sectionOrder[run.sectionIndex]).toBe("A");
    run = skipSection(run, quiz, store, rng);
    expect(run.phase).toBe("final");
    const firstFour = run.queue.slice(0, 4).map((i) => i.qid).sort();
    expect(firstFour).toEqual(["a1", "a2", "a3", "a4"]);
  });
});

describe("shuffled choices", () => {
  it("shuffles a question's choices when it comes back and still grades correctly", () => {
    const rng = rngFrom(7);
    let run = newStudyRun(quiz, "k", emptyMastery(), rng);
    let store = emptyMastery();
    const first = run.queue[0];
    expect(first.order).toBeUndefined();
    [run, store] = step(run, store, false, rng);
    const again = run.queue.find((i) => i.qid === first.qid)!;
    expect(again.order).toBeDefined();
    expect(again.order).not.toEqual([0, 1, 2, 3]);
    const shown = displayQuestion(quiz.questions.find((q) => q.id === first.qid)!, again) as ChoiceQuestion;
    const right = shown.choices.findIndex((c) => c.correct);
    expect(grade(shown, right).correct).toBe(true);
    expect(grade(shown, (right + 1) % 4).correct).toBe(false);
  });
});

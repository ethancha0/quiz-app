import { describe, expect, it } from "vitest";
import { grade } from "./grading";
import { emptyMastery, getMastery, GUESSABLE_STREAK, isGuessable, isMastered, recordAttempt, setExamDate, STREAK_TO_MASTER, type MasteryStore } from "./mastery";
import {
  addToStudyRun,
  advance,
  attemptOutcome,
  displayQuestion,
  isValidRun,
  MAX_ASKS_PER_SESSION,
  newScopedRun,
  newStudyRun,
  nextSection,
  orderSections,
  PILE_LIMIT,
  scopeQuiz,
  skipSection,
  type StudyKind,
  type StudyRun,
} from "./study";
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

/** One big section, for the missed-pile tests. */
const bigQuiz: Quiz = {
  title: "Big",
  sections: [{ id: "L", title: "Lots" }],
  questions: Array.from({ length: 14 }, (_, i) => choice(`l${i + 1}`, "L")),
};

/** true = clean, false = missed (revealed), "unsure" = right but flagged as a guess. */
type Decide = (qid: string, nthAsk: number) => boolean | "unsure";
type Asked = { qid: string; kind: StudyKind; locked: boolean };

/** Answers the current question (clean, unsure or revealed), records it, advances. */
function step(run: StudyRun, store: MasteryStore, answer: boolean | "unsure", rng: () => number, q: Quiz = quiz): [StudyRun, MasteryStore] {
  const cur = run.current!;
  const state = answer
    ? { ...cur.state, status: "correct" as const, ...(answer === "unsure" ? { unsure: true } : {}) }
    : { ...cur.state, status: "revealed" as const, misses: 1 };
  const answered: StudyRun = { ...run, current: { ...cur, state } };
  const nextStore = recordAttempt(store, cur.qid, attemptOutcome(state), { guessable: isGuessable(q.questions.find((x) => x.id === cur.qid)) });
  return [advance(answered, q, nextStore, rng), nextStore];
}

/** Plays until the phase changes; returns what was asked, in order. */
function playPhase(run: StudyRun, store: MasteryStore, decide: Decide, rng: () => number, q: Quiz = quiz) {
  const phase = run.phase;
  const log: Asked[] = [];
  const counts: Record<string, number> = {};
  let everLocked = false;
  let guard = 0;
  while (run.phase === phase && run.current && guard++ < 1000) {
    const { qid, kind } = run.current;
    counts[qid] = (counts[qid] ?? 0) + 1;
    log.push({ qid, kind, locked: run.locked });
    everLocked ||= run.locked;
    [run, store] = step(run, store, decide(qid, counts[qid]), rng, q);
  }
  return { run, store, log, asked: log.map((l) => l.qid), counts, everLocked };
}

const allClean: Decide = () => true;
const upcoming = (run: StudyRun) => [run.current!, ...run.fresh];

describe("mastery rules", () => {
  it(`a never-missed multiple-choice question needs ${GUESSABLE_STREAK} clean answers, and the re-asks don't pause new questions`, () => {
    const rng = rngFrom(1);
    const run = newStudyRun(quiz, "k", emptyMastery(), rng);
    expect(run.sectionOrder).toEqual(["A", "B", "C"]);
    const res = playPhase(run, emptyMastery(), allClean, rng);
    expect(res.run.phase).toBe("checkpoint");
    expect(res.everLocked).toBe(false);
    expect(res.counts).toEqual({ a1: GUESSABLE_STREAK, a2: GUESSABLE_STREAK, a3: GUESSABLE_STREAK, a4: GUESSABLE_STREAK });
    expect(Object.values(res.store.questions).every((m) => m.mastered)).toBe(true);
  });

  it("a never-missed question you can't guess (a number answer) is mastered by its first clean answer", () => {
    const numQuiz: Quiz = {
      title: "N",
      sections: [{ id: "N", title: "Numbers" }],
      questions: [{ id: "n1", section: "N", type: "number", prompt: "n1", answer: 2 } as Quiz["questions"][number]],
    };
    const rng = rngFrom(2);
    const res = playPhase(newStudyRun(numQuiz, "k", emptyMastery(), rng), emptyMastery(), allClean, rng, numQuiz);
    expect(res.counts).toEqual({ n1: 1 });
    expect(res.store.questions.n1.mastered).toBe(true);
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
    const mixed = upcoming(run).filter((i) => i.kind === "interleave");
    expect(mixed).toHaveLength(2);
    expect(mixed.map((i) => i.qid)).toContain("a3");
    expect(run.current!.kind).toBe("new");
  });
});

describe("section order", () => {
  it("uses file order first, then tried-but-weak, untried, and fully mastered", () => {
    let store = emptyMastery();
    expect(orderSections(quiz, store)).toEqual(["A", "B", "C"]);
    store = recordAttempt(store, "b1", "clean");
    store = recordAttempt(store, "b2", "clean");
    store = recordAttempt(store, "b3", "clean"); // B fully mastered: nothing to ask, left out
    store = recordAttempt(store, "a1", "miss"); // A tried, weak
    expect(orderSections(quiz, store)).toEqual(["A", "C"]);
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
    const firstFour = upcoming(run).slice(0, 4).map((i) => i.qid).sort();
    expect(firstFour).toEqual(["a1", "a2", "a3", "a4"]);
  });
});

describe("shuffled choices", () => {
  it("shuffles a question's choices when it comes back and still grades correctly", () => {
    const rng = rngFrom(7);
    let run = newStudyRun(quiz, "k", emptyMastery(), rng);
    let store = emptyMastery();
    const first = run.current!;
    expect(first.order).toBeUndefined();
    [run, store] = step(run, store, false, rng);
    let guard = 0;
    while (run.current!.qid !== first.qid && guard++ < 20) [run, store] = step(run, store, true, rng);
    const again = run.current!;
    expect(again.qid).toBe(first.qid);
    expect(again.kind).toBe("relearn");
    expect(again.order).toBeDefined();
    expect(again.order).not.toEqual([0, 1, 2, 3]);
    const shown = displayQuestion(quiz.questions.find((q) => q.id === first.qid)!, again) as ChoiceQuestion;
    const right = shown.choices.findIndex((c) => c.correct);
    expect(grade(shown, right).correct).toBe(true);
    expect(grade(shown, (right + 1) % 4).correct).toBe(false);
  });
});

describe(`missed pile (pauses new questions at ${PILE_LIMIT})`, () => {
  /** Misses the first ask of the first `k` distinct questions seen; everything else is clean. */
  const missFirst = (k: number): Decide => {
    const missed = new Set<string>();
    return (qid, n) => {
      if (n === 1 && missed.size < k) {
        missed.add(qid);
        return false;
      }
      return true;
    };
  };

  it(`${PILE_LIMIT} misses pause new questions until every one is mastered`, () => {
    for (let seed = 40; seed < 60; seed++) {
      const rng = rngFrom(seed);
      const res = playPhase(newStudyRun(bigQuiz, "k", emptyMastery(), rng), emptyMastery(), missFirst(PILE_LIMIT), rng, bigQuiz);
      expect(res.everLocked).toBe(true);
      const lockedAsks = res.log.filter((l) => l.locked);
      expect(lockedAsks.some((l) => l.kind === "new" || l.kind === "interleave")).toBe(false);
      // Every missed question ends up mastered, and new questions resume after the pause.
      const missed = res.log.filter((l) => l.kind === "relearn").map((l) => l.qid);
      for (const id of new Set(missed)) expect(res.store.questions[id].mastered).toBe(true);
      const lastLocked = res.log.map((l) => l.locked).lastIndexOf(true);
      expect(res.log.slice(lastLocked + 1).some((l) => l.kind === "new")).toBe(true);
      expect(res.run.phase).toBe("checkpoint");
    }
  });

  it("while paused, the same question is never asked twice in a row", () => {
    for (let seed = 60; seed < 80; seed++) {
      const rng = rngFrom(seed);
      const res = playPhase(newStudyRun(bigQuiz, "k", emptyMastery(), rng), emptyMastery(), missFirst(PILE_LIMIT + 1), rng, bigQuiz);
      for (let i = 1; i < res.log.length; i++) if (res.log[i].locked) expect(res.log[i].qid).not.toBe(res.log[i - 1].qid);
    }
  });

  it("the pause ends only when the pile is empty", () => {
    const rng = rngFrom(81);
    let run = newStudyRun(bigQuiz, "k", emptyMastery(), rng);
    let store = emptyMastery();
    const decide = missFirst(PILE_LIMIT);
    const counts: Record<string, number> = {};
    let sawUnlock = false;
    for (let guard = 0; run.phase === "section" && guard < 500; guard++) {
      const qid = run.current!.qid;
      counts[qid] = (counts[qid] ?? 0) + 1;
      const wasLocked = run.locked;
      [run, store] = step(run, store, decide(qid, counts[qid]), rng, bigQuiz);
      if (wasLocked && !run.locked) {
        expect(run.pile).toHaveLength(0);
        expect(run.notice).toBe("unlocked");
        sawUnlock = true;
      }
      if (run.locked) expect(run.pile.length).toBeGreaterThan(0);
    }
    expect(sawUnlock).toBe(true);
  });

  it("a question that hits the cap leaves the pile, so the pause can't trap you", () => {
    const rng = rngFrom(90);
    const never = new Set(["l1", "l2", "l3", "l4", "l5", "l6", "l7", "l8", "l9", "l10", "l11", "l12", "l13", "l14"]);
    const res = playPhase(newStudyRun(bigQuiz, "k", emptyMastery(), rng), emptyMastery(), (qid) => !never.has(qid), rng, bigQuiz);
    expect(res.run.phase).toBe("checkpoint");
    expect(res.run.shaky).toHaveLength(14);
    expect(Object.values(res.counts).every((n) => n === MAX_ASKS_PER_SESSION)).toBe(true);
  });

  it(`fewer than ${PILE_LIMIT} misses never pause, and misses still come back among new questions`, () => {
    const rng = rngFrom(95);
    const res = playPhase(newStudyRun(bigQuiz, "k", emptyMastery(), rng), emptyMastery(), missFirst(PILE_LIMIT - 2), rng, bigQuiz);
    expect(res.everLocked).toBe(false);
    const firstRelearn = res.log.findIndex((l) => l.kind === "relearn");
    expect(res.log.slice(firstRelearn + 1).some((l) => l.kind === "new")).toBe(true);
  });
});

describe("unsure (right, but flagged as a guess)", () => {
  const correct = { misses: 0, hintsShown: 0, hintsAsked: 0, status: "correct" as const, eliminated: [] };

  it("classifies attempts", () => {
    expect(attemptOutcome(correct)).toBe("clean");
    expect(attemptOutcome({ ...correct, unsure: true })).toBe("unsure");
    expect(attemptOutcome({ ...correct, misses: 1, unsure: true })).toBe("miss");
    expect(attemptOutcome({ ...correct, hintsAsked: 1 })).toBe("miss");
    expect(attemptOutcome({ ...correct, status: "revealed" })).toBe("miss");
  });

  it("neither builds nor breaks a streak, and un-masters the question", () => {
    let store = recordAttempt(emptyMastery(), "a1", "miss");
    store = recordAttempt(store, "a1", "clean");
    store = recordAttempt(store, "a1", "unsure");
    expect(store.questions.a1).toMatchObject({ streak: 1, attempts: 3, mastered: false, everMissed: true });

    let fresh = recordAttempt(emptyMastery(), "b1", "clean");
    expect(fresh.questions.b1.mastered).toBe(true);
    fresh = recordAttempt(fresh, "b1", "unsure");
    expect(fresh.questions.b1).toMatchObject({ mastered: false, everMissed: false });
  });

  it("a guess followed by a confident right answer masters a never-missed question", () => {
    let store = recordAttempt(emptyMastery(), "a1", "unsure");
    expect(store.questions.a1.mastered).toBe(false);
    store = recordAttempt(store, "a1", "clean");
    expect(store.questions.a1.mastered).toBe(true);
  });

  it(`unsure questions come back but never pause new questions, even ${PILE_LIMIT + 1} of them`, () => {
    for (let seed = 100; seed < 120; seed++) {
      const rng = rngFrom(seed);
      const guessed = new Set<string>();
      const decide: Decide = (qid, n) => {
        if (n === 1 && guessed.size < PILE_LIMIT + 1) {
          guessed.add(qid);
          return "unsure";
        }
        return true;
      };
      const res = playPhase(newStudyRun(bigQuiz, "k", emptyMastery(), rng), emptyMastery(), decide, rng, bigQuiz);
      expect(res.everLocked).toBe(false);
      for (const id of guessed) {
        // The guess, then the 2 clean answers a multiple-choice question needs (not counting
        // asks as a spacer, once it's mastered, between repeats of another question).
        expect(res.log.filter((l) => l.qid === id && l.kind !== "spacer")).toHaveLength(1 + GUESSABLE_STREAK);
        expect(res.store.questions[id].mastered).toBe(true);
      }
      expect(res.run.phase).toBe("checkpoint");
    }
  });

  it("marks the pile entry as unsure, and a later miss turns it into a normal one", () => {
    const rng = rngFrom(130);
    let run = newStudyRun(bigQuiz, "k", emptyMastery(), rng);
    let store = emptyMastery();
    const target = run.current!.qid;
    [run, store] = step(run, store, "unsure", rng, bigQuiz);
    expect(run.pile).toEqual([expect.objectContaining({ qid: target, unsure: true })]);
    for (let guard = 0; run.current!.qid !== target && guard < 50; guard++) [run, store] = step(run, store, true, rng, bigQuiz);
    expect(run.current!.qid).toBe(target);
    [run, store] = step(run, store, false, rng, bigQuiz);
    const entry = run.pile.find((p) => p.qid === target)!;
    expect(entry.unsure).toBeUndefined();
  });
});

describe("saved sessions", () => {
  it("rejects a session saved by the old version", () => {
    const run = newStudyRun(quiz, "k", emptyMastery(), rngFrom(1));
    expect(isValidRun(run, quiz)).toBe(true);
    const old = { ...run, version: undefined, queue: [] } as unknown as StudyRun;
    expect(isValidRun(old, quiz)).toBe(false);
  });
});

describe("adding questions to a session in progress", () => {
  const withAdded = (q: Quiz, extra: ChoiceQuestion[], sections = q.sections): Quiz => ({ ...q, sections, questions: [...q.questions, ...extra] });

  it("mixes new questions for the current section into what's left of it", () => {
    const rng = rngFrom(30);
    let run = newStudyRun(quiz, "k", emptyMastery(), rng);
    let store = emptyMastery();
    [run, store] = step(run, store, true, rng);
    const bigger = withAdded(quiz, [choice("a5", "A"), choice("a6", "A"), choice("b9", "B")]);
    const next = addToStudyRun(run, bigger, store, ["a5", "a6", "b9"], [], rng);
    expect(isValidRun(next, bigger)).toBe(true);
    const ids = upcoming(next).map((i) => i.qid);
    expect(ids).toContain("a5");
    expect(ids).toContain("a6");
    expect(ids).not.toContain("b9");
    const res = playPhase(next, store, allClean, rng, bigger);
    expect(res.run.phase).toBe("checkpoint");
    expect(res.asked).toEqual(expect.arrayContaining(["a5", "a6"]));
    // Later sections pick their new questions up when they start.
    const sectionB = nextSection(res.run, bigger, res.store, rng);
    expect(upcoming(sectionB).map((i) => i.qid)).toContain("b9");
  });

  it("puts new questions first in the final review", () => {
    const rng = rngFrom(31);
    let run = newStudyRun(quiz, "k", emptyMastery(), rng);
    let store = emptyMastery();
    // a1 is never answered right, so it's still unmastered when the final review starts.
    for (let i = 0; i < 3; i++) {
      const res = playPhase(run, store, (qid) => qid !== "a1", rng);
      run = nextSection(res.run, quiz, res.store, rng);
      store = res.store;
    }
    expect(run.phase).toBe("final");
    const bigger = withAdded(quiz, [choice("c3", "C")]);
    const next = addToStudyRun(run, bigger, store, ["c3"], [], rng);
    expect(next.fresh[0].qid).toBe("c3");
    expect(next.fresh[0].kind).toBe("final");
  });

  it("adds a new section to the end of the order", () => {
    const rng = rngFrom(32);
    const run = newStudyRun(quiz, "k", emptyMastery(), rng);
    const bigger = withAdded(quiz, [choice("d1", "D")], [...quiz.sections, { id: "D", title: "Section D" }]);
    const next = addToStudyRun(run, bigger, emptyMastery(), ["d1"], [], rng);
    expect(next.sectionOrder).toEqual(["A", "B", "C", "D"]);
    expect(isValidRun(next, bigger)).toBe(true);
  });

  it("starts a changed question fresh, dropping its old choice shuffle", () => {
    const rng = rngFrom(33);
    const run = newStudyRun(quiz, "k", emptyMastery(), rng);
    const target = run.fresh[0];
    const shuffled: StudyRun = { ...run, fresh: [{ ...target, order: [3, 2, 1, 0], state: { ...target.state, hintsShown: 1 } }, ...run.fresh.slice(1)] };
    const edited: Quiz = { ...quiz, questions: quiz.questions.map((q) => (q.id === target.qid ? { ...q, choices: (q as ChoiceQuestion).choices.slice(0, 2) } : q)) };
    const next = addToStudyRun(shuffled, edited, emptyMastery(), [], [target.qid], rng);
    expect(next.fresh[0].order).toBeUndefined();
    expect(next.fresh[0].state.hintsShown).toBe(0);
    expect(next.fresh.length).toBe(run.fresh.length);
  });
});

describe("mastery fades between sessions", () => {
  const H = 60 * 60 * 1000;
  const t0 = new Date(2026, 11, 1, 12).getTime();
  /** Masters every question in `ids` at time `t` (a clean answer on a never-missed question you can't guess). */
  const masterAll = (store: MasteryStore, ids: string[], t: number) => ids.reduce((s, id) => recordAttempt(s, id, "clean", { now: t }), store);
  const allIds = quiz.questions.map((q) => q.id);

  it("skips questions that are mastered and not due, and leaves out sections with nothing to ask", () => {
    let store = masterAll(emptyMastery(), allIds, t0);
    store = recordAttempt(store, "a2", "miss", { now: t0 });
    const run = newStudyRun(quiz, "k", store, rngFrom(200), t0 + H);
    expect(run.sectionOrder).toEqual(["A"]);
    expect(upcoming(run).map((i) => i.qid)).toEqual(["a2"]);
  });

  it("asks due questions again as reviews, with their choices shuffled", () => {
    const store = masterAll(emptyMastery(), allIds, t0);
    const run = newStudyRun(quiz, "k", store, rngFrom(201), t0 + 25 * H);
    expect(run.sectionOrder).toEqual(["A", "B", "C"]);
    const items = upcoming(run);
    expect(items.map((i) => i.qid).sort()).toEqual(["a1", "a2", "a3", "a4"]);
    expect(items.every((i) => i.kind === "review" && i.order)).toBe(true);
  });

  it("one clean review re-masters a due question; a miss sends it back to the pile", () => {
    const rng = rngFrom(202);
    const now = t0 + 25 * H;
    let store = masterAll(emptyMastery(), allIds, t0);
    let run = newStudyRun(quiz, "k", store, rng, now);
    const first = run.current!.qid;
    const cur = run.current!;
    // Answer the first review wrong (revealed), the rest cleanly.
    const missed = { ...cur, state: { ...cur.state, status: "revealed" as const, misses: 1 } };
    store = recordAttempt(store, first, "miss", { now, guessable: true });
    run = advance({ ...run, current: missed }, quiz, store, rng, now);
    expect(run.pile.map((p) => p.qid)).toEqual([first]);
    const second = run.current!.qid;
    store = recordAttempt(store, second, "clean", { now, guessable: true });
    run = advance({ ...run, current: { ...run.current!, state: { ...run.current!.state, status: "correct" } } }, quiz, store, rng, now);
    expect(run.pile.map((p) => p.qid)).not.toContain(second);
    expect(isMastered(getMastery(store, second), null, now)).toBe(true);
  });

  it("orders sections: still learning, then most due, then untried; skipped when all mastered", () => {
    let store = masterAll(emptyMastery(), ["a1", "a2", "a3", "a4", "b1", "b2"], t0); // A all mastered
    store = masterAll(store, ["b3"], t0 + 30 * H); // B: b1, b2 due at t0 + 1 day; b3 not yet
    store = recordAttempt(store, "c1", "miss", { now: t0 }); // C still being learned
    // 25 hours on: A all due (4), B 2 due, C learning.
    expect(orderSections(quiz, store, t0 + 25 * H)).toEqual(["C", "A", "B"]);
    // 2 hours on: nothing due yet, so A and B are left out.
    expect(orderSections(quiz, store, t0 + 2 * H)).toEqual(["C"]);
  });

  it("the final review asks only questions that aren't mastered", () => {
    // On the real clock, since playing the section records attempts at the current time.
    const rng = rngFrom(203);
    let store = masterAll(emptyMastery(), ["b1", "b2", "b3", "c1", "c2"], Date.now());
    let run = newStudyRun(quiz, "k", store, rng);
    expect(run.sectionOrder).toEqual(["A"]);
    // Miss a1 on every ask so it ends the section unmastered; the rest come out clean.
    const res = playPhase(run, store, (qid) => qid !== "a1", rng);
    store = res.store;
    run = nextSection(res.run, quiz, store, rng);
    expect(run.phase).toBe("final");
    expect(upcoming(run).map((i) => i.qid)).toEqual(["a1"]);
  });

  it("a session with nothing to ask ends right away", () => {
    const store = masterAll(emptyMastery(), allIds, t0);
    const run = newStudyRun(quiz, "k", store, rngFrom(204), t0 + H);
    expect(run.phase).toBe("done");
    expect(run.current).toBeNull();
  });

  it("with an exam date, everything comes due the day before", () => {
    const store = setExamDate(masterAll(emptyMastery(), allIds, t0), "2026-12-04");
    expect(newStudyRun(quiz, "k", store, rngFrom(205), t0 + H).phase).toBe("done");
    const eve = new Date(2026, 11, 3, 0, 1).getTime();
    expect(orderSections(quiz, store, eve)).toEqual(["A", "B", "C"]);
  });
});

describe("flagged-only sessions", () => {
  it("only asks the questions in scope, and drops sections with none of them", () => {
    const only = ["a2", "c1"];
    const scoped = scopeQuiz(quiz, only);
    expect(scoped.sections.map((s) => s.id)).toEqual(["A", "C"]);
    const rng = rngFrom(11);
    let run = newScopedRun(quiz, "k", emptyMastery(), only, rng);
    expect(run.only).toEqual(only);
    expect(run.sectionOrder).toEqual(["A", "C"]);
    const seen = new Set<string>();
    let store = emptyMastery();
    for (let guard = 0; run.phase !== "done" && guard < 50; guard++) {
      if (run.phase === "checkpoint") {
        run = nextSection(run, scoped, store, rng);
        continue;
      }
      const res = playPhase(run, store, allClean, rng, scoped);
      res.asked.forEach((id) => seen.add(id));
      run = res.run;
      store = res.store;
    }
    expect(run.phase).toBe("done");
    expect([...seen].sort()).toEqual(only);
    // Scope survives the whole session.
    expect(run.only).toEqual(only);
  });

  it("is the whole set when no scope is given", () => {
    expect(scopeQuiz(quiz)).toBe(quiz);
    expect(newScopedRun(quiz, "k", emptyMastery(), undefined, rngFrom(1)).only).toBeUndefined();
  });
});

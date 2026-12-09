import { describe, expect, it } from "vitest";
import { grade, runScore } from "./grading";
import { autoMark, buildExam, convert, correctAnswerText, itemResult, toMark, eligibleFormats, examAvailability, examOutcomes, examToRun, isValidExam, scaffoldFor, scoreExam, typable, type ExamConfig, type ExamFormat } from "./exam";
import { emptyMastery, recordAttempt } from "./mastery";
import type { Question, Quiz, TrueFalseQuestion } from "./types";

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

const quiz: Quiz = {
  title: "T",
  sections: [
    { id: "a", title: "A" },
    { id: "b", title: "B" },
  ],
  questions: [
    { id: "c1", section: "a", type: "choice", prompt: "Which stage has cliques?", choices: [{ text: "Forming", correct: true }, { text: "Norming" }, { text: "Storming" }] },
    { id: "c2", section: "a", type: "choice", prompt: "Pick", choices: [{ text: "Quality (specific quality requirement)", correct: true }, { text: "Functional" }] },
    { id: "c3", section: "a", type: "choice", prompt: "Which of the following is right?", choices: [{ text: "X", correct: true }, { text: "Y" }] },
    { id: "c4", section: "b", type: "choice", prompt: "Long", choices: [{ text: "Providing criteria for requirements completeness and pertinence", correct: true }, { text: "No" }] },
    { id: "c5", section: "b", type: "choice", prompt: "Which?", choices: [{ text: "All of the above", correct: true }, { text: "No" }] },
    { id: "m1", section: "b", type: "multi", prompt: "Select", choices: [{ text: "P", correct: true }, { text: "Q", correct: true }, { text: "R" }] },
    { id: "tf", section: "b", type: "truefalse", prompt: "Sky is blue", answer: true },
    { id: "n1", section: "b", type: "number", prompt: "How many?", answer: 8, mistakes: [{ match: [7], feedback: "" }] },
    { id: "t1", section: "a", type: "text", prompt: "Name it", answer: "Elicitation", accept: ["requirements elicitation"] },
  ],
};
const byId = new Map(quiz.questions.map((q) => [q.id, q]));
const Q = (id: string) => byId.get(id) as Question;

describe("eligibility", () => {
  it("lets short choice answers be typed", () => {
    expect(eligibleFormats(Q("c1"), quiz)).toEqual(["choice", "truefalse", "blank", "short"]);
  });
  it("keeps long answers, 'all of the above' and 'which of the following' out of typed formats", () => {
    for (const id of ["c3", "c4", "c5"]) expect(eligibleFormats(Q(id), quiz)).toEqual(["choice", "truefalse"]);
    expect(typable("All of the above", "x")).toBe(false);
  });
  it("handles the other source types", () => {
    expect(eligibleFormats(Q("m1"), quiz)).toEqual(["choice", "truefalse"]);
    expect(eligibleFormats(Q("tf"), quiz)).toEqual(["choice", "truefalse", "short"]);
    expect(eligibleFormats(Q("n1"), quiz)).toEqual(["choice", "truefalse", "short"]);
    expect(eligibleFormats(Q("t1"), quiz)).toEqual(["choice", "truefalse", "blank", "short"]);
  });
});

describe("conversion", () => {
  it("true/false: the answer matches whether the proposed choice is correct", () => {
    for (let s = 0; s < 40; s++) {
      const { shown } = convert(Q("c1"), "truefalse", quiz, rngFrom(s));
      const tf = shown as TrueFalseQuestion;
      expect(tf.type).toBe("truefalse");
      expect(tf.prompt.includes("**Forming**")).toBe(tf.answer);
    }
    for (let s = 0; s < 20; s++) {
      const tf = convert(Q("m1"), "truefalse", quiz, rngFrom(s)).shown as TrueFalseQuestion;
      expect(/\*\*(P|Q)\*\*/.test(tf.prompt)).toBe(tf.answer);
    }
  });

  it("multiple choice from text and number has the answer once plus 2+ distinct distractors", () => {
    for (const id of ["t1", "n1"]) {
      for (let s = 0; s < 10; s++) {
        const shown = convert(Q(id), "choice", quiz, rngFrom(s)).shown;
        if (shown.type !== "choice") throw new Error("expected choice");
        expect(shown.choices.filter((c) => c.correct)).toHaveLength(1);
        expect(shown.choices.length).toBeGreaterThanOrEqual(3);
        expect(new Set(shown.choices.map((c) => c.text)).size).toBe(shown.choices.length);
      }
    }
  });

  it("short answer accepts the answer without its parenthetical, and rejects wrong text", () => {
    const shown = convert(Q("c2"), "short", quiz, rngFrom(1)).shown;
    expect(grade(shown, "quality").correct).toBe(true);
    expect(grade(shown, "Quality (specific quality requirement)").correct).toBe(true);
    expect(grade(shown, "functional").correct).toBe(false);
    const t = convert(Q("t1"), "short", quiz, rngFrom(1)).shown;
    expect(grade(t, "requirements elicitation").correct).toBe(true);
  });

  it("fill in the blank shows first letters", () => {
    const { shown, scaffold } = convert(Q("c1"), "blank", quiz, rngFrom(1));
    expect(scaffold).toBe("F _ _ _ _ _ _");
    expect(grade(shown, "forming").correct).toBe(true);
    expect(convert(Q("c2"), "blank", quiz, rngFrom(1)).scaffold).toBe("Q _ _ _ _ _ _");
    expect(scaffoldFor("Inverse relationship")).toBe("I _ _ _ _ _ _   r _ _ _ _ _ _ _ _ _ _ _");
  });
});

const cfg = (over: Partial<ExamConfig> = {}): ExamConfig => ({ sections: ["a", "b"], formats: ["choice", "truefalse", "blank", "short"], count: 99, shuffle: true, ...over });

describe("buildExam", () => {
  it("keeps to the picked sections, formats and count", () => {
    const run = buildExam(quiz, "k", cfg({ sections: ["a"], formats: ["short"], count: 2 }), "Exam", rngFrom(3));
    expect(run.items).toHaveLength(2);
    for (const it of run.items) {
      expect(Q(it.qid).section).toBe("a");
      expect(it.format).toBe("short");
    }
    // c1, c2, t1 graded automatically; c3 ("which of the following") self-graded.
    expect(examAvailability(quiz, cfg({ sections: ["a"], formats: ["short"] }))).toMatchObject({ available: 4, selfGraded: 1 });
    expect(examAvailability(quiz, cfg({ sections: ["a"], formats: ["blank"] })).available).toBe(3);
  });

  it("balances formats", () => {
    const run = buildExam(quiz, "k", cfg({ formats: ["choice", "truefalse"] }), "Exam", rngFrom(5));
    const counts: Partial<Record<ExamFormat, number>> = {};
    for (const it of run.items) counts[it.format] = (counts[it.format] ?? 0) + 1;
    expect(run.items).toHaveLength(quiz.questions.length);
    expect(Math.abs((counts.choice ?? 0) - (counts.truefalse ?? 0))).toBeLessThanOrEqual(1);
  });

  it("keeps file order when not shuffling, and respects ids", () => {
    const run = buildExam(quiz, "k", cfg({ shuffle: false, ids: ["t1", "c1"] }), "Retry", rngFrom(2));
    expect(run.items.map((i) => i.qid)).toEqual(["c1", "t1"]);
    expect(isValidExam(run, quiz)).toBe(true);
    expect(isValidExam(run, { ...quiz, questions: quiz.questions.filter((q) => q.id !== "t1") })).toBe(false);
  });

  it("can skip mastered questions", () => {
    let store = emptyMastery();
    store = recordAttempt(store, "t1", "clean", { guessable: false });
    const run = buildExam(quiz, "k", cfg({ ids: ["t1", "c1"], unmasteredOnly: true }), "Exam", rngFrom(2), store);
    expect(run.items.map((i) => i.qid)).toEqual(["c1"]);
  });
});

describe("scoring", () => {
  it("blank and wrong both score zero, and feed mastery as misses", () => {
    const run = buildExam(quiz, "k", cfg({ shuffle: false, ids: ["c1", "c2", "t1"], formats: ["short"] }), "Exam", rngFrom(1));
    run.answers = { 0: "forming", 1: "nope" };
    expect(scoreExam(run)).toEqual(["correct", "wrong", "blank"]);
    const r = examToRun(run);
    expect(runScore(r)).toEqual({ points: 1, answered: 2, total: 3 });
    expect(examOutcomes(run, new Set())).toEqual([
      { qid: "c1", outcome: "clean", guessable: false },
      { qid: "c2", outcome: "miss", guessable: false },
      { qid: "t1", outcome: "miss", guessable: false },
    ]);
    expect(examOutcomes(run, new Set(["c1"]))[0].outcome).toBe("unsure");
  });

  it("marks true/false and multiple choice as guessable", () => {
    const run = buildExam(quiz, "k", cfg({ ids: ["c1"], formats: ["truefalse"] }), "Exam", rngFrom(1));
    expect(examOutcomes(run, new Set())[0].guessable).toBe(true);
  });
});

describe("self-graded short answer", () => {
  const shortOnly: ExamConfig = { sections: ["a", "b"], formats: ["short"], count: 99, shuffle: false };

  it("asks every question when short answer is picked, self-grading the ones it can't check", () => {
    const { available, selfGraded } = examAvailability(quiz, shortOnly);
    expect(available).toBe(quiz.questions.length);
    // c3, c4, c5 (long / "which of the following") and m1 (select all).
    expect(selfGraded).toBe(4);
    const exam = buildExam(quiz, "k", shortOnly, "Exam", rngFrom(1));
    const self = exam.items.filter((it) => it.selfGrade).map((it) => it.qid).sort();
    expect(self).toEqual(["c3", "c4", "c5", "m1"]);
    const m1 = exam.items.find((it) => it.qid === "m1")!;
    expect(m1.shown.type).toBe("text");
    expect(m1.shown.type === "text" && m1.shown.answer).toBe("P · Q");
  });

  it("prefers an automatically graded format when one is picked", () => {
    const exam = buildExam(quiz, "k", { ...shortOnly, formats: ["choice", "short"] }, "Exam", rngFrom(2));
    expect(exam.items.some((it) => it.selfGrade)).toBe(false);
  });

  it("types true/false questions and grades them automatically", () => {
    const exam = buildExam(quiz, "k", shortOnly, "Exam", rngFrom(3));
    const tf = exam.items.find((it) => it.qid === "tf")!;
    expect(tf.selfGrade).toBeUndefined();
    expect(itemResult(tf, "true")).toBe("correct");
    expect(itemResult(tf, "yes")).toBe("correct");
    expect(itemResult(tf, "false")).toBe("wrong");
  });

  it("scores self-graded items by the learner's mark, pre-marking exact matches as right", () => {
    const exam = buildExam(quiz, "k", { ...shortOnly, ids: ["c4"] }, "Exam", rngFrom(4));
    const item = exam.items[0];
    expect(item.selfGrade).toBe(true);
    expect(itemResult(item, undefined, true)).toBe("blank");
    expect(itemResult(item, "something", true)).toBe("correct");
    expect(itemResult(item, "something", false)).toBe("wrong");
    expect(itemResult(item, "something")).toBe("wrong");
    expect(autoMark(item, "providing criteria for requirements completeness and pertinence")).toBe(true);
    expect(autoMark(item, "criteria")).toBeUndefined();

    const answered = { ...exam, answers: { 0: "criteria" }, submitted: true, marks: { 0: true } };
    expect(toMark(answered)).toEqual([0]);
    expect(scoreExam(answered)).toEqual(["correct"]);
    expect(examOutcomes(answered, new Set())[0]).toMatchObject({ outcome: "clean", guessable: false });
  });

  it("limits the exam to ids within the picked sections", () => {
    expect(examAvailability(quiz, { ...shortOnly, sections: ["a"], ids: ["c1", "m1"] }).available).toBe(1);
  });

  it("writes out the right answer for every question type", () => {
    expect(correctAnswerText(Q("c1"))).toBe("Forming");
    expect(correctAnswerText(Q("m1"))).toBe("P · Q");
    expect(correctAnswerText(Q("tf"))).toBe("True");
    expect(correctAnswerText(Q("n1"))).toBe("8");
    expect(correctAnswerText(Q("t1"))).toBe("Elicitation");
  });
});

import { describe, expect, it } from "vitest";
import { freshState, overrideMiss, questionScore } from "./grading";
import { attemptOutcome, isClean } from "./study";
import type { QuestionState } from "./types";

const missed = (misses: number, extra: Partial<QuestionState> = {}): QuestionState => ({
  ...freshState(),
  misses,
  hintsShown: misses,
  feedback: "Not quite. Try again.",
  ...extra,
});

describe("overrideMiss", () => {
  it("turns a single miss into a clean first try", () => {
    const s = overrideMiss(missed(1, { eliminated: [2], final: 2 }));
    expect(s.status).toBe("correct");
    expect(s.misses).toBe(0);
    expect(s.feedback).toBeUndefined();
    expect(s.overridden).toBe(1);
    expect(questionScore(s)).toBe(1);
    expect(isClean(s)).toBe(true);
    expect(attemptOutcome(s)).toBe("clean");
  });

  it("only undoes the most recent miss", () => {
    const s = overrideMiss(missed(2));
    expect(s.status).toBe("correct");
    expect(s.misses).toBe(1);
    expect(questionScore(s)).toBeCloseTo(0.7);
    expect(isClean(s)).toBe(false);
  });

  it("fixes a revealed answer", () => {
    const s = overrideMiss(missed(1, { status: "revealed" }));
    expect(s.status).toBe("correct");
    expect(questionScore(s)).toBe(1);
  });

  it("restores full credit after a misclick then a right retry", () => {
    const s = overrideMiss({ ...missed(1), status: "correct", feedback: undefined, final: 1 });
    expect(s.misses).toBe(0);
    expect(s.final).toBe(1);
    expect(questionScore(s)).toBe(1);
  });

  it("keeps crossed-out choices, the typed answer and asked hints", () => {
    const s = overrideMiss(missed(1, { eliminated: [0], final: "mitocondria", hintsAsked: 1 }));
    expect(s.eliminated).toEqual([0]);
    expect(s.final).toBe("mitocondria");
    expect(s.hintsAsked).toBe(1);
    expect(isClean(s)).toBe(false);
  });

  it("does nothing without a miss", () => {
    const s = freshState();
    expect(overrideMiss(s)).toBe(s);
  });

  it("keeps an unsure flag so flagged questions still count as unsure", () => {
    expect(attemptOutcome({ ...overrideMiss(missed(1)), unsure: true })).toBe("unsure");
  });
});

import { describe, expect, it } from "vitest";
import { foldOverlay, mergeAddition, overlayFor, parseAddition } from "./library";
import type { ChoiceQuestion, Quiz } from "./types";

const q = (id: string, section: string, prompt = id): ChoiceQuestion => ({
  id,
  section,
  type: "choice",
  prompt,
  hints: ["one", "two"],
  explanation: "because",
  choices: [{ text: "right", correct: true }, { text: "wrong", feedback: "no" }],
});

const base: Quiz = {
  title: "Base",
  sections: [{ id: "A", title: "Section A", review: "Review A." }],
  questions: [q("a1", "A"), q("a2", "A")],
};

describe("parseAddition", () => {
  it("accepts {questions}, a whole file, and a bare array", () => {
    expect(parseAddition(JSON.stringify({ questions: [q("a3", "A")] })).addition?.questions).toHaveLength(1);
    const whole = parseAddition(JSON.stringify({ ...base, title: "Other" })).addition!;
    expect(whole.questions).toHaveLength(2);
    expect(whole.sections).toHaveLength(1);
    expect(parseAddition(JSON.stringify([q("a3", "A")])).addition?.sections).toEqual([]);
  });

  it("explains bad input", () => {
    expect(parseAddition("").errors[0]).toMatch(/Paste JSON/);
    expect(parseAddition('{"questions": [1,]}').errors[0]).toMatch(/Not valid JSON/);
    expect(parseAddition('{"sections": []}').errors[0]).toMatch(/"questions" array/);
    expect(parseAddition("[]").errors[0]).toMatch(/no questions/);
    expect(parseAddition("42").errors[0]).toMatch(/Expected a JSON object/);
  });
});

describe("mergeAddition", () => {
  it("appends new questions and replaces changed ones in place", () => {
    const r = mergeAddition(base, { sections: [], questions: [q("a2", "A", "reworded"), q("a3", "A")] });
    expect(r.errors).toEqual([]);
    expect(r.added).toEqual(["a3"]);
    expect(r.updated).toEqual(["a2"]);
    expect(r.quiz.questions.map((x) => x.id)).toEqual(["a1", "a2", "a3"]);
    expect(r.quiz.questions[1].prompt).toBe("reworded");
  });

  it("ignores questions that haven't changed", () => {
    const r = mergeAddition(base, { sections: [], questions: [q("a1", "A")] });
    expect(r.added).toEqual([]);
    expect(r.updated).toEqual([]);
  });

  it("adds new sections", () => {
    const r = mergeAddition(base, { sections: [{ id: "B", title: "Section B", review: "Review B." }], questions: [q("b1", "B")] });
    expect(r.errors).toEqual([]);
    expect(r.newSections).toEqual(["B"]);
  });

  it("rejects a question in a section that doesn't exist, and repeated ids", () => {
    expect(mergeAddition(base, { sections: [], questions: [q("z1", "Z")] }).errors.join(" ")).toMatch(/section "Z"/);
    expect(mergeAddition(base, { sections: [], questions: [q("a3", "A"), q("a3", "A", "x")] }).errors.join(" ")).toMatch(/"a3" appears twice/);
  });

  it("reports only the format notes the addition brings in", () => {
    const bare: ChoiceQuestion = { ...q("a3", "A"), hints: undefined, explanation: undefined };
    const r = mergeAddition(base, { sections: [], questions: [bare] });
    expect(r.errors).toEqual([]);
    expect(r.warnings.length).toBeGreaterThan(0);
    expect(r.warnings.every((w) => w.includes("a3"))).toBe(true);
  });
});

describe("bundled-set overlay", () => {
  it("keeps edits of file questions, but lets the file win for questions it later gains", () => {
    let o = foldOverlay(base, { sections: [], questions: [], editedQuestions: [], editedSections: [] }, { sections: [], questions: [q("a1", "A", "edited"), q("a9", "A", "mine")] });
    expect(o.editedQuestions).toEqual(["a1"]);
    // Later the file itself gains a9.
    const newer: Quiz = { ...base, questions: [...base.questions, q("a9", "A", "from file")] };
    const applied = overlayFor(newer, o);
    expect(applied.questions.map((x) => x.prompt)).toEqual(["edited"]);
    const merged = mergeAddition(newer, applied).quiz;
    expect(merged.questions.find((x) => x.id === "a9")?.prompt).toBe("from file");
    expect(merged.questions.find((x) => x.id === "a1")?.prompt).toBe("edited");
    // Adding the same id again updates the overlay copy instead of duplicating it.
    o = foldOverlay(base, o, { sections: [], questions: [q("a9", "A", "mine v2")] });
    expect(o.questions.filter((x) => x.id === "a9")).toHaveLength(1);
  });
});

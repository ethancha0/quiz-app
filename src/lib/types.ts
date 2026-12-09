// The .quiz.json format. See QUIZ_FORMAT.md for the full reference.

export type Choice = { text: string; correct?: boolean; feedback?: string };
export type Mistake = { match: (string | number)[]; feedback: string };

type Base = {
  id: string;
  section: string;
  prompt: string;
  hints?: string[];
  explanation?: string;
  /** Optional: shared scenario text shown above the prompt. */
  context?: string;
  /** Optional: where the question comes from, shown under the explanation. */
  source?: string;
};

export type ChoiceQuestion = Base & { type: "choice"; choices: Choice[] };
export type MultiQuestion = Base & { type: "multi"; choices: Choice[] };
export type TrueFalseQuestion = Base & {
  type: "truefalse";
  answer: boolean;
  feedback?: { true?: string; false?: string };
};
export type NumberQuestion = Base & {
  type: "number";
  answer: number;
  tolerance?: number;
  unit?: string;
  mistakes?: Mistake[];
};
export type TextQuestion = Base & {
  type: "text";
  answer: string;
  accept?: string[];
  mistakes?: Mistake[];
};

export type Question = ChoiceQuestion | MultiQuestion | TrueFalseQuestion | NumberQuestion | TextQuestion;
export type Section = { id: string; title: string; review?: string };
export type Quiz = { title: string; description?: string; sections: Section[]; questions: Question[] };

/** What the learner submitted: a choice index, several indexes, true/false, or typed text. */
export type Answer = number | number[] | boolean | string;

export type QuestionState = {
  /** Wrong submissions so far. */
  misses: number;
  /** How many hints are visible. */
  hintsShown: number;
  /** Hints the learner asked for (wrong answers reveal hints for free). */
  hintsAsked: number;
  status: "open" | "correct" | "revealed";
  /** Choice indexes already tried and wrong (crossed out). */
  eliminated: number[];
  feedback?: string;
  /** The learner's final answer, kept so the card can be re-rendered. */
  final?: Answer;
  /** Study mode: the question was flagged as unsure when this attempt was scored. */
  unsure?: boolean;
  /** Misses the learner overrode with "I was right" (misclicks, typos). */
  overridden?: number;
};

export type Run = {
  quizKey: string;
  label: string;
  questionIds: string[];
  index: number;
  states: Record<string, QuestionState>;
  finished: boolean;
};

export type LibraryEntry = {
  key: string;
  quiz: Quiz;
  origin: "bundled" | "uploaded";
  fileName: string;
  warnings: string[];
};

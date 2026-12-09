// Exam mode: a one-shot test with no feedback until it's submitted. The learner picks the sections and
// the question formats; any question that can be turned into a picked format is asked that way
// (a multiple-choice question can become true/false, short answer or fill in the blank).

import { grade, normalizeText, parseNumber, freshState } from "./grading";
import { isMastered, getMastery, examStart, type MasteryStore, type Outcome } from "./mastery";
import { shuffle, type Rng } from "./study";
import type { Answer, ChoiceQuestion, Question, QuestionState, Quiz, Run, TextQuestion, TrueFalseQuestion } from "./types";

export type ExamFormat = "choice" | "truefalse" | "blank" | "short";
export const EXAM_FORMATS: { id: ExamFormat; label: string; hint: string }[] = [
  { id: "choice", label: "Multiple choice", hint: "Pick one (or select all that apply)" },
  { id: "truefalse", label: "True / false", hint: "Is the proposed answer right?" },
  { id: "blank", label: "Fill in the blank", hint: "Type it, with the first letters shown" },
  { id: "short", label: "Short answer", hint: "Type the answer from memory" },
];

export type ExamConfig = {
  sections: string[];
  formats: ExamFormat[];
  /** How many questions to ask (capped at what's available). */
  count: number;
  shuffle: boolean;
  /** Limits the exam to these questions (retry rounds); sections are ignored when set. */
  ids?: string[];
  /** Only questions not mastered right now, or due for review. */
  unmasteredOnly?: boolean;
};

export type ExamItem = {
  qid: string;
  format: ExamFormat;
  /** The question as asked (converted to `format`); graded with grade(). */
  shown: Question;
  /** Fill in the blank: the answer with letters hidden, e.g. "F _ _ _ _ _ _". */
  scaffold?: string;
  /** Short answer the app can't grade (select-all, long answers): the learner marks it after submitting. */
  selfGrade?: boolean;
};

export type ExamRun = {
  quizKey: string;
  label: string;
  config: ExamConfig;
  items: ExamItem[];
  /** Answers by item index. */
  answers: Record<number, Answer>;
  index: number;
  submitted: boolean;
  /** After submitting: stepping through the questions with right answers shown. */
  reviewing: boolean;
  /** Self-graded items: the learner's own verdict, by item index. */
  marks?: Record<number, boolean>;
  /** Scored and counted toward mastery. Submitted exams saved before self-grading existed lack it (treat as true). */
  finalized?: boolean;
};

export type ItemResult = "correct" | "wrong" | "blank";

// ---------- eligibility ----------

const MAX_TYPED_WORDS = 5;
const MAX_TYPED_CHARS = 40;

const correctChoice = (q: ChoiceQuestion) => q.choices.find((c) => c.correct);

/** A correct answer short and self-contained enough to type from memory. */
export function typable(text: string, prompt: string): boolean {
  const t = text.trim();
  if (!t || t.length > MAX_TYPED_CHARS || t.split(/\s+/).length > MAX_TYPED_WORDS) return false;
  if (/^(all|none|both|neither)\b/i.test(t) || /\b[a-d] and [a-d]\b/i.test(t)) return false;
  // "Which of the following…" only makes sense with the options in front of you.
  if (/\bof the following\b/i.test(prompt)) return false;
  return !!normalizeText(t);
}

/** Text answer for a typed format, or null if the question can't be typed. */
function typedAnswer(q: Question): string | null {
  if (q.type === "text") return q.answer;
  if (q.type === "choice") {
    const c = correctChoice(q);
    return c && typable(c.text, q.prompt) ? c.text : null;
  }
  return null;
}

/** Plausible wrong answers for a number question: listed mistakes, then nearby values. */
function numberDistractors(q: Extract<Question, { type: "number" }>): number[] {
  const tol = Math.max(q.tolerance ?? 0, 1e-9);
  const out: number[] = [];
  const add = (n: number | null) => {
    if (n === null || !Number.isFinite(n) || Math.abs(n - q.answer) <= tol || out.some((x) => Math.abs(x - n) <= tol)) return;
    out.push(Number(n.toPrecision(10)));
  };
  for (const m of q.mistakes ?? []) for (const x of m.match) add(typeof x === "number" ? x : parseNumber(String(x), q.unit));
  const a = q.answer;
  const step = Number.isInteger(a) ? 1 : Math.abs(a) < 1 ? 0.1 : 0.5;
  [a * 2, a + step, a - step, a / 2, a * 10, a + 2 * step].forEach(add);
  return out;
}

/** Plausible wrong answers for a text question: its listed mistakes, then other short answers in the set (same section first). */
function textDistractors(q: TextQuestion, quiz: Quiz): string[] {
  const taken = new Set([q.answer, ...(q.accept ?? [])].map(normalizeText));
  const out: string[] = [];
  const add = (s: string) => {
    const n = normalizeText(s);
    if (!n || taken.has(n)) return;
    taken.add(n);
    out.push(s);
  };
  for (const m of q.mistakes ?? []) for (const x of m.match) if (typeof x === "string") add(x);
  const others = (sameSection: boolean) =>
    quiz.questions
      .filter((o) => o.id !== q.id && (o.section === q.section) === sameSection)
      .map(typedAnswer)
      .filter((s): s is string => !!s);
  [...others(true), ...others(false)].forEach(add);
  return out;
}

/** The right answer as plain text: for the question list and for checking a self-graded answer. */
export function correctAnswerText(q: Question): string {
  switch (q.type) {
    case "choice":
      return correctChoice(q)?.text ?? "";
    case "multi":
      return q.choices
        .filter((c) => c.correct)
        .map((c) => c.text)
        .join(" · ");
    case "truefalse":
      return q.answer ? "True" : "False";
    case "number":
      return fmtNumber(q.answer, q.unit);
    case "text":
      return q.answer;
  }
}

/** The formats a question can be asked in (and graded automatically). */
export function eligibleFormats(q: Question, quiz: Quiz): ExamFormat[] {
  switch (q.type) {
    case "choice": {
      const typed = typedAnswer(q) !== null;
      return ["choice", "truefalse", ...(typed ? (["blank", "short"] as const) : [])];
    }
    case "multi":
      return ["choice", "truefalse"];
    case "truefalse":
      // Already two options, so it also counts as multiple choice; typed as "true" or "false".
      return ["choice", "truefalse", "short"];
    case "number":
      return numberDistractors(q).length >= 2 ? ["choice", "truefalse", "short"] : ["truefalse", "short"];
    case "text": {
      const d = textDistractors(q, quiz).length;
      return [...(d >= 2 ? (["choice"] as const) : []), ...(d >= 1 ? (["truefalse"] as const) : []), "blank", "short"];
    }
  }
}

// ---------- conversion ----------

const fmtNumber = (n: number, unit?: string) => `${n}${unit ? ` ${unit}` : ""}`;

/** Also accept the answer without a trailing "(…)" note, e.g. "Quality (specific quality requirement)" → "Quality". */
function acceptVariants(answer: string, accept: string[] = []): string[] {
  const out = [...accept];
  const stripped = answer.replace(/\s*\([^)]*\)\s*$/, "").trim();
  if (stripped && stripped !== answer.trim()) out.push(stripped);
  return out;
}

/** First letter of each word shown, the rest blanked: "Inverse relationship" → "I _ _ _ _ _ _   r _ _ …". */
export function scaffoldFor(answer: string): string {
  return answer
    .trim()
    .split(/\s+/)
    .map((w) => {
      let seenLetter = false;
      return Array.from(w)
        .map((ch) => {
          if (!/[\p{L}\p{N}]/u.test(ch)) return ch;
          if (!seenLetter) {
            seenLetter = true;
            return ch;
          }
          return "_";
        })
        .join(" ");
    })
    .join("   ");
}

const proposal = (prompt: string, proposed: string, lead = "Proposed answer") => `${prompt}\n\n${lead}: **${proposed}**`;

const TRUE_WORDS = ["t", "yes", "y"];
const FALSE_WORDS = ["f", "no", "n"];

/** A typed question the learner grades themselves: the right answer is shown next to theirs after submitting. */
function selfGraded(q: Question): { shown: TextQuestion; selfGrade: true } {
  const prompt = q.type === "multi" ? `${q.prompt}\n\n*(Name all the correct answers.)*` : q.prompt;
  return {
    shown: { id: q.id, section: q.section, explanation: q.explanation, context: q.context, source: q.source, prompt, type: "text", answer: correctAnswerText(q) },
    selfGrade: true,
  };
}

/** The question as it will be asked in `format`. Call only with a format from eligibleFormats(), or with selfGrade for "short". */
export function convert(q: Question, format: ExamFormat, quiz: Quiz, rng: Rng, selfGrade = false): { shown: Question; scaffold?: string; selfGrade?: true } {
  if (selfGrade) return selfGraded(q);
  const base = { id: q.id, section: q.section, explanation: q.explanation, context: q.context, source: q.source };
  switch (format) {
    case "choice": {
      if (q.type === "choice" || q.type === "multi") return { shown: { ...q, hints: undefined, choices: shuffle(q.choices, rng) } };
      if (q.type === "truefalse") return { shown: { ...q, hints: undefined } };
      if (q.type === "number") {
        const options = [q.answer, ...shuffle(numberDistractors(q), rng).slice(0, 3)];
        const choices = shuffle(options.map((n, i) => ({ text: fmtNumber(n, q.unit), correct: i === 0 })), rng);
        return { shown: { ...base, prompt: q.prompt, type: "choice", choices } };
      }
      if (q.type === "text") {
        const options = [q.answer, ...shuffle(textDistractors(q, quiz), rng).slice(0, 3)];
        const choices = shuffle(options.map((t, i) => ({ text: t, correct: i === 0 })), rng);
        return { shown: { ...base, prompt: q.prompt, type: "choice", choices } };
      }
      break;
    }
    case "truefalse": {
      if (q.type === "truefalse") return { shown: { ...q, hints: undefined, feedback: undefined } };
      const tf = (prompt: string, answer: boolean): { shown: TrueFalseQuestion } => ({ shown: { ...base, prompt, type: "truefalse", answer } });
      if (q.type === "choice") {
        const right = correctChoice(q)!;
        const wrong = q.choices.filter((c) => !c.correct);
        const truthful = rng() < 0.5 || wrong.length === 0;
        const pick = truthful ? right : wrong[Math.floor(rng() * wrong.length)];
        return tf(proposal(q.prompt, pick.text), truthful);
      }
      if (q.type === "multi") {
        const pick = q.choices[Math.floor(rng() * q.choices.length)];
        return tf(proposal(q.prompt, pick.text, "Is this one of the correct answers?"), !!pick.correct);
      }
      if (q.type === "number") {
        const d = numberDistractors(q);
        const truthful = rng() < 0.5 || d.length === 0;
        const n = truthful ? q.answer : d[Math.floor(rng() * Math.min(d.length, 3))];
        return tf(proposal(q.prompt, fmtNumber(n, q.unit)), truthful);
      }
      if (q.type === "text") {
        const d = textDistractors(q, quiz);
        const truthful = rng() < 0.5 || d.length === 0;
        return tf(proposal(q.prompt, truthful ? q.answer : d[Math.floor(rng() * Math.min(d.length, 3))]), truthful);
      }
      break;
    }
    case "short":
    case "blank": {
      if (q.type === "number" && format === "short") return { shown: { ...q, hints: undefined, mistakes: undefined } };
      if (q.type === "truefalse" && format === "short") {
        const answer = q.answer ? "True" : "False";
        return { shown: { ...base, prompt: `${q.prompt}\n\n*(True or false?)*`, type: "text", answer, accept: q.answer ? TRUE_WORDS : FALSE_WORDS } };
      }
      const answer = typedAnswer(q);
      if (answer === null) break;
      const accept = acceptVariants(answer, q.type === "text" ? q.accept : undefined);
      const shown: TextQuestion = { ...base, prompt: q.prompt, type: "text", answer, accept };
      // The scaffold uses the shortest accepted form, so an optional "(…)" note isn't spelled out.
      const short = answer.replace(/\s*\([^)]*\)\s*$/, "").trim() || answer;
      return format === "blank" ? { shown, scaffold: scaffoldFor(short) } : { shown };
    }
  }
  throw new Error(`Question ${q.id} can't be asked as ${format}.`);
}

// ---------- building an exam ----------

/**
 * The questions that fit, each with the picked formats it can be asked in. A question with no
 * automatically graded option is still asked as short answer (if picked), self-graded.
 */
function pool(quiz: Quiz, config: Pick<ExamConfig, "sections" | "formats" | "ids" | "unmasteredOnly">, store?: MasteryStore, now = Date.now()) {
  const ids = config.ids ? new Set(config.ids) : null;
  const sections = new Set(config.sections);
  const examAt = store ? examStart(store) : null;
  const short = config.formats.includes("short");
  return quiz.questions
    .filter((q) => (ids ? ids.has(q.id) && sections.has(q.section) : sections.has(q.section)))
    .filter((q) => !(config.unmasteredOnly && store && isMastered(getMastery(store, q.id), examAt, now)))
    .map((q) => {
      const options = eligibleFormats(q, quiz).filter((f) => config.formats.includes(f));
      return options.length === 0 && short ? { q, options: ["short"] as ExamFormat[], selfGrade: true } : { q, options, selfGrade: false };
    })
    .filter((x) => x.options.length > 0);
}

/** How many questions fit these choices, and how many each section contributes. */
export function examAvailability(quiz: Quiz, config: Pick<ExamConfig, "sections" | "formats" | "ids" | "unmasteredOnly">, store?: MasteryStore, now = Date.now()) {
  const fit = pool(quiz, config, store, now);
  const bySection: Record<string, number> = {};
  for (const { q } of fit) bySection[q.section] = (bySection[q.section] ?? 0) + 1;
  const selfGraded = fit.filter((x) => x.selfGrade).length;
  return { available: fit.length, bySection, selfGraded };
}

/**
 * Picks the questions and gives each one a format. Questions with fewer possible formats choose first,
 * each taking the least-used of its options so far (ties at random), so the mix stays balanced.
 */
export function buildExam(quiz: Quiz, quizKey: string, config: ExamConfig, label = "Exam", rng: Rng = Math.random, store?: MasteryStore, now = Date.now()): ExamRun {
  const fit = pool(quiz, config, store, now);
  const count = Math.max(0, Math.min(config.count, fit.length));
  const picked = shuffle(fit, rng).slice(0, count);

  const used: Record<ExamFormat, number> = { choice: 0, truefalse: 0, blank: 0, short: 0 };
  const formatOf = new Map<string, ExamFormat>();
  for (const { q, options } of shuffle(picked, rng).sort((a, b) => a.options.length - b.options.length)) {
    const least = Math.min(...options.map((f) => used[f]));
    const ties = options.filter((f) => used[f] === least);
    const f = ties[Math.floor(rng() * ties.length)];
    used[f]++;
    formatOf.set(q.id, f);
  }

  const fileOrder = new Map(quiz.questions.map((q, i) => [q.id, i]));
  const ordered = config.shuffle ? picked : [...picked].sort((a, b) => fileOrder.get(a.q.id)! - fileOrder.get(b.q.id)!);
  const items = ordered.map(({ q, selfGrade }) => {
    const format = formatOf.get(q.id)!;
    return { qid: q.id, format, ...convert(q, format, quiz, rng, selfGrade) };
  });
  return { quizKey, label, config, items, answers: {}, index: 0, submitted: false, reviewing: false };
}

/** A saved exam is usable only if every question is still in the set. */
export function isValidExam(run: ExamRun | null, quiz: Quiz): run is ExamRun {
  if (!run || !Array.isArray(run.items) || run.items.length === 0) return false;
  const ids = new Set(quiz.questions.map((q) => q.id));
  return run.items.every((it) => ids.has(it.qid) && it.shown);
}

// ---------- scoring ----------

export function isBlank(a: Answer | undefined): boolean {
  if (a === undefined || a === null) return true;
  if (typeof a === "string") return !a.trim();
  if (Array.isArray(a)) return a.length === 0;
  return false;
}

/** A self-graded answer that matches the right answer word for word starts out marked right. */
export function autoMark(item: ExamItem, answer: Answer | undefined): boolean | undefined {
  if (!item.selfGrade || isBlank(answer) || item.shown.type !== "text") return undefined;
  return normalizeText(String(answer)) === normalizeText(item.shown.answer) ? true : undefined;
}

/** Self-graded items the learner answered: these need a right/wrong mark before the exam is scored. */
export const toMark = (run: ExamRun): number[] => run.items.flatMap((it, i) => (it.selfGrade && !isBlank(run.answers[i]) ? [i] : []));

export const isFinalized = (run: ExamRun): boolean => run.submitted && run.finalized !== false;

export function itemResult(item: ExamItem, answer: Answer | undefined, mark?: boolean): ItemResult {
  if (isBlank(answer)) return "blank";
  if (item.selfGrade) return (mark ?? autoMark(item, answer)) ? "correct" : "wrong";
  const g = grade(item.shown, answer!);
  return g.correct ? "correct" : "wrong";
}

export const scoreExam = (run: ExamRun): ItemResult[] => run.items.map((it, i) => itemResult(it, run.answers[i], run.marks?.[i]));

/** The exam as a finished Run (right → correct, wrong → revealed, blank → not answered), so Results, sectionStats and runScore can be reused. */
export function examToRun(run: ExamRun): Run {
  const results = scoreExam(run);
  const states: Record<string, QuestionState> = {};
  run.items.forEach((it, i) => {
    // Blank answers stay open, so Results counts them as not answered (they still score 0).
    if (results[i] === "blank") return;
    states[it.qid] = { ...freshState(), status: results[i] === "correct" ? "correct" : "revealed", final: run.answers[i] };
  });
  return { quizKey: run.quizKey, label: run.label, questionIds: run.items.map((it) => it.qid), index: 0, states, finished: true };
}

/** What each answer means for mastery: right is clean (unsure if flagged), wrong or blank is a miss. */
export function examOutcomes(run: ExamRun, flagged: Set<string>): { qid: string; outcome: Outcome; guessable: boolean }[] {
  const results = scoreExam(run);
  return run.items.map((it, i) => ({
    qid: it.qid,
    outcome: results[i] !== "correct" ? "miss" : flagged.has(it.qid) ? "unsure" : "clean",
    guessable: !it.selfGrade && (it.shown.type === "choice" || it.shown.type === "truefalse"),
  }));
}

/** The learner's answer as text, for review. */
export function answerLabel(q: Question, a: Answer | undefined): string {
  if (isBlank(a)) return "(blank)";
  if (q.type === "choice") return q.choices[a as number]?.text ?? "(blank)";
  if (q.type === "multi") return (a as number[]).map((i) => q.choices[i]?.text).join(" · ");
  if (q.type === "truefalse") return a ? "True" : "False";
  return String(a);
}

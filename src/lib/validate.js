// Validates a parsed .quiz.json object.
// Plain JS (with JSDoc types) so both the app and `npm run check` can use it without a build step.
// Errors stop a quiz from loading. Warnings are shown but the quiz still plays.

export const QUESTION_TYPES = ["choice", "multi", "truefalse", "number", "text"];

const isStr = (v) => typeof v === "string" && v.trim().length > 0;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * @param {unknown} data
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function validateQuiz(data) {
  const errors = [];
  const warnings = [];
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { errors: ["The file must contain a JSON object with title, sections and questions."], warnings };
  }
  const quiz = /** @type {any} */ (data);

  if (!isStr(quiz.title)) errors.push("Missing \"title\".");
  if (quiz.description !== undefined && typeof quiz.description !== "string") errors.push("\"description\" must be a string.");

  const sectionIds = new Set();
  if (!Array.isArray(quiz.sections) || quiz.sections.length === 0) {
    errors.push("\"sections\" must be a non-empty array.");
  } else {
    quiz.sections.forEach((s, i) => {
      const where = `sections[${i}]`;
      if (!s || typeof s !== "object") return errors.push(`${where} must be an object.`);
      if (!isStr(s.id)) errors.push(`${where} is missing "id".`);
      else if (sectionIds.has(s.id)) errors.push(`Section id "${s.id}" is used twice.`);
      else sectionIds.add(s.id);
      if (!isStr(s.title)) errors.push(`${where} ("${s.id ?? "?"}") is missing "title".`);
      if (!isStr(s.review)) warnings.push(`Section "${s.id ?? i}" has no "review" note for the results page.`);
    });
  }

  const usedSections = new Set();
  const questionIds = new Set();
  if (!Array.isArray(quiz.questions) || quiz.questions.length === 0) {
    errors.push("\"questions\" must be a non-empty array.");
  } else {
    quiz.questions.forEach((q, i) => {
      const label = q && isStr(q.id) ? `Question "${q.id}"` : `questions[${i}]`;
      if (!q || typeof q !== "object") return errors.push(`${label} must be an object.`);
      if (!isStr(q.id)) errors.push(`${label} is missing "id".`);
      else if (questionIds.has(q.id)) errors.push(`Question id "${q.id}" is used twice.`);
      else questionIds.add(q.id);

      if (!isStr(q.section)) errors.push(`${label} is missing "section".`);
      else if (sectionIds.size && !sectionIds.has(q.section)) errors.push(`${label} uses section "${q.section}", which isn't in "sections".`);
      else usedSections.add(q.section);

      if (!isStr(q.prompt)) errors.push(`${label} is missing "prompt".`);
      if (q.context !== undefined && typeof q.context !== "string") errors.push(`${label}: "context" must be a string.`);
      if (q.source !== undefined && typeof q.source !== "string") errors.push(`${label}: "source" must be a string.`);

      if (q.hints !== undefined && (!Array.isArray(q.hints) || !q.hints.every(isStr))) errors.push(`${label}: "hints" must be an array of strings.`);
      const hints = Array.isArray(q.hints) ? q.hints.filter(isStr) : [];
      if (hints.length < 2) warnings.push(`${label} has ${hints.length} hint${hints.length === 1 ? "" : "s"} (2–3 recommended).`);
      if (!isStr(q.explanation)) warnings.push(`${label} has no "explanation".`);

      if (!QUESTION_TYPES.includes(q.type)) {
        errors.push(`${label} has type "${q.type}". Use one of: ${QUESTION_TYPES.join(", ")}.`);
        return;
      }

      if (q.type === "choice" || q.type === "multi") {
        if (!Array.isArray(q.choices) || q.choices.length < 2) {
          errors.push(`${label} needs at least 2 "choices".`);
          return;
        }
        let correct = 0;
        q.choices.forEach((c, j) => {
          if (!c || !isStr(c.text)) errors.push(`${label}: choice ${j + 1} is missing "text".`);
          if (c && c.correct === true) correct++;
          else if (c && !isStr(c.feedback)) warnings.push(`${label}: wrong choice ${j + 1} has no "feedback".`);
        });
        if (q.type === "choice" && correct !== 1) errors.push(`${label} is "choice" but has ${correct} correct options (needs exactly 1; use "multi" for several).`);
        if (q.type === "multi" && correct < 2) errors.push(`${label} is "multi" but has ${correct} correct option${correct === 1 ? "" : "s"} (needs 2 or more; use "choice" for one).`);
      }

      if (q.type === "truefalse") {
        if (typeof q.answer !== "boolean") errors.push(`${label}: "answer" must be true or false (no quotes).`);
        if (q.feedback !== undefined && (typeof q.feedback !== "object" || q.feedback === null)) errors.push(`${label}: "feedback" must be an object like {"true": "...", "false": "..."}.`);
      }

      if (q.type === "number") {
        if (!isNum(q.answer)) errors.push(`${label}: "answer" must be a plain number (no quotes, units or commas).`);
        if (q.tolerance !== undefined && (!isNum(q.tolerance) || q.tolerance < 0)) errors.push(`${label}: "tolerance" must be a number ≥ 0.`);
        if (q.unit !== undefined && typeof q.unit !== "string") errors.push(`${label}: "unit" must be a string.`);
      }

      if (q.type === "text") {
        if (!isStr(q.answer)) errors.push(`${label}: "answer" must be a non-empty string.`);
        if (q.accept !== undefined && (!Array.isArray(q.accept) || !q.accept.every(isStr))) errors.push(`${label}: "accept" must be an array of strings.`);
        if (isStr(q.answer)) {
          const ans = q.answer.toLowerCase();
          if (hints.some((h) => h.toLowerCase().includes(ans))) warnings.push(`${label}: a hint contains the answer "${q.answer}" word for word.`);
        }
      }

      if ((q.type === "number" || q.type === "text") && q.mistakes !== undefined) {
        const ok = Array.isArray(q.mistakes) && q.mistakes.every((m) => m && Array.isArray(m.match) && m.match.every((x) => typeof x === "string" || isNum(x)) && isStr(m.feedback));
        if (!ok) errors.push(`${label}: "mistakes" must look like [{"match": ["..."], "feedback": "..."}].`);
      }
    });
  }

  sectionIds.forEach((id) => {
    if (!usedSections.has(id)) warnings.push(`Section "${id}" has no questions.`);
  });

  return { errors, warnings };
}

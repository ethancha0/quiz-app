import { validateQuiz } from "./validate.js";
import { load, save, remove } from "./store";
import { loadMastery } from "./mastery";
import { addToStudyRun, isValidRun, type StudyRun } from "./study";
import { isValidExam, type ExamRun } from "./exam";
import type { LibraryEntry, Question, Quiz, Run, Section } from "./types";

export type BrokenFile = { fileName: string; errors: string[] };

const slug = (s: string) =>
  s.toLowerCase().replace(/\.quiz\.json$|\.json$/i, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "quiz";

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36).slice(0, 6);
}

/** Parses JSON text, with a plain-language error for the usual hand-editing mistakes. */
function parseJson(text: string): { data?: unknown; error?: string } {
  try {
    return { data: JSON.parse(text.replace(/^﻿/, "")) };
  } catch (e) {
    return { error: `Not valid JSON: ${(e as Error).message}. Check for trailing commas, comments or curly quotes.` };
  }
}

// ---------- adding questions to an existing set ----------

/** New or changed sections and questions for a set. Matching ids replace; new ids are appended. */
export type Addition = { sections: Section[]; questions: Question[] };

/** Saved per bundled set ("additions:<key>"). `edited*` hold ids that were already in the file when changed. */
type Overlay = Addition & { editedQuestions: string[]; editedSections: string[] };

/**
 * Accepts `{ "sections"?: [...], "questions": [...] }`, a whole .quiz.json (title and description are
 * ignored), or a bare array of questions. The questions themselves are checked by mergeAddition.
 */
export function parseAddition(text: string): { addition?: Addition; errors: string[] } {
  if (!text.trim()) return { errors: ["Paste JSON or choose a file."] };
  const { data, error } = parseJson(text.trim());
  if (error) return { errors: [error] };
  let addition: Addition;
  if (Array.isArray(data)) addition = { sections: [], questions: data };
  else if (data && typeof data === "object") {
    const d = data as Record<string, unknown>;
    if (!Array.isArray(d.questions)) return { errors: ['Expected a "questions" array, like {"questions": [ ... ]}.'] };
    if (d.sections !== undefined && !Array.isArray(d.sections)) return { errors: ['"sections" must be an array.'] };
    addition = { sections: (d.sections as Section[] | undefined) ?? [], questions: d.questions as Question[] };
  } else return { errors: ['Expected a JSON object like {"questions": [ ... ]} or an array of questions.'] };
  if (addition.questions.length === 0) return { errors: ["There are no questions to add."] };
  return { addition, errors: [] };
}

export type MergeResult = {
  quiz: Quiz;
  /** Ids of questions that weren't in the set. */
  added: string[];
  /** Ids of questions that were in the set and changed. */
  updated: string[];
  newSections: string[];
  errors: string[];
  /** Format notes the addition introduced (notes the set already had are left out). */
  warnings: string[];
};

const idOf = (x: unknown): string | null => (x && typeof x === "object" && typeof (x as { id?: unknown }).id === "string" ? (x as { id: string }).id : null);

function dupes(items: unknown[], what: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of items.map(idOf)) {
    if (id === null) continue;
    if (seen.has(id)) out.push(`${what} id "${id}" appears twice in what you're adding.`);
    seen.add(id);
  }
  return out;
}

/** Replaces items with a matching id in place and appends the rest. Returns which ids were new or changed. */
function upsert<T>(base: T[], incoming: T[]): { items: T[]; added: string[]; changed: string[] } {
  const items = [...base];
  const added: string[] = [];
  const changed: string[] = [];
  for (const x of incoming) {
    const id = idOf(x);
    const i = id === null ? -1 : items.findIndex((y) => idOf(y) === id);
    if (i < 0) {
      items.push(x);
      if (id !== null) added.push(id);
    } else if (JSON.stringify(items[i]) !== JSON.stringify(x)) {
      items[i] = x;
      changed.push(id as string);
    }
  }
  return { items, added, changed };
}

/** Merges an addition into a set and checks the result with the same rules as a whole file. */
export function mergeAddition(base: Quiz, add: Addition): MergeResult {
  const s = upsert(base.sections, add.sections);
  const q = upsert(base.questions, add.questions);
  const quiz: Quiz = { ...base, sections: s.items, questions: q.items };
  const v = validateQuiz(quiz);
  const had = new Set(validateQuiz(base).warnings);
  return {
    quiz,
    added: q.added,
    updated: q.changed,
    newSections: s.added,
    errors: [...dupes(add.sections, "Section"), ...dupes(add.questions, "Question"), ...v.errors],
    warnings: v.warnings.filter((w) => !had.has(w)),
  };
}

const emptyOverlay = (): Overlay => ({ sections: [], questions: [], editedQuestions: [], editedSections: [] });

function loadOverlay(key: string): Overlay {
  const o = load<Partial<Overlay> | null>("additions:" + key, null);
  if (!o || !Array.isArray(o.questions)) return emptyOverlay();
  return {
    sections: Array.isArray(o.sections) ? o.sections : [],
    questions: o.questions,
    editedQuestions: Array.isArray(o.editedQuestions) ? o.editedQuestions : [],
    editedSections: Array.isArray(o.editedSections) ? o.editedSections : [],
  };
}

/**
 * The part of an overlay that still applies to the file. Something the learner added whose id the
 * file now has too was added to the file itself, so the file's version wins; edits of file questions still apply.
 */
export function overlayFor(file: Quiz, o: Overlay): Addition {
  const fileQ = new Set(file.questions.map((q) => q.id));
  const fileS = new Set(file.sections.map((s) => s.id));
  return {
    sections: o.sections.filter((s) => !fileS.has(s.id) || o.editedSections.includes(s.id)),
    questions: o.questions.filter((q) => !fileQ.has(q.id) || o.editedQuestions.includes(q.id)),
  };
}

/** Folds a new addition into a bundled set's saved overlay. */
export function foldOverlay(file: Quiz, o: Overlay, add: Addition): Overlay {
  const fileQ = new Set(file.questions.map((q) => q.id));
  const fileS = new Set(file.sections.map((s) => s.id));
  const addIds = (list: string[], ids: (string | null)[], inFile: Set<string>) => [...new Set([...list, ...ids.filter((id): id is string => id !== null && inFile.has(id))])];
  return {
    sections: upsert(o.sections, add.sections).items,
    questions: upsert(o.questions, add.questions).items,
    editedSections: addIds(o.editedSections, add.sections.map(idOf), fileS),
    editedQuestions: addIds(o.editedQuestions, add.questions.map(idOf), fileQ),
  };
}

// ---------- loading sets ----------

// Every *.quiz.json in /quizzes is bundled into the build. Add a file there, push, and Vercel redeploys with it.
const bundledFiles = import.meta.glob("../../quizzes/*.quiz.json", { eager: true, import: "default" }) as Record<string, unknown>;
const bundledByKey = new Map<string, Quiz>();

export function loadBundled(): { entries: LibraryEntry[]; broken: BrokenFile[] } {
  const entries: LibraryEntry[] = [];
  const broken: BrokenFile[] = [];
  for (const [path, data] of Object.entries(bundledFiles).sort(([a], [b]) => a.localeCompare(b))) {
    const fileName = path.split("/").pop() ?? path;
    const { errors, warnings } = validateQuiz(data);
    if (errors.length) {
      broken.push({ fileName, errors });
      continue;
    }
    const key = "b-" + slug(fileName);
    const file = data as Quiz;
    bundledByKey.set(key, file);
    const extra = overlayFor(file, loadOverlay(key));
    if (!extra.sections.length && !extra.questions.length) {
      entries.push({ key, quiz: file, origin: "bundled", fileName, warnings });
      continue;
    }
    const merged = mergeAddition(file, extra);
    if (merged.errors.length) {
      // The file changed underneath the learner's additions: keep the set playable and say why they're missing.
      const note = `Questions you added in this browser couldn't be applied after the file changed: ${merged.errors[0]}`;
      entries.push({ key, quiz: file, origin: "bundled", fileName, warnings: [note, ...warnings] });
    } else entries.push({ key, quiz: merged.quiz, origin: "bundled", fileName, warnings: validateQuiz(merged.quiz).warnings });
  }
  return { entries, broken };
}

type StoredUpload = { key: string; fileName: string; quiz: Quiz };

export function loadUploaded(): LibraryEntry[] {
  const stored = load<StoredUpload[]>("uploads", []);
  return stored.flatMap((u) => {
    const { errors, warnings } = validateQuiz(u.quiz);
    return errors.length ? [] : [{ key: u.key, quiz: u.quiz, origin: "uploaded" as const, fileName: u.fileName, warnings }];
  });
}

export function saveUploaded(entries: LibraryEntry[]): void {
  save(
    "uploads",
    entries.filter((e) => e.origin === "uploaded").map(({ key, fileName, quiz }) => ({ key, fileName, quiz }))
  );
}

export function forgetProgress(key: string): void {
  remove("run:" + key);
  remove("best:" + key);
  remove("mastery:" + key);
  remove("study:" + key);
  remove("study-flagged:" + key);
  remove("run-flagged:" + key);
  remove("exam:" + key);
  remove("exam-settings:" + key);
  remove("additions:" + key);
}

/**
 * Adds or updates questions in a set. A bundled set keeps the change as an overlay in this browser;
 * for an uploaded set the caller saves the returned entry with saveUploaded. Progress is kept.
 */
export function applyAddition(entry: LibraryEntry, add: Addition): { entry?: LibraryEntry; result: MergeResult } {
  const result = mergeAddition(entry.quiz, add);
  if (result.errors.length) return { result };
  if (entry.origin === "bundled") {
    const file = bundledByKey.get(entry.key) ?? entry.quiz;
    save("additions:" + entry.key, foldOverlay(file, loadOverlay(entry.key), add));
  }
  reconcileProgress(entry.key, result.quiz, result.added, result.updated);
  return { entry: { ...entry, quiz: result.quiz, warnings: validateQuiz(result.quiz).warnings }, result };
}

/**
 * Brings saved runs up to date after questions were added or changed. Only call it while no player
 * is open (players keep their run in memory and would save over this).
 */
export function reconcileProgress(key: string, quiz: Quiz, added: string[], updated: string[]): void {
  const run = load<Run | null>("run:" + key, null);
  if (run && Array.isArray(run.questionIds) && !run.finished) {
    const have = new Set(run.questionIds);
    const questionIds = run.label === "Full set" ? [...run.questionIds, ...added.filter((id) => !have.has(id))] : run.questionIds;
    // A changed question is asked again: its old answer may not fit its new choices or answer.
    const states = Object.fromEntries(Object.entries(run.states ?? {}).filter(([id]) => !updated.includes(id)));
    save("run:" + key, { ...run, questionIds, states });
  }

  // An exam in progress keeps its converted questions; drop it if any of them changed.
  const exam = load<ExamRun | null>("exam:" + key, null);
  if (exam && (!isValidExam(exam, quiz) || exam.items.some((it) => updated.includes(it.qid)))) remove("exam:" + key);

  const study = load<StudyRun | null>("study:" + key, null);
  if (isValidRun(study, quiz)) save("study:" + key, addToStudyRun(study, quiz, loadMastery(key), added, updated));
}

/** Reads a dropped or picked file. Uploading the same quiz again replaces the old copy (same key). */
export async function readQuizFile(file: File): Promise<{ entry?: LibraryEntry; errors: string[] }> {
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { errors: ["Couldn't read the file."] };
  }
  const { data, error } = parseJson(text);
  if (error) return { errors: [error] };
  const { errors, warnings } = validateQuiz(data);
  if (errors.length) return { errors };
  const quiz = data as Quiz;
  const key = "u-" + slug(quiz.title) + "-" + hash(quiz.title + file.name);
  return { entry: { key, quiz, origin: "uploaded", fileName: file.name, warnings }, errors: [] };
}

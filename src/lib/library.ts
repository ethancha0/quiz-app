import { validateQuiz } from "./validate.js";
import { load, save, remove } from "./store";
import type { LibraryEntry, Quiz } from "./types";

export type BrokenFile = { fileName: string; errors: string[] };

const slug = (s: string) =>
  s.toLowerCase().replace(/\.quiz\.json$|\.json$/i, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "quiz";

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36).slice(0, 6);
}

// Every *.quiz.json in /quizzes is bundled into the build. Add a file there, push, and Vercel redeploys with it.
const bundledFiles = import.meta.glob("../../quizzes/*.quiz.json", { eager: true, import: "default" }) as Record<string, unknown>;

export function loadBundled(): { entries: LibraryEntry[]; broken: BrokenFile[] } {
  const entries: LibraryEntry[] = [];
  const broken: BrokenFile[] = [];
  for (const [path, data] of Object.entries(bundledFiles).sort(([a], [b]) => a.localeCompare(b))) {
    const fileName = path.split("/").pop() ?? path;
    const { errors, warnings } = validateQuiz(data);
    if (errors.length) broken.push({ fileName, errors });
    else entries.push({ key: "b-" + slug(fileName), quiz: data as Quiz, origin: "bundled", fileName, warnings });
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
}

/** Reads a dropped or picked file. Uploading the same quiz again replaces the old copy (same key). */
export async function readQuizFile(file: File): Promise<{ entry?: LibraryEntry; errors: string[] }> {
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { errors: ["Couldn't read the file."] };
  }
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^﻿/, ""));
  } catch (e) {
    return { errors: [`Not valid JSON: ${(e as Error).message}. Check for trailing commas, comments or curly quotes.`] };
  }
  const { errors, warnings } = validateQuiz(data);
  if (errors.length) return { errors };
  const quiz = data as Quiz;
  const key = "u-" + slug(quiz.title) + "-" + hash(quiz.title + file.name);
  return { entry: { key, quiz, origin: "uploaded", fileName: file.name, warnings }, errors: [] };
}

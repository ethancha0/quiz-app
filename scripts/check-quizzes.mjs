// Validates every quizzes/*.quiz.json (or the files you pass) with the same rules the app uses.
// Usage: npm run check            → all files in /quizzes
//        npm run check -- my.quiz.json
import { readFileSync, readdirSync } from "node:fs";
import { join, basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { validateQuiz } from "../src/lib/validate.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const files = args.length
  ? args
  : readdirSync(join(root, "quizzes"))
      .filter((f) => f.endsWith(".quiz.json"))
      .map((f) => join(root, "quizzes", f));

let failed = 0;
for (const file of files) {
  let data;
  try {
    data = JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, ""));
  } catch (e) {
    console.log(`✗ ${basename(file)}: not valid JSON (${e.message})`);
    failed++;
    continue;
  }
  const { errors, warnings } = validateQuiz(data);
  const n = Array.isArray(data.questions) ? data.questions.length : 0;
  if (errors.length) {
    failed++;
    console.log(`✗ ${basename(file)}: ${errors.length} error(s)`);
    errors.forEach((e) => console.log(`    error: ${e}`));
  } else {
    console.log(`✓ ${basename(file)}: ${n} questions${warnings.length ? `, ${warnings.length} note(s)` : ""}`);
  }
  warnings.forEach((w) => console.log(`    note: ${w}`));
}
process.exit(failed ? 1 : 0);

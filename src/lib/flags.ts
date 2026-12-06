// Questions flagged as "unsure" (answered with an educated guess), per problem set.
// Shared by Study and Test, kept in localStorage "flags:<quizKey>" until the learner unflags them.

import { load, save } from "./store";

export function loadFlags(quizKey: string): string[] {
  const ids = load<unknown>("flags:" + quizKey, []);
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

export function saveFlags(quizKey: string, ids: string[]): void {
  save("flags:" + quizKey, ids);
}

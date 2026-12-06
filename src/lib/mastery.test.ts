import { describe, expect, it } from "vitest";
import {
  DAY,
  daysUntilExam,
  dueTime,
  emptyMastery,
  examStart,
  getMastery,
  GUESSABLE_STREAK,
  isDue,
  isMastered,
  nextMastery,
  nextReviewAt,
  recordAttempt,
  REVIEW_GAPS_DAYS,
  sectionMastery,
  setExamDate,
  STREAK_TO_MASTER,
  type MasteryStore,
  type QuestionMastery,
} from "./mastery";
import type { Quiz } from "./types";

/** Local noon on a given day of December 2026, so day math doesn't depend on the time zone. */
const dec = (day: number, hour = 12) => new Date(2026, 11, day, hour).getTime();
const blank: QuestionMastery = { streak: 0, attempts: 0, everMissed: false, mastered: false, lastSeen: 0 };

/** A record mastered at `t` (non-guessable, first clean answer). */
const masteredAt = (t: number) => nextMastery(blank, "clean", { now: t });

describe("becoming mastered", () => {
  it("a never-missed question you can't guess is mastered by one clean answer", () => {
    const m = masteredAt(dec(1));
    expect(m).toMatchObject({ mastered: true, streak: 1, level: 0, dueAt: dec(1) + DAY });
  });

  it(`a never-missed guessable question needs ${GUESSABLE_STREAK} clean answers`, () => {
    let m = nextMastery(blank, "clean", { now: dec(1), guessable: true });
    expect(m.mastered).toBe(false);
    m = nextMastery(m, "clean", { now: dec(1, 13), guessable: true });
    expect(m.mastered).toBe(true);
  });

  it(`after a miss, any question needs ${STREAK_TO_MASTER} clean answers in a row`, () => {
    for (const guessable of [true, false]) {
      let m = nextMastery(blank, "miss", { now: dec(1), guessable });
      for (let i = 1; i < STREAK_TO_MASTER; i++) {
        m = nextMastery(m, "clean", { now: dec(1, 12 + i), guessable });
        expect(m.mastered).toBe(false);
      }
      m = nextMastery(m, "clean", { now: dec(1, 20), guessable });
      expect(m.mastered).toBe(true);
    }
  });
});

describe("mastery fades", () => {
  it(`review gaps go ${REVIEW_GAPS_DAYS.join(", ")} days, then stay at the last`, () => {
    let m = masteredAt(dec(1));
    let t = dec(1);
    const gaps: number[] = [];
    for (let i = 0; i < REVIEW_GAPS_DAYS.length + 2; i++) {
      gaps.push(Math.round((m.dueAt! - t) / DAY));
      t = m.dueAt!;
      expect(isDue(m, null, t)).toBe(true);
      m = nextMastery(m, "clean", { now: t });
      expect(isMastered(m, null, t)).toBe(true);
    }
    expect(gaps).toEqual([...REVIEW_GAPS_DAYS, 14, 14]);
  });

  it("is mastered until the due time, then due (but still learned)", () => {
    const m = masteredAt(dec(1));
    expect(isMastered(m, null, dec(2) - 1)).toBe(true);
    expect(isDue(m, null, dec(2) - 1)).toBe(false);
    expect(isMastered(m, null, dec(2))).toBe(false);
    expect(isDue(m, null, dec(2))).toBe(true);
  });

  it("a clean answer before it's due doesn't move the review date or the gap", () => {
    const m = masteredAt(dec(1));
    const early = nextMastery(m, "clean", { now: dec(1, 18) });
    expect(early).toMatchObject({ mastered: true, level: 0, dueAt: m.dueAt, lastSeen: dec(1, 18) });
  });

  it("a miss on a due review un-masters it and resets the gap", () => {
    let m = masteredAt(dec(1));
    m = nextMastery(m, "clean", { now: dec(2) }); // level 1, due Dec 5
    m = nextMastery(m, "miss", { now: dec(5) });
    expect(m).toMatchObject({ mastered: false, streak: 0, level: 0, everMissed: true, dueAt: undefined });
  });

  it("an unsure answer un-masters it too", () => {
    const m = nextMastery(masteredAt(dec(1)), "unsure", { now: dec(1, 15) });
    expect(m).toMatchObject({ mastered: false, level: 0, dueAt: undefined });
  });

  it("reads records saved before reviews existed: due a day after they were last seen", () => {
    const old: QuestionMastery = { streak: 1, attempts: 1, everMissed: false, mastered: true, lastSeen: dec(1) };
    expect(dueTime(old, null, dec(1))).toBe(dec(2));
    expect(isMastered(old, null, dec(1, 20))).toBe(true);
    expect(isDue(old, null, dec(2))).toBe(true);
    // A clean answer before then keeps that due date, even though lastSeen moves.
    expect(nextMastery(old, "clean", { now: dec(1, 20) }).dueAt).toBe(dec(2));
    // A clean review once due starts the gaps properly.
    expect(nextMastery(old, "clean", { now: dec(2) })).toMatchObject({ level: 1, dueAt: dec(2) + 3 * DAY });
  });
});

describe("exam date", () => {
  const withExam = (date: string) => setExamDate(emptyMastery(), date);

  it("parses the date as local midnight and counts days to it", () => {
    const store = withExam("2026-12-10");
    expect(examStart(store)).toBe(new Date(2026, 11, 10).getTime());
    expect(daysUntilExam(store, dec(6))).toBe(4);
    expect(daysUntilExam(store, dec(10, 9))).toBe(0);
    expect(daysUntilExam(store, dec(12))).toBe(-2);
    expect(examStart(setExamDate(store, null))).toBeNull();
    expect(examStart({ ...emptyMastery(), examDate: "nonsense" })).toBeNull();
  });

  it("no review lands after the day before the exam", () => {
    const examAt = new Date(2026, 11, 10).getTime();
    const eve = examAt - DAY;
    let m = masteredAt(dec(1));
    m = nextMastery(m, "clean", { now: dec(2), examAt }); // normal gap 3 days: Dec 5
    m = nextMastery(m, "clean", { now: dec(5), examAt }); // normal gap 7 days: Dec 12, after the exam
    expect(m.dueAt).toBe(dec(12));
    expect(dueTime(m, examAt, dec(5))).toBe(eve);
    expect(isMastered(m, examAt, eve - 1)).toBe(true);
    expect(isDue(m, examAt, eve)).toBe(true);
  });

  it("the day before the exam, everything comes up once more", () => {
    const examAt = new Date(2026, 11, 10).getTime();
    const eve = examAt - DAY;
    // Mastered Dec 8 with a 1-day gap: due Dec 9 at noon normally, but the final pass starts at midnight.
    const m = masteredAt(dec(8));
    expect(isMastered(m, examAt, dec(8, 23))).toBe(true);
    expect(isDue(m, examAt, eve)).toBe(true);
    // Reviewed on the eve: no longer due, even though the next gap ends after the exam.
    const reviewed = nextMastery(m, "clean", { now: dec(9, 10), examAt });
    expect(isMastered(reviewed, examAt, dec(9, 22))).toBe(true);
    expect(isMastered(reviewed, examAt, dec(10, 8))).toBe(true);
  });

  it("is ignored once the exam day is over", () => {
    const examAt = new Date(2026, 11, 10).getTime();
    // Reviewed Dec 8 on the 7-day gap: normally due Dec 15.
    const m: QuestionMastery = { streak: 3, attempts: 3, everMissed: false, mastered: true, lastSeen: dec(8), level: 2, dueAt: dec(15) };
    // Before the exam it's capped to the day before.
    expect(dueTime(m, examAt, dec(8, 13))).toBe(examAt - DAY);
    // Once the exam day is over, the normal date applies again: not due straight after the exam.
    expect(dueTime(m, examAt, dec(11, 1))).toBe(dec(15));
    expect(isMastered(m, examAt, dec(11, 1))).toBe(true);
  });

  it("recordAttempt uses the store's exam date", () => {
    let store: MasteryStore = withExam("2026-12-10");
    store = recordAttempt(store, "q", "clean", { now: dec(2) });
    store = recordAttempt(store, "q", "clean", { now: dec(3) }); // review: level 1, gap 3 days
    store = recordAttempt(store, "q", "clean", { now: dec(6) }); // review: level 2, gap 7 days, capped to Dec 9
    expect(getMastery(store, "q").level).toBe(2);
    expect(dueTime(getMastery(store, "q"), examStart(store), dec(6))).toBe(new Date(2026, 11, 9).getTime());
  });
});

describe("summaries", () => {
  const quiz: Quiz = {
    title: "T",
    sections: [
      { id: "A", title: "A" },
      { id: "B", title: "B" },
    ],
    questions: [
      { id: "a1", section: "A", type: "number", prompt: "a1", answer: 1 },
      { id: "a2", section: "A", type: "number", prompt: "a2", answer: 2 },
      { id: "b1", section: "B", type: "number", prompt: "b1", answer: 3 },
    ],
  };

  it("counts mastered (not due) and due questions per section", () => {
    let store = recordAttempt(emptyMastery(), "a1", "clean", { now: dec(1) });
    store = recordAttempt(store, "a2", "clean", { now: dec(2) });
    store = recordAttempt(store, "b1", "miss", { now: dec(2) });
    const [a, b] = sectionMastery(quiz, store, dec(2, 13));
    expect(a).toMatchObject({ mastered: 1, due: 1, seen: 2, total: 2 });
    expect(b).toMatchObject({ mastered: 0, due: 0, seen: 1, total: 1 });
  });

  it("finds the next review time", () => {
    expect(nextReviewAt(quiz, emptyMastery(), dec(1))).toBeNull();
    let store = recordAttempt(emptyMastery(), "a1", "clean", { now: dec(3) });
    store = recordAttempt(store, "a2", "clean", { now: dec(2) });
    expect(nextReviewAt(quiz, store, dec(3))).toBe(dec(3));
  });
});

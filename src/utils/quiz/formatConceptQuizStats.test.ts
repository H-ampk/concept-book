import { describe, expect, it } from "vitest";
import { formatConceptQuizStats } from "./formatConceptQuizStats";
import {
  buildConceptQuizStatsMap,
  conceptQuizStatsDisplayMapFromStats,
  type ConceptQuizStats
} from "./getConceptQuizStats";

const stats = (lastAnsweredAt: string | null): ConceptQuizStats => ({
  conceptId: "concept-a",
  totalAttempts: lastAnsweredAt ? 4 : 0,
  correctAttempts: lastAnsweredAt ? 3 : 0,
  wrongAttempts: lastAnsweredAt ? 1 : 0,
  accuracy: lastAnsweredAt ? 75 : null,
  lastAnsweredAt
});

describe("formatConceptQuizStats", () => {
  const answeredOn = new Date(2026, 0, 1, 15, 0, 0);

  it("基準日が翌日になると最終学習の今日が昨日になる", () => {
    const value = stats(answeredOn.toISOString());
    const today = formatConceptQuizStats(value, answeredOn);
    const yesterday = formatConceptQuizStats(value, new Date(2026, 0, 2, 9, 0, 0));

    expect(today).toBe("正答率 75%　3勝1敗　最終学習: 今日");
    expect(yesterday).toBe("正答率 75%　3勝1敗　最終学習: 昨日");
    expect(value).toEqual(stats(answeredOn.toISOString()));
  });

  it("未学習の統計は基準日が変わっても未学習のまま", () => {
    const value = stats(null);
    expect(formatConceptQuizStats(value, answeredOn)).toBe("未学習");
    expect(formatConceptQuizStats(value, new Date(2026, 0, 2, 9, 0, 0))).toBe("未学習");
  });

  it("表示 Map は同じ統計から日付だけを変える", () => {
    const map = new Map([["concept-a", stats(answeredOn.toISOString())]]);
    const today = conceptQuizStatsDisplayMapFromStats(map, answeredOn);
    const nextDay = conceptQuizStatsDisplayMapFromStats(map, new Date(2026, 0, 2, 9, 0, 0));

    expect(today.get("concept-a")).toContain("最終学習: 今日");
    expect(nextDay.get("concept-a")).toContain("最終学習: 昨日");
    expect(nextDay.get("concept-a")).toContain("正答率 75%　3勝1敗");
    expect(map.get("concept-a")).toEqual(stats(answeredOn.toISOString()));
    expect(buildConceptQuizStatsMap([])).toEqual(new Map());
  });
});

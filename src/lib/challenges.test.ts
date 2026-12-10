import { describe, expect, it } from "vitest";
import { checkInPoints, deadlineLabel, pointsBreakdown, progressFraction, challengeErrorMessage, CHECK_IN_ERROR_COPY } from "./challenges";

describe("challenge helpers", () => {
  it("prices a check-in exactly like the SQL function", () => {
    expect(checkInPoints(false, false, false)).toBe(10);
    expect(checkInPoints(true, false, false)).toBe(15);
    expect(checkInPoints(false, true, false)).toBe(20);
    expect(checkInPoints(true, true, true)).toBe(45);
  });

  it("explains bonuses in order", () => {
    expect(pointsBreakdown({ together_bonus: true, first_at_place: true, spot_of_week: false })).toEqual(["x2 together", "first Veggie here"]);
    expect(pointsBreakdown({ together_bonus: false, first_at_place: false, spot_of_week: false })).toEqual([]);
  });

  it("labels deadlines", () => {
    const now = Date.parse("2026-12-10T10:00:00Z");
    expect(deadlineLabel(null, now)).toBeNull();
    expect(deadlineLabel("2026-12-10T12:00:00Z", now)).toBe("Ends today");
    expect(deadlineLabel("2026-12-11T12:00:00Z", now)).toBe("1 day left");
    expect(deadlineLabel("2026-12-20T12:00:00Z", now)).toBe("10 days left");
    expect(deadlineLabel("2026-12-09T12:00:00Z", now)).toBe("Closed");
  });

  it("clamps progress", () => {
    expect(progressFraction(0, 5)).toBe(0);
    expect(progressFraction(7, 5)).toBe(1);
    expect(progressFraction(2, 0)).toBe(0);
  });

  it("has copy for every failure reason", () => {
    for (const k of Object.keys(CHECK_IN_ERROR_COPY)) expect(CHECK_IN_ERROR_COPY[k as keyof typeof CHECK_IN_ERROR_COPY].title).toBeTruthy();
    expect(challengeErrorMessage(new Error("Only people here: not authorized"))).toMatch(/owner/);
    expect(challengeErrorMessage(new Error("boom"))).toMatch(/try again/i);
  });
});

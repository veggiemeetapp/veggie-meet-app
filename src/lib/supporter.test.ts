import { describe, expect, it } from "vitest";
import { SUPPORTER_PLANS, formatSupporterMonth, isSupporterUntil } from "./supporter";

describe("isSupporterUntil", () => {
  const now = new Date("2026-12-21T10:00:00Z");
  it("is false for null, garbage and past dates", () => {
    expect(isSupporterUntil(null, now)).toBe(false);
    expect(isSupporterUntil(undefined, now)).toBe(false);
    expect(isSupporterUntil("not a date", now)).toBe(false);
    expect(isSupporterUntil("2026-12-21T09:59:59Z", now)).toBe(false);
  });
  it("is true for a future date", () => {
    expect(isSupporterUntil("2027-03-01T00:00:00Z", now)).toBe(true);
  });
});

describe("formatSupporterMonth", () => {
  it("renders month and year", () => {
    expect(formatSupporterMonth("2026-12-01T12:00:00Z")).toBe("Dec 2026");
    expect(formatSupporterMonth(null)).toBeNull();
  });
});

describe("SUPPORTER_PLANS", () => {
  it("offers exactly a monthly and a yearly plan", () => {
    expect(SUPPORTER_PLANS.map((p) => p.id)).toEqual(["monthly", "yearly"]);
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import { PRESENCE_REPORT_INTERVAL_MS, readLastPresenceReport, shouldReportPresence, writeLastPresenceReport } from "@/lib/presence";

describe("presence throttle", () => {
  beforeEach(() => localStorage.clear());

  it("reports when never reported or after the interval", () => {
    expect(shouldReportPresence(1_000, null)).toBe(true);
    expect(shouldReportPresence(PRESENCE_REPORT_INTERVAL_MS + 5, 5)).toBe(true);
    expect(shouldReportPresence(PRESENCE_REPORT_INTERVAL_MS - 1, 0)).toBe(false);
  });

  it("round-trips the last report time and survives corrupt storage", () => {
    expect(readLastPresenceReport()).toBeNull();
    writeLastPresenceReport(123456);
    expect(readLastPresenceReport()).toBe(123456);
    localStorage.setItem("vm:presence-last-report", "nope");
    expect(readLastPresenceReport()).toBeNull();
  });
});

describe("here-now opt-in card", () => {
  beforeEach(() => localStorage.clear());

  it("is offered until the device answers or the member dismisses", async () => {
    const { dismissHereNowOptIn, shouldOfferHereNowOptIn } = await import("@/lib/presence");
    expect(shouldOfferHereNowOptIn()).toBe(true);
    dismissHereNowOptIn();
    expect(shouldOfferHereNowOptIn()).toBe(false);
    localStorage.clear();
    localStorage.setItem("veggiemeet_perm_location", "denied");
    expect(shouldOfferHereNowOptIn()).toBe(false);
  });
});

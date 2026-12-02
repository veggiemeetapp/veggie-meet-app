import { describe, expect, it } from "vitest";
import { mapsUrlFor, updatedAgoLabel } from "./liveLocation";

describe("liveLocation helpers", () => {
  it("labels freshness", () => {
    const now = Date.parse("2026-12-02T10:00:00Z");
    expect(updatedAgoLabel("2026-12-02T09:59:55Z", now)).toBe("just now");
    expect(updatedAgoLabel("2026-12-02T09:59:30Z", now)).toBe("30 s ago");
    expect(updatedAgoLabel("2026-12-02T09:57:00Z", now)).toBe("3 min ago");
  });

  it("builds a maps link with 6-decimal coordinates", () => {
    const url = mapsUrlFor(16.0601234, 108.2101234, "Ann");
    expect(url).toContain("16.060123");
    expect(url).toContain("108.210123");
  });
});

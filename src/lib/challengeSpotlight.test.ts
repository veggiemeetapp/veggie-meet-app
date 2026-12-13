import { beforeEach, describe, expect, it } from "vitest";
import type { ChallengeSummary } from "@/lib/challenges";
import { dismissSpotlight, pickSpotlightChallenge, readDismissedSpotlights, spotlightSummaryLine } from "@/lib/challengeSpotlight";

function summary(over: Partial<ChallengeSummary> & { id: string }): ChallengeSummary {
  return {
    title: over.id,
    description: "",
    emoji: "🏁",
    kind: "trail",
    ends_at: null,
    days_to_complete: 30,
    completion_points: 50,
    required_count: 5,
    place_ids: [],
    participants_count: 0,
    completed_count: 0,
    me: { joined: false, deadline: null, completed_at: null, done_count: 0 },
    ...over,
  };
}

describe("pickSpotlightChallenge", () => {
  it("returns the first active Challenge the member has not joined or dismissed", () => {
    const active = [
      summary({ id: "joined", me: { joined: true, deadline: null, completed_at: null, done_count: 1 } }),
      summary({ id: "done", me: { joined: true, deadline: null, completed_at: "2026-12-01T00:00:00Z", done_count: 1 } }),
      summary({ id: "dismissed" }),
      summary({ id: "fresh" }),
    ];
    expect(pickSpotlightChallenge(active, new Set(["dismissed"]))?.id).toBe("fresh");
  });

  it("returns null when everything is joined, completed or dismissed", () => {
    const active = [summary({ id: "a", me: { joined: true, deadline: null, completed_at: null, done_count: 0 } }), summary({ id: "b" })];
    expect(pickSpotlightChallenge(active, new Set(["b"]))).toBeNull();
    expect(pickSpotlightChallenge(undefined, new Set())).toBeNull();
  });
});

describe("dismissed spotlights storage", () => {
  beforeEach(() => localStorage.clear());

  it("remembers dismissed ids per profile", () => {
    dismissSpotlight("p1", "c1");
    dismissSpotlight("p1", "c2");
    expect([...readDismissedSpotlights("p1")].sort()).toEqual(["c1", "c2"]);
    expect(readDismissedSpotlights("p2").size).toBe(0);
  });

  it("ignores corrupt storage", () => {
    localStorage.setItem("vm:challenge-spotlight:p1", "{not json");
    expect(readDismissedSpotlights("p1").size).toBe(0);
  });
});

describe("spotlightSummaryLine", () => {
  it("describes starters, trails and participants", () => {
    expect(spotlightSummaryLine(summary({ id: "s", kind: "starter", required_count: 1, completion_points: 20, participants_count: 31 }))).toBe(
      "Any 1 place · +20 pts · 31 joined",
    );
    expect(spotlightSummaryLine(summary({ id: "t" }))).toBe("5 places · +50 pts");
  });
});

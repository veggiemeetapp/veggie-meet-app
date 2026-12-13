import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChallengeSummary } from "@/lib/challenges";
import { ChallengeSpotlight } from "./ChallengeSpotlight";

const coffee: ChallengeSummary = {
  id: "ch-coffee",
  title: "Coffee Crawl",
  description: "",
  emoji: "☕",
  kind: "trail",
  ends_at: null,
  days_to_complete: 14,
  completion_points: 30,
  required_count: 3,
  place_ids: ["pl1"],
  participants_count: 5,
  completed_count: 0,
  me: { joined: false, deadline: null, completed_at: null, done_count: 0 },
};

function mount(active: ChallengeSummary[]) {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route path="/" element={<ChallengeSpotlight profileId="p1" active={active} delayMs={0} />} />
        <Route path="/challenges/:id" element={<p>challenge page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("ChallengeSpotlight", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("shows the unjoined Challenge and opens it on tap", () => {
    mount([coffee]);
    act(() => vi.runAllTimers());
    expect(screen.getByText("Coffee Crawl")).toBeInTheDocument();
    expect(screen.getByText("3 places · +30 pts · 5 joined")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /New Challenge: Coffee Crawl/ }));
    expect(screen.getByText("challenge page")).toBeInTheDocument();
  });

  it("dismiss hides it and remembers per device", () => {
    const first = mount([coffee]);
    act(() => vi.runAllTimers());
    fireEvent.click(screen.getByRole("button", { name: "Dismiss Challenge popup" }));
    expect(screen.queryByTestId("challenge-spotlight")).toBeNull();
    first.unmount();
    mount([coffee]);
    act(() => vi.runAllTimers());
    expect(screen.queryByTestId("challenge-spotlight")).toBeNull();
  });

  it("renders nothing when every Challenge is joined", () => {
    mount([{ ...coffee, me: { ...coffee.me, joined: true } }]);
    act(() => vi.runAllTimers());
    expect(screen.queryByTestId("challenge-spotlight")).toBeNull();
  });
});

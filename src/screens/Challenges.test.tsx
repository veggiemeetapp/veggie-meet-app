import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { ChallengeList } from "@/lib/challenges";

const useLocationContext = vi.fn();
const fetchChallenges = vi.fn();

vi.mock("@/hooks/useLocation", () => ({ useLocationContext: () => useLocationContext() }));
vi.mock("@/lib/challenges", async () => {
  const actual = await vi.importActual<typeof import("@/lib/challenges")>("@/lib/challenges");
  return { ...actual, fetchChallenges: (...a: unknown[]) => fetchChallenges(...a) };
});
vi.mock("@/lib/analytics", () => ({ logAnalyticsEvent: () => undefined }));

import Challenges from "./Challenges";

const LIST: ChallengeList = {
  city: { id: "city-1", name: "Ho Chi Minh City", country_code: "VN" },
  spot_of_week: { place_id: "p1", name: "Hum Vegetarian", neighborhood: "District 1", until: new Date(Date.now() + 3 * 86_400_000).toISOString() },
  my_month_points: 45,
  active: [
    { id: "c1", title: "First Bite", description: "Any one place.", emoji: "🍴", kind: "starter", ends_at: null, days_to_complete: null, completion_points: 20, required_count: 1, place_ids: [], participants_count: 3, completed_count: 1, me: { joined: true, done_count: 1, completed_at: "2026-12-01T00:00:00Z", deadline: null } },
    { id: "c2", title: "Saigon Vegan Trail", description: "Five classics.", emoji: "🥢", kind: "trail", ends_at: null, days_to_complete: 30, completion_points: 50, required_count: 5, place_ids: ["p1", "p2"], participants_count: 12, completed_count: 0, me: { joined: true, done_count: 2, completed_at: null, deadline: new Date(Date.now() + 10.5 * 86_400_000).toISOString() } },
  ],
  completed: [{ challenge_id: "c1", title: "First Bite", emoji: "🍴", city_name: "Ho Chi Minh City", completed_at: "2026-12-01T00:00:00Z" }],
};

function renderScreen() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/challenges"]}>
        <Challenges />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Challenges screen", () => {
  beforeEach(() => {
    fetchChallenges.mockReset();
    useLocationContext.mockReturnValue({ data: { selected_city: { id: "city-1", name: "Ho Chi Minh City" } } });
  });

  it("asks for a city when none is selected", () => {
    useLocationContext.mockReturnValue({ data: { selected_city: null } });
    renderScreen();
    expect(screen.getByText("Choose a city first")).toBeInTheDocument();
    expect(fetchChallenges).not.toHaveBeenCalled();
  });

  it("lists the spot of the week, my points, active challenges and earned badges", async () => {
    fetchChallenges.mockResolvedValue(LIST);
    renderScreen();
    expect(await screen.findByTestId("spot-of-week")).toHaveTextContent("Hum Vegetarian");
    expect(screen.getByTestId("my-points")).toHaveTextContent("45 pts this month");
    const rows = screen.getAllByTestId("challenge-row");
    expect(rows).toHaveLength(2);
    expect(rows[1]).toHaveTextContent("2/5 places");
    expect(rows[1]).toHaveTextContent("10 days left");
    // The earned-badge chip (an anchor) links to the finished challenge.
    const chips = screen.getAllByRole("link", { name: /First Bite/ }).filter((el) => el.tagName === "A");
    expect(chips[0]).toHaveAttribute("href", "/challenges/c1");
    expect(fetchChallenges).toHaveBeenCalledWith("city-1");
  });

  it("shows an empty state when the city has no challenges", async () => {
    fetchChallenges.mockResolvedValue({ ...LIST, active: [], completed: [], spot_of_week: null });
    renderScreen();
    expect(await screen.findByText(/No Challenges in Ho Chi Minh City yet/)).toBeInTheDocument();
  });
});

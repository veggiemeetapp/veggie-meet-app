import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const mocks = vi.hoisted(() => {
  const signOut = vi.fn(async () => {
    state.signedIn = false;
  });
  const state = { signedIn: true };
  const session = { user: { id: "u1", email: "veggiemeet@gmail.com" } };
  const profile = {
    id: "p1",
    auth_user_id: "u1",
    display_name: "Justin Colon",
    bio: "",
    avatar_url: null,
    current_city: null,
    home_city_id: null,
    interests: [],
    is_active_host: false,
    onboarding_completed: false,
    dietary_identity: null,
    community_guidelines_accepted_at: null,
  };
  const noop = async () => {};
  const signedIn = { session, profile, loading: false, authGate: "authenticated", refreshProfile: noop, retryRestore: noop, signOut };
  const signedOut = { session: null, profile: null, loading: false, authGate: "signed_out", refreshProfile: noop, retryRestore: noop, signOut };
  return { signOut, state, signedIn, signedOut };
});

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => (mocks.state.signedIn ? mocks.signedIn : mocks.signedOut),
}));
vi.mock("@/lib/onboarding", async () => {
  const actual = await vi.importActual<typeof import("@/lib/onboarding")>("@/lib/onboarding");
  return {
    ...actual,
    fetchOnboardingState: async () => ({ current_step: "identity" }),
    fetchStartingOptions: async () => ({ options: [] }),
    fetchInterestCatalogue: async () => [],
    saveOnboardingStep: async () => {},
  };
});
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { signOut: async () => ({ error: null }) }, rpc: async () => ({ data: null, error: null }) },
}));
vi.mock("@/integrations/lovable/index", () => ({ lovable: { auth: { signInWithOAuth: async () => ({}) } } }));
vi.mock("@/lib/analytics", () => ({ logAnalyticsEvent: () => {}, logOnboardingEvent: () => {} }));

import Onboarding from "./Onboarding";

function mount() {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/onboarding"]}>
        <Onboarding />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Onboarding — signed in with an unfinished account", () => {
  it("names the account on the first step and lets the member switch", async () => {
    mount();
    await screen.findByText("What should Veggies call you?");
    expect(screen.getByTestId("signed-in-as")).toHaveTextContent("Signed in as veggiemeet@gmail.com");
    fireEvent.click(screen.getByRole("button", { name: /Not you\? Use a different account/ }));
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledTimes(1));
  });

  it("Back on the first step also signs out instead of bouncing", async () => {
    mocks.signOut.mockClear();
    mocks.state.signedIn = true;
    mount();
    await screen.findByText("What should Veggies call you?");
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledTimes(1));
  });
});

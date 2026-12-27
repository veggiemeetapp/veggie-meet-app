import { safeBack } from "@/lib/navigation";
import { lazy, Suspense } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppShell, RouteLoading } from "@/components/app";
import { AuthRestoring } from "@/components/app/AuthRestoring";
import { AuthProvider, useAuth } from "@/hooks/useAuth";
import { PwaUpdateProvider } from "@/hooks/usePwaUpdate";
import { sanitizeInternalPath } from "@/lib/authRedirect";
import { NavigationBehavior } from "@/lib/navigation";
import { RequireValidIds } from "@/components/app/ResourceUnavailable";
import { RequireOwner } from "@/components/app/RequireOwner";
import { isRetryableRead } from "@/lib/errors";
import { AppThemeProvider } from "@/components/theme/AppThemeProvider";
import { NativeAuthBridge } from "@/components/auth/NativeAuthBridge";
import { NativeDeepLinkBridge } from "@/components/auth/NativeDeepLinkBridge";

// Eagerly load the two most common landing routes so first paint after
// auth/onboarding does not pay a code-split cost.
import Today from "./screens/Today";
import Onboarding from "./screens/Onboarding";
import AuthCallback from "./screens/AuthCallback";

import NotFound from "./pages/NotFound";

// Everything else is route-level code split. Each screen ships in its own
// chunk and is fetched only when its route is visited, cutting the initial
// JS payload dramatically on cold cache.
const Community = lazy(() => import("./screens/Community"));
const CommunityPlaces = lazy(() => import("./screens/CommunityPlaces"));
const SupportedPlaces = lazy(() => import("./screens/SupportedPlaces"));
const Host = lazy(() => import("./screens/Host"));
const Chats = lazy(() => import("./screens/Chats"));
const You = lazy(() => import("./screens/You"));
const MeetupDetail = lazy(() => import("./screens/MeetupDetail"));
const MeetupManagement = lazy(() => import("./screens/MeetupManagement"));
const MeetupSummary = lazy(() => import("./screens/MeetupSummary"));
const JoinConfirmation = lazy(() => import("./screens/JoinConfirmation"));
const MeetupCreated = lazy(() => import("./screens/MeetupCreated"));
const MeetTheGroup = lazy(() => import("./screens/MeetTheGroup"));
const MeetupChat = lazy(() => import("./screens/MeetupChat"));
const EditProfile = lazy(() => import("./screens/EditProfile"));
const CheckIn = lazy(() => import("./screens/CheckIn"));
const CommunityPlaceDetail = lazy(() => import("./screens/CommunityPlaceDetail"));
// Legacy QR/mock place check-in screen (WO-048): removed. `/place/:id/checkin`
// now redirects to the canonical place detail page, which hosts the single
// location-verified check-in flow.
const VeggieNetwork = lazy(() => import("./screens/VeggieNetwork"));
const RelationshipDetail = lazy(() => import("./screens/RelationshipDetail"));
const VeggieProfile = lazy(() => import("./screens/VeggieProfile"));
const DirectMessage = lazy(() => import("./screens/DirectMessage"));
const Notifications = lazy(() => import("./screens/Notifications"));
const SafetyCenter = lazy(() => import("./screens/SafetyCenter"));
const OAuthConsent = lazy(() => import("./pages/OAuthConsent"));
const Search = lazy(() => import("./screens/Search"));
const Impact = lazy(() => import("./screens/Impact"));
const Plans = lazy(() => import("./screens/Plans"));
const VeggiesHere = lazy(() => import("./screens/VeggiesHere"));
const CityChat = lazy(() => import("./screens/CityChat"));
const MyTrips = lazy(() => import("./screens/MyTrips"));
const TripOverlaps = lazy(() => import("./screens/TripOverlaps"));
const Collection = lazy(() => import("./screens/Collection"));
const Challenges = lazy(() => import("./screens/Challenges"));
const ChallengeDetail = lazy(() => import("./screens/ChallengeDetail"));
const ChallengeFeed = lazy(() => import("./screens/ChallengeFeed"));
const ChallengeLeaderboard = lazy(() => import("./screens/ChallengeLeaderboard"));
const OwnerChallenges = lazy(() => import("./screens/OwnerChallenges"));
const CountriesGlobe = lazy(() => import("./screens/CountriesGlobe"));
const SupportVeggieMeet = lazy(() => import("./screens/SupportVeggieMeet"));
const ProfileViewers = lazy(() => import("./screens/ProfileViewers"));
const OwnerSupporters = lazy(() => import("./screens/OwnerSupporters"));
const Settings = lazy(() => import("./screens/Settings"));
const OwnerPlaceOperations = lazy(() => import("./screens/OwnerPlaceOperations"));
const OwnerPlaceReverify = lazy(() => import("./screens/OwnerPlaceReverify"));
const OwnerPlaceEditDetails = lazy(() => import("./screens/OwnerPlaceEditDetails"));
const OwnerPlacePhotos = lazy(() => import("./screens/OwnerPlacePhotos"));
const OwnerPlaceVeganReview = lazy(() => import("./screens/OwnerPlaceVeganReview"));
const OwnerPlaceIdentityReview = lazy(() => import("./screens/OwnerPlaceIdentityReview"));
const OwnerMemberReports = lazy(() => import("./screens/OwnerMemberReports"));
const OwnerBetaOperations = lazy(() => import("./screens/OwnerBetaOperations"));
// WO-152: private owner-only Ecosystem Map proof of concept. Deliberately not
// linked from any navigation surface and excluded from crawlers via robots.txt.
const OwnerMapLab = lazy(() => import("./screens/OwnerMapLab"));
// Member-facing Explore map. It is a primary authenticated surface and is also
// linked from the global bottom navigation.
const MapScreen = lazy(() => import("./screens/MapScreen"));
const BetaFeedback = lazy(() => import("./screens/BetaFeedback"));
// WO-098: public password recovery destination — must never sit behind the
// onboarding guard, the member has no completed profile session yet.
const ResetPassword = lazy(() => import("./screens/ResetPassword"));

// WO-099: member-facing trust surfaces. These are intentionally PUBLIC — a
// visitor must be able to read them before creating an account, so they are
// mounted outside the auth/onboarding gate.
const Privacy = lazy(() => import("./screens/legal/Privacy"));
const Terms = lazy(() => import("./screens/legal/Terms"));
const Support = lazy(() => import("./screens/legal/Support"));
const CommunityGuidelines = lazy(() => import("./screens/legal/CommunityGuidelines"));




const SuggestPlace = lazy(() => import("./screens/SuggestPlace"));
const MyPlaceSuggestions = lazy(() => import("./screens/MyPlaceSuggestions"));
const ReportPlaceIssue = lazy(() => import("./screens/ReportPlaceIssue"));
const MyPlaceReports = lazy(() => import("./screens/MyPlaceReports"));


/**
 * WO-048 compatibility route. The legacy QR/mock place check-in screen is gone;
 * old `/place/:id/checkin` links land on the place detail page, where the single
 * location-verified Check In flow lives. No location permission is requested
 * during the redirect and history is replaced so Back skips the legacy URL.
 */
function LegacyPlaceCheckInRedirect() {
  const { id = "" } = useParams();
  return <Navigate to={id ? `/place/${id}` : "/community/places"} replace />;
}



function RequireOnboarded({ children }: { children: JSX.Element }) {
  const { session, profile, authGate, retryRestore } = useAuth();
  const location = useLocation();

  /**
   * WO-145Q — while authentication is still resolving the member sees an
   * authenticated loading state, never a blank document and never the
   * unauthenticated route. The founder's installed iPhone previously sat on a
   * blank white screen for ~60s (this gate returned `null`) and then rendered
   * the signed-out welcome screen while a valid session was still restoring.
   */
  if (authGate === "restoring" || authGate === "delayed") {
    return <AuthRestoring delayed={authGate === "delayed"} onRetry={() => void retryRestore()} />;
  }


  // No session → onboarding/auth. We no longer honor the legacy
  // `veggiemeet_onboarded` localStorage flag: a stale flag on a shared or
  // signed-out device must never grant access to private routes.
  // WO-073: remember the intended internal destination so a legitimate deep
  // link resumes after sign-in. The value is a router-produced relative path
  // and is re-sanitized before use; authorization is still enforced per route.
  if (!session) {
    const intended = sanitizeInternalPath(
      location.pathname + location.search + location.hash,
    );
    const target =
      intended && intended !== "/"
        ? `/onboarding?next=${encodeURIComponent(intended)}`
        : "/onboarding";
    return <Navigate to={target} replace />;
  }

  // Signed-in users must have completed onboarding, including required steps.
  const completed = !!profile?.onboarding_completed;
  if (!completed) return <Navigate to="/onboarding" replace />;
  if (!profile?.dietary_identity)
    return <Navigate to="/onboarding?resume=dietary" replace />;
  if (!profile?.community_guidelines_accepted_at)
    return <Navigate to="/onboarding?resume=guidelines" replace />;
  return children;
}


// Helper so every private route gets the same auth+onboarding gate. Only
// `/onboarding`, the OAuth consent page, and the NotFound catch-all are
// intentionally public.
// WO-082: every gated route also validates UUID-shaped route params before
// the screen mounts, so malformed deep links resolve to a neutral
// unavailable state instead of a database error.
// WO-083: explicit, bounded resilience policy. Previously this was a bare
// `new QueryClient()`, which retried every read three times — including 401s
// and deterministic domain rejections — and revalidated on every focus.
//
// Reads:  bounded retry (max 2) with exponential backoff, and never for auth
//         or deterministic 4xx/domain errors.
// Writes: no automatic retry at all. Mutations are retried only by an explicit
//         member action, because not every RPC is provably idempotent and a
//         destructive write must never be replayed blindly.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      retry: (failureCount, error) => failureCount < 2 && isRetryableRead(error),
      retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
      refetchOnReconnect: true,
      refetchOnWindowFocus: true,
      refetchOnMount: true,
    },
    mutations: {
      retry: false,
    },
  },
});


const gated = (el: JSX.Element) => (
  <RequireOnboarded>
    <RequireValidIds>{el}</RequireValidIds>
  </RequireOnboarded>
);

// Owner-only routes: auth + onboarding + id validation + owner gate.
const ownerGated = (el: JSX.Element) => gated(<RequireOwner>{el}</RequireOwner>);

// WO-121: branded suspense fallback while a lazy route chunk loads. It renders
// inside AppShell's <main>, so the app shell and bottom navigation stay visible
// and the selected tab updates instantly. A short delayed reveal keeps cached
// transitions flicker-free; screens still own their own data skeletons.
const RouteFallback = () => <RouteLoading />;

const App = () => (
  <QueryClientProvider client={queryClient}>
    <AppThemeProvider>
      {/* WO-145: the update coordinator lives inside the query client (it needs
          in-flight mutation state) and outside auth, because discovering a new
          build must never depend on session state. */}
      <PwaUpdateProvider>
      <AuthProvider>
        <TooltipProvider>
          <Toaster />
          <Sonner />
          <BrowserRouter>
            <NativeAuthBridge />
            <NativeDeepLinkBridge />
            <NavigationBehavior />
            <AppShell>
              <Suspense fallback={<RouteFallback />}>
                <Routes>
                <Route path="/onboarding" element={<Onboarding />} />
                <Route path="/auth/callback" element={<AuthCallback />} />



                <Route path="/reset-password" element={<ResetPassword />} />
                <Route path="/" element={gated(<MapScreen />)} />
                <Route path="/today" element={gated(<Today />)} />
                <Route path="/community" element={gated(<Community />)} />
                <Route path="/map" element={<Navigate to="/" replace />} />
                <Route path="/community/places" element={gated(<CommunityPlaces />)} />
                <Route path="/community/places/suggest" element={gated(<SuggestPlace />)} />
                <Route path="/search" element={gated(<Search />)} />
                <Route path="/discover" element={<Navigate to="/community" replace />} />
                <Route path="/privacy" element={<Privacy />} />
                <Route path="/terms" element={<Terms />} />
                <Route path="/support" element={<Support />} />
                <Route path="/community-guidelines" element={<CommunityGuidelines />} />
                <Route path="/host" element={gated(<Host />)} />

                <Route path="/chats" element={gated(<Chats />)} />
                <Route path="/you" element={gated(<You />)} />
                <Route path="/you/edit" element={gated(<EditProfile />)} />
                <Route path="/you/places-supported" element={gated(<SupportedPlaces />)} />
                <Route path="/you/place-suggestions" element={gated(<MyPlaceSuggestions />)} />
                <Route path="/you/place-reports" element={gated(<MyPlaceReports />)} />

                <Route path="/meetup/:id" element={gated(<MeetupDetail />)} />
                <Route path="/meetup/:id/manage" element={gated(<MeetupManagement />)} />
                <Route path="/meetup/:id/summary" element={gated(<MeetupSummary />)} />
                <Route path="/join/:id" element={gated(<JoinConfirmation />)} />
                <Route path="/meetup-created/:id" element={gated(<MeetupCreated />)} />
                <Route path="/group/:id" element={gated(<MeetTheGroup />)} />
                <Route path="/chat/:id" element={gated(<MeetupChat />)} />
                <Route path="/checkin/:meetupId" element={gated(<CheckIn />)} />
                <Route path="/place/:id" element={gated(<CommunityPlaceDetail />)} />
                <Route path="/place/:id/report" element={gated(<ReportPlaceIssue />)} />
                <Route path="/place/:id/checkin" element={gated(<LegacyPlaceCheckInRedirect />)} />

                <Route path="/network" element={gated(<VeggieNetwork />)} />
                <Route path="/veggies" element={gated(<VeggiesHere />)} />
                <Route path="/city/:id/chat" element={gated(<CityChat />)} />
                <Route path="/you/trips" element={gated(<MyTrips />)} />
                <Route path="/trips/:id" element={gated(<TripOverlaps />)} />
                <Route path="/you/collection" element={gated(<Collection />)} />
                <Route path="/veggie/:id/collection" element={gated(<Collection />)} />
                <Route path="/you/countries" element={gated(<CountriesGlobe />)} />
                <Route path="/you/support" element={gated(<SupportVeggieMeet />)} />
                <Route path="/you/viewers" element={gated(<ProfileViewers />)} />
                <Route path="/veggie/:id/countries" element={gated(<CountriesGlobe />)} />
                <Route path="/network/:id" element={gated(<RelationshipDetail />)} />
                <Route path="/veggie/:id" element={gated(<VeggieProfile />)} />
                <Route path="/dm/user/:otherProfileId" element={gated(<DirectMessage />)} />
                <Route path="/dm/:conversationId" element={gated(<DirectMessage />)} />
                <Route path="/notifications" element={gated(<Notifications />)} />
                <Route path="/plans" element={gated(<Plans />)} />
                <Route path="/impact" element={gated(<Impact />)} />
                <Route path="/impact/:tab" element={gated(<Impact />)} />
                <Route path="/safety" element={gated(<SafetyCenter />)} />
                <Route path="/settings" element={gated(<Settings />)} />
                <Route path="/settings/feedback" element={gated(<BetaFeedback />)} />
                {/* Challenges (2026-12-10): city trails with GPS + photo check-ins. */}
                <Route path="/challenges" element={gated(<Challenges />)} />
                <Route path="/challenges/leaderboard" element={gated(<ChallengeLeaderboard />)} />
                <Route path="/challenges/:id" element={gated(<ChallengeDetail />)} />
                <Route path="/challenges/:id/photos" element={gated(<ChallengeFeed />)} />
                <Route path="/owner/challenges" element={ownerGated(<OwnerChallenges />)} />
                <Route path="/owner/supporters" element={ownerGated(<OwnerSupporters />)} />
                <Route path="/owner/places" element={ownerGated(<OwnerPlaceOperations />)} />
                {/* WO-106: direct entry to the Today curation tab. */}
                <Route
                  path="/owner/places/today-curation"
                  element={<Navigate to="/owner/places?tab=today" replace />}
                />

                <Route path="/owner/beta" element={ownerGated(<OwnerBetaOperations />)} />
                <Route path="/owner/member-reports" element={ownerGated(<OwnerMemberReports />)} />
                {/* WO-152: private map prototype. Owner-gated in the client AND
                    server-side inside `get_owner_map_lab_data`. */}
                <Route path="/owner/map-lab" element={ownerGated(<OwnerMapLab />)} />

                <Route

                  path="/owner/places/:placeId/reverify"
                  element={ownerGated(<OwnerPlaceReverify />)}
                />
                <Route
                  path="/owner/places/:placeId/edit"
                  element={ownerGated(<OwnerPlaceEditDetails />)}
                />
                <Route
                  path="/owner/places/:placeId/photos"
                  element={ownerGated(<OwnerPlacePhotos />)}
                />
                <Route
                  path="/owner/places/:placeId/vegan-review"
                  element={ownerGated(<OwnerPlaceVeganReview />)}
                />
                <Route
                  path="/owner/places/:placeId/identity-review"
                  element={ownerGated(<OwnerPlaceIdentityReview />)}
                />



                <Route path="/.lovable/oauth/consent" element={<OAuthConsent />} />

                <Route path="*" element={<NotFound />} />
                </Routes>
              </Suspense>
            </AppShell>
          </BrowserRouter>
        </TooltipProvider>
      </AuthProvider>
      </PwaUpdateProvider>
    </AppThemeProvider>
  </QueryClientProvider>
);

export default App;

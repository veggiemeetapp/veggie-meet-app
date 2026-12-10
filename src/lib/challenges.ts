/**
 * Challenges — client wrappers for the SECURITY DEFINER RPCs in
 * 20261210110000_challenges.sql, plus pure helpers the screens share.
 *
 * A Challenge is a set of Community Places the owner marks ("Saigon Vegan
 * Trail"). Members join, verify each visit with GPS (same rules as a place
 * check-in) and a photo, and finish for a badge. Photos are public, the
 * city leaderboard resets monthly, and going together doubles points.
 */
import { supabase } from "@/integrations/supabase/client";

type RpcFn = <T>(name: string, args?: Record<string, unknown>) => Promise<{ data: T | null; error: { message: string } | null }>;
const rpc: RpcFn = <T,>(name: string, args?: Record<string, unknown>) =>
  (supabase.rpc as unknown as (n: string, a?: Record<string, unknown>) => Promise<{ data: T | null; error: { message: string } | null }>).call(supabase, name, args);

/* ------------------------------------------------------------------ *
 * Types (mirror the jsonb payloads)
 * ------------------------------------------------------------------ */

export type ChallengeKind = "starter" | "trail";
export type ChallengeStatus = "draft" | "active" | "archived";

export interface ChallengeCity {
  id: string;
  name: string;
  country_code: string;
}

export interface SpotOfWeek {
  place_id: string;
  name: string;
  neighborhood: string | null;
  category?: string;
  until: string;
}

export interface ChallengeMe {
  joined: boolean;
  joined_at?: string | null;
  deadline: string | null;
  completed_at: string | null;
  done_count: number;
  points?: number;
}

export interface ChallengeSummary {
  id: string;
  title: string;
  description: string;
  emoji: string;
  kind: ChallengeKind;
  ends_at: string | null;
  days_to_complete: number | null;
  completion_points: number;
  required_count: number;
  place_ids: string[];
  participants_count: number;
  completed_count: number;
  me: ChallengeMe;
}

export interface CompletedChallenge {
  challenge_id: string;
  title: string;
  emoji: string;
  city_name: string | null;
  completed_at: string;
}

export interface ChallengeList {
  city: ChallengeCity | null;
  spot_of_week: SpotOfWeek | null;
  active: ChallengeSummary[];
  completed: CompletedChallenge[];
  my_month_points: number;
}

export interface ChallengePlace {
  id: string;
  name: string;
  category: string;
  neighborhood: string | null;
  latitude: number | null;
  longitude: number | null;
  sort_order: number;
  hint: string;
  is_spot_of_week: boolean;
  done: boolean;
  done_at: string | null;
  checkin_id: string | null;
  thumb_data_url: string | null;
  source: "photo" | "meetup" | null;
  checkins_count: number;
}

export interface FeedItem {
  id: string;
  challenge_id: string;
  place_id: string;
  place_name: string;
  profile_id: string;
  display_name: string;
  avatar_url: string | null;
  thumb_data_url: string | null;
  photo_data_url: string | null;
  caption: string;
  points: number;
  together_bonus: boolean;
  first_at_place: boolean;
  spot_of_week: boolean;
  reactions: number;
  reacted: boolean;
  is_me: boolean;
  created_at: string;
}

export interface ChallengeDetail {
  available: boolean;
  id?: string;
  title?: string;
  description?: string;
  emoji?: string;
  kind?: ChallengeKind;
  status?: ChallengeStatus;
  city?: ChallengeCity | null;
  starts_at?: string;
  ends_at?: string | null;
  days_to_complete?: number | null;
  completion_points?: number;
  is_open?: boolean;
  required_count?: number;
  participants_count?: number;
  completed_count?: number;
  places?: ChallengePlace[];
  spot_of_week?: SpotOfWeek | null;
  me?: ChallengeMe;
  recent?: FeedItem[];
}

export type ChallengeCheckInReason =
  | "success"
  | "not_authenticated"
  | "challenge_closed"
  | "already_completed"
  | "deadline_passed"
  | "place_not_in_challenge"
  | "already_checked_in"
  | "photo_invalid"
  | "location_unavailable"
  | "location_permission_denied"
  | "location_timeout"
  | "location_unsupported"
  | "place_unavailable"
  | "accuracy_too_low"
  | "outside_radius";

export interface ChallengeCheckInResult {
  ok: boolean;
  reason: ChallengeCheckInReason;
  checkin_id?: string;
  points?: number;
  together?: boolean;
  first_at_place?: boolean;
  spot_of_week?: boolean;
  completed?: boolean;
  place_name?: string;
  challenge?: ChallengeDetail;
}

export interface LeaderboardEntry {
  rank: number;
  profile_id: string;
  display_name: string;
  avatar_url: string | null;
  points: number;
  checkins: number;
  completed: number;
  is_me: boolean;
}

export interface Leaderboard {
  period: "month" | "all";
  label: string;
  resets_at: string | null;
  entries: LeaderboardEntry[];
  me: { rank: number; points: number; checkins: number; completed: number } | null;
  total: number;
}

export interface OwnerChallenge {
  id: string;
  title: string;
  description: string;
  emoji: string;
  kind: ChallengeKind;
  status: ChallengeStatus;
  city_id: string;
  city_name: string | null;
  starts_at: string;
  ends_at: string | null;
  days_to_complete: number | null;
  completion_points: number;
  place_ids: string[];
  place_count: number;
  participants_count: number;
  completed_count: number;
  checkins_count: number;
  created_at: string;
}

export interface OwnerPlaceOption {
  id: string;
  name: string;
  category: string;
  neighborhood: string | null;
  has_coordinates: boolean;
}

export interface OwnerChallengePayload {
  id?: string;
  city_id: string;
  title: string;
  description: string;
  emoji: string;
  kind: ChallengeKind;
  status: ChallengeStatus;
  ends_at?: string | null;
  days_to_complete?: number | null;
  completion_points?: number;
  place_ids: string[];
}

export interface ReportedCheckIn extends FeedItem {
  hidden: boolean;
  hidden_reason: string | null;
  reports: number;
  reasons: string[];
}

/* ------------------------------------------------------------------ *
 * Query keys
 * ------------------------------------------------------------------ */

export const challengeKeys = {
  list: (cityId: string | null) => ["challenges", "list", cityId] as const,
  detail: (id: string) => ["challenges", "detail", id] as const,
  feed: (id: string) => ["challenges", "feed", id] as const,
  checkin: (id: string) => ["challenges", "checkin", id] as const,
  leaderboard: (cityId: string | null, period: string) => ["challenges", "leaderboard", cityId, period] as const,
  badges: (profileId: string) => ["challenges", "badges", profileId] as const,
  ownerList: ["challenges", "owner", "list"] as const,
  ownerPlaces: (cityId: string) => ["challenges", "owner", "places", cityId] as const,
  ownerReports: ["challenges", "owner", "reports"] as const,
};

/* ------------------------------------------------------------------ *
 * RPC wrappers
 * ------------------------------------------------------------------ */

async function call<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await rpc<T>(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

const EMPTY_LIST: ChallengeList = { city: null, spot_of_week: null, active: [], completed: [], my_month_points: 0 };

export async function fetchChallenges(cityId: string): Promise<ChallengeList> {
  const d = await call<ChallengeList | null>("list_challenges", { _city_id: cityId });
  return d ? { ...EMPTY_LIST, ...d, active: d.active ?? [], completed: d.completed ?? [] } : EMPTY_LIST;
}

export async function fetchChallenge(id: string): Promise<ChallengeDetail> {
  return (await call<ChallengeDetail | null>("get_challenge", { _challenge_id: id })) ?? { available: false };
}

export async function joinChallenge(id: string): Promise<ChallengeDetail> {
  return (await call<ChallengeDetail | null>("join_challenge", { _challenge_id: id })) ?? { available: false };
}

export async function leaveChallenge(id: string): Promise<ChallengeDetail> {
  return (await call<ChallengeDetail | null>("leave_challenge", { _challenge_id: id })) ?? { available: false };
}

export interface CheckInInput {
  challengeId: string;
  placeId: string;
  photoDataUrl: string;
  thumbDataUrl: string;
  caption: string;
}

/** Read the device position once. Never persisted. */
function readPosition(): Promise<GeolocationPosition | ChallengeCheckInReason> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      resolve("location_unsupported");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve(pos),
      (err) => {
        if (err.code === err.PERMISSION_DENIED) resolve("location_permission_denied");
        else if (err.code === err.TIMEOUT) resolve("location_timeout");
        else resolve("location_unavailable");
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  });
}

export async function checkInToChallenge(input: CheckInInput): Promise<ChallengeCheckInResult> {
  const pos = await readPosition();
  if (typeof pos === "string") return { ok: false, reason: pos };
  const { data, error } = await rpc<ChallengeCheckInResult>("check_in_to_challenge", {
    _challenge_id: input.challengeId,
    _place_id: input.placeId,
    _latitude: pos.coords.latitude,
    _longitude: pos.coords.longitude,
    _accuracy: pos.coords.accuracy,
    _photo_data_url: input.photoDataUrl,
    _thumb_data_url: input.thumbDataUrl,
    _caption: input.caption,
  });
  if (error) return { ok: false, reason: "location_unavailable" };
  return data ?? { ok: false, reason: "location_unavailable" };
}

export async function deleteChallengeCheckIn(checkinId: string): Promise<ChallengeDetail> {
  return (await call<ChallengeDetail | null>("delete_challenge_checkin", { _checkin_id: checkinId })) ?? { available: false };
}

export interface FeedPage {
  items: FeedItem[];
  has_more: boolean;
}

export async function fetchChallengeFeed(id: string, before: string | null = null, limit = 24): Promise<FeedPage> {
  const d = await call<FeedPage | null>("get_challenge_feed", { _challenge_id: id, _limit: limit, _before: before });
  return { items: d?.items ?? [], has_more: !!d?.has_more };
}

export type CheckInFull = FeedItem & { available: boolean; hidden?: boolean; challenge_title?: string };

export async function fetchChallengeCheckIn(checkinId: string): Promise<CheckInFull> {
  return (await call<CheckInFull | null>("get_challenge_checkin", { _checkin_id: checkinId })) ?? ({ available: false } as CheckInFull);
}

export async function toggleChallengeReaction(checkinId: string): Promise<{ reacted: boolean; count: number }> {
  return call("toggle_challenge_reaction", { _checkin_id: checkinId });
}

export async function reportChallengeCheckIn(checkinId: string, reason: string): Promise<void> {
  await call("report_challenge_checkin", { _checkin_id: checkinId, _reason: reason });
}

export async function fetchLeaderboard(cityId: string, period: "month" | "all"): Promise<Leaderboard> {
  const d = await call<Leaderboard | null>("get_challenge_leaderboard", { _city_id: cityId, _period: period, _limit: 50 });
  return d ?? { period, label: "", resets_at: null, entries: [], me: null, total: 0 };
}

export async function fetchChallengeBadges(profileId: string): Promise<CompletedChallenge[]> {
  return (await call<CompletedChallenge[] | null>("get_public_challenge_badges", { _profile_id: profileId })) ?? [];
}

export async function ownerFetchChallenges(): Promise<OwnerChallenge[]> {
  return (await call<OwnerChallenge[] | null>("owner_list_challenges")) ?? [];
}

export async function ownerFetchPlaces(cityId: string): Promise<OwnerPlaceOption[]> {
  return (await call<OwnerPlaceOption[] | null>("owner_list_challenge_places", { _city_id: cityId })) ?? [];
}

export async function ownerUpsertChallenge(payload: OwnerChallengePayload): Promise<string> {
  const d = await call<{ id: string }>("owner_upsert_challenge", { _payload: payload });
  return d.id;
}

export async function ownerFetchReports(): Promise<ReportedCheckIn[]> {
  return (await call<ReportedCheckIn[] | null>("owner_list_challenge_reports")) ?? [];
}

export async function ownerSetHidden(checkinId: string, hidden: boolean): Promise<void> {
  await call("owner_set_challenge_checkin_hidden", { _checkin_id: checkinId, _hidden: hidden });
}

/* ------------------------------------------------------------------ *
 * Pure helpers
 * ------------------------------------------------------------------ */

/** Points for one check-in; must match `_challenge_points()` in SQL. */
export const POINTS = { base: 10, firstAtPlace: 5, completion: 50 } as const;

export function checkInPoints(first: boolean, together: boolean, spot: boolean): number {
  return POINTS.base * (together ? 2 : 1) * (spot ? 2 : 1) + (first ? POINTS.firstAtPlace : 0);
}

/** Short reasons shown under a points number, e.g. "x2 together · first here". */
export function pointsBreakdown(item: Pick<FeedItem, "together_bonus" | "first_at_place" | "spot_of_week">): string[] {
  const parts: string[] = [];
  if (item.together_bonus) parts.push("x2 together");
  if (item.spot_of_week) parts.push("x2 spot of the week");
  if (item.first_at_place) parts.push("first Veggie here");
  return parts;
}

/** "3 days left" | "Ends today" | "Closed" | null when open-ended. */
export function deadlineLabel(deadline: string | null | undefined, now: number = Date.now()): string | null {
  if (!deadline) return null;
  const ms = new Date(deadline).getTime() - now;
  if (Number.isNaN(ms)) return null;
  if (ms <= 0) return "Closed";
  const days = Math.floor(ms / 86_400_000);
  if (days === 0) return "Ends today";
  if (days === 1) return "1 day left";
  return `${days} days left`;
}

/** "10 Dec" style date for check-ins and completions. */
export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** 0..1 progress for a progress bar. */
export function progressFraction(done: number, required: number): number {
  if (required <= 0) return 0;
  return Math.min(1, Math.max(0, done / required));
}

/** Copy for a check-in failure. Codes shared with the place check-in sheet. */
export const CHECK_IN_ERROR_COPY: Record<Exclude<ChallengeCheckInReason, "success">, { title: string; body: string; retry: boolean }> = {
  not_authenticated: { title: "Sign in to check in", body: "You need to be signed in to record a check-in.", retry: false },
  challenge_closed: { title: "This Challenge is closed", body: "It isn't accepting check-ins right now.", retry: false },
  already_completed: { title: "Already finished", body: "You completed this Challenge. Nice work.", retry: false },
  deadline_passed: { title: "Your time ran out", body: "The deadline for this Challenge passed. You can join a new one any time.", retry: false },
  place_not_in_challenge: { title: "Not part of this Challenge", body: "Pick one of the places on the Challenge list.", retry: false },
  already_checked_in: { title: "Already checked in here", body: "Each place counts once per Challenge.", retry: false },
  photo_invalid: { title: "Photo didn't go through", body: "Take the photo again and retry.", retry: true },
  location_unavailable: { title: "We couldn't find your location", body: "Check your connection and location settings, then try again.", retry: true },
  location_permission_denied: { title: "Location access is off", body: "Allow location access in your device settings to check in.", retry: false },
  location_timeout: { title: "Location check timed out", body: "Try again where your phone has a clearer signal.", retry: true },
  location_unsupported: { title: "Location check isn't supported", body: "Open VeggieMeet in a browser that supports location services.", retry: false },
  place_unavailable: { title: "This place isn't available", body: "You can't check in here right now.", retry: false },
  accuracy_too_low: { title: "Location isn't precise enough", body: "Move closer to the place or try again where your phone has a clearer signal.", retry: true },
  outside_radius: { title: "You're not close enough yet", body: "Check in when you arrive at the place (within 150 m).", retry: true },
};

/** Member-safe message for errors thrown by the wrappers. */
export function challengeErrorMessage(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? "");
  if (/not open right now/i.test(raw)) return "This Challenge isn't open right now.";
  if (/already finished/i.test(raw)) return "You already finished this Challenge.";
  if (/not authorized/i.test(raw)) return "Only the VeggieMeet owner can do that.";
  if (/cannot report your own/i.test(raw)) return "You can't report your own photo.";
  if (/at least one place/i.test(raw)) return "An active trail needs at least one place.";
  if (/not found/i.test(raw)) return "That isn't available any more.";
  return "Something went wrong. Please try again.";
}

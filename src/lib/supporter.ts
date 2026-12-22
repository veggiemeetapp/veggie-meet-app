import { Capacitor } from "@capacitor/core";
import { supabase } from "@/integrations/supabase/client";

/**
 * VeggieMeet Supporter (2026-12-21).
 *
 * A voluntary plan in the spirit of ReClub: nothing that is free today gets
 * locked, Supporters simply get a few small thank-yous (badge, priority in
 * Veggies Here, who viewed your profile). Payment providers plug in later:
 * Stripe Checkout on the web, Apple In-App Purchase on iOS. Until then the
 * Support screen shows the plan and owners can grant Supporter manually.
 */

export const SUPPORTER_NAME = "Supporter";

/**
 * Stripe Checkout is wired (edge functions `supporter-checkout` and
 * `stripe-webhook`, 2026-12-22). Set to false to fall back to "Coming soon"
 * buttons, e.g. while Stripe secrets are being rotated. iOS is gated
 * separately: Apple requires In-App Purchase there, so the native app never
 * opens Stripe (see `supporterCheckoutAvailable`).
 */
export const SUPPORTER_CHECKOUT_ENABLED = true;

/** Web only: the iPhone app must not sell subscriptions outside Apple IAP. */
export function supporterCheckoutAvailable(): boolean {
  return SUPPORTER_CHECKOUT_ENABLED && !Capacitor.isNativePlatform();
}

export interface SupporterPlan {
  id: "monthly" | "yearly";
  label: string;
  price: string;
  cadence: string;
  /** Short line under the price. */
  note: string | null;
}

export const SUPPORTER_PLANS: SupporterPlan[] = [
  { id: "monthly", label: "Monthly", price: "$2.99", cadence: "per month", note: null },
  { id: "yearly", label: "Yearly", price: "$24.99", cadence: "per year", note: "Two months free" },
];

export const SUPPORTER_BENEFITS: { title: string; detail: string }[] = [
  {
    title: "Supporter badge",
    detail: "A small leaf next to your name on your profile and in Veggies Here.",
  },
  {
    title: "Priority in Veggies Here",
    detail: "A gentle boost in the list, never above people you've actually met.",
  },
  {
    title: "See who viewed your profile",
    detail: "Names of the Veggies who looked at your profile in the last 30 days.",
  },
  {
    title: "Keep VeggieMeet growing",
    detail: "Your support pays for hosting, maps and new cities. No ads, ever.",
  },
];

/** True when `until` is a timestamp in the future. */
export function isSupporterUntil(until: string | null | undefined, now: Date = new Date()): boolean {
  if (!until) return false;
  const t = Date.parse(until);
  return Number.isFinite(t) && t > now.getTime();
}

/** "Dec 2026" */
export function formatSupporterMonth(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

/** "21 Mar 2027" */
export function formatSupporterDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

type RpcFn = <T>(name: string, args?: Record<string, unknown>) => Promise<{ data: T | null; error: { message: string } | null }>;
const rpc: RpcFn = <T,>(name: string, args?: Record<string, unknown>) =>
  (supabase.rpc as unknown as (n: string, a?: Record<string, unknown>) => Promise<{ data: T | null; error: { message: string } | null }>).call(supabase, name, args);

export interface SupporterStatus {
  is_supporter: boolean;
  supporter_since: string | null;
  supporter_until: string | null;
  provider: "manual" | "stripe" | "apple" | null;
  plan: "monthly" | "yearly" | "gift" | null;
  status: "active" | "cancelled" | "expired" | null;
  cancel_at_period_end: boolean;
}

export async function fetchMySupporterStatus(): Promise<SupporterStatus> {
  const { data, error } = await rpc<Partial<SupporterStatus>>("get_my_supporter_status");
  if (error) throw new Error(error.message);
  return {
    is_supporter: data?.is_supporter === true,
    supporter_since: data?.supporter_since ?? null,
    supporter_until: data?.supporter_until ?? null,
    provider: data?.provider ?? null,
    plan: data?.plan ?? null,
    status: data?.status ?? null,
    cancel_at_period_end: data?.cancel_at_period_end === true,
  };
}

export interface ProfileViewer {
  profile_id: string;
  display_name: string;
  avatar_url: string | null;
  city_name: string | null;
  is_active_host: boolean;
  is_supporter: boolean;
  last_viewed_at: string;
  views: number;
  relationship: "none" | "pending" | "connected" | "verified";
}

export interface ProfileViewers {
  is_supporter: boolean;
  week: number;
  month: number;
  total: number;
  hidden_count: number;
  viewers: ProfileViewer[];
}

export async function fetchMyProfileViewers(limit = 50): Promise<ProfileViewers> {
  const { data, error } = await rpc<Partial<ProfileViewers>>("get_my_profile_viewers", { _limit: limit });
  if (error) throw new Error(error.message);
  const n = (v: unknown) => Math.max(0, Number(v ?? 0) || 0);
  return {
    is_supporter: data?.is_supporter === true,
    week: n(data?.week),
    month: n(data?.month),
    total: n(data?.total),
    hidden_count: n(data?.hidden_count),
    viewers: Array.isArray(data?.viewers) ? (data!.viewers as ProfileViewer[]) : [],
  };
}

/* ----------------------------- Owner tools ----------------------------- */

export interface SupporterRow {
  profile_id: string;
  display_name: string;
  avatar_url: string | null;
  city_name: string | null;
  supporter_since: string | null;
  supporter_until: string | null;
  active: boolean;
  provider: string | null;
  plan: string | null;
  status: string | null;
}

export async function listSupporters(): Promise<{ items: SupporterRow[]; active_count: number }> {
  const { data, error } = await rpc<{ items?: SupporterRow[]; active_count?: number }>("list_supporters");
  if (error) throw new Error(error.message);
  return {
    items: Array.isArray(data?.items) ? data!.items! : [],
    active_count: Math.max(0, Number(data?.active_count ?? 0) || 0),
  };
}

export interface MemberSearchRow {
  profile_id: string;
  display_name: string;
  avatar_url: string | null;
  city_name: string | null;
  supporter_until: string | null;
  is_supporter: boolean;
}

export async function searchMembersForOwner(q: string, limit = 10): Promise<MemberSearchRow[]> {
  const { data, error } = await rpc<MemberSearchRow[]>("search_members_for_owner", { _q: q, _limit: limit });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? data : [];
}

export async function grantSupporter(profileId: string, months: number, note: string): Promise<void> {
  const { error } = await rpc<unknown>("grant_supporter", { _profile_id: profileId, _months: months, _note: note });
  if (error) throw new Error(error.message);
}

export async function revokeSupporter(profileId: string, note: string): Promise<void> {
  const { error } = await rpc<unknown>("revoke_supporter", { _profile_id: profileId, _note: note });
  if (error) throw new Error(error.message);
}

/* ------------------------------ Stripe (web) ------------------------------ */

async function readFunctionError(error: unknown): Promise<string> {
  const ctx = (error as { context?: { text?: () => Promise<string> } })?.context;
  if (ctx?.text) {
    try {
      const raw = await ctx.text();
      try {
        const parsed = JSON.parse(raw);
        return parsed.details ?? parsed.error ?? raw;
      } catch {
        return raw;
      }
    } catch {
      /* fall through */
    }
  }
  return error instanceof Error ? error.message : String(error);
}

async function callCheckout<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("supporter-checkout", { body });
  if (error) throw new Error(await readFunctionError(error));
  if (data?.error) throw new Error(String(data.error));
  return data as T;
}

/** Returns the Stripe Checkout URL to send the member to. */
export async function startSupporterCheckout(plan: SupporterPlan["id"]): Promise<string> {
  const data = await callCheckout<{ url?: string }>({ action: "checkout", plan });
  if (!data?.url) throw new Error("Couldn't start the checkout. Please try again.");
  return data.url;
}

/** Returns the Stripe billing-portal URL (change card, cancel, invoices). */
export async function openSupporterPortal(): Promise<string> {
  const data = await callCheckout<{ url?: string }>({ action: "portal" });
  if (!data?.url) throw new Error("Couldn't open the subscription page. Please try again.");
  return data.url;
}

/**
 * After Stripe redirects back with `?checkout=success&session_id=…`, apply
 * the new subscription immediately instead of waiting for the webhook.
 */
export async function syncSupporterCheckout(sessionId: string): Promise<"applied" | "pending"> {
  const data = await callCheckout<{ status?: string }>({ action: "sync", session_id: sessionId });
  return data?.status === "applied" ? "applied" : "pending";
}

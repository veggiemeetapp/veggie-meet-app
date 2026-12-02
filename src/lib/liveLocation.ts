/**
 * Live location in meetup chats — client wrappers for the SECURITY DEFINER
 * RPCs in 20261202100000_meetup_live_location.sql. Opt-in, time-boxed: a
 * participant can share from 2 hours before the meetup until 1 hour after it
 * ends; positions expire 3 minutes after the last update, so the panel keeps
 * re-sending while sharing is on. Only chat participants see positions, and
 * blocked members never see each other.
 */
import { supabase } from "@/integrations/supabase/client";

type RpcFn = <T>(name: string, args?: Record<string, unknown>) => Promise<{ data: T | null; error: { message: string } | null }>;
const rpc: RpcFn = <T,>(name: string, args?: Record<string, unknown>) =>
  (supabase.rpc as unknown as (n: string, a?: Record<string, unknown>) => Promise<{ data: T | null; error: { message: string } | null }>).call(supabase, name, args);

export interface LivePerson {
  id: string;
  display_name: string;
  avatar_url: string | null;
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
  updated_at: string;
  is_me: boolean;
}

export interface LiveLocationContext {
  available: boolean;
  opens_at?: string;
  closes_at?: string;
  sharing: boolean;
  people: LivePerson[];
}

const EMPTY: LiveLocationContext = { available: false, sharing: false, people: [] };

export const liveLocationKey = (chatId: string) => ["live-location", chatId] as const;

/** How often a fresh fix is sent while sharing (server rows expire after 3 minutes). */
export const LIVE_LOCATION_PUSH_MS = 30_000;

export async function fetchLiveLocationContext(chatId: string): Promise<LiveLocationContext> {
  const { data, error } = await rpc<LiveLocationContext>("get_live_location_context", { _chat_id: chatId });
  if (error) throw new Error(error.message);
  return data ?? EMPTY;
}

export async function shareLiveLocation(
  chatId: string,
  latitude: number,
  longitude: number,
  accuracyM: number | null,
): Promise<LiveLocationContext> {
  const { data, error } = await rpc<LiveLocationContext>("share_live_location", {
    _chat_id: chatId,
    _lat: latitude,
    _lng: longitude,
    _accuracy_m: accuracyM == null ? null : Math.round(accuracyM),
  });
  if (error) throw new Error(error.message);
  return data ?? EMPTY;
}

export async function stopLiveLocation(chatId: string): Promise<LiveLocationContext> {
  const { data, error } = await rpc<LiveLocationContext>("stop_live_location", { _chat_id: chatId });
  if (error) throw new Error(error.message);
  return data ?? EMPTY;
}

/** Maps link that opens in the platform's maps app (Apple Maps on iOS, Google elsewhere). */
export function mapsUrlFor(latitude: number, longitude: number, label?: string): string {
  const q = `${latitude.toFixed(6)},${longitude.toFixed(6)}`;
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  if (/iPhone|iPad|iPod|Macintosh/.test(ua)) {
    return `https://maps.apple.com/?q=${encodeURIComponent(label ?? "Veggie")}&ll=${q}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${q}`;
}

/** Short "updated 20 s ago" label. */
export function updatedAgoLabel(iso: string, now: number = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  return `${m} min ago`;
}

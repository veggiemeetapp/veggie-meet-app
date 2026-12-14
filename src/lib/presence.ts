/**
 * "Here now" presence (2026-12-14). Arriving in a VeggieMeet city makes the
 * member appear in that city's Veggies nearby, NomadTable-style. The device
 * position is resolved to a city server-side (report_my_presence) and only
 * the city is stored; it expires after 7 days unless the app refreshes it.
 * Off switch: Settings → Privacy → "Share my city automatically".
 */
import { supabase } from "@/integrations/supabase/client";
import { getStoredPermission, setStoredPermission } from "@/lib/permissions";

export interface PresenceCity {
  id: string;
  name: string;
}

export interface PresenceReport {
  ok: boolean;
  reason?: "unauthenticated" | "disabled" | "location_unavailable";
  city: PresenceCity | null;
}

export interface DevicePosition {
  latitude: number;
  longitude: number;
  accuracy: number | null;
}

/** Per-device throttle: at most one report per 30 minutes. */
export const PRESENCE_REPORT_INTERVAL_MS = 30 * 60_000;
const LAST_REPORT_KEY = "vm:presence-last-report";

export function shouldReportPresence(now: number, lastReportedAt: number | null): boolean {
  if (lastReportedAt == null || !Number.isFinite(lastReportedAt)) return true;
  return now - lastReportedAt >= PRESENCE_REPORT_INTERVAL_MS;
}

export function readLastPresenceReport(): number | null {
  try {
    const raw = localStorage.getItem(LAST_REPORT_KEY);
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

export function writeLastPresenceReport(at: number): void {
  try {
    localStorage.setItem(LAST_REPORT_KEY, String(at));
  } catch {
    /* storage unavailable */
  }
}

/**
 * One low-accuracy fix, never a watch. Resolves null when the device cannot
 * or will not share a position; it never throws.
 */
export function readDevicePosition(): Promise<DevicePosition | null> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      navigator.geolocation.getCurrentPosition(
        (pos) =>
          resolve({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
          }),
        () => resolve(null),
        { enableHighAccuracy: false, timeout: 10_000, maximumAge: 10 * 60_000 },
      );
    } catch {
      resolve(null);
    }
  });
}

export async function reportPresence(p: DevicePosition): Promise<PresenceReport> {
  const { data, error } = await (supabase.rpc as unknown as (
    n: string,
    a: Record<string, unknown>,
  ) => Promise<{ data: PresenceReport | null; error: { message: string } | null }>).call(supabase, "report_my_presence", {
    _latitude: p.latitude,
    _longitude: p.longitude,
    _accuracy: p.accuracy,
  });
  if (error) throw new Error(error.message);
  return data ?? { ok: false, city: null };
}

export async function clearPresence(): Promise<void> {
  const { error } = await (supabase.rpc as unknown as (n: string) => Promise<{ error: { message: string } | null }>).call(
    supabase,
    "clear_my_presence",
  );
  if (error) throw new Error(error.message);
}

/**
 * True when this device already lets VeggieMeet read its position, either
 * because the member answered our prompt ("granted" on record) or because the
 * browser/OS reports the permission as granted. Never prompts.
 */
export async function locationAlreadyGranted(): Promise<boolean> {
  if (getStoredPermission("location") === "granted") return true;
  try {
    if (typeof navigator === "undefined" || !navigator.permissions?.query) return false;
    const st = await navigator.permissions.query({ name: "geolocation" as PermissionName });
    if (st.state === "granted") {
      setStoredPermission("location", "granted");
      return true;
    }
  } catch {
    /* unsupported */
  }
  return false;
}

const OPT_IN_DISMISSED_KEY = "vm:herenow-optin-dismissed";

/** The one-time "turn on location" card: show until answered or dismissed. */
export function shouldOfferHereNowOptIn(): boolean {
  if (getStoredPermission("location") !== null) return false;
  try {
    return localStorage.getItem(OPT_IN_DISMISSED_KEY) !== "1";
  } catch {
    return true;
  }
}

export function dismissHereNowOptIn(): void {
  try {
    localStorage.setItem(OPT_IN_DISMISSED_KEY, "1");
  } catch {
    /* ignore */
  }
}

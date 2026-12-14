import { supabase } from "@/integrations/supabase/client";
import { reportPresence, writeLastPresenceReport } from "@/lib/presence";
import { logOnboardingEvent } from "@/lib/onboarding";

export type PermissionResult = "granted" | "denied" | "dismissed" | "unsupported";
export type PermissionKind = "notification" | "location";

const LS_PREFIX = "veggiemeet_perm_";
export const permKey = (k: PermissionKind) => `${LS_PREFIX}${k}`;

export function getStoredPermission(k: PermissionKind): PermissionResult | null {
  try {
    return (localStorage.getItem(permKey(k)) as PermissionResult | null) ?? null;
  } catch {
    return null;
  }
}

export function setStoredPermission(k: PermissionKind, r: PermissionResult) {
  try {
    localStorage.setItem(permKey(k), r);
  } catch {
    /* ignore */
  }
}

/**
 * WO-078: permission answers are application state tied to the signed-in
 * member, not to the device. Clearing them on sign-out means the next identity
 * on this browser never inherits the previous member's location/notification
 * state. Browser-level OS permission is untouched (we cannot and should not
 * change it), but the app recomputes its own state per session.
 */
export function clearStoredPermissions() {
  try {
    (["notification", "location"] as PermissionKind[]).forEach((k) =>
      localStorage.removeItem(permKey(k)),
    );
  } catch {
    /* ignore */
  }
}


export async function recordPermissionResult(kind: PermissionKind, result: PermissionResult) {
  setStoredPermission(kind, result);
  logOnboardingEvent(`${kind}_permission_result`, { result });
  try {
    await (supabase.rpc as unknown as (n: string, a: Record<string, unknown>) => Promise<{ error: unknown }>)
      .call(supabase, "record_permission_result", { _kind: kind, _result: result });
  } catch {
    /* non-blocking */
  }
}

export async function requestNotificationPermission(): Promise<PermissionResult> {
  if (typeof window === "undefined" || !("Notification" in window)) {
    await recordPermissionResult("notification", "unsupported");
    return "unsupported";
  }
  const existing = Notification.permission;
  if (existing === "granted" || existing === "denied") {
    const r: PermissionResult = existing;
    await recordPermissionResult("notification", r);
    return r;
  }
  try {
    const r = await Notification.requestPermission();
    const mapped: PermissionResult = r === "default" ? "dismissed" : (r as PermissionResult);
    await recordPermissionResult("notification", mapped);
    return mapped;
  } catch {
    await recordPermissionResult("notification", "dismissed");
    return "dismissed";
  }
}

export async function requestLocationPermission(): Promise<PermissionResult> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
    await recordPermissionResult("location", "unsupported");
    return "unsupported";
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        await recordPermissionResult("location", "granted");
        resolve("granted");
        // 2026-12-14: the first fix also sets "Here now" presence (city only;
        // the server keeps no coordinates). Best-effort, never blocks.
        try {
          const res = await reportPresence({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
          });
          if (res.ok) writeLastPresenceReport(Date.now());
        } catch {
          /* ignore */
        }
      },
      async (err) => {
        const r: PermissionResult = err.code === err.PERMISSION_DENIED ? "denied" : "dismissed";
        await recordPermissionResult("location", r);
        resolve(r);
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000 },
    );
  });
}

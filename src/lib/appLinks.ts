import { Capacitor } from "@capacitor/core";
import { sanitizeInternalPath } from "@/lib/authRedirect";

/**
 * Links between the web app and the iPhone app (2026-12-27).
 *
 * A shared Meetup link is a normal https URL. On an iPhone browser we offer to
 * open it in the VeggieMeet app: the app's custom scheme is tried first and,
 * if nothing picks it up within a moment, the App Store listing opens instead.
 * Inside the app, `NativeDeepLinkBridge` turns both the custom-scheme form and
 * a Universal Link (https://veggiemeet.app/...) into a router path.
 */

export const APP_STORE_ID = "6820171907";
export const APP_STORE_URL = `https://apps.apple.com/app/veggiemeet/id${APP_STORE_ID}`;

/** Registered in ios/App/App/Info.plist (CFBundleURLSchemes). */
export const IOS_URL_SCHEME = "app.veggiemeet.ios";
/** Host that marks "open this in-app path"; `auth` is reserved for OAuth. */
const DEEP_LINK_HOST = "open";

const WEB_HOSTS = new Set(["veggiemeet.app", "www.veggiemeet.app"]);

/** `app.veggiemeet.ios://open/meetup/<id>` */
export function nativeDeepLink(path: string): string {
  const clean = sanitizeInternalPath(path) ?? "/";
  return `${IOS_URL_SCHEME}://${DEEP_LINK_HOST}${clean}`;
}

/**
 * The router path an incoming app URL points at, or null when the URL is not
 * ours (OAuth callbacks, foreign hosts, malformed input).
 */
export function routeFromAppUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  const protocol = url.protocol.replace(/:$/, "");
  if (protocol === IOS_URL_SCHEME) {
    if (url.hostname !== DEEP_LINK_HOST) return null;
    return sanitizeInternalPath(url.pathname + url.search + url.hash);
  }
  if (protocol === "https" && WEB_HOSTS.has(url.hostname)) {
    const path = sanitizeInternalPath(url.pathname + url.search + url.hash);
    if (!path || path === "/" || path.startsWith("/~oauth") || path.startsWith("/auth/")) return null;
    return path;
  }
  return null;
}

export function isIosUserAgent(ua: string = typeof navigator === "undefined" ? "" : navigator.userAgent): boolean {
  return /iPhone|iPad|iPod/i.test(ua);
}

function isStandaloneDisplay(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  try {
    return window.matchMedia("(display-mode: standalone)").matches;
  } catch {
    return false;
  }
}

/**
 * True in an iPhone/iPad browser tab (Safari, Chrome, in-app browsers), false
 * inside the native app, in the installed PWA and on every other platform.
 */
export function shouldOfferIosApp(): boolean {
  if (typeof window === "undefined") return false;
  if (Capacitor.isNativePlatform()) return false;
  if (!isIosUserAgent()) return false;
  if (isStandaloneDisplay()) return false;
  return true;
}

const FALLBACK_DELAY_MS = 1600;

/**
 * Try the app, fall back to the App Store. iOS gives no "is it installed"
 * API to a web page, so: navigate to the custom scheme; if this page is still
 * the visible foreground document shortly after, nothing claimed the link and
 * the App Store listing opens instead. Leaving the page (app opened) cancels
 * the fallback. Returns a cancel function for unmounts.
 */
export function openInIosApp(path: string, now: () => number = Date.now): () => void {
  if (typeof window === "undefined") return () => undefined;
  const started = now();
  let settled = false;
  const cancel = () => {
    settled = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onHide);
    window.removeEventListener("pagehide", cancel);
    window.removeEventListener("blur", onHide);
  };
  const onHide = () => {
    if (document.visibilityState === "hidden" || document.hidden) cancel();
  };
  const timer = window.setTimeout(() => {
    if (settled) return;
    // A long gap means the tab was suspended while the app was open; don't
    // bounce the member to the App Store when they come back.
    const tooLate = now() - started > FALLBACK_DELAY_MS * 2;
    cancel();
    if (!tooLate && document.visibilityState === "visible") window.location.href = APP_STORE_URL;
  }, FALLBACK_DELAY_MS);
  document.addEventListener("visibilitychange", onHide);
  window.addEventListener("pagehide", cancel);
  window.addEventListener("blur", onHide);
  window.location.href = nativeDeepLink(path);
  return cancel;
}

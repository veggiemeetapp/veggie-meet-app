import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { Smartphone, X } from "lucide-react";
import { openInIosApp, shouldOfferIosApp } from "@/lib/appLinks";

const DISMISS_KEY = "vm.openInApp.dismissed";

/**
 * "Open in the VeggieMeet app" strip for iPhone browsers (2026-12-27).
 *
 * Shown above a shared page (Meetups today) when the page is viewed in Safari,
 * Chrome or an in-app browser on iOS. One tap tries the app and falls back to
 * the App Store; the strip stays away inside the native app, in the installed
 * PWA, on Android and desktop, and for the rest of the tab once dismissed.
 */
export function OpenInAppBanner({ label = "Open in the VeggieMeet app" }: { label?: string }) {
  const location = useLocation();
  const [visible, setVisible] = useState(false);
  const [opening, setOpening] = useState(false);
  const cancelRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let dismissed = false;
    try {
      dismissed = sessionStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      /* storage unavailable: show it */
    }
    setVisible(!dismissed && shouldOfferIosApp());
  }, []);

  useEffect(() => () => cancelRef.current?.(), []);

  if (!visible) return null;

  const path = location.pathname + location.search;

  const open = () => {
    setOpening(true);
    cancelRef.current?.();
    cancelRef.current = openInIosApp(path);
    window.setTimeout(() => setOpening(false), 4000);
  };

  const dismiss = () => {
    try {
      sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* ignore */
    }
    setVisible(false);
  };

  return (
    <div
      className="mx-4 mt-3 flex items-center gap-3 rounded-card border border-primary/20 bg-soft-green/60 px-3 py-2.5"
      role="region"
      aria-label="Open in the VeggieMeet app"
      data-testid="open-in-app-banner"
    >
      <div className="w-9 h-9 rounded-xl bg-primary text-primary-foreground flex items-center justify-center shrink-0">
        <Smartphone className="w-[18px] h-[18px]" aria-hidden />
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-semibold text-charcoal leading-tight">{label}</div>
        <div className="text-[11px] text-charcoal-muted mt-0.5">
          Opens the app, or the App Store if you don't have it yet.
        </div>
      </div>
      <button
        type="button"
        onClick={open}
        disabled={opening}
        className="shrink-0 rounded-full bg-primary text-primary-foreground text-xs font-semibold px-3.5 py-2 disabled:opacity-60"
      >
        {opening ? "Opening…" : "Open"}
      </button>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Not now"
        className="shrink-0 -mr-1 p-1.5 rounded-full text-charcoal-muted hover:bg-black/5"
      >
        <X className="w-4 h-4" aria-hidden />
      </button>
    </div>
  );
}

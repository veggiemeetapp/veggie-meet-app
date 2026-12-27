import { useEffect, useRef } from "react";
import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { useNavigate } from "react-router-dom";
import { routeFromAppUrl } from "@/lib/appLinks";
import { nativeAuthApp, parseNativeOAuthCallback } from "@/lib/nativeOAuth";

/**
 * Routes incoming app URLs (custom scheme `app.veggiemeet.ios://open/...` and
 * Universal Links `https://veggiemeet.app/...`) to the matching screen.
 * OAuth callbacks are left to `NativeAuthBridge`. Mirrors that component's
 * once-per-process launch-URL check so a cold start by link lands on the
 * shared page instead of Today.
 */
let launchUrlChecked = false;
const handledUrls = new Set<string>();

export function resetNativeDeepLinkBridgeStateForTests(): void {
  launchUrlChecked = false;
  handledUrls.clear();
}

export function NativeDeepLinkBridge() {
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let active = true;
    const handles: PluginListenerHandle[] = [];

    const handle = (url: string | null | undefined) => {
      if (!active || !url || parseNativeOAuthCallback(url)) return;
      const path = routeFromAppUrl(url);
      if (!path || handledUrls.has(url)) return;
      handledUrls.add(url);
      navigateRef.current(path);
    };

    void nativeAuthApp
      .addListener("appUrlOpen", ({ url }) => handle(url))
      .then((h) => {
        if (active) handles.push(h);
        else void h.remove();
      });

    if (!launchUrlChecked) {
      launchUrlChecked = true;
      void nativeAuthApp.getLaunchUrl().then((launch) => handle(launch?.url));
    }

    return () => {
      active = false;
      for (const h of handles) void h.remove();
    };
  }, []);

  return null;
}

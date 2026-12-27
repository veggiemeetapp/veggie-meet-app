import { describe, expect, it } from "vitest";
import { APP_STORE_URL, isIosUserAgent, nativeDeepLink, routeFromAppUrl } from "./appLinks";

describe("appLinks", () => {
  it("builds the custom-scheme deep link for an in-app path", () => {
    expect(nativeDeepLink("/meetup/abc")).toBe("app.veggiemeet.ios://open/meetup/abc");
    expect(nativeDeepLink("/veggie/x?tab=1")).toBe("app.veggiemeet.ios://open/veggie/x?tab=1");
  });

  it("falls back to the root for unsafe paths", () => {
    expect(nativeDeepLink("//evil.test")).toBe("app.veggiemeet.ios://open/");
    expect(nativeDeepLink("https://evil.test/x")).toBe("app.veggiemeet.ios://open/");
  });

  it("maps custom-scheme and Universal Links back to router paths", () => {
    expect(routeFromAppUrl("app.veggiemeet.ios://open/meetup/abc")).toBe("/meetup/abc");
    expect(routeFromAppUrl("https://veggiemeet.app/meetup/abc?x=1")).toBe("/meetup/abc?x=1");
    expect(routeFromAppUrl("https://www.veggiemeet.app/veggie/42")).toBe("/veggie/42");
  });

  it("ignores URLs that are not app links", () => {
    expect(routeFromAppUrl("app.veggiemeet.ios://auth/callback?code=1")).toBeNull();
    expect(routeFromAppUrl("https://veggiemeet.app/")).toBeNull();
    expect(routeFromAppUrl("https://veggiemeet.app/~oauth/callback")).toBeNull();
    expect(routeFromAppUrl("https://evil.test/meetup/abc")).toBeNull();
    expect(routeFromAppUrl("not a url")).toBeNull();
    expect(routeFromAppUrl(null)).toBeNull();
  });

  it("detects iPhone and iPad user agents", () => {
    expect(isIosUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/130")).toBe(true);
    expect(isIosUserAgent("Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130")).toBe(false);
    expect(isIosUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Safari/605.1.15")).toBe(false);
  });

  it("points at the VeggieMeet App Store listing", () => {
    expect(APP_STORE_URL).toBe("https://apps.apple.com/app/veggiemeet/id6820171907");
  });
});

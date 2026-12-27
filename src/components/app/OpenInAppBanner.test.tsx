import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const mocks = vi.hoisted(() => ({ isNativePlatform: vi.fn(() => false) }));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: mocks.isNativePlatform } }));

import { OpenInAppBanner } from "./OpenInAppBanner";

const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1";
const originalLocation = window.location;

function mountAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <OpenInAppBanner label="Open this Meetup in the VeggieMeet app" />
    </MemoryRouter>,
  );
}

describe("OpenInAppBanner", () => {
  let ua = IPHONE_UA;
  let href = "";

  beforeEach(() => {
    sessionStorage.clear();
    mocks.isNativePlatform.mockReturnValue(false);
    vi.spyOn(navigator, "userAgent", "get").mockImplementation(() => ua);
    href = "";
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        get href() {
          return href;
        },
        set href(v: string) {
          href = v;
        },
      },
    });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    ua = IPHONE_UA;
  });

  it("shows on an iPhone browser and tries the app, then the App Store", () => {
    vi.useFakeTimers();
    mountAt("/meetup/abc");
    expect(screen.getByTestId("open-in-app-banner")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(href).toBe("app.veggiemeet.ios://open/meetup/abc");
    act(() => {
      vi.advanceTimersByTime(1700);
    });
    expect(href).toBe("https://apps.apple.com/app/veggiemeet/id6820171907");
  });

  it("does not bounce to the App Store once the page went to the background", () => {
    vi.useFakeTimers();
    mountAt("/meetup/abc");
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    act(() => {
      vi.advanceTimersByTime(1700);
    });
    expect(href).toBe("app.veggiemeet.ios://open/meetup/abc");
  });

  it("stays hidden inside the native app and on Android", () => {
    mocks.isNativePlatform.mockReturnValue(true);
    const { unmount } = mountAt("/meetup/abc");
    expect(screen.queryByTestId("open-in-app-banner")).toBeNull();
    unmount();
    mocks.isNativePlatform.mockReturnValue(false);
    ua = "Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130 Mobile";
    mountAt("/meetup/abc");
    expect(screen.queryByTestId("open-in-app-banner")).toBeNull();
  });

  it("remembers a dismissal for the rest of the tab", () => {
    const { unmount } = mountAt("/meetup/abc");
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByTestId("open-in-app-banner")).toBeNull();
    unmount();
    mountAt("/meetup/abc");
    expect(screen.queryByTestId("open-in-app-banner")).toBeNull();
  });
});

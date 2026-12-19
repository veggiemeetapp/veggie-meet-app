import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  // Matches the permanent App ID registered in Apple Developer.
  appId: "app.veggiemeet.ios",
  appName: "VeggieMeet",
  webDir: "dist",
  ios: {
    // Long-pressing an image or link in WKWebView opens the system preview
    // sheet (Share / Save to Photos / Copy Subject / Look Up). On iOS 17+ that
    // sheet crashes the app when dismissed over our avatars. The app has no
    // use for link or image previews, so turn them off at the web view.
    allowsLinkPreview: false,
  },
};

export default config;

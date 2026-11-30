import { describe, expect, it } from "vitest";
import { cleanSocialHandle } from "./socials";

describe("cleanSocialHandle", () => {
  it("strips @ and profile URLs", () => {
    expect(cleanSocialHandle("@ann.lee")).toBe("ann.lee");
    expect(cleanSocialHandle("https://www.instagram.com/ann.lee/")).toBe("ann.lee");
    expect(cleanSocialHandle("tiktok.com/@ann_tt?lang=en")).toBe("ann_tt");
    expect(cleanSocialHandle("  ann  ")).toBe("ann");
  });
  it("rejects junk", () => {
    expect(cleanSocialHandle("")).toBeNull();
    expect(cleanSocialHandle("bad handle!")).toBeNull();
    expect(cleanSocialHandle("a".repeat(31))).toBeNull();
  });
});

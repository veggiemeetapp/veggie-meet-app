import { describe, expect, it } from "vitest";
import { normalizeProfileCountries } from "./profileCountries";

describe("normalizeProfileCountries", () => {
  it("tolerates the pre-globe payload (codes only)", () => {
    const r = normalizeProfileCountries({ available: true, profile_id: "p1", codes: ["vn", "th", "zz"] }, "p1");
    expect(r.codes).toEqual(["VN", "TH"]);
    expect(r.home).toBeNull();
    expect(r.pin).toBeNull();
    expect(r.trips).toEqual([]);
    expect(r.stamps).toEqual([]);
  });

  it("keeps the globe layers and drops malformed entries", () => {
    const r = normalizeProfileCountries(
      {
        available: true,
        profile_id: "p1",
        codes: ["VN"],
        home: { city: "Da Nang", country_code: "vn", lng: "108.2" as unknown as number, lat: 16.05 },
        pin: { city: "Bangkok", country_code: "TH", lng: 100.5, lat: 13.75, kind: "trip" },
        trips: [
          { city: "Tokyo", country_code: "JP", lng: 139.69, lat: 35.68, start_date: "2026-12-19", end_date: "2026-12-29" },
          { city: "Nowhere", country_code: "XX", lng: 0, lat: 0, start_date: "2026-12-19", end_date: "2026-12-29" },
          { city: "No coords", country_code: "SG", lng: null as unknown as number, lat: 1, start_date: "2026-12-19", end_date: "2026-12-29" },
        ],
        stamps: [
          { country_code: "vn", meetups: 3 },
          { country_code: "TH", meetups: 0 },
          { country_code: "ZZ", meetups: 2 },
        ],
      },
      "p1",
    );
    expect(r.home).toEqual({ city: "Da Nang", country_code: "VN", lng: 108.2, lat: 16.05 });
    expect(r.pin).toEqual({ city: "Bangkok", country_code: "TH", lng: 100.5, lat: 13.75, kind: "trip" });
    expect(r.trips.map((t) => t.city)).toEqual(["Tokyo"]);
    expect(r.stamps).toEqual([{ country_code: "VN", meetups: 3 }]);
  });

  it("marks the list unavailable when the backend says so", () => {
    const r = normalizeProfileCountries({ available: false, profile_id: "p2", codes: [] }, "p2");
    expect(r.available).toBe(false);
    expect(r.profile_id).toBe("p2");
  });
});

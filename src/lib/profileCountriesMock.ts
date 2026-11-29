import { MOCK_PROFILE_ID, mockDelay } from "@/lib/collectionMock";
import type { ProfileCountries } from "@/lib/profileCountries";

/** Owner Test mode: in-memory countries, reset when Test mode is switched on. */
let mine: string[] = ["VN", "TH", "JP"];

export function resetMockCountries(): void {
  mine = ["VN", "TH", "JP"];
}

const DA_NANG = { city: "Da Nang", country_code: "VN", lng: 108.2, lat: 16.05 };
const BANGKOK = { city: "Bangkok", country_code: "TH", lng: 100.5, lat: 13.75 };
const TOKYO = { city: "Tokyo", country_code: "JP", lng: 139.69, lat: 35.68 };
const SINGAPORE = { city: "Singapore", country_code: "SG", lng: 103.82, lat: 1.35 };

function iso(daysFromNow: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  return d.toISOString().slice(0, 10);
}

export async function mockFetchCountries(profileId: string, self: boolean): Promise<ProfileCountries> {
  if (self) {
    return mockDelay({
      available: true,
      profile_id: profileId,
      codes: [...mine],
      home: DA_NANG,
      pin: { ...BANGKOK, kind: "trip" },
      trips: [{ ...TOKYO, start_date: iso(20), end_date: iso(30) }],
      stamps: [
        { country_code: "VN", meetups: 4 },
        { country_code: "TH", meetups: 1 },
      ],
    });
  }
  return mockDelay({
    available: true,
    profile_id: profileId,
    codes: ["VN", "SG", "KR", "JP", "ID"],
    home: SINGAPORE,
    pin: { ...SINGAPORE, kind: "home" },
    trips: [{ ...DA_NANG, start_date: iso(8), end_date: iso(14) }],
    stamps: [
      { country_code: "SG", meetups: 2 },
      { country_code: "VN", meetups: 1 },
    ],
  });
}

export async function mockSaveCountries(codes: string[]): Promise<ProfileCountries> {
  mine = Array.from(new Set(codes.map((c) => c.toUpperCase())));
  const cur = await mockFetchCountries(MOCK_PROFILE_ID, true);
  return { ...cur, codes: [...mine] };
}

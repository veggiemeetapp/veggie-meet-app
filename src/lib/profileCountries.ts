import { supabase } from "@/integrations/supabase/client";
import { isCountryCode } from "@/lib/countries";

/** A city on the globe (Home City, current trip or upcoming trip). */
export interface GlobePlace {
  city: string;
  /** ISO alpha-2, upper case. */
  country_code: string;
  lng: number;
  lat: number;
}

export interface GlobePin extends GlobePlace {
  /** "trip" when a trip covers today, otherwise the Home City. */
  kind: "home" | "trip";
}

export interface GlobeTrip extends GlobePlace {
  /** ISO dates (YYYY-MM-DD). */
  start_date: string;
  end_date: string;
}

/** Passport stamp: verified meetups attended or hosted in one country. */
export interface CountryStamp {
  country_code: string;
  meetups: number;
}

/** Countries a member says they have set foot in (honour based, member entered). */
export interface ProfileCountries {
  available: boolean;
  profile_id: string;
  /** ISO alpha-2 codes in the order they were added. */
  codes: string[];
  /** Home City country, drawn in its own colour. Null when no Home City. */
  home: GlobePlace | null;
  /** Where the member is now. Null when the viewer may not see presence. */
  pin: GlobePin | null;
  /** Upcoming trips, soonest first. Empty when hidden from the viewer. */
  trips: GlobeTrip[];
  /** Verified-meetup stamps per country, most meetups first. */
  stamps: CountryStamp[];
}

type RpcFn = <T>(name: string, args?: Record<string, unknown>) => Promise<{ data: T | null; error: { message: string } | null }>;
const rpc: RpcFn = <T,>(name: string, args?: Record<string, unknown>) =>
  (supabase.rpc as unknown as (n: string, a?: Record<string, unknown>) => Promise<{ data: T | null; error: { message: string } | null }>).call(supabase, name, args);

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

function place(raw: unknown): GlobePlace | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const code = typeof r.country_code === "string" ? r.country_code.toUpperCase() : "";
  const lng = num(r.lng);
  const lat = num(r.lat);
  if (!isCountryCode(code) || lng === null || lat === null) return null;
  return { city: typeof r.city === "string" ? r.city : "", country_code: code, lng, lat };
}

/**
 * Shape the RPC payload for the UI. Tolerates the pre-globe payload (only
 * codes) so an older backend never breaks the pill.
 */
export function normalizeProfileCountries(raw: Partial<ProfileCountries> | null | undefined, profileId: string): ProfileCountries {
  const codes = Array.isArray(raw?.codes) ? raw!.codes.filter((c): c is string => typeof c === "string") : [];
  const rawPin = raw?.pin as Partial<GlobePin> | null | undefined;
  const pinPlace = place(rawPin);
  const trips: GlobeTrip[] = (Array.isArray(raw?.trips) ? raw!.trips : [])
    .map((t) => {
      const p = place(t);
      const tt = t as Partial<GlobeTrip> | null;
      if (!p || typeof tt?.start_date !== "string" || typeof tt?.end_date !== "string") return null;
      return { ...p, start_date: tt.start_date, end_date: tt.end_date };
    })
    .filter((t): t is GlobeTrip => !!t);
  const stamps: CountryStamp[] = (Array.isArray(raw?.stamps) ? raw!.stamps : [])
    .map((s) => {
      const ss = s as Partial<CountryStamp> | null;
      const code = typeof ss?.country_code === "string" ? ss.country_code.toUpperCase() : "";
      const n = num(ss?.meetups) ?? 0;
      return isCountryCode(code) && n > 0 ? { country_code: code, meetups: Math.floor(n) } : null;
    })
    .filter((s): s is CountryStamp => !!s);
  return {
    available: raw?.available === true,
    profile_id: raw?.profile_id ?? profileId,
    // Only codes the client knows count toward n/195; unknown ones are kept out of the UI.
    codes: codes.map((c) => c.toUpperCase()).filter(isCountryCode),
    home: place(raw?.home),
    pin: pinPlace ? { ...pinPlace, kind: rawPin?.kind === "trip" ? "trip" : "home" } : null,
    trips,
    stamps,
  };
}

export async function fetchProfileCountries(profileId: string): Promise<ProfileCountries> {
  const { data, error } = await rpc<ProfileCountries>("get_profile_countries", { _profile_id: profileId });
  if (error) throw new Error(error.message);
  return normalizeProfileCountries(data, profileId);
}

/**
 * Replace my visited list. The RPC only returns the codes; the globe layers
 * are carried over from `previous` so the screen does not flash empty.
 */
export async function saveMyCountries(codes: string[], previous?: ProfileCountries | null): Promise<ProfileCountries> {
  const { data, error } = await rpc<Partial<ProfileCountries>>("set_my_countries", { _codes: codes });
  if (error) throw new Error(error.message);
  const base = normalizeProfileCountries(data, data?.profile_id ?? previous?.profile_id ?? "");
  return previous ? { ...previous, ...base, home: previous.home, pin: previous.pin, trips: previous.trips, stamps: previous.stamps } : base;
}

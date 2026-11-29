-- 2026-11-29 — Profile globe, NomadTable parity.
--
-- get_profile_countries() keeps its signature and its existing keys
-- (available, profile_id, codes) and adds four read-only layers for the globe:
--
--   home   — the member's Home City country (drawn in its own colour).
--   pin    — where the member is right now: the city of a trip covering today,
--            otherwise the Home City. Trip pins are the city the member typed,
--            never device location.
--   trips  — upcoming trips (city, country, dates), max 10, soonest first.
--   stamps — "passport stamps": how many verified meetups the member attended
--            or legitimately hosted in each country. Same rules as the
--            Collection: checked_in/attended, meetup ended, not cancelled; a
--            hosted meetup counts only with at least one checked-in attendee.
--
-- Another member sees pin + trips only if the profile is discovery-eligible for
-- the viewer (same gate as Veggies Here); the home country and stamps follow
-- the existing profile gate (live, onboarded, not blocked either way).
-- Nothing is written; no table or policy changes.

CREATE OR REPLACE FUNCTION public.get_profile_countries(_profile_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  me uuid;
  target record;
  codes text[];
  home_j jsonb;
  pin_j jsonb;
  trips_j jsonb;
  stamps_j jsonb;
  presence_ok boolean;
  today date;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF _profile_id IS NULL THEN RAISE EXCEPTION 'profile required'; END IF;

  SELECT p.id, p.deleted_at, p.onboarding_completed, p.home_city_id INTO target
    FROM public.profiles p WHERE p.id = _profile_id;

  IF me <> _profile_id THEN
    IF NOT FOUND OR target.deleted_at IS NOT NULL OR target.onboarding_completed IS NOT TRUE
       OR public.is_blocked_between(me, _profile_id) THEN
      RETURN jsonb_build_object('available', false, 'profile_id', _profile_id, 'codes', '[]'::jsonb,
                                'home', NULL, 'pin', NULL, 'trips', '[]'::jsonb, 'stamps', '[]'::jsonb);
    END IF;
    presence_ok := EXISTS (SELECT 1 FROM public.discovery_eligible_profile_ids(me, true) e WHERE e = _profile_id);
  ELSE
    IF NOT FOUND THEN RAISE EXCEPTION 'profile required'; END IF;
    presence_ok := true;
  END IF;

  SELECT COALESCE(array_agg(country_code ORDER BY added_at, country_code), '{}')
    INTO codes
    FROM public.profile_countries WHERE profile_id = _profile_id;

  -- Home City → home country (+ fallback pin).
  SELECT jsonb_build_object('city', c.name, 'country_code', upper(c.country_code),
                            'lng', c.longitude, 'lat', c.latitude)
    INTO home_j
    FROM public.cities c
   WHERE c.id = target.home_city_id AND c.country_code ~* '^[a-z]{2}$';

  today := CURRENT_DATE;
  trips_j := '[]'::jsonb;
  pin_j := NULL;

  IF presence_ok THEN
    -- Current trip (covers today in the city's own timezone) wins the pin.
    SELECT jsonb_build_object('kind', 'trip', 'city', c.name, 'country_code', upper(c.country_code),
                              'lng', c.longitude, 'lat', c.latitude)
      INTO pin_j
      FROM public.profile_trips t
      JOIN public.cities c ON c.id = t.city_id
     WHERE t.profile_id = _profile_id
       AND (now() AT TIME ZONE c.timezone)::date BETWEEN t.start_date AND t.end_date
       AND c.longitude IS NOT NULL AND c.latitude IS NOT NULL
     ORDER BY t.start_date DESC
     LIMIT 1;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'city', x.name, 'country_code', upper(x.country_code), 'lng', x.longitude, 'lat', x.latitude,
             'start_date', x.start_date, 'end_date', x.end_date) ORDER BY x.start_date), '[]'::jsonb)
      INTO trips_j
      FROM (
        SELECT c.name, c.country_code, c.longitude, c.latitude, t.start_date, t.end_date
          FROM public.profile_trips t
          JOIN public.cities c ON c.id = t.city_id
         WHERE t.profile_id = _profile_id
           AND t.start_date > (now() AT TIME ZONE c.timezone)::date
           AND c.longitude IS NOT NULL AND c.latitude IS NOT NULL
         ORDER BY t.start_date
         LIMIT 10
      ) x;
  END IF;

  IF pin_j IS NULL AND home_j IS NOT NULL AND (home_j->>'lng') IS NOT NULL AND (home_j->>'lat') IS NOT NULL THEN
    pin_j := home_j || jsonb_build_object('kind', 'home');
  END IF;

  -- Passport stamps: verified meetups per country.
  SELECT COALESCE(jsonb_agg(jsonb_build_object('country_code', s.cc, 'meetups', s.n)
                            ORDER BY s.n DESC, s.cc), '[]'::jsonb)
    INTO stamps_j
    FROM (
      SELECT upper(COALESCE(m.country_code_snapshot, ci.country_code)) AS cc, count(*)::int AS n
        FROM public.meetups m
        LEFT JOIN public.cities ci ON ci.id = m.city_id
       WHERE m.status <> 'cancelled'::meetup_status
         AND (m.date + COALESCE(m.end_time, m.start_time + INTERVAL '2 hours')) <= now()
         AND COALESCE(m.country_code_snapshot, ci.country_code) ~* '^[a-z]{2}$'
         AND (
           (m.host_id <> _profile_id AND EXISTS (
              SELECT 1 FROM public.attendance a
               WHERE a.meetup_id = m.id AND a.profile_id = _profile_id
                 AND a.status::text IN ('checked_in','attended')))
           OR m.id IN (SELECT h.meetup_id FROM public._legit_hosted_meetup_ids(_profile_id) h)
         )
       GROUP BY 1
    ) s;

  RETURN jsonb_build_object(
    'available', true,
    'profile_id', _profile_id,
    'codes', to_jsonb(codes),
    'home', home_j,
    'pin', pin_j,
    'trips', trips_j,
    'stamps', stamps_j
  );
END; $$;
REVOKE ALL ON FUNCTION public.get_profile_countries(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_profile_countries(uuid) TO authenticated;

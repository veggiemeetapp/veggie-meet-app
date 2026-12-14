-- 2026-12-14: "Here now" presence from the device's GPS, at city level only.
--
-- Justin's ask: arriving in a new city should make you show up in that
-- city's Veggies nearby, like NomadTable. The app resolves the device
-- position to the nearest active city server-side and stores ONLY the city:
-- no coordinates are ever written. Presence expires after 7 days unless the
-- app refreshes it; the member can turn it off in Settings → Privacy
-- (share_city_automatically, default on), and "Show me in Discovery" off
-- still hides them everywhere as before.

-- 1. Preference ---------------------------------------------------------
ALTER TABLE public.profile_preferences
  ADD COLUMN IF NOT EXISTS share_city_automatically boolean NOT NULL DEFAULT true;

-- 2. Presence row (one per member, city only) ----------------------------
CREATE TABLE IF NOT EXISTS public.profile_presence (
  profile_id  uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  city_id     uuid NOT NULL REFERENCES public.cities(id) ON DELETE CASCADE,
  source      text NOT NULL DEFAULT 'gps' CHECK (source IN ('gps','manual')),
  detected_at timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL DEFAULT now() + interval '7 days',
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS profile_presence_city_idx ON public.profile_presence(city_id, expires_at);
ALTER TABLE public.profile_presence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.profile_presence FROM PUBLIC, anon, authenticated;

-- 3. Report / clear ------------------------------------------------------
CREATE OR REPLACE FUNCTION public.report_my_presence(
  _latitude double precision,
  _longitude double precision,
  _accuracy double precision DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid := public.current_profile_id();
  sharing boolean;
  c record;
BEGIN
  IF me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'unauthenticated');
  END IF;

  SELECT COALESCE(pp.share_city_automatically, true) INTO sharing
    FROM public.profile_preferences pp WHERE pp.profile_id = me;
  IF NOT COALESCE(sharing, true) THEN
    DELETE FROM public.profile_presence WHERE profile_id = me;
    RETURN jsonb_build_object('ok', false, 'reason', 'disabled');
  END IF;

  IF _latitude IS NULL OR _longitude IS NULL
     OR _latitude < -90 OR _latitude > 90 OR _longitude < -180 OR _longitude > 180
     OR (_accuracy IS NOT NULL AND _accuracy > 20000) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'location_unavailable');
  END IF;

  -- Nearest active city within 40 km; the coordinates are not stored.
  SELECT ci.id, ci.name INTO c
    FROM public.cities ci
   WHERE ci.is_active AND ci.latitude IS NOT NULL AND ci.longitude IS NOT NULL
     AND public._detail_distance_m(_latitude, _longitude, ci.latitude, ci.longitude) <= 40000
   ORDER BY public._detail_distance_m(_latitude, _longitude, ci.latitude, ci.longitude)
   LIMIT 1;

  IF c.id IS NULL THEN
    -- Outside every VeggieMeet city: keep an earlier presence until it expires.
    RETURN jsonb_build_object('ok', true, 'city', NULL);
  END IF;

  INSERT INTO public.profile_presence (profile_id, city_id, source, detected_at, expires_at, updated_at)
  VALUES (me, c.id, 'gps', now(), now() + interval '7 days', now())
  ON CONFLICT (profile_id) DO UPDATE
    SET city_id = EXCLUDED.city_id, source = 'gps', detected_at = now(),
        expires_at = now() + interval '7 days', updated_at = now();

  RETURN jsonb_build_object('ok', true, 'city', jsonb_build_object('id', c.id, 'name', c.name));
END; $$;
REVOKE ALL ON FUNCTION public.report_my_presence(double precision, double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.report_my_presence(double precision, double precision, double precision) TO authenticated;

CREATE OR REPLACE FUNCTION public.clear_my_presence() RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM public.profile_presence WHERE profile_id = public.current_profile_id();
$$;
REVOKE ALL ON FUNCTION public.clear_my_presence() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clear_my_presence() TO authenticated;

-- 4. Presence sources: lives_here, visiting (trip), here_now (GPS) ---------
CREATE OR REPLACE FUNCTION public.veggies_present_in_city(
  _me uuid,
  _city_id uuid,
  _from date,
  _to date
)
RETURNS TABLE (
  profile_id uuid,
  presence text,
  visit_start date,
  visit_end date
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH eligible AS (
    SELECT e AS id FROM public.discovery_eligible_profile_ids(_me, true) e
  ),
  residents AS (
    SELECT p.id AS profile_id, 'lives_here'::text AS presence,
           NULL::date AS visit_start, NULL::date AS visit_end
    FROM public.profiles p
    JOIN eligible e ON e.id = p.id
    WHERE p.home_city_id = _city_id
  ),
  visitors AS (
    SELECT DISTINCT ON (t.profile_id)
           t.profile_id, 'visiting'::text AS presence, t.start_date, t.end_date
    FROM public.profile_trips t
    JOIN eligible e ON e.id = t.profile_id
    JOIN public.profiles p ON p.id = t.profile_id
    WHERE t.city_id = _city_id
      AND t.start_date <= _to
      AND t.end_date >= _from
      AND (p.home_city_id IS DISTINCT FROM _city_id)
    ORDER BY t.profile_id, t.start_date
  ),
  here_now AS (
    SELECT pr.profile_id, 'here_now'::text AS presence,
           NULL::date AS visit_start, NULL::date AS visit_end
    FROM public.profile_presence pr
    JOIN eligible e ON e.id = pr.profile_id
    JOIN public.profiles p ON p.id = pr.profile_id
    WHERE pr.city_id = _city_id
      AND pr.expires_at > now()
      AND (p.home_city_id IS DISTINCT FROM _city_id)
      AND NOT EXISTS (SELECT 1 FROM visitors v WHERE v.profile_id = pr.profile_id)
  )
  SELECT * FROM residents
  UNION ALL
  SELECT * FROM visitors
  UNION ALL
  SELECT * FROM here_now;
$$;
REVOKE ALL ON FUNCTION public.veggies_present_in_city(uuid, uuid, date, date) FROM PUBLIC, anon, authenticated;

-- 5. Page builder: 2026-12-02 body verbatim, plus here_now in the visiting
--    filter, the score and the reason labels.
CREATE OR REPLACE FUNCTION public.veggies_in_city_page(
  _me uuid,
  _city_id uuid,
  _from date,
  _to date,
  _dietary text[],
  _hosts_only boolean,
  _shared_only boolean,
  _visiting_only boolean,
  _limit integer,
  _cursor text,
  _met_only boolean DEFAULT false,
  _verified_only boolean DEFAULT false,
  _same_country_only boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  _limit_clamped int := LEAST(GREATEST(COALESCE(_limit, 20), 1), 30);
  _cur_score numeric;
  _cur_id uuid;
  _items jsonb;
  _next text;
  _total int;
BEGIN
  IF _cursor IS NOT NULL AND position(':' IN _cursor) > 0 THEN
    _cur_score := split_part(_cursor, ':', 1)::numeric;
    _cur_id := split_part(_cursor, ':', 2)::uuid;
  END IF;

  WITH me AS (
    SELECT COALESCE(p.interests, '{}'::text[]) AS interests,
           p.dietary_identity,
           hc.country_code AS country_code
      FROM public.profiles p
      LEFT JOIN public.cities hc ON hc.id = p.home_city_id
     WHERE p.id = _me
  ),
  my_upcoming AS (
    SELECT a.meetup_id, m.title
    FROM public.attendance a
    JOIN public.meetups m ON m.id = a.meetup_id
    WHERE a.profile_id = _me
      AND a.status NOT IN ('cancelled','removed')
      AND m.date >= CURRENT_DATE
      AND m.status <> 'cancelled'
  ),
  present AS (
    SELECT * FROM public.veggies_present_in_city(_me, _city_id, _from, _to)
  ),
  candidates AS (
    SELECT
      p.id, p.display_name, p.avatar_url, p.bio, COALESCE(p.interests,'{}'::text[]) AS interests,
      p.is_active_host, p.home_city_id, p.dietary_identity,
      COALESCE(c.name, NULLIF(p.current_city, '')) AS city_name,
      c.country_code AS home_country_code,
      c.country_name AS home_country_name,
      pr.presence, pr.visit_start, pr.visit_end
    FROM present pr
    JOIN public.profiles p ON p.id = pr.profile_id
    LEFT JOIN public.cities c ON c.id = p.home_city_id
    WHERE (_dietary IS NULL OR array_length(_dietary,1) IS NULL OR p.dietary_identity = ANY(_dietary))
      AND (NOT _hosts_only OR p.is_active_host IS TRUE)
      AND (NOT _visiting_only OR pr.presence IN ('visiting','here_now'))
  ),
  enriched AS (
    SELECT c.*,
      (SELECT array_agg(x) FROM unnest(c.interests) x
        WHERE lower(x) = ANY (SELECT lower(v) FROM me, unnest(me.interests) v)) AS shared_interests,
      (SELECT mu.title FROM public.attendance a
        JOIN my_upcoming mu ON mu.meetup_id = a.meetup_id
        WHERE a.profile_id = c.id AND a.status NOT IN ('cancelled','removed')
        LIMIT 1) AS shared_meetup_title,
      -- NomadTable-style "Suggested" signals
      public._meetups_together(_me, c.id) AS met_count,
      (SELECT count(*)::int FROM (
         SELECT CASE WHEN f.profile_a_id = _me THEN f.profile_b_id ELSE f.profile_a_id END AS o
           FROM public.friendships f
          WHERE f.status IN ('connected','verified') AND _me IN (f.profile_a_id, f.profile_b_id)
         INTERSECT
         SELECT CASE WHEN f.profile_a_id = c.id THEN f.profile_b_id ELSE f.profile_a_id END
           FROM public.friendships f
          WHERE f.status IN ('connected','verified') AND c.id IN (f.profile_a_id, f.profile_b_id)
       ) mu WHERE mu.o <> _me AND mu.o <> c.id) AS mutual_count,
      (c.home_country_code IS NOT NULL AND c.home_country_code = (SELECT country_code FROM me)) AS same_country,
      (c.dietary_identity IS NOT NULL AND c.dietary_identity = (SELECT dietary_identity FROM me)) AS same_diet
    FROM candidates c
  ),
  scored AS (
    SELECT e.*,
      COALESCE(array_length(e.shared_interests, 1), 0) AS shared_count,
      (
        CASE WHEN e.shared_meetup_title IS NOT NULL THEN 400 ELSE 0 END
        + LEAST(COALESCE(array_length(e.shared_interests, 1), 0) * 40, 120)
        + CASE WHEN e.presence = 'visiting' THEN 80 ELSE 0 END
        + CASE WHEN e.presence = 'here_now' THEN 100 ELSE 0 END
        + CASE WHEN e.is_active_host THEN 30 ELSE 0 END
        + CASE WHEN e.met_count > 0 THEN 300 ELSE 0 END
        + LEAST(e.mutual_count * 60, 120)
        + CASE WHEN e.same_country THEN 50 ELSE 0 END
        + CASE WHEN e.same_diet THEN 20 ELSE 0 END
      )::numeric AS score
    FROM enriched e
    WHERE (NOT _shared_only OR COALESCE(array_length(e.shared_interests,1),0) > 0)
      AND (NOT COALESCE(_met_only, false) OR e.met_count > 0)
      AND (NOT COALESCE(_same_country_only, false) OR e.same_country)
  ),
  ranked AS (
    SELECT s.*,
      COALESCE(f.status::text, 'none') AS rel_status,
      f.requester_id, f.id AS friendship_id,
      (SELECT string_agg(t, ', ') FROM (
        SELECT x AS t FROM unnest(COALESCE(s.shared_interests,'{}'::text[])) x LIMIT 2
      ) t) AS shared_interests_label
    FROM scored s
    LEFT JOIN LATERAL (
      SELECT id, status, requester_id FROM public.friendships
      WHERE profile_a_id = LEAST(_me, s.id) AND profile_b_id = GREATEST(_me, s.id)
      LIMIT 1
    ) f ON true
    WHERE (NOT COALESCE(_verified_only, false) OR f.status::text = 'verified')
  )
  SELECT
    (SELECT count(*) FROM ranked),
    (SELECT jsonb_agg(item ORDER BY score DESC, id ASC) FROM (
      SELECT jsonb_build_object(
        'entity_type', 'veggie',
        'entity_id', r.id,
        'display_name', r.display_name,
        'avatar_url', r.avatar_url,
        'bio', r.bio,
        'interests', to_jsonb(r.interests),
        'is_active_host', r.is_active_host,
        'dietary_identity', r.dietary_identity,
        'city_name', r.city_name,
        'city_id', r.home_city_id,
        'presence', r.presence,
        'visit_start', r.visit_start,
        'visit_end', r.visit_end,
        'shared_interests_label', r.shared_interests_label,
        'shared_meetup_title', r.shared_meetup_title,
        'relationship', CASE WHEN r.rel_status IN ('pending','connected','verified')
                             THEN r.rel_status ELSE 'none' END,
        'friendship_id', r.friendship_id,
        'requester_id', r.requester_id,
        'reason_code', CASE
          WHEN r.shared_meetup_title IS NOT NULL THEN 'same_meetup'
          WHEN r.met_count > 0 THEN 'met_before'
          WHEN r.mutual_count > 0 THEN 'mutuals'
          WHEN r.shared_count > 0 THEN 'shared_interests'
          WHEN r.same_country THEN 'same_country'
          WHEN r.presence = 'visiting' THEN 'visiting'
          WHEN r.presence = 'here_now' THEN 'here_now'
          ELSE 'in_your_city' END,
        'reason_label', CASE
          WHEN r.shared_meetup_title IS NOT NULL THEN 'Also going to ' || r.shared_meetup_title
          WHEN r.met_count = 1 THEN 'Met at 1 meetup'
          WHEN r.met_count > 1 THEN 'Met at ' || r.met_count::text || ' meetups'
          WHEN r.mutual_count = 1 THEN '1 mutual connection'
          WHEN r.mutual_count > 1 THEN r.mutual_count::text || ' mutual connections'
          WHEN r.shared_count > 1 THEN r.shared_count::text || ' shared interests'
          WHEN r.shared_count = 1 THEN 'Shares ' || r.shared_interests_label
          WHEN r.same_country AND r.home_country_name IS NOT NULL THEN 'Also from ' || r.home_country_name
          WHEN r.presence = 'visiting' THEN 'Visiting until ' || to_char(r.visit_end, 'DD Mon')
          WHEN r.presence = 'here_now' THEN 'Here now'
          ELSE NULL END,
        'suggested', r.score >= 100,
        'cursor', r.score::text || ':' || r.id::text
      ) AS item, r.score, r.id
      FROM ranked r
      WHERE _cur_score IS NULL
         OR r.score < _cur_score
         OR (r.score = _cur_score AND r.id > _cur_id)
      ORDER BY r.score DESC, r.id ASC
      LIMIT _limit_clamped
    ) sub)
  INTO _total, _items;

  IF _items IS NULL OR jsonb_array_length(_items) < _limit_clamped THEN
    _next := NULL;
  ELSE
    _next := _items -> (jsonb_array_length(_items) - 1) ->> 'cursor';
  END IF;

  RETURN jsonb_build_object(
    'items', COALESCE(_items, '[]'::jsonb),
    'next_cursor', _next,
    'total', COALESCE(_total, 0)
  );
END;
$fn$;
REVOKE ALL ON FUNCTION public.veggies_in_city_page(uuid, uuid, date, date, text[], boolean, boolean, boolean, integer, text, boolean, boolean, boolean) FROM PUBLIC, anon, authenticated;

-- 6. Settings: expose and update the preference --------------------------
CREATE OR REPLACE FUNCTION public.get_my_settings()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pid uuid := public.current_profile_id();
  v_result jsonb;
BEGIN
  IF v_pid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.notification_preferences(profile_id)
  VALUES (v_pid)
  ON CONFLICT (profile_id) DO NOTHING;

  SELECT jsonb_build_object(
    'profile', jsonb_build_object(
      'id', p.id,
      'display_name', p.display_name,
      'avatar_url', p.avatar_url,
      'bio', p.bio,
      'dietary_identity', p.dietary_identity,
      'pronouns', p.pronouns,
      'interests', p.interests
    ),
    'discovery', jsonb_build_object(
      'home_city_id', p.home_city_id,
      'selected_city_id', pp.selected_city_id,
      'interests', p.interests
    ),
    'notifications', to_jsonb(np.*) - 'profile_id' - 'created_at' - 'updated_at',
    'privacy', jsonb_build_object(
      'discovery_visible', p.discovery_visible,
      'share_city_automatically', COALESCE(pp.share_city_automatically, true),
      'location_permission_result', pp.location_permission_result,
      'notification_permission_result', pp.notification_permission_result
    ),
    -- WO-081: the account block intentionally carries the member's own email
    -- only. The internal auth user id is never returned to the client.
    'account', jsonb_build_object(
      'email', (SELECT email FROM auth.users WHERE id = p.auth_user_id),
      'community_guidelines_accepted_at', p.community_guidelines_accepted_at
    ),
    'generated_at', now()
  )
  INTO v_result
  FROM public.profiles p
  LEFT JOIN public.profile_preferences pp ON pp.profile_id = p.id
  LEFT JOIN public.notification_preferences np ON np.profile_id = p.id
  WHERE p.id = v_pid;

  RETURN v_result;
END $function$;
REVOKE ALL ON FUNCTION public.get_my_settings() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_settings() TO authenticated;

DROP FUNCTION IF EXISTS public.update_privacy_settings(boolean);
CREATE OR REPLACE FUNCTION public.update_privacy_settings(
  _discovery_visible boolean DEFAULT NULL,
  _share_city_automatically boolean DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pid uuid := public.current_profile_id();
BEGIN
  IF v_pid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  IF _discovery_visible IS NOT NULL THEN
    UPDATE public.profiles
    SET discovery_visible = _discovery_visible, updated_at = now()
    WHERE id = v_pid;
  END IF;

  IF _share_city_automatically IS NOT NULL THEN
    INSERT INTO public.profile_preferences (profile_id, share_city_automatically)
    VALUES (v_pid, _share_city_automatically)
    ON CONFLICT (profile_id) DO UPDATE
      SET share_city_automatically = EXCLUDED.share_city_automatically, updated_at = now();
    IF NOT _share_city_automatically THEN
      DELETE FROM public.profile_presence WHERE profile_id = v_pid;
    END IF;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.update_privacy_settings(boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_privacy_settings(boolean, boolean) TO authenticated;

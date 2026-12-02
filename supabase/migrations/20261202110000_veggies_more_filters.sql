-- 2026-12-02 — More Veggies Here filters (NomadTable parity, group B).
--
-- Three optional filters on top of dietary / hosts / shared interests /
-- visiting: "Met before" (we attended a meetup together), "Verified
-- connections" (QR-verified at a meetup) and "From my country" (same home
-- country as me). veggies_in_city_page() gains three DEFAULT false params;
-- get_veggies_here() and get_trip_overlaps() gain the same three, also
-- DEFAULT false, so every existing client call keeps working unchanged.
-- Because the signatures change, the old overloads are dropped first so
-- PostgREST never sees two candidates.

DROP FUNCTION IF EXISTS public.veggies_in_city_page(uuid, uuid, date, date, text[], boolean, boolean, boolean, integer, text);
DROP FUNCTION IF EXISTS public.get_veggies_here(uuid, text[], boolean, boolean, boolean, integer, text);
DROP FUNCTION IF EXISTS public.get_trip_overlaps(uuid, text[], boolean, boolean, boolean, integer, text);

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
      AND (NOT _visiting_only OR pr.presence = 'visiting')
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


-- Who is in the city today (home or visiting), with the new filters.
CREATE OR REPLACE FUNCTION public.get_veggies_here(
  _city_id uuid,
  _dietary text[] DEFAULT NULL,
  _hosts_only boolean DEFAULT false,
  _shared_only boolean DEFAULT false,
  _visiting_only boolean DEFAULT false,
  _limit integer DEFAULT 20,
  _cursor text DEFAULT NULL,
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
  _me uuid;
  _today date;
BEGIN
  SELECT p.id INTO _me FROM public.profiles p
  WHERE p.auth_user_id = auth.uid() AND p.deleted_at IS NULL;
  IF _me IS NULL OR _city_id IS NULL THEN
    RETURN jsonb_build_object('items', '[]'::jsonb, 'next_cursor', NULL, 'total', 0);
  END IF;

  SELECT (now() AT TIME ZONE c.timezone)::date INTO _today
  FROM public.cities c WHERE c.id = _city_id AND c.is_active;
  IF _today IS NULL THEN
    RETURN jsonb_build_object('items', '[]'::jsonb, 'next_cursor', NULL, 'total', 0);
  END IF;

  RETURN public.veggies_in_city_page(
    _me, _city_id, _today, _today,
    _dietary, COALESCE(_hosts_only,false), COALESCE(_shared_only,false), COALESCE(_visiting_only,false),
    _limit, _cursor,
    COALESCE(_met_only,false), COALESCE(_verified_only,false), COALESCE(_same_country_only,false)
  );
END;
$fn$;
REVOKE ALL ON FUNCTION public.get_veggies_here(uuid, text[], boolean, boolean, boolean, integer, text, boolean, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_veggies_here(uuid, text[], boolean, boolean, boolean, integer, text, boolean, boolean, boolean) TO authenticated;

-- Who will be in the city during one of my trips, with the new filters.
CREATE OR REPLACE FUNCTION public.get_trip_overlaps(
  _trip_id uuid,
  _dietary text[] DEFAULT NULL,
  _hosts_only boolean DEFAULT false,
  _shared_only boolean DEFAULT false,
  _visiting_only boolean DEFAULT false,
  _limit integer DEFAULT 20,
  _cursor text DEFAULT NULL,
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
  _me uuid;
  t public.profile_trips;
BEGIN
  SELECT p.id INTO _me FROM public.profiles p
  WHERE p.auth_user_id = auth.uid() AND p.deleted_at IS NULL;
  IF _me IS NULL THEN
    RETURN jsonb_build_object('items', '[]'::jsonb, 'next_cursor', NULL, 'total', 0);
  END IF;
  SELECT * INTO t FROM public.profile_trips WHERE id = _trip_id AND profile_id = _me;
  IF t.id IS NULL THEN
    RETURN jsonb_build_object('items', '[]'::jsonb, 'next_cursor', NULL, 'total', 0);
  END IF;
  RETURN public.veggies_in_city_page(
    _me, t.city_id, t.start_date, t.end_date,
    _dietary, COALESCE(_hosts_only,false), COALESCE(_shared_only,false), COALESCE(_visiting_only,false),
    _limit, _cursor,
    COALESCE(_met_only,false), COALESCE(_verified_only,false), COALESCE(_same_country_only,false)
  );
END;
$fn$;
REVOKE ALL ON FUNCTION public.get_trip_overlaps(uuid, text[], boolean, boolean, boolean, integer, text, boolean, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_trip_overlaps(uuid, text[], boolean, boolean, boolean, integer, text, boolean, boolean, boolean) TO authenticated;

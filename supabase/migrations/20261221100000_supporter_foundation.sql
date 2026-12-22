-- VeggieMeet Supporter — foundation (2026-12-21).
--
-- Model agreed with Justin: a voluntary "Supporter" plan in the spirit of
-- ReClub. Nothing that is free today gets locked. Supporters get a small
-- badge, a modest ranking boost in Veggies Here, and can see who viewed
-- their profile in the last 30 days.
--
-- This migration ships the state and the benefits only. Payment providers
-- (Stripe on the web, Apple In-App Purchase on iOS) plug into
-- `supporter_subscriptions` later through a webhook; until then owners can
-- grant Supporter manually (gifts, testing) from Supporter operations.
--
-- 1. profiles.supporter_since / supporter_until — denormalised, readable by
--    members (the badge is public by design). Maintained by _refresh_supporter.
-- 2. supporter_subscriptions — one row per grant / subscription, any provider.
-- 3. get_my_supporter_status(), grant_supporter(), revoke_supporter(),
--    list_supporters(), search_members_for_owner().
-- 4. get_my_profile_viewers() — names for Supporters, counts for everyone.
-- 5. veggies_in_city_page — +60 for Supporters, `is_supporter` in each item.

-- 1. Profile columns --------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS supporter_since timestamptz,
  ADD COLUMN IF NOT EXISTS supporter_until timestamptz;

CREATE INDEX IF NOT EXISTS profiles_supporter_until_idx
  ON public.profiles (supporter_until)
  WHERE supporter_until IS NOT NULL;

-- 2. Subscriptions ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.supporter_subscriptions (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id               uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  provider                 text NOT NULL CHECK (provider IN ('manual', 'stripe', 'apple')),
  provider_customer_id     text,
  provider_subscription_id text,
  plan                     text NOT NULL CHECK (plan IN ('monthly', 'yearly', 'gift')),
  -- 'cancelled' keeps the benefits until current_period_end (cancel at period
  -- end); 'expired' ends them immediately.
  status                   text NOT NULL CHECK (status IN ('active', 'cancelled', 'expired')),
  current_period_end       timestamptz NOT NULL,
  cancel_at_period_end     boolean NOT NULL DEFAULT false,
  note                     text,
  granted_by               uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS supporter_subscriptions_profile_idx
  ON public.supporter_subscriptions (profile_id, current_period_end DESC);
CREATE UNIQUE INDEX IF NOT EXISTS supporter_subscriptions_provider_sub_uidx
  ON public.supporter_subscriptions (provider, provider_subscription_id)
  WHERE provider_subscription_id IS NOT NULL;

ALTER TABLE public.supporter_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.supporter_subscriptions FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.supporter_subscriptions TO service_role;

DROP TRIGGER IF EXISTS supporter_subscriptions_set_updated_at ON public.supporter_subscriptions;
CREATE TRIGGER supporter_subscriptions_set_updated_at
  BEFORE UPDATE ON public.supporter_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Recompute the denormalised columns from the subscription rows.
CREATE OR REPLACE FUNCTION public._refresh_supporter(_profile_id uuid)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_until timestamptz;
  v_since timestamptz;
BEGIN
  -- Expired rows never extend the benefits, but they keep supporter_until
  -- non-null so former Supporters stay listed in Supporter operations.
  SELECT max(CASE WHEN s.status = 'expired' THEN LEAST(s.current_period_end, now())
                  ELSE s.current_period_end END),
         min(s.created_at)
    INTO v_until, v_since
    FROM public.supporter_subscriptions s
   WHERE s.profile_id = _profile_id;
  UPDATE public.profiles
     SET supporter_until = v_until,
         supporter_since = COALESCE(supporter_since, v_since),
         updated_at = now()
   WHERE id = _profile_id;
END; $$;
REVOKE ALL ON FUNCTION public._refresh_supporter(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.is_supporter(_profile_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public AS $$
  SELECT COALESCE((SELECT p.supporter_until > now() FROM public.profiles p WHERE p.id = _profile_id), false);
$$;
REVOKE ALL ON FUNCTION public.is_supporter(uuid) FROM PUBLIC, anon, authenticated;

-- 3. Member + owner RPCs -----------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_supporter_status()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  me uuid;
  p RECORD;
  s RECORD;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;

  SELECT supporter_since, supporter_until INTO p FROM public.profiles WHERE id = me;

  SELECT provider, plan, status, current_period_end, cancel_at_period_end
    INTO s
    FROM public.supporter_subscriptions
   WHERE profile_id = me AND status IN ('active', 'cancelled')
   ORDER BY current_period_end DESC
   LIMIT 1;

  RETURN jsonb_build_object(
    'is_supporter', COALESCE(p.supporter_until > now(), false),
    'supporter_since', p.supporter_since,
    'supporter_until', p.supporter_until,
    'provider', s.provider,
    'plan', s.plan,
    'status', s.status,
    'cancel_at_period_end', COALESCE(s.cancel_at_period_end, false)
  );
END; $$;
REVOKE ALL ON FUNCTION public.get_my_supporter_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_supporter_status() TO authenticated;

-- Owner: gift Supporter for 1–24 months (stacks on top of any current period).
CREATE OR REPLACE FUNCTION public.grant_supporter(_profile_id uuid, _months integer, _note text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  me uuid;
  clean_note text;
  base timestamptz;
  new_until timestamptz;
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'permission denied' USING errcode = '42501';
  END IF;
  me := public.current_profile_id();

  IF _months IS NULL OR _months < 1 OR _months > 24 THEN
    RAISE EXCEPTION 'Choose between 1 and 24 months.';
  END IF;
  clean_note := nullif(btrim(coalesce(_note, '')), '');
  IF clean_note IS NULL THEN
    RAISE EXCEPTION 'An internal note is required.';
  END IF;
  IF length(clean_note) > 300 THEN
    RAISE EXCEPTION 'Internal note must be 300 characters or fewer.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _profile_id AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Member not found.';
  END IF;

  SELECT GREATEST(now(), COALESCE(supporter_until, now())) INTO base
    FROM public.profiles WHERE id = _profile_id;
  new_until := base + make_interval(months => _months);

  INSERT INTO public.supporter_subscriptions (
    profile_id, provider, plan, status, current_period_end, note, granted_by
  ) VALUES (
    _profile_id, 'manual', 'gift', 'active', new_until, clean_note, me
  );
  PERFORM public._refresh_supporter(_profile_id);

  RETURN jsonb_build_object('ok', true, 'profile_id', _profile_id, 'supporter_until', new_until);
END; $$;
REVOKE ALL ON FUNCTION public.grant_supporter(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.grant_supporter(uuid, integer, text) TO authenticated;

-- Owner: end manual grants now. Paid subscriptions are ended by their provider.
CREATE OR REPLACE FUNCTION public.revoke_supporter(_profile_id uuid, _note text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  clean_note text;
  n int;
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'permission denied' USING errcode = '42501';
  END IF;
  clean_note := nullif(btrim(coalesce(_note, '')), '');
  IF clean_note IS NULL THEN
    RAISE EXCEPTION 'An internal note is required.';
  END IF;

  UPDATE public.supporter_subscriptions
     SET status = 'expired',
         current_period_end = LEAST(current_period_end, now()),
         note = left(coalesce(note, '') || ' | revoked: ' || clean_note, 600)
   WHERE profile_id = _profile_id
     AND provider = 'manual'
     AND status IN ('active', 'cancelled')
     AND current_period_end > now();
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN
    RAISE EXCEPTION 'No manual Supporter grant to revoke. Paid subscriptions end through their provider.';
  END IF;
  PERFORM public._refresh_supporter(_profile_id);

  RETURN jsonb_build_object('ok', true, 'profile_id', _profile_id, 'revoked', n);
END; $$;
REVOKE ALL ON FUNCTION public.revoke_supporter(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_supporter(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_supporters()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  items jsonb;
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'permission denied' USING errcode = '42501';
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'profile_id', p.id,
           'display_name', p.display_name,
           'avatar_url', p.avatar_url,
           'city_name', COALESCE(c.name, NULLIF(p.current_city, '')),
           'supporter_since', p.supporter_since,
           'supporter_until', p.supporter_until,
           'active', p.supporter_until > now(),
           'provider', s.provider,
           'plan', s.plan,
           'status', s.status
         ) ORDER BY (p.supporter_until > now()) DESC, p.supporter_until DESC), '[]'::jsonb)
    INTO items
    FROM public.profiles p
    LEFT JOIN public.cities c ON c.id = p.home_city_id
    LEFT JOIN LATERAL (
      SELECT provider, plan, status
        FROM public.supporter_subscriptions
       WHERE profile_id = p.id
       ORDER BY current_period_end DESC
       LIMIT 1
    ) s ON true
   WHERE p.supporter_until IS NOT NULL
     AND p.deleted_at IS NULL;
  RETURN jsonb_build_object(
    'items', items,
    'active_count', (SELECT count(*) FROM public.profiles WHERE supporter_until > now() AND deleted_at IS NULL)
  );
END; $$;
REVOKE ALL ON FUNCTION public.list_supporters() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_supporters() TO authenticated;

CREATE OR REPLACE FUNCTION public.search_members_for_owner(_q text, _limit integer DEFAULT 10)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  q text;
  items jsonb;
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'permission denied' USING errcode = '42501';
  END IF;
  q := nullif(btrim(coalesce(_q, '')), '');
  IF q IS NULL OR length(q) < 2 THEN
    RETURN '[]'::jsonb;
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'profile_id', p.id,
           'display_name', p.display_name,
           'avatar_url', p.avatar_url,
           'city_name', COALESCE(c.name, NULLIF(p.current_city, '')),
           'supporter_until', p.supporter_until,
           'is_supporter', COALESCE(p.supporter_until > now(), false)
         ) ORDER BY p.display_name), '[]'::jsonb)
    INTO items
    FROM (
      SELECT * FROM public.profiles
       WHERE deleted_at IS NULL
         AND display_name ILIKE '%' || replace(replace(q, '%', '\%'), '_', '\_') || '%'
       ORDER BY display_name
       LIMIT LEAST(GREATEST(COALESCE(_limit, 10), 1), 25)
    ) p
    LEFT JOIN public.cities c ON c.id = p.home_city_id;
  RETURN items;
END; $$;
REVOKE ALL ON FUNCTION public.search_members_for_owner(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_members_for_owner(text, integer) TO authenticated;

-- 4. Who viewed my profile ----------------------------------------------------
-- Everyone gets counts (as before). Supporters also get the viewers of the
-- last 30 days. Viewers who hid themselves from Discovery stay anonymous and
-- are only counted in `hidden_count`.
CREATE OR REPLACE FUNCTION public.get_my_profile_viewers(_limit integer DEFAULT 50)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  me uuid;
  wk int;
  mo int;
  total int;
  hidden int := 0;
  items jsonb := '[]'::jsonb;
  sup boolean;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;

  sup := public.is_supporter(me);

  SELECT count(*)::int INTO wk FROM public.profile_views v
   WHERE v.viewed_id = me AND v.last_viewed_at >= now() - INTERVAL '7 days'
     AND NOT public.is_blocked_between(me, v.viewer_id);
  SELECT count(*)::int INTO mo FROM public.profile_views v
   WHERE v.viewed_id = me AND v.last_viewed_at >= now() - INTERVAL '30 days'
     AND NOT public.is_blocked_between(me, v.viewer_id);
  SELECT count(*)::int INTO total FROM public.profile_views v
   WHERE v.viewed_id = me AND NOT public.is_blocked_between(me, v.viewer_id);

  IF sup THEN
    SELECT count(*)::int INTO hidden
      FROM public.profile_views v
      JOIN public.profiles p ON p.id = v.viewer_id
     WHERE v.viewed_id = me
       AND v.last_viewed_at >= now() - INTERVAL '30 days'
       AND NOT public.is_blocked_between(me, v.viewer_id)
       AND (p.deleted_at IS NOT NULL OR p.discovery_visible IS NOT TRUE);

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'profile_id', p.id,
             'display_name', p.display_name,
             'avatar_url', p.avatar_url,
             'city_name', COALESCE(c.name, NULLIF(p.current_city, '')),
             'is_active_host', p.is_active_host,
             'is_supporter', COALESCE(p.supporter_until > now(), false),
             'last_viewed_at', v.last_viewed_at,
             'views', v.views,
             'relationship', CASE WHEN f.status::text IN ('pending','connected','verified')
                                  THEN f.status::text ELSE 'none' END
           ) ORDER BY v.last_viewed_at DESC), '[]'::jsonb)
      INTO items
      FROM (
        SELECT v.* FROM public.profile_views v
         JOIN public.profiles p ON p.id = v.viewer_id
         WHERE v.viewed_id = me
           AND v.last_viewed_at >= now() - INTERVAL '30 days'
           AND p.deleted_at IS NULL
           AND p.discovery_visible IS TRUE
           AND NOT public.is_blocked_between(me, v.viewer_id)
         ORDER BY v.last_viewed_at DESC
         LIMIT LEAST(GREATEST(COALESCE(_limit, 50), 1), 100)
      ) v
      JOIN public.profiles p ON p.id = v.viewer_id
      LEFT JOIN public.cities c ON c.id = p.home_city_id
      LEFT JOIN LATERAL (
        SELECT status FROM public.friendships
         WHERE profile_a_id = LEAST(me, p.id) AND profile_b_id = GREATEST(me, p.id)
         LIMIT 1
      ) f ON true;
  END IF;

  RETURN jsonb_build_object(
    'is_supporter', sup,
    'week', wk,
    'month', mo,
    'total', total,
    'hidden_count', hidden,
    'viewers', items
  );
END; $$;
REVOKE ALL ON FUNCTION public.get_my_profile_viewers(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_profile_viewers(integer) TO authenticated;

-- 5. Veggies Here: priority visibility -----------------------------------------
-- Verbatim copy of 20261214100000_presence_here_now.sql with three additions:
-- candidates carry p.supporter_until, scored adds +60 for Supporters, and each
-- item exposes `is_supporter` for the badge.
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
      p.supporter_until,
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
      (c.dietary_identity IS NOT NULL AND c.dietary_identity = (SELECT dietary_identity FROM me)) AS same_diet,
      COALESCE(c.supporter_until > now(), false) AS is_supporter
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
        -- Supporter benefit: priority visibility. Deliberately below the
        -- social signals so a Supporter never outranks someone you've met.
        + CASE WHEN e.is_supporter THEN 60 ELSE 0 END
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
        'is_supporter', r.is_supporter,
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

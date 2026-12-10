-- 2026-12-10 — Challenges (Justin: "the last major MVP feature").
--
-- The owner marks a set of Community Places as a Challenge ("Saigon Vegan
-- Trail: 5 places in 30 days"). Members join, go there, verify with GPS the
-- same way a place check-in works, and add a photo as proof. Photos are
-- public (Justin, 2026-12-10), there is a monthly city leaderboard, and
-- finishing a Challenge earns a badge. Everything is tuned to get people to
-- go together: checking in within 30 minutes of another Veggie doubles both
-- members' points, and the "Spot of the week" doubles points at one place.
--
-- Points (see _challenge_points): 10 per check-in, +5 for the first Veggie
-- ever to check in at that place, x2 together, x2 spot of the week;
-- completion_points (default 50) on finishing. A meetup attended at a
-- Challenge place after joining counts as a check-in too (no photo, 10 pts).
--
-- Client contract (all SECURITY DEFINER, RPC-only; tables have no member
-- grants). Member:
--   list_challenges(_city_id)                       → city, spot_of_week, active[], completed[]
--   get_challenge(_challenge_id)                    → full payload incl. places[] with my progress
--   join_challenge(_challenge_id) / leave_challenge → same payload as get_challenge
--   check_in_to_challenge(_challenge_id, _place_id, _lat, _lng, _accuracy,
--                         _photo_data_url, _thumb_data_url, _caption)
--                                                   → {ok, reason, points, together, first_at_place,
--                                                      spot_of_week, completed, challenge}
--   delete_challenge_checkin(_checkin_id)           → challenge payload
--   get_challenge_feed(_challenge_id, _limit, _before) → {items[], has_more}
--   get_challenge_checkin(_checkin_id)              → one check-in with the full photo
--   toggle_challenge_reaction(_checkin_id)          → {reacted, count}
--   report_challenge_checkin(_checkin_id, _reason)  → {ok}
--   get_challenge_leaderboard(_city_id, _period, _limit) → {period, label, entries[], me}
--   get_public_challenge_badges(_profile_id)        → [{challenge_id, title, emoji, completed_at}]
-- Owner (is_owner()):
--   owner_list_challenges()                         → all statuses with counts
--   owner_upsert_challenge(_payload jsonb)          → {id}
--   owner_list_challenge_places(_city_id)           → verified places to pick from
--   owner_list_challenge_reports()                  → reported check-ins
--   owner_set_challenge_checkin_hidden(_checkin_id, _hidden) → {ok}

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id uuid NOT NULL REFERENCES public.cities(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 60),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 500),
  emoji text NOT NULL DEFAULT '🥗' CHECK (char_length(emoji) BETWEEN 1 AND 8),
  -- starter: any one verified place in the city counts (onboarding win);
  -- trail: every place in challenge_places must be checked in.
  kind text NOT NULL DEFAULT 'trail' CHECK (kind IN ('starter','trail')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','archived')),
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz CHECK (ends_at IS NULL OR ends_at > starts_at),
  days_to_complete int CHECK (days_to_complete IS NULL OR days_to_complete BETWEEN 1 AND 365),
  completion_points int NOT NULL DEFAULT 50 CHECK (completion_points BETWEEN 0 AND 500),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS challenges_city_status_idx ON public.challenges (city_id, status);
DROP TRIGGER IF EXISTS challenges_updated_at ON public.challenges;
CREATE TRIGGER challenges_updated_at BEFORE UPDATE ON public.challenges
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.challenge_places (
  challenge_id uuid NOT NULL REFERENCES public.challenges(id) ON DELETE CASCADE,
  community_place_id uuid NOT NULL REFERENCES public.community_places(id) ON DELETE CASCADE,
  sort_order int NOT NULL DEFAULT 0,
  hint text NOT NULL DEFAULT '' CHECK (char_length(hint) <= 120),
  PRIMARY KEY (challenge_id, community_place_id)
);
CREATE INDEX IF NOT EXISTS challenge_places_place_idx ON public.challenge_places (community_place_id);

CREATE TABLE IF NOT EXISTS public.challenge_participants (
  challenge_id uuid NOT NULL REFERENCES public.challenges(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  completed_points int NOT NULL DEFAULT 0,
  PRIMARY KEY (challenge_id, profile_id)
);
CREATE INDEX IF NOT EXISTS challenge_participants_profile_idx ON public.challenge_participants (profile_id);

CREATE TABLE IF NOT EXISTS public.challenge_checkins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge_id uuid NOT NULL REFERENCES public.challenges(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  community_place_id uuid NOT NULL REFERENCES public.community_places(id) ON DELETE CASCADE,
  source text NOT NULL DEFAULT 'photo' CHECK (source IN ('photo','meetup')),
  photo_data_url text CHECK (photo_data_url IS NULL OR (
    char_length(photo_data_url) BETWEEN 1 AND 500000
    AND photo_data_url ~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$')),
  thumb_data_url text CHECK (thumb_data_url IS NULL OR (
    char_length(thumb_data_url) BETWEEN 1 AND 80000
    AND thumb_data_url ~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$')),
  caption text NOT NULL DEFAULT '' CHECK (char_length(caption) <= 120),
  points int NOT NULL DEFAULT 10,
  first_at_place boolean NOT NULL DEFAULT false,
  together_bonus boolean NOT NULL DEFAULT false,
  spot_of_week boolean NOT NULL DEFAULT false,
  hidden_at timestamptz,
  hidden_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT challenge_checkins_photo_required CHECK (source <> 'photo' OR (photo_data_url IS NOT NULL AND thumb_data_url IS NOT NULL)),
  CONSTRAINT challenge_checkins_one_per_place UNIQUE (challenge_id, profile_id, community_place_id)
);
CREATE INDEX IF NOT EXISTS challenge_checkins_challenge_created_idx ON public.challenge_checkins (challenge_id, created_at DESC);
CREATE INDEX IF NOT EXISTS challenge_checkins_place_created_idx ON public.challenge_checkins (community_place_id, created_at DESC);
CREATE INDEX IF NOT EXISTS challenge_checkins_profile_idx ON public.challenge_checkins (profile_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.challenge_checkin_reactions (
  checkin_id uuid NOT NULL REFERENCES public.challenge_checkins(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (checkin_id, profile_id)
);

CREATE TABLE IF NOT EXISTS public.challenge_checkin_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkin_id uuid NOT NULL REFERENCES public.challenge_checkins(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 300),
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (checkin_id, reporter_id)
);

-- RPC-only: no member grants on any table.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['challenges','challenge_places','challenge_participants','challenge_checkins','challenge_checkin_reactions','challenge_checkin_reports'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- Notification kinds (used only at runtime inside the functions below).
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'challenge_together';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'challenge_completed';

-- ---------------------------------------------------------------------------
-- 2. Internal helpers (never callable by members)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._challenge_points(_first boolean, _together boolean, _spot boolean)
RETURNS int LANGUAGE sql IMMUTABLE AS $$
  SELECT 10 * (CASE WHEN _together THEN 2 ELSE 1 END) * (CASE WHEN _spot THEN 2 ELSE 1 END)
       + (CASE WHEN _first THEN 5 ELSE 0 END);
$$;
REVOKE ALL ON FUNCTION public._challenge_points(boolean, boolean, boolean) FROM PUBLIC, anon, authenticated;

-- Is the challenge open for check-ins right now?
CREATE OR REPLACE FUNCTION public._challenge_is_open(_c public.challenges)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT _c.status = 'active' AND now() >= _c.starts_at AND (_c.ends_at IS NULL OR now() <= _c.ends_at);
$$;
REVOKE ALL ON FUNCTION public._challenge_is_open(public.challenges) FROM PUBLIC, anon, authenticated;

-- The member's personal deadline: joined_at + days_to_complete, capped by ends_at.
CREATE OR REPLACE FUNCTION public._challenge_deadline(_c public.challenges, _joined_at timestamptz)
RETURNS timestamptz LANGUAGE sql IMMUTABLE AS $$
  SELECT LEAST(
    COALESCE(_c.ends_at, 'infinity'::timestamptz),
    COALESCE(_joined_at + make_interval(days => _c.days_to_complete), 'infinity'::timestamptz)
  );
$$;
REVOKE ALL ON FUNCTION public._challenge_deadline(public.challenges, timestamptz) FROM PUBLIC, anon, authenticated;

-- Places a trail needs; a starter needs exactly one place of any kind.
CREATE OR REPLACE FUNCTION public._challenge_required_count(_c public.challenges)
RETURNS int LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE WHEN _c.kind = 'starter' THEN 1
         ELSE (SELECT count(*)::int FROM public.challenge_places cp WHERE cp.challenge_id = _c.id) END;
$$;
REVOKE ALL ON FUNCTION public._challenge_required_count(public.challenges) FROM PUBLIC, anon, authenticated;

-- Spot of the week for a city: one place from the active trails, chosen
-- deterministically per ISO week so every client and the server agree with
-- no stored state. NULL when the city has no active trail places.
CREATE OR REPLACE FUNCTION public._challenge_spot_of_week(_city_id uuid)
RETURNS uuid LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT cp.community_place_id
    FROM public.challenge_places cp
    JOIN public.challenges c ON c.id = cp.challenge_id
    JOIN public.community_places p ON p.id = cp.community_place_id
   WHERE c.city_id = _city_id AND c.kind = 'trail' AND public._challenge_is_open(c)
     AND p.is_active AND p.verification_status = 'verified'
   GROUP BY cp.community_place_id
   ORDER BY md5(cp.community_place_id::text || to_char(now(), 'IYYY-IW')), cp.community_place_id
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public._challenge_spot_of_week(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._challenge_week_end()
RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT date_trunc('week', now()) + interval '7 days';
$$;
REVOKE ALL ON FUNCTION public._challenge_week_end() FROM PUBLIC, anon, authenticated;

-- Visible check-in count for a member in a challenge.
CREATE OR REPLACE FUNCTION public._challenge_done_count(_challenge_id uuid, _profile_id uuid)
RETURNS int LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT count(*)::int FROM public.challenge_checkins k
   WHERE k.challenge_id = _challenge_id AND k.profile_id = _profile_id AND k.hidden_at IS NULL;
$$;
REVOKE ALL ON FUNCTION public._challenge_done_count(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Mark the challenge complete for the member when every required place is
-- done. Awards completion_points once. Returns true when newly completed.
CREATE OR REPLACE FUNCTION public._challenge_complete_if_done(_challenge_id uuid, _profile_id uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path = public AS $$
DECLARE
  c public.challenges;
  part public.challenge_participants;
  need int;
  done int;
BEGIN
  SELECT * INTO c FROM public.challenges WHERE id = _challenge_id;
  SELECT * INTO part FROM public.challenge_participants WHERE challenge_id = _challenge_id AND profile_id = _profile_id;
  IF c.id IS NULL OR part.profile_id IS NULL OR part.completed_at IS NOT NULL THEN RETURN false; END IF;
  need := public._challenge_required_count(c);
  done := public._challenge_done_count(_challenge_id, _profile_id);
  IF need = 0 OR done < need THEN RETURN false; END IF;
  UPDATE public.challenge_participants
     SET completed_at = now(), completed_points = c.completion_points
   WHERE challenge_id = _challenge_id AND profile_id = _profile_id;
  PERFORM public._insert_notification(
    _profile_id, NULL, 'challenge_completed'::public.notification_type,
    'challenge', c.id, 'challenge', c.id,
    'Challenge complete: ' || c.title,
    'You finished ' || c.title || ' and earned the ' || c.emoji || ' badge plus ' || c.completion_points || ' points.',
    jsonb_build_object('challenge_id', c.id, 'points', c.completion_points),
    'challenge_completed:' || c.id::text);
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public._challenge_complete_if_done(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Meetups attended at a Challenge place after joining count as check-ins
-- (no photo, base points). Idempotent; called from the member read RPCs.
CREATE OR REPLACE FUNCTION public._challenge_sync_meetup_checkins(_profile_id uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SET search_path = public AS $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT cp.challenge_id, cp.community_place_id, s.last_supported_at
      FROM public.challenge_participants pa
      JOIN public.challenges c ON c.id = pa.challenge_id AND c.kind = 'trail'
      JOIN public.challenge_places cp ON cp.challenge_id = c.id
      JOIN public._legit_place_supports(_profile_id) s ON s.community_place_id = cp.community_place_id
     WHERE pa.profile_id = _profile_id
       AND pa.completed_at IS NULL
       AND s.last_supported_at >= pa.joined_at
       AND s.last_supported_at <= public._challenge_deadline(c, pa.joined_at)
       AND NOT EXISTS (SELECT 1 FROM public.challenge_checkins k
                        WHERE k.challenge_id = cp.challenge_id AND k.profile_id = _profile_id
                          AND k.community_place_id = cp.community_place_id)
  LOOP
    INSERT INTO public.challenge_checkins (challenge_id, profile_id, community_place_id, source, points, created_at)
    VALUES (r.challenge_id, _profile_id, r.community_place_id, 'meetup', 10, LEAST(r.last_supported_at, now()))
    ON CONFLICT DO NOTHING;
    PERFORM public._challenge_complete_if_done(r.challenge_id, _profile_id);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public._challenge_sync_meetup_checkins(uuid) FROM PUBLIC, anon, authenticated;

-- Feed item shape shared by the wall, the place list and the detail RPC.
CREATE OR REPLACE FUNCTION public._challenge_feed_item(_k public.challenge_checkins, _me uuid, _full boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_build_object(
    'id', _k.id,
    'challenge_id', _k.challenge_id,
    'place_id', _k.community_place_id,
    'place_name', p.name,
    'profile_id', _k.profile_id,
    'display_name', pr.display_name,
    'avatar_url', pr.avatar_url,
    'thumb_data_url', _k.thumb_data_url,
    'photo_data_url', CASE WHEN _full THEN _k.photo_data_url ELSE NULL END,
    'caption', _k.caption,
    'points', _k.points,
    'together_bonus', _k.together_bonus,
    'first_at_place', _k.first_at_place,
    'spot_of_week', _k.spot_of_week,
    'reactions', (SELECT count(*) FROM public.challenge_checkin_reactions r WHERE r.checkin_id = _k.id),
    'reacted', EXISTS (SELECT 1 FROM public.challenge_checkin_reactions r WHERE r.checkin_id = _k.id AND r.profile_id = _me),
    'is_me', _k.profile_id = _me,
    'created_at', _k.created_at)
    FROM public.community_places p, public.profiles pr
   WHERE p.id = _k.community_place_id AND pr.id = _k.profile_id;
$$;
REVOKE ALL ON FUNCTION public._challenge_feed_item(public.challenge_checkins, uuid, boolean) FROM PUBLIC, anon, authenticated;

-- Full challenge payload for a member (places + my progress + recent wall).
CREATE OR REPLACE FUNCTION public._challenge_payload(_challenge_id uuid, _me uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  c public.challenges;
  part public.challenge_participants;
  spot uuid;
  places jsonb;
  recent jsonb;
BEGIN
  SELECT * INTO c FROM public.challenges WHERE id = _challenge_id;
  IF c.id IS NULL OR (c.status = 'draft' AND NOT public.is_owner()) THEN
    RETURN jsonb_build_object('available', false);
  END IF;
  SELECT * INTO part FROM public.challenge_participants WHERE challenge_id = c.id AND profile_id = _me;
  spot := public._challenge_spot_of_week(c.city_id);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'category', p.category::text, 'neighborhood', p.neighborhood,
      'latitude', p.latitude, 'longitude', p.longitude, 'sort_order', cp.sort_order, 'hint', cp.hint,
      'is_spot_of_week', p.id = spot,
      'done', k.id IS NOT NULL, 'done_at', k.created_at, 'checkin_id', k.id,
      'thumb_data_url', k.thumb_data_url, 'source', k.source,
      'checkins_count', (SELECT count(*) FROM public.challenge_checkins x
                          WHERE x.challenge_id = c.id AND x.community_place_id = p.id AND x.hidden_at IS NULL)
    ) ORDER BY cp.sort_order, p.name), '[]'::jsonb)
    INTO places
    FROM public.challenge_places cp
    JOIN public.community_places p ON p.id = cp.community_place_id
    LEFT JOIN public.challenge_checkins k
      ON k.challenge_id = c.id AND k.community_place_id = p.id AND k.profile_id = _me AND k.hidden_at IS NULL
   WHERE cp.challenge_id = c.id;

  -- Starter: the place list is whatever the member checked in at.
  IF c.kind = 'starter' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'category', p.category::text, 'neighborhood', p.neighborhood,
        'latitude', p.latitude, 'longitude', p.longitude, 'sort_order', 0, 'hint', '',
        'is_spot_of_week', p.id = spot, 'done', true, 'done_at', k.created_at, 'checkin_id', k.id,
        'thumb_data_url', k.thumb_data_url, 'source', k.source, 'checkins_count', 1)), '[]'::jsonb)
      INTO places
      FROM public.challenge_checkins k JOIN public.community_places p ON p.id = k.community_place_id
     WHERE k.challenge_id = c.id AND k.profile_id = _me AND k.hidden_at IS NULL;
  END IF;

  SELECT COALESCE(jsonb_agg(public._challenge_feed_item(k, _me, false) ORDER BY k.created_at DESC), '[]'::jsonb)
    INTO recent
    FROM (
      SELECT k.* FROM public.challenge_checkins k
      JOIN public.profiles pr ON pr.id = k.profile_id AND pr.deleted_at IS NULL
      WHERE k.challenge_id = c.id AND k.hidden_at IS NULL AND k.source = 'photo'
        AND NOT public.is_blocked_between(_me, k.profile_id)
      ORDER BY k.created_at DESC LIMIT 6
    ) k;

  RETURN jsonb_build_object(
    'available', true,
    'id', c.id, 'title', c.title, 'description', c.description, 'emoji', c.emoji,
    'kind', c.kind, 'status', c.status,
    'city', (SELECT jsonb_build_object('id', ci.id, 'name', ci.name, 'country_code', ci.country_code) FROM public.cities ci WHERE ci.id = c.city_id),
    'starts_at', c.starts_at, 'ends_at', c.ends_at, 'days_to_complete', c.days_to_complete,
    'completion_points', c.completion_points,
    'is_open', public._challenge_is_open(c),
    'required_count', public._challenge_required_count(c),
    'participants_count', (SELECT count(*) FROM public.challenge_participants x WHERE x.challenge_id = c.id),
    'completed_count', (SELECT count(*) FROM public.challenge_participants x WHERE x.challenge_id = c.id AND x.completed_at IS NOT NULL),
    'places', places,
    'spot_of_week', CASE WHEN spot IS NULL THEN NULL ELSE (
      SELECT jsonb_build_object('place_id', p.id, 'name', p.name, 'neighborhood', p.neighborhood, 'until', public._challenge_week_end())
        FROM public.community_places p WHERE p.id = spot) END,
    'me', jsonb_build_object(
      'joined', part.profile_id IS NOT NULL,
      'joined_at', part.joined_at,
      'deadline', CASE WHEN part.profile_id IS NULL THEN NULL
                       ELSE NULLIF(public._challenge_deadline(c, part.joined_at), 'infinity'::timestamptz) END,
      'completed_at', part.completed_at,
      'done_count', public._challenge_done_count(c.id, _me),
      'points', COALESCE((SELECT sum(k.points) FROM public.challenge_checkins k
                           WHERE k.challenge_id = c.id AND k.profile_id = _me AND k.hidden_at IS NULL), 0)
                + COALESCE(part.completed_points, 0)),
    'recent', recent);
END $$;
REVOKE ALL ON FUNCTION public._challenge_payload(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Member RPCs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_challenges(_city_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid;
  spot uuid;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  PERFORM public._challenge_sync_meetup_checkins(me);
  spot := public._challenge_spot_of_week(_city_id);
  RETURN jsonb_build_object(
    'city', (SELECT jsonb_build_object('id', ci.id, 'name', ci.name, 'country_code', ci.country_code) FROM public.cities ci WHERE ci.id = _city_id),
    'spot_of_week', CASE WHEN spot IS NULL THEN NULL ELSE (
      SELECT jsonb_build_object('place_id', p.id, 'name', p.name, 'neighborhood', p.neighborhood, 'category', p.category::text, 'until', public._challenge_week_end())
        FROM public.community_places p WHERE p.id = spot) END,
    'active', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
          'id', c.id, 'title', c.title, 'description', c.description, 'emoji', c.emoji, 'kind', c.kind,
          'ends_at', c.ends_at, 'days_to_complete', c.days_to_complete, 'completion_points', c.completion_points,
          'required_count', public._challenge_required_count(c),
          'place_ids', COALESCE((SELECT jsonb_agg(cp.community_place_id ORDER BY cp.sort_order) FROM public.challenge_places cp WHERE cp.challenge_id = c.id), '[]'::jsonb),
          'participants_count', (SELECT count(*) FROM public.challenge_participants x WHERE x.challenge_id = c.id),
          'completed_count', (SELECT count(*) FROM public.challenge_participants x WHERE x.challenge_id = c.id AND x.completed_at IS NOT NULL),
          'me', jsonb_build_object(
            'joined', pa.profile_id IS NOT NULL,
            'done_count', public._challenge_done_count(c.id, me),
            'completed_at', pa.completed_at,
            'deadline', CASE WHEN pa.profile_id IS NULL THEN NULL
                             ELSE NULLIF(public._challenge_deadline(c, pa.joined_at), 'infinity'::timestamptz) END)
        ) ORDER BY (pa.completed_at IS NOT NULL), (c.kind = 'starter') DESC, (pa.profile_id IS NOT NULL) DESC, c.created_at DESC)
        FROM public.challenges c
        LEFT JOIN public.challenge_participants pa ON pa.challenge_id = c.id AND pa.profile_id = me
       WHERE c.city_id = _city_id AND public._challenge_is_open(c)
         AND (c.kind = 'starter' OR EXISTS (SELECT 1 FROM public.challenge_places cp WHERE cp.challenge_id = c.id))
    ), '[]'::jsonb),
    'completed', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('challenge_id', c.id, 'title', c.title, 'emoji', c.emoji, 'city_name', ci.name, 'completed_at', pa.completed_at)
                       ORDER BY pa.completed_at DESC)
        FROM public.challenge_participants pa
        JOIN public.challenges c ON c.id = pa.challenge_id
        LEFT JOIN public.cities ci ON ci.id = c.city_id
       WHERE pa.profile_id = me AND pa.completed_at IS NOT NULL
    ), '[]'::jsonb),
    'my_month_points', COALESCE((
      SELECT sum(k.points) FROM public.challenge_checkins k JOIN public.challenges c ON c.id = k.challenge_id
       WHERE k.profile_id = me AND k.hidden_at IS NULL AND c.city_id = _city_id
         AND k.created_at >= date_trunc('month', now())), 0)
      + COALESCE((
      SELECT sum(pa.completed_points) FROM public.challenge_participants pa JOIN public.challenges c ON c.id = pa.challenge_id
       WHERE pa.profile_id = me AND c.city_id = _city_id AND pa.completed_at >= date_trunc('month', now())), 0)
  );
END $$;
REVOKE ALL ON FUNCTION public.list_challenges(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_challenges(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_challenge(_challenge_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  PERFORM public._challenge_sync_meetup_checkins(me);
  RETURN public._challenge_payload(_challenge_id, me);
END $$;
REVOKE ALL ON FUNCTION public.get_challenge(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_challenge(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.join_challenge(_challenge_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid;
  c public.challenges;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO c FROM public.challenges WHERE id = _challenge_id;
  IF c.id IS NULL OR NOT public._challenge_is_open(c) THEN
    RAISE EXCEPTION 'This Challenge is not open right now.';
  END IF;
  INSERT INTO public.challenge_participants (challenge_id, profile_id) VALUES (c.id, me)
  ON CONFLICT DO NOTHING;
  PERFORM public._challenge_sync_meetup_checkins(me);
  RETURN public._challenge_payload(c.id, me);
END $$;
REVOKE ALL ON FUNCTION public.join_challenge(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_challenge(uuid) TO authenticated;

-- Leaving keeps nothing: check-ins (and their points) go too. Completed
-- challenges cannot be left, the badge stays.
CREATE OR REPLACE FUNCTION public.leave_challenge(_challenge_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF EXISTS (SELECT 1 FROM public.challenge_participants WHERE challenge_id = _challenge_id AND profile_id = me AND completed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'You already finished this Challenge.';
  END IF;
  DELETE FROM public.challenge_checkins WHERE challenge_id = _challenge_id AND profile_id = me;
  DELETE FROM public.challenge_participants WHERE challenge_id = _challenge_id AND profile_id = me;
  RETURN public._challenge_payload(_challenge_id, me);
END $$;
REVOKE ALL ON FUNCTION public.leave_challenge(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_challenge(uuid) TO authenticated;

-- GPS-verified check-in with a photo. Mirrors check_in_to_community_place's
-- rules (accuracy ≤ 100 m, within 150 m) and also records a community place
-- visit when none exists in the last 12 h, so stickers and Impact keep
-- counting. Reason codes match the place check-in sheet's copy.
CREATE OR REPLACE FUNCTION public.check_in_to_challenge(
  _challenge_id uuid,
  _place_id uuid,
  _latitude double precision,
  _longitude double precision,
  _accuracy double precision,
  _photo_data_url text,
  _thumb_data_url text,
  _caption text DEFAULT ''
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid;
  c public.challenges;
  part public.challenge_participants;
  p RECORD;
  dist double precision;
  first_here boolean;
  spot boolean;
  together boolean := false;
  buddy RECORD;
  k public.challenge_checkins;
  newly_done boolean;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_authenticated'); END IF;

  SELECT * INTO c FROM public.challenges WHERE id = _challenge_id;
  IF c.id IS NULL OR NOT public._challenge_is_open(c) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'challenge_closed');
  END IF;

  -- Joining is implicit: tapping Check in on a place is joining.
  INSERT INTO public.challenge_participants (challenge_id, profile_id) VALUES (c.id, me) ON CONFLICT DO NOTHING;
  SELECT * INTO part FROM public.challenge_participants WHERE challenge_id = c.id AND profile_id = me;
  IF part.completed_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already_completed');
  END IF;
  IF now() > public._challenge_deadline(c, part.joined_at) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'deadline_passed');
  END IF;

  IF c.kind = 'trail' AND NOT EXISTS (SELECT 1 FROM public.challenge_places cp WHERE cp.challenge_id = c.id AND cp.community_place_id = _place_id) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'place_not_in_challenge');
  END IF;
  IF EXISTS (SELECT 1 FROM public.challenge_checkins x WHERE x.challenge_id = c.id AND x.profile_id = me AND x.community_place_id = _place_id) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already_checked_in');
  END IF;
  IF c.kind = 'starter' AND EXISTS (SELECT 1 FROM public.challenge_checkins x WHERE x.challenge_id = c.id AND x.profile_id = me) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already_completed');
  END IF;

  IF _photo_data_url IS NULL OR _thumb_data_url IS NULL
     OR _photo_data_url !~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$'
     OR _thumb_data_url !~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$'
     OR char_length(_photo_data_url) > 500000 OR char_length(_thumb_data_url) > 80000 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'photo_invalid');
  END IF;

  IF _latitude IS NULL OR _longitude IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'location_unavailable');
  END IF;

  SELECT id, name, latitude, longitude, is_active, verification_status, business_status, city_id
    INTO p FROM public.community_places WHERE id = _place_id;
  IF NOT FOUND OR p.is_active IS NOT TRUE OR p.verification_status <> 'verified'
     OR (p.business_status IS NOT NULL AND p.business_status <> 'OPERATIONAL')
     OR p.latitude IS NULL OR p.longitude IS NULL
     OR (c.kind = 'starter' AND p.city_id IS DISTINCT FROM c.city_id) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'place_unavailable');
  END IF;

  IF _accuracy IS NULL OR _accuracy > 100 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'accuracy_too_low');
  END IF;
  dist := 2 * 6371000 * asin(sqrt(
    power(sin(radians(_latitude - p.latitude) / 2), 2)
    + cos(radians(p.latitude)) * cos(radians(_latitude)) * power(sin(radians(_longitude - p.longitude) / 2), 2)));
  IF dist > 150 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'outside_radius');
  END IF;

  first_here := NOT EXISTS (SELECT 1 FROM public.challenge_checkins x WHERE x.community_place_id = _place_id AND x.hidden_at IS NULL);
  spot := public._challenge_spot_of_week(c.city_id) = _place_id;

  -- Together bonus: another Veggie (not blocked) checked in here with a
  -- photo in the last 30 minutes → both get x2. Theirs is re-priced too.
  FOR buddy IN
    SELECT x.* FROM public.challenge_checkins x
     WHERE x.community_place_id = _place_id AND x.profile_id <> me AND x.hidden_at IS NULL
       AND x.source = 'photo' AND x.created_at >= now() - interval '30 minutes'
       AND NOT public.is_blocked_between(me, x.profile_id)
  LOOP
    together := true;
    IF NOT buddy.together_bonus THEN
      UPDATE public.challenge_checkins
         SET together_bonus = true,
             points = public._challenge_points(first_at_place, true, spot_of_week)
       WHERE id = buddy.id;
      PERFORM public._insert_notification(
        buddy.profile_id, me, 'challenge_together'::public.notification_type,
        'challenge_checkin', buddy.id, 'challenge', buddy.challenge_id,
        'Double points at ' || p.name,
        (SELECT display_name FROM public.profiles WHERE id = me) || ' checked in right after you. You both earned x2.',
        jsonb_build_object('challenge_id', buddy.challenge_id, 'place_id', _place_id),
        'challenge_together:' || buddy.id::text || ':' || me::text);
    END IF;
  END LOOP;

  INSERT INTO public.challenge_checkins
      (challenge_id, profile_id, community_place_id, source, photo_data_url, thumb_data_url, caption,
       points, first_at_place, together_bonus, spot_of_week)
  VALUES (c.id, me, _place_id, 'photo', _photo_data_url, _thumb_data_url,
          left(btrim(COALESCE(_caption, '')), 120),
          public._challenge_points(first_here, together, spot), first_here, together, spot)
  RETURNING * INTO k;

  -- Count as a verified place visit too (stickers, Community Impact).
  IF NOT EXISTS (SELECT 1 FROM public.community_place_visits v
                  WHERE v.profile_id = me AND v.community_place_id = _place_id
                    AND v.verification_status = 'verified' AND v.visited_at > now() - interval '12 hours') THEN
    INSERT INTO public.community_place_visits (profile_id, community_place_id, verification_method, verification_status, distance_meters, location_accuracy_meters)
    VALUES (me, _place_id, 'device_location', 'verified', round(dist)::int, round(_accuracy)::int);
  END IF;

  newly_done := public._challenge_complete_if_done(c.id, me);

  RETURN jsonb_build_object(
    'ok', true, 'reason', 'success',
    'checkin_id', k.id, 'points', k.points, 'together', together,
    'first_at_place', first_here, 'spot_of_week', spot, 'completed', newly_done,
    'place_name', p.name,
    'challenge', public._challenge_payload(c.id, me));
END $$;
REVOKE ALL ON FUNCTION public.check_in_to_challenge(uuid, uuid, double precision, double precision, double precision, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_in_to_challenge(uuid, uuid, double precision, double precision, double precision, text, text, text) TO authenticated;

-- Remove my own photo check-in (points go with it; a completed challenge
-- stays completed).
CREATE OR REPLACE FUNCTION public.delete_challenge_checkin(_checkin_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid;
  k public.challenge_checkins;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO k FROM public.challenge_checkins WHERE id = _checkin_id AND profile_id = me;
  IF k.id IS NULL THEN RAISE EXCEPTION 'Check-in not found'; END IF;
  DELETE FROM public.challenge_checkins WHERE id = k.id;
  RETURN public._challenge_payload(k.challenge_id, me);
END $$;
REVOKE ALL ON FUNCTION public.delete_challenge_checkin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_challenge_checkin(uuid) TO authenticated;

-- Public photo wall of a challenge (thumbs only), newest first, keyset paged.
CREATE OR REPLACE FUNCTION public.get_challenge_feed(_challenge_id uuid, _limit int DEFAULT 20, _before timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid;
  lim int := LEAST(GREATEST(COALESCE(_limit, 20), 1), 50);
  items jsonb;
  n int;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT COALESCE(jsonb_agg(public._challenge_feed_item(k, me, false) ORDER BY k.created_at DESC), '[]'::jsonb), count(*)
    INTO items, n
    FROM (
      SELECT k.* FROM public.challenge_checkins k
      JOIN public.profiles pr ON pr.id = k.profile_id AND pr.deleted_at IS NULL
      WHERE k.challenge_id = _challenge_id AND k.hidden_at IS NULL AND k.source = 'photo'
        AND (_before IS NULL OR k.created_at < _before)
        AND NOT public.is_blocked_between(me, k.profile_id)
      ORDER BY k.created_at DESC LIMIT lim + 1
    ) k;
  IF n > lim THEN
    items := (SELECT jsonb_agg(e) FROM (SELECT e FROM jsonb_array_elements(items) e LIMIT lim) s);
  END IF;
  RETURN jsonb_build_object('items', COALESCE(items, '[]'::jsonb), 'has_more', n > lim);
END $$;
REVOKE ALL ON FUNCTION public.get_challenge_feed(uuid, int, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_challenge_feed(uuid, int, timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_challenge_checkin(_checkin_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid;
  k public.challenge_checkins;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT k.* INTO k FROM public.challenge_checkins k
    JOIN public.profiles pr ON pr.id = k.profile_id AND pr.deleted_at IS NULL
   WHERE k.id = _checkin_id AND k.source = 'photo'
     AND (k.hidden_at IS NULL OR k.profile_id = me OR public.is_owner())
     AND NOT public.is_blocked_between(me, k.profile_id);
  IF k.id IS NULL THEN RETURN jsonb_build_object('available', false); END IF;
  RETURN public._challenge_feed_item(k, me, true)
      || jsonb_build_object('available', true, 'hidden', k.hidden_at IS NOT NULL,
                            'challenge_title', (SELECT title FROM public.challenges WHERE id = k.challenge_id));
END $$;
REVOKE ALL ON FUNCTION public.get_challenge_checkin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_challenge_checkin(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.toggle_challenge_reaction(_checkin_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid;
  owner_id uuid;
  reacted boolean;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT profile_id INTO owner_id FROM public.challenge_checkins WHERE id = _checkin_id AND hidden_at IS NULL;
  IF owner_id IS NULL OR public.is_blocked_between(me, owner_id) THEN RAISE EXCEPTION 'Check-in not found'; END IF;
  DELETE FROM public.challenge_checkin_reactions WHERE checkin_id = _checkin_id AND profile_id = me;
  IF NOT FOUND THEN
    INSERT INTO public.challenge_checkin_reactions (checkin_id, profile_id) VALUES (_checkin_id, me);
    reacted := true;
  ELSE
    reacted := false;
  END IF;
  RETURN jsonb_build_object('reacted', reacted,
    'count', (SELECT count(*) FROM public.challenge_checkin_reactions WHERE checkin_id = _checkin_id));
END $$;
REVOKE ALL ON FUNCTION public.toggle_challenge_reaction(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.toggle_challenge_reaction(uuid) TO authenticated;

-- Report a photo. Three distinct reporters hide it until the owner reviews.
CREATE OR REPLACE FUNCTION public.report_challenge_checkin(_checkin_id uuid, _reason text DEFAULT '')
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid;
  owner_id uuid;
  n int;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT profile_id INTO owner_id FROM public.challenge_checkins WHERE id = _checkin_id;
  IF owner_id IS NULL THEN RAISE EXCEPTION 'Check-in not found'; END IF;
  IF owner_id = me THEN RAISE EXCEPTION 'You cannot report your own photo.'; END IF;
  INSERT INTO public.challenge_checkin_reports (checkin_id, reporter_id, reason)
  VALUES (_checkin_id, me, left(btrim(COALESCE(_reason, '')), 300))
  ON CONFLICT (checkin_id, reporter_id) DO UPDATE SET reason = EXCLUDED.reason;
  SELECT count(*) INTO n FROM public.challenge_checkin_reports WHERE checkin_id = _checkin_id AND resolved_at IS NULL;
  IF n >= 3 THEN
    UPDATE public.challenge_checkins SET hidden_at = COALESCE(hidden_at, now()), hidden_reason = COALESCE(hidden_reason, 'auto:reports')
     WHERE id = _checkin_id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'reports', n);
END $$;
REVOKE ALL ON FUNCTION public.report_challenge_checkin(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.report_challenge_checkin(uuid, text) TO authenticated;

-- City leaderboard. 'month' resets on the first of each month (city time);
-- 'all' is all-time. Blocked members are hidden from each other.
CREATE OR REPLACE FUNCTION public.get_challenge_leaderboard(_city_id uuid, _period text DEFAULT 'month', _limit int DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid;
  tz text;
  since timestamptz;
  lim int := LEAST(GREATEST(COALESCE(_limit, 50), 1), 100);
  lb jsonb;
  entries jsonb;
  mine jsonb;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT timezone INTO tz FROM public.cities WHERE id = _city_id;
  IF COALESCE(_period, 'month') = 'month' THEN
    since := (date_trunc('month', now() AT TIME ZONE COALESCE(tz, 'UTC'))) AT TIME ZONE COALESCE(tz, 'UTC');
  ELSE
    since := '-infinity'::timestamptz;
  END IF;

  -- Ranks are global (blocks only hide rows from the viewer, never re-rank).
  WITH s AS (
    SELECT k.profile_id, k.points, 1 AS checkins, 0 AS completed
      FROM public.challenge_checkins k JOIN public.challenges c ON c.id = k.challenge_id
     WHERE c.city_id = _city_id AND k.hidden_at IS NULL AND k.created_at >= since
    UNION ALL
    SELECT pa.profile_id, pa.completed_points, 0, 1
      FROM public.challenge_participants pa JOIN public.challenges c ON c.id = pa.challenge_id
     WHERE c.city_id = _city_id AND pa.completed_at IS NOT NULL AND pa.completed_at >= since
  ), agg AS (
    SELECT s.profile_id, sum(s.points)::bigint AS points, sum(s.checkins)::int AS checkins, sum(s.completed)::int AS completed
      FROM s JOIN public.profiles pr ON pr.id = s.profile_id AND pr.deleted_at IS NULL
     GROUP BY s.profile_id
  ), ranked AS (
    SELECT agg.*, rank() OVER (ORDER BY agg.points DESC, agg.checkins DESC, agg.profile_id) AS rank FROM agg
  )
  SELECT COALESCE(jsonb_agg(row_to_json(ranked)::jsonb ORDER BY ranked.rank), '[]'::jsonb) INTO lb FROM ranked;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'rank', r.rank, 'profile_id', r.profile_id, 'display_name', pr.display_name, 'avatar_url', pr.avatar_url,
      'points', r.points, 'checkins', r.checkins, 'completed', r.completed, 'is_me', r.profile_id = me)
      ORDER BY r.rank), '[]'::jsonb)
    INTO entries
    FROM jsonb_to_recordset(lb) AS r(profile_id uuid, points bigint, checkins int, completed int, rank bigint)
    JOIN public.profiles pr ON pr.id = r.profile_id
   WHERE r.rank <= lim AND NOT public.is_blocked_between(me, r.profile_id);

  SELECT jsonb_build_object('rank', r.rank, 'points', r.points, 'checkins', r.checkins, 'completed', r.completed)
    INTO mine
    FROM jsonb_to_recordset(lb) AS r(profile_id uuid, points bigint, checkins int, completed int, rank bigint)
   WHERE r.profile_id = me;

  RETURN jsonb_build_object(
    'period', COALESCE(_period, 'month'),
    'label', CASE WHEN COALESCE(_period, 'month') = 'month'
                  THEN to_char(now() AT TIME ZONE COALESCE(tz, 'UTC'), 'FMMonth YYYY') ELSE 'All time' END,
    'resets_at', CASE WHEN COALESCE(_period, 'month') = 'month'
                  THEN ((date_trunc('month', now() AT TIME ZONE COALESCE(tz, 'UTC')) + interval '1 month') AT TIME ZONE COALESCE(tz, 'UTC')) END,
    'entries', entries,
    'me', mine,
    'total', jsonb_array_length(lb));
END $$;
REVOKE ALL ON FUNCTION public.get_challenge_leaderboard(uuid, text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_challenge_leaderboard(uuid, text, int) TO authenticated;

-- Challenge badges on a public profile / collection.
CREATE OR REPLACE FUNCTION public.get_public_challenge_badges(_profile_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF public.is_blocked_between(me, _profile_id) THEN RETURN '[]'::jsonb; END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('challenge_id', c.id, 'title', c.title, 'emoji', c.emoji, 'city_name', ci.name, 'completed_at', pa.completed_at)
                     ORDER BY pa.completed_at DESC)
      FROM public.challenge_participants pa
      JOIN public.challenges c ON c.id = pa.challenge_id
      LEFT JOIN public.cities ci ON ci.id = c.city_id
     WHERE pa.profile_id = _profile_id AND pa.completed_at IS NOT NULL), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.get_public_challenge_badges(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_public_challenge_badges(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Owner RPCs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.owner_list_challenges()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_owner() THEN RAISE EXCEPTION 'not authorized'; END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
        'id', c.id, 'title', c.title, 'description', c.description, 'emoji', c.emoji, 'kind', c.kind, 'status', c.status,
        'city_id', c.city_id, 'city_name', ci.name,
        'starts_at', c.starts_at, 'ends_at', c.ends_at, 'days_to_complete', c.days_to_complete, 'completion_points', c.completion_points,
        'place_ids', COALESCE((SELECT jsonb_agg(cp.community_place_id ORDER BY cp.sort_order) FROM public.challenge_places cp WHERE cp.challenge_id = c.id), '[]'::jsonb),
        'place_count', (SELECT count(*) FROM public.challenge_places cp WHERE cp.challenge_id = c.id),
        'participants_count', (SELECT count(*) FROM public.challenge_participants x WHERE x.challenge_id = c.id),
        'completed_count', (SELECT count(*) FROM public.challenge_participants x WHERE x.challenge_id = c.id AND x.completed_at IS NOT NULL),
        'checkins_count', (SELECT count(*) FROM public.challenge_checkins x WHERE x.challenge_id = c.id AND x.hidden_at IS NULL),
        'created_at', c.created_at)
      ORDER BY (c.status = 'active') DESC, c.created_at DESC)
      FROM public.challenges c LEFT JOIN public.cities ci ON ci.id = c.city_id), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.owner_list_challenges() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_list_challenges() TO authenticated;

CREATE OR REPLACE FUNCTION public.owner_list_challenge_places(_city_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_owner() THEN RAISE EXCEPTION 'not authorized'; END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'category', p.category::text, 'neighborhood', p.neighborhood,
                                        'has_coordinates', p.latitude IS NOT NULL AND p.longitude IS NOT NULL)
                     ORDER BY p.name)
      FROM public.community_places p
     WHERE p.city_id = _city_id AND p.is_active AND p.verification_status = 'verified'
       AND (p.business_status IS NULL OR p.business_status = 'OPERATIONAL')), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.owner_list_challenge_places(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_list_challenge_places(uuid) TO authenticated;

-- Create or update. _payload: {id?, city_id, title, description, emoji, kind,
-- status, starts_at?, ends_at?, days_to_complete?, completion_points?, place_ids[]}
CREATE OR REPLACE FUNCTION public.owner_upsert_challenge(_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid;
  cid uuid;
  kind_v text := COALESCE(_payload->>'kind', 'trail');
  status_v text := COALESCE(_payload->>'status', 'draft');
  pid uuid;
  i int := 0;
BEGIN
  IF NOT public.is_owner() THEN RAISE EXCEPTION 'not authorized'; END IF;
  me := public.current_profile_id();
  IF kind_v NOT IN ('starter','trail') THEN RAISE EXCEPTION 'invalid kind'; END IF;
  IF status_v NOT IN ('draft','active','archived') THEN RAISE EXCEPTION 'invalid status'; END IF;
  IF kind_v = 'trail' AND status_v = 'active'
     AND jsonb_array_length(COALESCE(_payload->'place_ids', '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'An active trail needs at least one place.';
  END IF;

  cid := NULLIF(_payload->>'id', '')::uuid;
  IF cid IS NULL THEN
    INSERT INTO public.challenges (city_id, title, description, emoji, kind, status, starts_at, ends_at, days_to_complete, completion_points, created_by)
    VALUES ((_payload->>'city_id')::uuid, btrim(_payload->>'title'), COALESCE(_payload->>'description', ''),
            COALESCE(NULLIF(_payload->>'emoji', ''), '🥗'), kind_v, status_v,
            COALESCE((_payload->>'starts_at')::timestamptz, now()), NULLIF(_payload->>'ends_at', '')::timestamptz,
            NULLIF(_payload->>'days_to_complete', '')::int, COALESCE(NULLIF(_payload->>'completion_points', '')::int, 50), me)
    RETURNING id INTO cid;
  ELSE
    UPDATE public.challenges
       SET city_id = COALESCE((_payload->>'city_id')::uuid, city_id),
           title = COALESCE(btrim(_payload->>'title'), title),
           description = COALESCE(_payload->>'description', description),
           emoji = COALESCE(NULLIF(_payload->>'emoji', ''), emoji),
           kind = kind_v, status = status_v,
           starts_at = COALESCE((_payload->>'starts_at')::timestamptz, starts_at),
           ends_at = NULLIF(_payload->>'ends_at', '')::timestamptz,
           days_to_complete = NULLIF(_payload->>'days_to_complete', '')::int,
           completion_points = COALESCE(NULLIF(_payload->>'completion_points', '')::int, completion_points)
     WHERE id = cid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Challenge not found'; END IF;
  END IF;

  IF _payload ? 'place_ids' THEN
    DELETE FROM public.challenge_places WHERE challenge_id = cid
       AND community_place_id <> ALL (ARRAY(SELECT (e#>>'{}')::uuid FROM jsonb_array_elements(_payload->'place_ids') e));
    FOR pid IN SELECT (e#>>'{}')::uuid FROM jsonb_array_elements(_payload->'place_ids') e LOOP
      INSERT INTO public.challenge_places (challenge_id, community_place_id, sort_order)
      VALUES (cid, pid, i) ON CONFLICT (challenge_id, community_place_id) DO UPDATE SET sort_order = EXCLUDED.sort_order;
      i := i + 1;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('id', cid);
END $$;
REVOKE ALL ON FUNCTION public.owner_upsert_challenge(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_upsert_challenge(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.owner_list_challenge_reports()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid;
BEGIN
  IF NOT public.is_owner() THEN RAISE EXCEPTION 'not authorized'; END IF;
  me := public.current_profile_id();
  RETURN COALESCE((
    SELECT jsonb_agg(public._challenge_feed_item(k, me, false)
             || jsonb_build_object('hidden', k.hidden_at IS NOT NULL, 'hidden_reason', k.hidden_reason,
                                   'reports', (SELECT count(*) FROM public.challenge_checkin_reports r WHERE r.checkin_id = k.id AND r.resolved_at IS NULL),
                                   'reasons', (SELECT COALESCE(jsonb_agg(r.reason), '[]'::jsonb) FROM public.challenge_checkin_reports r WHERE r.checkin_id = k.id AND r.resolved_at IS NULL))
             ORDER BY k.created_at DESC)
      FROM public.challenge_checkins k
     WHERE EXISTS (SELECT 1 FROM public.challenge_checkin_reports r WHERE r.checkin_id = k.id AND r.resolved_at IS NULL)
        OR k.hidden_at IS NOT NULL), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.owner_list_challenge_reports() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_list_challenge_reports() TO authenticated;

CREATE OR REPLACE FUNCTION public.owner_set_challenge_checkin_hidden(_checkin_id uuid, _hidden boolean)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_owner() THEN RAISE EXCEPTION 'not authorized'; END IF;
  UPDATE public.challenge_checkins
     SET hidden_at = CASE WHEN _hidden THEN COALESCE(hidden_at, now()) ELSE NULL END,
         hidden_reason = CASE WHEN _hidden THEN 'owner' ELSE NULL END
   WHERE id = _checkin_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Check-in not found'; END IF;
  UPDATE public.challenge_checkin_reports SET resolved_at = now() WHERE checkin_id = _checkin_id AND resolved_at IS NULL;
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.owner_set_challenge_checkin_hidden(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_set_challenge_checkin_hidden(uuid, boolean) TO authenticated;

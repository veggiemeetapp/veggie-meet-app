-- 2026-11-29 — Thumbs up after a meetup (NomadTable-style ratings).
--
-- After a meetup has ended, everyone who was there (checked in, or the host)
-- can give each other person a private 👍 or 👎. Only a member's total 👍
-- count is ever shown (on their profile); 👎 never surfaces anywhere and only
-- exists so the owner can spot patterns later. One vote per (meetup, giver,
-- receiver); a vote can be changed or withdrawn.
--
-- Additive only: one table (no grants, RLS on, RPC access only) + three RPCs.

CREATE TABLE IF NOT EXISTS public.meetup_kudos (
  meetup_id       uuid NOT NULL REFERENCES public.meetups(id) ON DELETE CASCADE,
  from_profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  to_profile_id   uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  is_up           boolean NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (meetup_id, from_profile_id, to_profile_id),
  CONSTRAINT meetup_kudos_not_self CHECK (from_profile_id <> to_profile_id)
);
CREATE INDEX IF NOT EXISTS meetup_kudos_to_up_idx ON public.meetup_kudos (to_profile_id) WHERE is_up;
ALTER TABLE public.meetup_kudos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.meetup_kudos FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.meetup_kudos TO service_role;

-- Everyone who was really at a meetup: the host plus checked-in attendees.
CREATE OR REPLACE FUNCTION public._meetup_people(_meetup_id uuid)
RETURNS TABLE (profile_id uuid, is_host boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public AS $$
  SELECT m.host_id, true FROM public.meetups m WHERE m.id = _meetup_id
  UNION
  SELECT a.profile_id, false
    FROM public.attendance a
    JOIN public.meetups m ON m.id = a.meetup_id
   WHERE a.meetup_id = _meetup_id
     AND a.status::text IN ('checked_in','attended')
     AND a.profile_id <> m.host_id;
$$;
REVOKE ALL ON FUNCTION public._meetup_people(uuid) FROM PUBLIC, anon, authenticated;

-- People I can rate for one meetup, with my current vote for each.
-- {eligible:false, people:[]} until the meetup has ended and I was there.
CREATE OR REPLACE FUNCTION public.get_meetup_kudos_candidates(_meetup_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  me uuid;
  people jsonb;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF _meetup_id IS NULL THEN RAISE EXCEPTION 'meetup required'; END IF;

  IF NOT public.meetup_has_ended(_meetup_id)
     OR NOT EXISTS (SELECT 1 FROM public._meetup_people(_meetup_id) x WHERE x.profile_id = me) THEN
    RETURN jsonb_build_object('eligible', false, 'people', '[]'::jsonb);
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', p.id,
           'display_name', p.display_name,
           'avatar_url', p.avatar_url,
           'is_host', x.is_host,
           'my_kudos', CASE WHEN k.is_up IS NULL THEN NULL WHEN k.is_up THEN 'up' ELSE 'down' END
         ) ORDER BY x.is_host DESC, p.display_name, p.id), '[]'::jsonb)
    INTO people
    FROM public._meetup_people(_meetup_id) x
    JOIN public.profiles p ON p.id = x.profile_id
    LEFT JOIN public.meetup_kudos k
      ON k.meetup_id = _meetup_id AND k.from_profile_id = me AND k.to_profile_id = p.id
   WHERE p.id <> me
     AND p.deleted_at IS NULL
     AND NOT public.is_blocked_between(me, p.id);

  RETURN jsonb_build_object('eligible', true, 'people', people);
END; $$;
REVOKE ALL ON FUNCTION public.get_meetup_kudos_candidates(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_meetup_kudos_candidates(uuid) TO authenticated;

-- Give (true/false) or withdraw (NULL) my vote for one person at one meetup.
CREATE OR REPLACE FUNCTION public.give_meetup_kudos(_meetup_id uuid, _to_profile_id uuid, _up boolean DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  me uuid;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF _meetup_id IS NULL OR _to_profile_id IS NULL THEN RAISE EXCEPTION 'meetup and profile required'; END IF;
  IF _to_profile_id = me THEN RAISE EXCEPTION 'You cannot rate yourself.'; END IF;
  IF NOT public.meetup_has_ended(_meetup_id) THEN
    RAISE EXCEPTION 'You can rate people once the meetup has ended.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public._meetup_people(_meetup_id) x WHERE x.profile_id = me)
     OR NOT EXISTS (SELECT 1 FROM public._meetup_people(_meetup_id) x WHERE x.profile_id = _to_profile_id) THEN
    RAISE EXCEPTION 'Only people who were at this meetup can be rated.';
  END IF;
  IF public.is_blocked_between(me, _to_profile_id) THEN
    RAISE EXCEPTION 'This member is not available.';
  END IF;

  IF _up IS NULL THEN
    DELETE FROM public.meetup_kudos
     WHERE meetup_id = _meetup_id AND from_profile_id = me AND to_profile_id = _to_profile_id;
  ELSE
    INSERT INTO public.meetup_kudos (meetup_id, from_profile_id, to_profile_id, is_up)
    VALUES (_meetup_id, me, _to_profile_id, _up)
    ON CONFLICT (meetup_id, from_profile_id, to_profile_id)
    DO UPDATE SET is_up = EXCLUDED.is_up, updated_at = now();
  END IF;

  RETURN jsonb_build_object(
    'to_profile_id', _to_profile_id,
    'my_kudos', CASE WHEN _up IS NULL THEN NULL WHEN _up THEN 'up' ELSE 'down' END
  );
END; $$;
REVOKE ALL ON FUNCTION public.give_meetup_kudos(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.give_meetup_kudos(uuid, uuid, boolean) TO authenticated;

-- A member's total 👍 (shown on their profile). 👎 is never exposed.
CREATE OR REPLACE FUNCTION public.get_profile_kudos(_profile_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  me uuid;
  n int;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF _profile_id IS NULL THEN RAISE EXCEPTION 'profile required'; END IF;
  IF me <> _profile_id AND public.is_blocked_between(me, _profile_id) THEN
    RETURN jsonb_build_object('available', false, 'thumbs_up', 0);
  END IF;
  SELECT count(*)::int INTO n FROM public.meetup_kudos WHERE to_profile_id = _profile_id AND is_up;
  RETURN jsonb_build_object('available', true, 'thumbs_up', n);
END; $$;
REVOKE ALL ON FUNCTION public.get_profile_kudos(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_profile_kudos(uuid) TO authenticated;

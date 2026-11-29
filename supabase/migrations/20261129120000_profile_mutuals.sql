-- 2026-11-29 — Mutuals with meetup counts (NomadTable-style "Mutuals").
--
-- get_profile_connection_summary() keeps its keys (verified_connections,
-- mutual_connections[{profileId, displayName, avatarUrl}]) and adds:
--   meetups_together               — ended meetups the viewer and the profile
--                                    were both at (host or checked in).
--   mutual_connections[].meetupsWithMe   — same, viewer × mutual.
--   mutual_connections[].meetupsWithThem — same, profile × mutual.
-- Mutuals stay friendship-based (connected/verified with both), so no new
-- social-graph data is exposed; only counts of meetups already visible to the
-- people who were there. Depends on _meetup_people() from
-- 20261129110000_meetup_kudos.sql.

-- Ended, non-cancelled meetups two members were both at.
CREATE OR REPLACE FUNCTION public._meetups_together(_a uuid, _b uuid)
RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public AS $$
  WITH a_m AS (
    SELECT a.meetup_id FROM public.attendance a
     WHERE a.profile_id = _a AND a.status::text IN ('checked_in','attended')
    UNION
    SELECT m.id FROM public.meetups m WHERE m.host_id = _a
  ),
  b_m AS (
    SELECT a.meetup_id FROM public.attendance a
     WHERE a.profile_id = _b AND a.status::text IN ('checked_in','attended')
    UNION
    SELECT m.id FROM public.meetups m WHERE m.host_id = _b
  )
  SELECT count(*)::int
    FROM a_m
    JOIN b_m USING (meetup_id)
    JOIN public.meetups m ON m.id = a_m.meetup_id
   WHERE _a IS NOT NULL AND _b IS NOT NULL AND _a <> _b
     AND m.status <> 'cancelled'::meetup_status
     AND (m.date + COALESCE(m.end_time, m.start_time + INTERVAL '2 hours')) <= now();
$$;
REVOKE ALL ON FUNCTION public._meetups_together(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_profile_connection_summary(_target_profile_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH me AS (SELECT current_profile_id() AS pid),
  target_conn AS (
    SELECT CASE WHEN profile_a_id = _target_profile_id THEN profile_b_id ELSE profile_a_id END AS other
    FROM friendships
    WHERE status IN ('connected','verified')
      AND _target_profile_id IN (profile_a_id, profile_b_id)
  ),
  my_conn AS (
    SELECT CASE WHEN profile_a_id = (SELECT pid FROM me) THEN profile_b_id ELSE profile_a_id END AS other
    FROM friendships
    WHERE status IN ('connected','verified')
      AND (SELECT pid FROM me) IN (profile_a_id, profile_b_id)
  ),
  mutual AS (
    SELECT p.id, p.display_name, p.avatar_url
    FROM profiles p
    WHERE p.id IN (SELECT other FROM target_conn INTERSECT SELECT other FROM my_conn)
      AND p.id <> (SELECT pid FROM me)
      AND p.deleted_at IS NULL
      AND NOT public.is_blocked_between((SELECT pid FROM me), p.id)
    ORDER BY p.display_name, p.id
    LIMIT 8
  )
  SELECT jsonb_build_object(
    'verified_connections', (
      SELECT count(*) FROM public._legit_verified_pairs(_target_profile_id)
    ),
    'meetups_together', CASE
      WHEN (SELECT pid FROM me) = _target_profile_id THEN 0
      ELSE public._meetups_together((SELECT pid FROM me), _target_profile_id)
    END,
    'mutual_connections', COALESCE(
      (SELECT jsonb_agg(jsonb_build_object(
          'profileId', id, 'displayName', display_name, 'avatarUrl', avatar_url,
          'meetupsWithMe', public._meetups_together((SELECT pid FROM me), id),
          'meetupsWithThem', public._meetups_together(_target_profile_id, id))) FROM mutual),
      '[]'::jsonb)
  )
  WHERE (SELECT pid FROM me) IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.get_profile_connection_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_profile_connection_summary(uuid) TO authenticated;

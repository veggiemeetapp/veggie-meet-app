-- 2026-12-15 (later the same day): "Meetups Hosted" matches the Past tab.
--
-- The earlier rule still needed a guest to have checked in through the app.
-- Justin's eight past Meetups had none, so the profile kept showing 0 while
-- You → Past listed them all as "Hosted". Decision: the number is the host's
-- history, exactly as the Past tab shows it — every Meetup the member hosted
-- that has ended and was not cancelled. Completions remain a source so an
-- explicitly completed Meetup keeps its completion time in impact history.
CREATE OR REPLACE FUNCTION public._legit_hosted_meetup_ids(_profile_id uuid)
RETURNS TABLE(meetup_id uuid, occurred_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH ended AS (
    SELECT m.id AS meetup_id,
           public.meetup_end_at(m.date, m.start_time, m.end_time, m.timezone) AS occurred_at
      FROM public.meetups m
     WHERE m.host_id = _profile_id
       AND m.status <> 'cancelled'::meetup_status
       AND public.meetup_end_at(m.date, m.start_time, m.end_time, m.timezone) <= now()
  ),
  completed AS (
    SELECT c.meetup_id, c.completed_at AS occurred_at
      FROM public.meetup_completions c
      JOIN public.meetups m ON m.id = c.meetup_id
     WHERE c.host_id = _profile_id
       AND m.host_id = _profile_id
       AND m.status <> 'cancelled'::meetup_status
  )
  SELECT u.meetup_id, min(u.occurred_at) AS occurred_at
    FROM (SELECT * FROM ended UNION ALL SELECT * FROM completed) u
   GROUP BY u.meetup_id;
$$;
-- Internal helper: only the SECURITY DEFINER impact/collection RPCs call it,
-- so no member role is granted execute (it carries no block or visibility checks).
REVOKE ALL ON FUNCTION public._legit_hosted_meetup_ids(uuid) FROM PUBLIC, anon, authenticated;

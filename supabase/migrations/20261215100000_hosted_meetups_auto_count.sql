-- 2026-12-15: "Meetups Hosted" counts every hosted Meetup that really
-- happened, not only the ones the host remembered to mark as completed.
--
-- Justin hosted eight past Meetups and saw 0: since 2026-08-07 the count
-- came solely from meetup_completions, which only exist when the host taps
-- "Complete" in Meetup management. The proof of a real Meetup is the same
-- either way — it ended, wasn't cancelled, and at least one other Veggie
-- checked in — so count that directly and keep completions as a second
-- source. Feeds the You impact card, public impact, Badges and the impact
-- history through the same helper.
CREATE OR REPLACE FUNCTION public._legit_hosted_meetup_ids(_profile_id uuid)
RETURNS TABLE(meetup_id uuid, occurred_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH happened AS (
    SELECT m.id AS meetup_id,
           (m.date + COALESCE(m.end_time, m.start_time + INTERVAL '2 hours'))::timestamptz AS occurred_at
      FROM public.meetups m
     WHERE m.host_id = _profile_id
       AND m.status <> 'cancelled'::meetup_status
       AND (m.date + COALESCE(m.end_time, m.start_time + INTERVAL '2 hours')) <= now()
       AND EXISTS (
         SELECT 1 FROM public.attendance a
          WHERE a.meetup_id = m.id
            AND a.profile_id <> _profile_id
            AND a.status::text IN ('checked_in','attended')
       )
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
    FROM (SELECT * FROM happened UNION ALL SELECT * FROM completed) u
   GROUP BY u.meetup_id;
$$;
-- Internal helper: only the SECURITY DEFINER impact/collection RPCs call it,
-- so no member role is granted execute (it carries no block or visibility checks).
REVOKE ALL ON FUNCTION public._legit_hosted_meetup_ids(uuid) FROM PUBLIC, anon, authenticated;

-- Member-facing wording: memory cards are now called Frames. Body is the
-- 2026-11-21 upsert_meetup_memory_card verbatim except the three messages.
CREATE OR REPLACE FUNCTION public.upsert_meetup_memory_card(
  _meetup_id uuid,
  _photo text,
  _thumb text,
  _caption text DEFAULT ''
)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  me uuid;
  m record;
  attended boolean;
  cap text;
  card_id uuid;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;

  SELECT id, host_id, status INTO m FROM public.meetups WHERE id = _meetup_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Meetup not found'; END IF;
  IF m.status = 'cancelled'::meetup_status THEN
    RAISE EXCEPTION 'This meetup was cancelled, so it has no frame.';
  END IF;
  IF NOT public.meetup_has_ended(_meetup_id) THEN
    RAISE EXCEPTION 'You can add a frame once the meetup has ended.';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.attendance a
     WHERE a.meetup_id = _meetup_id AND a.profile_id = me
       AND a.status::text IN ('checked_in','attended')
  ) INTO attended;
  IF m.host_id <> me AND NOT attended THEN
    RAISE EXCEPTION 'Only members who checked in to this meetup can add a frame.';
  END IF;

  IF _photo IS NULL OR _photo !~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$' OR char_length(_photo) > 500000 THEN
    RAISE EXCEPTION 'That photo could not be saved. Choose a smaller JPG photo.';
  END IF;
  IF _thumb IS NULL OR _thumb !~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$' OR char_length(_thumb) > 80000 THEN
    RAISE EXCEPTION 'That photo could not be saved. Try another photo.';
  END IF;

  cap := left(btrim(COALESCE(_caption, '')), 80);

  INSERT INTO public.meetup_memory_cards (profile_id, meetup_id, photo_data_url, thumb_data_url, caption)
  VALUES (me, _meetup_id, _photo, _thumb, cap)
  ON CONFLICT (profile_id, meetup_id) DO UPDATE
     SET photo_data_url = EXCLUDED.photo_data_url,
         thumb_data_url = EXCLUDED.thumb_data_url,
         caption = EXCLUDED.caption
  RETURNING id INTO card_id;

  RETURN card_id;
END; $$;
REVOKE ALL ON FUNCTION public.upsert_meetup_memory_card(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_meetup_memory_card(uuid, text, text, text) TO authenticated;

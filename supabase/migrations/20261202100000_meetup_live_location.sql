-- 2026-12-02 — Live location in meetup chats (NomadTable parity, group B).
--
-- Opt-in, time-boxed location sharing so people can find each other at the
-- venue. A member in a meetup chat can share their position from 2 hours
-- before the meetup starts until 1 hour after it ends (3 hours after the
-- start when no end time was set). Positions live in meetup_live_locations,
-- expire 3 minutes after the last update (the app refreshes every 30 s while
-- sharing), and are only readable by the chat's participants. Blocked members
-- never see each other's position. Nothing here is written outside the
-- window, and a cancelled meetup has no window at all.
--
-- Client contract (all SECURITY DEFINER, argument is the CHAT id):
--   get_live_location_context(_chat_id)
--     → { available, opens_at, closes_at, sharing, people: [{ id, display_name,
--         avatar_url, latitude, longitude, accuracy_m, updated_at, is_me }] }
--   share_live_location(_chat_id, _lat, _lng, _accuracy_m) → same context
--   stop_live_location(_chat_id) → same context
-- Realtime: meetup_live_locations is in the publication with a participant-
-- scoped SELECT policy; the app only uses events to re-read the context RPC.

CREATE TABLE IF NOT EXISTS public.meetup_live_locations (
  meetup_id uuid NOT NULL REFERENCES public.meetups(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  accuracy_m integer,
  started_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (meetup_id, profile_id)
);
CREATE INDEX IF NOT EXISTS meetup_live_locations_expires_idx
  ON public.meetup_live_locations (expires_at);

ALTER TABLE public.meetup_live_locations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.meetup_live_locations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.meetup_live_locations TO authenticated;
GRANT ALL ON public.meetup_live_locations TO service_role;

-- Realtime only: participants of the meetup's chat may receive change events.
DROP POLICY IF EXISTS "live location realtime read" ON public.meetup_live_locations;
CREATE POLICY "live location realtime read" ON public.meetup_live_locations
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.chats c
       WHERE c.meetup_id = meetup_live_locations.meetup_id
         AND public.can_read_meetup_chat(c.id)
    )
  );
ALTER TABLE public.meetup_live_locations REPLICA IDENTITY FULL;
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.meetup_live_locations;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END $$;

-- The sharing window for a meetup, in absolute time. NULLs when the meetup
-- is cancelled or missing.
CREATE OR REPLACE FUNCTION public._live_location_window(_meetup_id uuid)
RETURNS TABLE (opens_at timestamptz, closes_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    (((m.date::text || ' ' || m.start_time::text)::timestamp)
       AT TIME ZONE COALESCE(NULLIF(m.timezone, ''), 'UTC')) - interval '2 hours',
    CASE
      WHEN m.end_time IS NOT NULL THEN
        (((m.date::text || ' ' || m.end_time::text)::timestamp)
           AT TIME ZONE COALESCE(NULLIF(m.timezone, ''), 'UTC')) + interval '1 hour'
      ELSE
        (((m.date::text || ' ' || m.start_time::text)::timestamp)
           AT TIME ZONE COALESCE(NULLIF(m.timezone, ''), 'UTC')) + interval '3 hours'
    END
  FROM public.meetups m
  WHERE m.id = _meetup_id
    AND m.status <> 'cancelled';
$$;
REVOKE ALL ON FUNCTION public._live_location_window(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_live_location_context(_chat_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me uuid;
  mid uuid;
  w RECORD;
  within boolean;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF NOT public.can_read_meetup_chat(_chat_id) THEN
    RETURN jsonb_build_object('available', false, 'sharing', false, 'people', '[]'::jsonb);
  END IF;
  SELECT c.meetup_id INTO mid FROM public.chats c WHERE c.id = _chat_id;
  SELECT * INTO w FROM public._live_location_window(mid);
  IF w.opens_at IS NULL THEN
    RETURN jsonb_build_object('available', false, 'sharing', false, 'people', '[]'::jsonb);
  END IF;
  within := now() BETWEEN w.opens_at AND w.closes_at;
  RETURN jsonb_build_object(
    'available', within,
    'opens_at', w.opens_at,
    'closes_at', w.closes_at,
    'sharing', within AND EXISTS (
      SELECT 1 FROM public.meetup_live_locations l
       WHERE l.meetup_id = mid AND l.profile_id = me AND l.expires_at > now()
    ),
    'people', CASE WHEN within THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
          'id', p.id,
          'display_name', p.display_name,
          'avatar_url', p.avatar_url,
          'latitude', l.latitude,
          'longitude', l.longitude,
          'accuracy_m', l.accuracy_m,
          'updated_at', l.updated_at,
          'is_me', p.id = me
        ) ORDER BY (p.id = me) DESC, l.updated_at DESC)
        FROM public.meetup_live_locations l
        JOIN public.profiles p ON p.id = l.profile_id AND p.deleted_at IS NULL
       WHERE l.meetup_id = mid
         AND l.expires_at > now()
         AND NOT public.is_blocked_between(me, p.id)
    ), '[]'::jsonb) ELSE '[]'::jsonb END
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_live_location_context(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_live_location_context(uuid) TO authenticated;

-- Upsert my position. The row expires 3 minutes after this update unless
-- refreshed; the app sends a fresh fix every 30 s while sharing is on.
CREATE OR REPLACE FUNCTION public.share_live_location(
  _chat_id uuid,
  _lat double precision,
  _lng double precision,
  _accuracy_m integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me uuid;
  mid uuid;
  w RECORD;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF NOT public.can_read_meetup_chat(_chat_id) THEN
    RAISE EXCEPTION 'Only people in this Meetup can share their location.';
  END IF;
  IF _lat IS NULL OR _lng IS NULL
     OR _lat < -90 OR _lat > 90 OR _lng < -180 OR _lng > 180 THEN
    RAISE EXCEPTION 'That location is not valid.';
  END IF;
  SELECT c.meetup_id INTO mid FROM public.chats c WHERE c.id = _chat_id;
  SELECT * INTO w FROM public._live_location_window(mid);
  IF w.opens_at IS NULL OR now() < w.opens_at OR now() > w.closes_at THEN
    RAISE EXCEPTION 'Location sharing opens 2 hours before the Meetup and closes 1 hour after it ends.';
  END IF;

  INSERT INTO public.meetup_live_locations
      (meetup_id, profile_id, latitude, longitude, accuracy_m, started_at, updated_at, expires_at)
  VALUES (mid, me, _lat, _lng, GREATEST(_accuracy_m, 0), now(), now(), now() + interval '3 minutes')
  ON CONFLICT (meetup_id, profile_id) DO UPDATE
     SET latitude = EXCLUDED.latitude,
         longitude = EXCLUDED.longitude,
         accuracy_m = EXCLUDED.accuracy_m,
         started_at = CASE WHEN public.meetup_live_locations.expires_at > now()
                           THEN public.meetup_live_locations.started_at ELSE now() END,
         updated_at = now(),
         expires_at = now() + interval '3 minutes';

  -- Opportunistic cleanup of long-expired rows for this meetup.
  DELETE FROM public.meetup_live_locations
   WHERE meetup_id = mid AND expires_at < now() - interval '1 hour';

  RETURN public.get_live_location_context(_chat_id);
END;
$$;
REVOKE ALL ON FUNCTION public.share_live_location(uuid, double precision, double precision, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.share_live_location(uuid, double precision, double precision, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.stop_live_location(_chat_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me uuid;
  mid uuid;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT c.meetup_id INTO mid FROM public.chats c WHERE c.id = _chat_id;
  IF mid IS NOT NULL THEN
    DELETE FROM public.meetup_live_locations WHERE meetup_id = mid AND profile_id = me;
  END IF;
  RETURN public.get_live_location_context(_chat_id);
END;
$$;
REVOKE ALL ON FUNCTION public.stop_live_location(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.stop_live_location(uuid) TO authenticated;

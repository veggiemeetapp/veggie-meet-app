-- 2026-11-29 — City group chat ("Da Nang Veggies"), NomadTable-style.
--
-- One open room per active city. Anyone signed in can read it; posting is
-- for members who are there: Home City is the city, or a trip to the city
-- that is current or starts within 90 days (so visitors can say hi before
-- they land). Blocking is honoured the same way as meetup chat (suppressed
-- rows), and own messages can be deleted (tombstone). Nothing here touches
-- meetup chat tables or RPCs.
--
-- Realtime: the table joins supabase_realtime with a read policy that only
-- confirms the viewer is a live member. The app never reads rows directly;
-- a change event just makes it re-read the thread through the RPC, which
-- applies block suppression.

CREATE TABLE IF NOT EXISTS public.city_chat_messages (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id      uuid NOT NULL REFERENCES public.cities(id) ON DELETE CASCADE,
  sender_id    uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  body         text NOT NULL,
  type         public.message_type NOT NULL DEFAULT 'user',
  client_token uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz
);
CREATE INDEX IF NOT EXISTS city_chat_messages_city_created_idx
  ON public.city_chat_messages (city_id, created_at DESC, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS city_chat_messages_client_token_idx
  ON public.city_chat_messages (sender_id, client_token) WHERE client_token IS NOT NULL;

ALTER TABLE public.city_chat_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.city_chat_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.city_chat_messages TO authenticated;
GRANT ALL ON TABLE public.city_chat_messages TO service_role;
DROP POLICY IF EXISTS "city chat realtime read" ON public.city_chat_messages;
CREATE POLICY "city chat realtime read" ON public.city_chat_messages
  FOR SELECT TO authenticated USING (public.current_profile_id() IS NOT NULL);

ALTER TABLE public.city_chat_messages REPLICA IDENTITY FULL;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'city_chat_messages'
  ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.city_chat_messages';
  END IF;
EXCEPTION WHEN undefined_object THEN
  NULL; -- no realtime publication on this database (local test)
END $$;

-- Am I "in" this city: Home City, or a current / soon trip there.
CREATE OR REPLACE FUNCTION public.city_chat_can_post(_me uuid, _city_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public AS $$
  SELECT _me IS NOT NULL AND _city_id IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _me AND p.home_city_id = _city_id AND p.deleted_at IS NULL)
    OR EXISTS (
      SELECT 1 FROM public.profile_trips t
      JOIN public.cities c ON c.id = t.city_id
     WHERE t.profile_id = _me AND t.city_id = _city_id
       AND t.end_date >= (now() AT TIME ZONE c.timezone)::date - 1
       AND t.start_date <= (now() AT TIME ZONE c.timezone)::date + 90
    )
  );
$$;
REVOKE ALL ON FUNCTION public.city_chat_can_post(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_city_chat_context(_city_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  me uuid;
  c record;
  today date;
  present int;
  can_post boolean;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT id, name, country_code, timezone INTO c FROM public.cities WHERE id = _city_id AND is_active;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('can_read', false, 'can_post', false, 'city', NULL);
  END IF;
  today := (now() AT TIME ZONE c.timezone)::date;
  SELECT count(*)::int INTO present FROM public.veggies_present_in_city(me, c.id, today, today);
  can_post := public.city_chat_can_post(me, c.id);
  RETURN jsonb_build_object(
    'can_read', true,
    'can_post', can_post,
    'post_block_reason', CASE WHEN can_post THEN NULL ELSE 'not_here' END,
    'city', jsonb_build_object('id', c.id, 'name', c.name, 'country_code', c.country_code, 'timezone', c.timezone),
    'present_count', present + 1
  );
END; $$;
REVOKE ALL ON FUNCTION public.get_city_chat_context(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_city_chat_context(uuid) TO authenticated;

-- Same row shape as get_meetup_chat_thread (chat_id carries the city id).
CREATE OR REPLACE FUNCTION public.get_city_chat_thread(
  _city_id uuid,
  _before_created_at timestamptz DEFAULT NULL,
  _before_id uuid DEFAULT NULL,
  _limit integer DEFAULT 40
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $$
DECLARE me uuid; lim integer; suppressed uuid[]; rows_out jsonb; got integer;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cities WHERE id = _city_id AND is_active) THEN
    RAISE EXCEPTION 'This chat is not available';
  END IF;
  lim := LEAST(GREATEST(COALESCE(_limit, 40), 1), 50);
  suppressed := public.get_my_suppressed_profile_ids();

  WITH page AS (
    SELECT msg.id, msg.city_id, msg.sender_id, msg.body, msg.type, msg.created_at, msg.deleted_at
      FROM public.city_chat_messages msg
     WHERE msg.city_id = _city_id
       AND (
         _before_created_at IS NULL
         OR msg.created_at < _before_created_at
         OR (msg.created_at = _before_created_at AND msg.id < _before_id)
       )
     ORDER BY msg.created_at DESC, msg.id DESC
     LIMIT lim
  )
  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'created_at'), (x->>'id')), '[]'::jsonb), count(*)
    INTO rows_out, got
    FROM (
      SELECT jsonb_build_object(
               'id', p.id,
               'chat_id', p.city_id,
               'sender_id', p.sender_id,
               'type', p.type,
               'created_at', p.created_at,
               'edited_at', NULL,
               'deleted_at', p.deleted_at,
               'is_deleted', p.deleted_at IS NOT NULL,
               'is_mine', p.sender_id = me,
               'is_suppressed', p.sender_id IS NOT NULL AND p.sender_id = ANY(suppressed),
               'body', CASE
                         WHEN p.deleted_at IS NOT NULL THEN NULL
                         WHEN p.sender_id IS NOT NULL AND p.sender_id = ANY(suppressed) THEN NULL
                         ELSE p.body END,
               'sender_name', CASE
                         WHEN p.sender_id IS NULL OR p.sender_id = ANY(suppressed) THEN NULL
                         ELSE pr.display_name END,
               'sender_avatar_url', CASE
                         WHEN p.sender_id IS NULL OR p.sender_id = ANY(suppressed) THEN NULL
                         ELSE pr.avatar_url END
             ) AS x
        FROM page p
        LEFT JOIN public.profiles pr ON pr.id = p.sender_id
    ) s;

  RETURN jsonb_build_object('messages', rows_out, 'has_more', got >= lim);
END; $$;
REVOKE ALL ON FUNCTION public.get_city_chat_thread(uuid, timestamptz, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_city_chat_thread(uuid, timestamptz, uuid, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.send_city_chat_message(_city_id uuid, _body text, _client_token uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public AS $$
DECLARE me uuid; clean text; row_out record; recent int;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  clean := btrim(COALESCE(_body, ''));
  IF clean = '' THEN RAISE EXCEPTION 'Message can''t be empty'; END IF;
  IF length(clean) > 2000 THEN RAISE EXCEPTION 'Messages must be under 2000 characters'; END IF;

  IF _client_token IS NOT NULL THEN
    SELECT id, city_id, sender_id, body, type, created_at INTO row_out
      FROM public.city_chat_messages WHERE sender_id = me AND client_token = _client_token;
    IF FOUND THEN
      RETURN jsonb_build_object('id', row_out.id, 'chat_id', row_out.city_id, 'sender_id', row_out.sender_id,
        'body', row_out.body, 'type', row_out.type, 'created_at', row_out.created_at,
        'is_mine', true, 'is_suppressed', false, 'idempotent_replay', true);
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.cities WHERE id = _city_id AND is_active) THEN
    RAISE EXCEPTION 'This chat is not available';
  END IF;
  IF NOT public.city_chat_can_post(me, _city_id) THEN
    RAISE EXCEPTION 'Add a trip to this city (or make it your Home City) to post here.';
  END IF;
  SELECT count(*)::int INTO recent FROM public.city_chat_messages
   WHERE sender_id = me AND created_at > now() - INTERVAL '1 minute';
  IF recent >= 20 THEN RAISE EXCEPTION 'Slow down a little — try again in a minute.'; END IF;

  INSERT INTO public.city_chat_messages (city_id, sender_id, body, type, client_token)
  VALUES (_city_id, me, clean, 'user', _client_token)
  RETURNING id, city_id, sender_id, body, type, created_at INTO row_out;

  RETURN jsonb_build_object('id', row_out.id, 'chat_id', row_out.city_id, 'sender_id', row_out.sender_id,
    'body', row_out.body, 'type', row_out.type, 'created_at', row_out.created_at,
    'is_mine', true, 'is_suppressed', false, 'idempotent_replay', false);
END; $$;
REVOKE ALL ON FUNCTION public.send_city_chat_message(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_city_chat_message(uuid, text, uuid) TO authenticated;

-- Delete my own message (tombstone, like meetup chat).
CREATE OR REPLACE FUNCTION public.delete_city_chat_message(_message_id uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public AS $$
DECLARE me uuid; row_out record;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  UPDATE public.city_chat_messages
     SET deleted_at = COALESCE(deleted_at, now())
   WHERE id = _message_id AND sender_id = me AND type = 'user'
  RETURNING id, city_id, sender_id, type, created_at, deleted_at INTO row_out;
  IF NOT FOUND THEN RAISE EXCEPTION 'You can only delete your own messages.'; END IF;
  RETURN jsonb_build_object('id', row_out.id, 'chat_id', row_out.city_id, 'sender_id', row_out.sender_id,
    'type', row_out.type, 'created_at', row_out.created_at, 'edited_at', NULL,
    'deleted_at', row_out.deleted_at, 'is_deleted', true, 'is_mine', true, 'is_suppressed', false,
    'body', NULL, 'sender_name', NULL, 'sender_avatar_url', NULL);
END; $$;
REVOKE ALL ON FUNCTION public.delete_city_chat_message(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_city_chat_message(uuid) TO authenticated;

-- The city rooms I belong to (Home City + current/soon trips) for the Chats
-- inbox, with the latest message preview and how many veggies are there today.
CREATE OR REPLACE FUNCTION public.get_my_city_chats()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $$
DECLARE me uuid; suppressed uuid[]; out_j jsonb;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  suppressed := public.get_my_suppressed_profile_ids();

  WITH mine AS (
    SELECT p.home_city_id AS city_id, 'home'::text AS why, NULL::date AS start_date
      FROM public.profiles p WHERE p.id = me AND p.home_city_id IS NOT NULL
    UNION ALL
    SELECT t.city_id, 'trip', t.start_date
      FROM public.profile_trips t
      JOIN public.cities c ON c.id = t.city_id
     WHERE t.profile_id = me
       AND t.end_date >= (now() AT TIME ZONE c.timezone)::date - 1
       AND t.start_date <= (now() AT TIME ZONE c.timezone)::date + 90
  ),
  rooms AS (
    SELECT DISTINCT ON (m.city_id) m.city_id, m.why, m.start_date
      FROM mine m ORDER BY m.city_id, (m.why = 'home') DESC, m.start_date
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'city_id', c.id,
           'city_name', c.name,
           'country_code', c.country_code,
           'why', r.why,
           'present_count', (SELECT count(*)::int + 1 FROM public.veggies_present_in_city(me, c.id,
                              (now() AT TIME ZONE c.timezone)::date, (now() AT TIME ZONE c.timezone)::date)),
           'last_message_at', lm.created_at,
           'last_message_body', CASE WHEN lm.deleted_at IS NOT NULL THEN NULL
                                     WHEN lm.sender_id = ANY(suppressed) THEN NULL ELSE lm.body END,
           'last_message_is_deleted', lm.deleted_at IS NOT NULL,
           'last_sender_id', lm.sender_id,
           'last_sender_name', CASE WHEN lm.sender_id = ANY(suppressed) THEN NULL ELSE lp.display_name END
         ) ORDER BY (r.why = 'home') DESC, lm.created_at DESC NULLS LAST, c.name), '[]'::jsonb)
    INTO out_j
    FROM rooms r
    JOIN public.cities c ON c.id = r.city_id AND c.is_active
    LEFT JOIN LATERAL (
      SELECT m.created_at, m.body, m.deleted_at, m.sender_id
        FROM public.city_chat_messages m
       WHERE m.city_id = c.id AND m.type = 'user'
       ORDER BY m.created_at DESC, m.id DESC LIMIT 1
    ) lm ON true
    LEFT JOIN public.profiles lp ON lp.id = lm.sender_id;

  RETURN out_j;
END; $$;
REVOKE ALL ON FUNCTION public.get_my_city_chats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_city_chats() TO authenticated;

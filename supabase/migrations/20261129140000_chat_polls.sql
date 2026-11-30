-- 2026-11-29 — Polls in group chats (meetup chat and city chat).
--
-- "Pick between the hike, the market and the beach in one tap." A poll lives
-- in one chat (scope 'meetup' = chats.id, scope 'city' = cities.id). Anyone
-- who can post in that chat can start a poll and vote (one vote, changeable);
-- the creator (or the meetup host) can close it. Vote counts are public inside
-- the chat; who voted for what is not. Creating a poll drops a system line
-- into the chat so it shows up in the thread.
--
-- Depends on: can_post_meetup_chat / can_read_meetup_chat (meetup chat),
-- city_chat_can_post + city_chat_messages (20261129130000_city_chat.sql).
-- Additive only.

CREATE TABLE IF NOT EXISTS public.chat_polls (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope            text NOT NULL CHECK (scope IN ('meetup','city')),
  scope_id         uuid NOT NULL,
  question         text NOT NULL CHECK (length(question) BETWEEN 1 AND 140),
  options          jsonb NOT NULL,
  created_by       uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  closed_at        timestamptz,
  votes_updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_polls_options_chk CHECK (jsonb_typeof(options) = 'array' AND jsonb_array_length(options) BETWEEN 2 AND 6)
);
CREATE INDEX IF NOT EXISTS chat_polls_scope_idx ON public.chat_polls (scope, scope_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.chat_poll_votes (
  poll_id      uuid NOT NULL REFERENCES public.chat_polls(id) ON DELETE CASCADE,
  profile_id   uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  option_index integer NOT NULL CHECK (option_index >= 0),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (poll_id, profile_id)
);

ALTER TABLE public.chat_polls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_poll_votes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.chat_polls, public.chat_poll_votes FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.chat_polls, public.chat_poll_votes TO service_role;
-- Realtime only: members of the chat see poll rows change (vote counts are
-- re-read through the RPC). City polls are public rooms.
GRANT SELECT ON TABLE public.chat_polls TO authenticated;
DROP POLICY IF EXISTS "chat polls realtime read" ON public.chat_polls;
CREATE POLICY "chat polls realtime read" ON public.chat_polls
  FOR SELECT TO authenticated
  USING (public.current_profile_id() IS NOT NULL AND (scope = 'city' OR public.is_chat_participant(scope_id)));

ALTER TABLE public.chat_polls REPLICA IDENTITY FULL;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'chat_polls'
  ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_polls';
  END IF;
EXCEPTION WHEN undefined_object THEN
  NULL;
END $$;

CREATE OR REPLACE FUNCTION public._chat_poll_can_read(_me uuid, _scope text, _scope_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public AS $$
  SELECT _me IS NOT NULL AND CASE
    WHEN _scope = 'meetup' THEN public.can_read_meetup_chat(_scope_id)
    WHEN _scope = 'city' THEN EXISTS (SELECT 1 FROM public.cities WHERE id = _scope_id AND is_active)
    ELSE false END;
$$;
CREATE OR REPLACE FUNCTION public._chat_poll_can_post(_me uuid, _scope text, _scope_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public AS $$
  SELECT _me IS NOT NULL AND CASE
    WHEN _scope = 'meetup' THEN public.can_post_meetup_chat(_scope_id)
    WHEN _scope = 'city' THEN public.city_chat_can_post(_me, _scope_id)
    ELSE false END;
$$;
REVOKE ALL ON FUNCTION public._chat_poll_can_read(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._chat_poll_can_post(uuid, text, uuid) FROM PUBLIC, anon, authenticated;

-- One poll as the client sees it.
CREATE OR REPLACE FUNCTION public._chat_poll_json(_poll_id uuid, _me uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public AS $$
  SELECT jsonb_build_object(
    'id', p.id,
    'scope', p.scope,
    'scope_id', p.scope_id,
    'question', p.question,
    'options', (
      SELECT jsonb_agg(jsonb_build_object(
               'label', o.label,
               'votes', (SELECT count(*)::int FROM public.chat_poll_votes v WHERE v.poll_id = p.id AND v.option_index = o.idx - 1))
             ORDER BY o.idx)
        FROM jsonb_array_elements_text(p.options) WITH ORDINALITY AS o(label, idx)
    ),
    'total_votes', (SELECT count(*)::int FROM public.chat_poll_votes v WHERE v.poll_id = p.id),
    'my_vote', (SELECT v.option_index FROM public.chat_poll_votes v WHERE v.poll_id = p.id AND v.profile_id = _me),
    'created_by', jsonb_build_object('id', pr.id, 'display_name', pr.display_name, 'avatar_url', pr.avatar_url),
    'is_mine', p.created_by = _me,
    'can_close', p.closed_at IS NULL AND (
      p.created_by = _me
      OR (p.scope = 'meetup' AND EXISTS (
            SELECT 1 FROM public.chats c JOIN public.meetups m ON m.id = c.meetup_id
             WHERE c.id = p.scope_id AND m.host_id = _me))
    ),
    'closed_at', p.closed_at,
    'created_at', p.created_at
  )
  FROM public.chat_polls p
  LEFT JOIN public.profiles pr ON pr.id = p.created_by
  WHERE p.id = _poll_id;
$$;
REVOKE ALL ON FUNCTION public._chat_poll_json(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_chat_polls(_scope text, _scope_id uuid, _limit integer DEFAULT 20)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $$
DECLARE me uuid; out_j jsonb;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF NOT public._chat_poll_can_read(me, _scope, _scope_id) THEN
    RETURN jsonb_build_object('can_post', false, 'polls', '[]'::jsonb);
  END IF;
  SELECT COALESCE(jsonb_agg(public._chat_poll_json(p.id, me) ORDER BY (p.closed_at IS NULL) DESC, p.created_at DESC), '[]'::jsonb)
    INTO out_j
    FROM (
      SELECT id, closed_at, created_at FROM public.chat_polls
       WHERE scope = _scope AND scope_id = _scope_id
       ORDER BY (closed_at IS NULL) DESC, created_at DESC
       LIMIT LEAST(GREATEST(COALESCE(_limit, 20), 1), 50)
    ) p;
  RETURN jsonb_build_object('can_post', public._chat_poll_can_post(me, _scope, _scope_id), 'polls', out_j);
END; $$;
REVOKE ALL ON FUNCTION public.get_chat_polls(text, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_chat_polls(text, uuid, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_chat_poll(_scope text, _scope_id uuid, _question text, _options text[])
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public AS $$
DECLARE me uuid; q text; opts text[]; poll_id uuid; who text; open_count int;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF _scope NOT IN ('meetup','city') OR _scope_id IS NULL THEN RAISE EXCEPTION 'chat required'; END IF;
  IF NOT public._chat_poll_can_post(me, _scope, _scope_id) THEN
    RAISE EXCEPTION 'You can only start a poll in a chat you can post in.';
  END IF;
  q := btrim(COALESCE(_question, ''));
  IF q = '' THEN RAISE EXCEPTION 'Ask a question first.'; END IF;
  IF length(q) > 140 THEN RAISE EXCEPTION 'Keep the question under 140 characters.'; END IF;
  SELECT array_agg(o ORDER BY ord) INTO opts FROM (
    SELECT DISTINCT ON (lower(btrim(x))) btrim(x) AS o, ord
      FROM unnest(COALESCE(_options, '{}')) WITH ORDINALITY AS u(x, ord)
     WHERE btrim(COALESCE(x, '')) <> ''
     ORDER BY lower(btrim(x)), ord
  ) d;
  IF opts IS NULL OR cardinality(opts) < 2 THEN RAISE EXCEPTION 'Give at least two different options.'; END IF;
  IF cardinality(opts) > 6 THEN RAISE EXCEPTION 'Up to six options.'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(opts) o WHERE length(o) > 60) THEN
    RAISE EXCEPTION 'Keep each option under 60 characters.';
  END IF;
  SELECT count(*)::int INTO open_count FROM public.chat_polls
   WHERE scope = _scope AND scope_id = _scope_id AND closed_at IS NULL;
  IF open_count >= 5 THEN RAISE EXCEPTION 'Close an open poll before starting another.'; END IF;

  INSERT INTO public.chat_polls (scope, scope_id, question, options, created_by)
  VALUES (_scope, _scope_id, q, to_jsonb(opts), me)
  RETURNING id INTO poll_id;

  SELECT split_part(display_name, ' ', 1) INTO who FROM public.profiles WHERE id = me;
  IF _scope = 'meetup' THEN
    INSERT INTO public.messages (chat_id, sender_id, body, type)
    VALUES (_scope_id, me, COALESCE(who, 'Someone') || ' started a poll: ' || q, 'system');
  ELSE
    INSERT INTO public.city_chat_messages (city_id, sender_id, body, type)
    VALUES (_scope_id, me, COALESCE(who, 'Someone') || ' started a poll: ' || q, 'system');
  END IF;

  RETURN public._chat_poll_json(poll_id, me);
END; $$;
REVOKE ALL ON FUNCTION public.create_chat_poll(text, uuid, text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_chat_poll(text, uuid, text, text[]) TO authenticated;

-- Vote (or NULL to take my vote back).
CREATE OR REPLACE FUNCTION public.vote_chat_poll(_poll_id uuid, _option_index integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public AS $$
DECLARE me uuid; p record;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT id, scope, scope_id, options, closed_at INTO p FROM public.chat_polls WHERE id = _poll_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Poll not found'; END IF;
  IF p.closed_at IS NOT NULL THEN RAISE EXCEPTION 'This poll is closed.'; END IF;
  IF NOT public._chat_poll_can_post(me, p.scope, p.scope_id) THEN
    RAISE EXCEPTION 'Only people in this chat can vote.';
  END IF;
  IF _option_index IS NULL THEN
    DELETE FROM public.chat_poll_votes WHERE poll_id = _poll_id AND profile_id = me;
  ELSE
    IF _option_index < 0 OR _option_index >= jsonb_array_length(p.options) THEN
      RAISE EXCEPTION 'Pick one of the options.';
    END IF;
    INSERT INTO public.chat_poll_votes (poll_id, profile_id, option_index)
    VALUES (_poll_id, me, _option_index)
    ON CONFLICT (poll_id, profile_id) DO UPDATE SET option_index = EXCLUDED.option_index, created_at = now();
  END IF;
  UPDATE public.chat_polls SET votes_updated_at = now() WHERE id = _poll_id;
  RETURN public._chat_poll_json(_poll_id, me);
END; $$;
REVOKE ALL ON FUNCTION public.vote_chat_poll(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vote_chat_poll(uuid, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.close_chat_poll(_poll_id uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public AS $$
DECLARE me uuid; j jsonb;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  j := public._chat_poll_json(_poll_id, me);
  IF j IS NULL THEN RAISE EXCEPTION 'Poll not found'; END IF;
  IF (j->>'can_close')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Only the person who started the poll (or the host) can close it.';
  END IF;
  UPDATE public.chat_polls SET closed_at = now(), votes_updated_at = now() WHERE id = _poll_id AND closed_at IS NULL;
  RETURN public._chat_poll_json(_poll_id, me);
END; $$;
REVOKE ALL ON FUNCTION public.close_chat_poll(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_chat_poll(uuid) TO authenticated;

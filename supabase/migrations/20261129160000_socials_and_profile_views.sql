-- 2026-11-29 — Social handles on the profile + "who viewed my profile" count.
--
-- 1. profiles.instagram_handle / tiktok_handle (optional, member-set through
--    set_my_social_handles; readable by members like the other public
--    profile columns). update_my_profile() is not touched.
-- 2. profile_views: one row per (viewer, viewed) bumped at most hourly by
--    record_profile_view(); get_my_profile_views() returns only counts
--    (distinct viewers this week / all time). Who viewed is never exposed.
-- Additive only.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS instagram_handle text,
  ADD COLUMN IF NOT EXISTS tiktok_handle text;
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_instagram_handle_chk;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_instagram_handle_chk
  CHECK (instagram_handle IS NULL OR instagram_handle ~ '^[A-Za-z0-9._]{1,30}$');
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_tiktok_handle_chk;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_tiktok_handle_chk
  CHECK (tiktok_handle IS NULL OR tiktok_handle ~ '^[A-Za-z0-9._]{1,24}$');
-- Column-scoped SELECT (WO-072 style): add the two new public columns.
GRANT SELECT (instagram_handle, tiktok_handle) ON public.profiles TO authenticated;

-- Accepts "@name", "name", or a profile URL; stores the bare handle.
CREATE OR REPLACE FUNCTION public._clean_social_handle(_raw text, _max int)
RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN h = '' THEN NULL
    WHEN h !~ ('^[A-Za-z0-9._]{1,' || _max || '}$') THEN NULL
    ELSE h END
  FROM (
    SELECT regexp_replace(
             regexp_replace(btrim(COALESCE(_raw, '')), '^(https?://)?(www\.)?(instagram\.com|tiktok\.com)/@?', '', 'i'),
             '^@|[/?#].*$', '', 'g') AS h
  ) x;
$$;

CREATE OR REPLACE FUNCTION public.set_my_social_handles(_instagram text DEFAULT NULL, _tiktok text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public AS $$
DECLARE me uuid; ig text; tt text;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF btrim(COALESCE(_instagram, '')) <> '' THEN
    ig := public._clean_social_handle(_instagram, 30);
    IF ig IS NULL THEN RAISE EXCEPTION 'That Instagram name doesn''t look right.'; END IF;
  END IF;
  IF btrim(COALESCE(_tiktok, '')) <> '' THEN
    tt := public._clean_social_handle(_tiktok, 24);
    IF tt IS NULL THEN RAISE EXCEPTION 'That TikTok name doesn''t look right.'; END IF;
  END IF;
  UPDATE public.profiles SET instagram_handle = ig, tiktok_handle = tt, updated_at = now() WHERE id = me;
  RETURN jsonb_build_object('instagram_handle', ig, 'tiktok_handle', tt);
END; $$;
REVOKE ALL ON FUNCTION public.set_my_social_handles(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_social_handles(text, text) TO authenticated;

CREATE TABLE IF NOT EXISTS public.profile_views (
  viewer_id       uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  viewed_id       uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  first_viewed_at timestamptz NOT NULL DEFAULT now(),
  last_viewed_at  timestamptz NOT NULL DEFAULT now(),
  views           integer NOT NULL DEFAULT 1,
  PRIMARY KEY (viewer_id, viewed_id),
  CONSTRAINT profile_views_not_self CHECK (viewer_id <> viewed_id)
);
CREATE INDEX IF NOT EXISTS profile_views_viewed_last_idx ON public.profile_views (viewed_id, last_viewed_at DESC);
ALTER TABLE public.profile_views ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.profile_views FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.profile_views TO service_role;

CREATE OR REPLACE FUNCTION public.record_profile_view(_profile_id uuid)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public AS $$
DECLARE me uuid;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL OR _profile_id IS NULL OR me = _profile_id THEN RETURN; END IF;
  IF public.is_blocked_between(me, _profile_id) THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _profile_id AND deleted_at IS NULL) THEN RETURN; END IF;
  INSERT INTO public.profile_views (viewer_id, viewed_id)
  VALUES (me, _profile_id)
  ON CONFLICT (viewer_id, viewed_id) DO UPDATE
    SET last_viewed_at = now(), views = public.profile_views.views + 1
    WHERE public.profile_views.last_viewed_at < now() - INTERVAL '1 hour';
END; $$;
REVOKE ALL ON FUNCTION public.record_profile_view(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_profile_view(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_my_profile_views()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $$
DECLARE me uuid; wk int; total int;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT count(*)::int INTO wk FROM public.profile_views v
   WHERE v.viewed_id = me AND v.last_viewed_at >= now() - INTERVAL '7 days'
     AND NOT public.is_blocked_between(me, v.viewer_id);
  SELECT count(*)::int INTO total FROM public.profile_views v
   WHERE v.viewed_id = me AND NOT public.is_blocked_between(me, v.viewer_id);
  RETURN jsonb_build_object('week', wk, 'total', total);
END; $$;
REVOKE ALL ON FUNCTION public.get_my_profile_views() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_profile_views() TO authenticated;

-- 2026-12-13: members can suggest a Community Place in any active city, not
-- only cities that already have a published place. Justin hit this in Da Lat:
-- the form was locked to Ho Chi Minh City and the RPC answered
-- unsupported_city. Only the city gate changes; the rest of
-- submit_community_place_suggestion is the 2026-08-15 body verbatim.
CREATE OR REPLACE FUNCTION public.submit_community_place_suggestion(
  _city_id uuid,
  _place_name text,
  _address_text text,
  _official_source_url text,
  _vegan_reason text,
  _submitter_note text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid;
  nm text; ad text; url text; rsn text; note text;
  recent int;
  dup jsonb;
  lvl text;
  new_id uuid;
BEGIN
  me := public.current_profile_id();
  IF me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'unauthenticated');
  END IF;

  nm   := btrim(regexp_replace(coalesce(_place_name, ''), '\s+', ' ', 'g'));
  ad   := btrim(regexp_replace(coalesce(_address_text, ''), '\s+', ' ', 'g'));
  url  := btrim(coalesce(_official_source_url, ''));
  rsn  := btrim(coalesce(_vegan_reason, ''));
  note := nullif(btrim(coalesce(_submitter_note, '')), '');

  IF nm = '' OR length(nm) > 120
     OR ad = '' OR length(ad) > 240
     OR rsn = '' OR length(rsn) > 600
     OR (note IS NOT NULL AND length(note) > 600)
     OR _city_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_input');
  END IF;

  IF url = '' OR length(url) > 500
     OR url !~* '^https?://[a-z0-9]([a-z0-9\-\.]*[a-z0-9])?\.[a-z]{2,}(:[0-9]+)?(/|\?|#|$)' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_url');
  END IF;

  -- Any active city qualifies (2026-12-13); the owner reviews every suggestion
  -- before it becomes a Community Place, so a city without places is fine.
  IF NOT EXISTS (
    SELECT 1 FROM public.cities WHERE id = _city_id AND is_active
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'unsupported_city');
  END IF;

  SELECT count(*)::int INTO recent
    FROM public.community_place_suggestions
   WHERE submitted_by = me AND submitted_at > now() - INTERVAL '24 hours';
  IF recent >= 5 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'submission_limit_reached');
  END IF;

  dup := public.check_community_place_suggestion_duplicate(_city_id, nm, ad, url);
  lvl := dup->>'level';

  -- Hard duplicates are the same physical location only.
  IF lvl = 'hard' AND dup->>'entity_type' = 'place' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'duplicate_published_place',
      'match_name', dup->>'match_name', 'published_place_id', dup->>'published_place_id');
  END IF;
  IF lvl = 'hard' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'duplicate_active_suggestion',
      'match_name', dup->>'match_name');
  END IF;

  INSERT INTO public.community_place_suggestions (
    submitted_by, city_id, place_name, address_text,
    official_source_url, vegan_reason, submitter_note, moderation_status,
    duplicate_of_place_id, duplicate_of_candidate_id, duplicate_of_suggestion_id
  ) VALUES (
    me, _city_id, nm, ad, url, rsn, note, 'pending',
    CASE WHEN lvl = 'possible' AND dup->>'entity_type' = 'place'     THEN (dup->>'match_id')::uuid END,
    CASE WHEN lvl = 'possible' AND dup->>'entity_type' = 'candidate' THEN (dup->>'match_id')::uuid END,
    CASE WHEN lvl = 'possible' AND dup->>'entity_type' = 'suggestion' THEN (dup->>'match_id')::uuid END
  ) RETURNING id INTO new_id;

  RETURN jsonb_build_object('ok', true, 'reason', 'success', 'suggestion_id', new_id,
    'possible_duplicate', lvl = 'possible');
END;
$$;

REVOKE ALL ON FUNCTION public.submit_community_place_suggestion(uuid, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_community_place_suggestion(uuid, text, text, text, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.submit_community_place_suggestion(uuid, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_community_place_suggestion(uuid, text, text, text, text, text) TO authenticated;

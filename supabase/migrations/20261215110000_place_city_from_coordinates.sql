-- 2026-12-15: a Community Place belongs to the city its coordinates are in.
--
-- Justin added "Vegan Heaven" (Da Lat) and it published under Ho Chi Minh
-- City: a candidate keeps the city it was created with (the Discover city,
-- or the city of the member suggestion) and nothing re-checked it against
-- the verified Google coordinates. Publishing now derives the city from the
-- coordinates (nearest active city within 40 km), the owner can move a
-- published place between cities, and existing misfiled places are fixed.

CREATE OR REPLACE FUNCTION public._nearest_active_city(
  _latitude double precision,
  _longitude double precision,
  _max_m double precision DEFAULT 40000
) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT ci.id
    FROM public.cities ci
   WHERE ci.is_active
     AND _latitude IS NOT NULL AND _longitude IS NOT NULL
     AND ci.latitude IS NOT NULL AND ci.longitude IS NOT NULL
     AND public._detail_distance_m(_latitude, _longitude, ci.latitude, ci.longitude) <= _max_m
   ORDER BY public._detail_distance_m(_latitude, _longitude, ci.latitude, ci.longitude)
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public._nearest_active_city(double precision, double precision, double precision) FROM PUBLIC, anon, authenticated;

-- 1. Publishing: 2026-08-26 body verbatim, city derived from coordinates.
CREATE OR REPLACE FUNCTION public.publish_place_candidate(_candidate_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  c public.place_candidates;
  new_id uuid;
  me uuid;
  pub_name text;
  pub_address text;
  verified_ts timestamptz := now();
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'PLACE_PERMISSION_DENIED' USING errcode = '42501';
  END IF;
  -- Only a profile-backed actor satisfies community_places.verified_by FK.
  SELECT p.id INTO me FROM public.profiles p WHERE p.id = auth.uid();

  SELECT * INTO c FROM public.place_candidates WHERE id = _candidate_id FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'PLACE_NOT_FOUND'; END IF;

  IF c.verification_status = 'published' AND c.published_place_id IS NOT NULL THEN
    RETURN c.published_place_id;
  END IF;
  IF c.verification_status = 'rejected' THEN
    RAISE EXCEPTION 'PLACE_REJECTED';
  END IF;
  IF c.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'PLACE_INVALID_STATE';
  END IF;
  IF c.google_place_id IS NULL THEN RAISE EXCEPTION 'PLACE_GOOGLE_ID_MISSING'; END IF;

  pub_name := btrim(coalesce(nullif(btrim(c.public_display_name), ''), c.display_name));
  pub_address := btrim(coalesce(nullif(btrim(c.public_address), ''), c.google_formatted_address, ''));
  IF pub_address = '' THEN RAISE EXCEPTION 'PLACE_ADDRESS_MISSING'; END IF;
  IF c.latitude IS NULL OR c.longitude IS NULL THEN RAISE EXCEPTION 'PLACE_COORDINATES_MISSING'; END IF;
  IF coalesce(c.business_status, '') <> 'OPERATIONAL' THEN RAISE EXCEPTION 'PLACE_BUSINESS_STATUS_INVALID'; END IF;
  IF c.category IS NULL THEN RAISE EXCEPTION 'PLACE_CATEGORY_MISSING'; END IF;
  IF coalesce(btrim(c.description), '') = '' THEN RAISE EXCEPTION 'PLACE_DESCRIPTION_MISSING'; END IF;
  IF coalesce(btrim(c.veggie_reason), '') = '' THEN RAISE EXCEPTION 'PLACE_VEGGIE_REASON_MISSING'; END IF;
  IF c.veggie_classification IS NULL THEN RAISE EXCEPTION 'PLACE_VEGGIE_CLASSIFICATION_MISSING'; END IF;
  IF c.image_rights_status NOT IN ('none','owner_supplied','restaurant_supplied','licensed')
     OR (c.cover_image_url IS NOT NULL AND c.image_rights_status = 'none') THEN
    RAISE EXCEPTION 'PLACE_IMAGE_RIGHTS_INVALID';
  END IF;
  IF EXISTS (SELECT 1 FROM public.community_places p WHERE p.google_place_id = c.google_place_id) THEN
    RAISE EXCEPTION 'PLACE_DUPLICATE_GOOGLE_ID';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.community_places p
    WHERE p.is_active
      AND lower(btrim(p.name)) = lower(pub_name)
      AND lower(btrim(p.address)) = lower(pub_address)
  ) THEN
    RAISE EXCEPTION 'PLACE_DUPLICATE_NAME_ADDRESS';
  END IF;

  INSERT INTO public.community_places (
    name, category, address, cover_image_url, city_id, neighborhood,
    latitude, longitude, is_active,
    google_place_id, google_maps_url, verification_status, verified_at, verified_by,
    last_reverified_at,
    source, business_status, image_rights_status,
    description, veggie_reason, website_url, veggie_classification
  ) VALUES (
    pub_name, c.category, pub_address, c.cover_image_url,
    COALESCE(public._nearest_active_city(c.latitude, c.longitude), c.city_id), c.district, c.latitude, c.longitude, true,
    c.google_place_id, c.google_maps_url, 'verified', verified_ts, me,
    verified_ts,
    c.source, c.business_status, c.image_rights_status,
    btrim(c.description), btrim(c.veggie_reason), c.google_website_url, c.veggie_classification
  ) RETURNING id INTO new_id;

  UPDATE public.place_candidates
     SET verification_status = 'published',
         published_place_id = new_id,
         published_at = verified_ts
   WHERE id = c.id;

  RETURN new_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.publish_place_candidate(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_place_candidate(uuid) TO authenticated;

-- 2. Owner: move a published place to another active city. Future Meetups at
--    the place follow it so city feeds stay consistent.
CREATE OR REPLACE FUNCTION public.set_community_place_city(_place_id uuid, _city_id uuid, _note text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  p RECORD;
  c RECORD;
  dist double precision;
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'permission denied' USING errcode = '42501';
  END IF;
  IF nullif(btrim(coalesce(_note, '')), '') IS NULL THEN
    RAISE EXCEPTION 'An internal note is required.';
  END IF;
  SELECT * INTO p FROM public.community_places WHERE id = _place_id FOR UPDATE;
  IF p.id IS NULL THEN RAISE EXCEPTION 'Place not found.'; END IF;
  SELECT * INTO c FROM public.cities WHERE id = _city_id AND is_active;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Choose an active city.'; END IF;

  dist := public._detail_distance_m(p.latitude, p.longitude, c.latitude, c.longitude);
  IF dist IS NOT NULL AND dist > 60000 THEN
    RAISE EXCEPTION 'This place is % km from %. Check the coordinates first.', round((dist / 1000)::numeric), c.name;
  END IF;

  IF p.city_id IS DISTINCT FROM _city_id THEN
    UPDATE public.community_places SET city_id = _city_id, updated_at = now() WHERE id = _place_id;
    UPDATE public.meetups
       SET city_id = _city_id, city_name_snapshot = c.name
     WHERE community_place_id = _place_id AND date >= CURRENT_DATE;
  END IF;

  RETURN jsonb_build_object('ok', true, 'place_id', _place_id, 'city_id', _city_id, 'city_name', c.name);
END; $$;
REVOKE ALL ON FUNCTION public.set_community_place_city(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_community_place_city(uuid, uuid, text) TO authenticated;

-- 3. Data fix: places (and unpublished candidates) whose coordinates sit in a
--    different active city than the one on record.
UPDATE public.community_places p
   SET city_id = public._nearest_active_city(p.latitude, p.longitude), updated_at = now()
 WHERE public._nearest_active_city(p.latitude, p.longitude) IS NOT NULL
   AND public._nearest_active_city(p.latitude, p.longitude) IS DISTINCT FROM p.city_id;

UPDATE public.place_candidates pc
   SET city_id = public._nearest_active_city(pc.latitude, pc.longitude)
 WHERE pc.verification_status <> 'published'
   AND public._nearest_active_city(pc.latitude, pc.longitude) IS NOT NULL
   AND public._nearest_active_city(pc.latitude, pc.longitude) IS DISTINCT FROM pc.city_id;

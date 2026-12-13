-- 2026-12-13: Da Lat joins the active cities so the owner can discover and
-- publish Community Places there (Community Place operations → "City to
-- discover" lists active cities only). Same shape as the 2026-07-28 seed.
-- Idempotent: re-running updates the row in place.
INSERT INTO public.cities
  (id, name, normalized_name, country_code, country_name, timezone, latitude, longitude, is_active)
VALUES
  ('6b1f3c2a-5d84-4c1e-9f0b-2a7e8d4c1f31','Da Lat','da-lat','VN','Vietnam','Asia/Ho_Chi_Minh',11.9404,108.4583,true)
ON CONFLICT (normalized_name, country_code) DO UPDATE
  SET name = EXCLUDED.name,
      country_name = EXCLUDED.country_name,
      timezone = EXCLUDED.timezone,
      latitude = EXCLUDED.latitude,
      longitude = EXCLUDED.longitude,
      is_active = true,
      updated_at = now();

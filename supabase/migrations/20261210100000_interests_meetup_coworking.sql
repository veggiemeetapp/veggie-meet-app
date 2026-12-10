-- 2026-12-10 — Two more Food & Social categories: "Meetup" and "Coworking".
--
-- Justin: most local meetups right now are a casual get-together or a
-- coworking session, and neither fits the existing food-only chips. Both are
-- added to the Food & Social group after Picnics so the Host screen shows
-- them without any app change (the catalogue is server-defined, WO-124).
-- Idempotent: re-running only re-asserts the same two rows.

INSERT INTO public.interest_catalogue (id, label, group_key, group_label, group_sort, sort_order, active) VALUES
  ('casual_meetup','Meetup','food_social','Food & Social',1,8,true),
  ('coworking','Coworking','food_social','Food & Social',1,9,true)
ON CONFLICT (id) DO UPDATE SET
  label = EXCLUDED.label,
  group_key = EXCLUDED.group_key,
  group_label = EXCLUDED.group_label,
  group_sort = EXCLUDED.group_sort,
  sort_order = EXCLUDED.sort_order,
  active = true;

-- Members who typed these as free-text interests before resolve to the new rows.
INSERT INTO public.interest_legacy_map (legacy_key, interest_id) VALUES
  ('meetup','casual_meetup'),
  ('meetups','casual_meetup'),
  ('hangout','casual_meetup'),
  ('co-working','coworking'),
  ('cowork','coworking'),
  ('work together','coworking')
ON CONFLICT (legacy_key) DO UPDATE SET interest_id = EXCLUDED.interest_id;

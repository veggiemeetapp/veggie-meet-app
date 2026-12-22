-- Supporter: members could not open any profile (2026-12-23).
--
-- profiles uses column-scoped SELECT for authenticated (WO-072). The two
-- Supporter columns added on 2026-12-21 were never granted, so the client's
-- profile select (which now lists supporter_until) was refused and every
-- Veggie profile rendered "This profile isn't available". Additive only.
GRANT SELECT (supporter_since, supporter_until) ON public.profiles TO authenticated;

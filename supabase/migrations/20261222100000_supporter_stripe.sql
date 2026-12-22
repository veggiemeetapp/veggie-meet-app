-- Supporter: Stripe wiring (2026-12-22).
--
-- Builds on 20261221100000_supporter_foundation.sql. Two edge functions talk
-- to Stripe with the service role: `supporter-checkout` (Checkout session,
-- billing portal, post-checkout sync) and `stripe-webhook` (subscription
-- lifecycle). Members never read or write Stripe data directly; the only
-- member-facing surface stays get_my_supporter_status().

-- 1. One Stripe customer per profile (service-role only, never public) -------
CREATE TABLE IF NOT EXISTS public.supporter_customers (
  profile_id  uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  provider    text NOT NULL DEFAULT 'stripe' CHECK (provider IN ('stripe')),
  customer_id text NOT NULL,
  email       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS supporter_customers_customer_uidx
  ON public.supporter_customers (provider, customer_id);

ALTER TABLE public.supporter_customers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.supporter_customers FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.supporter_customers TO service_role;

-- 2. Webhooks arrive out of order; remember when the provider last spoke ----
ALTER TABLE public.supporter_subscriptions
  ADD COLUMN IF NOT EXISTS provider_event_at timestamptz;

-- 3. Upsert a provider subscription (called by the edge functions) ----------
-- Idempotent on (provider, subscription id). An event older than the one
-- already applied is ignored so a late "updated" cannot undo a "deleted".
CREATE OR REPLACE FUNCTION public.apply_provider_subscription(
  _provider             text,
  _profile_id           uuid,
  _customer_id          text,
  _subscription_id      text,
  _plan                 text,
  _status               text,
  _current_period_end   timestamptz,
  _cancel_at_period_end boolean,
  _event_at             timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  existing RECORD;
  v_id uuid;
  v_until timestamptz;
BEGIN
  IF _provider NOT IN ('stripe', 'apple') THEN
    RAISE EXCEPTION 'Unknown provider %', _provider;
  END IF;
  IF _plan NOT IN ('monthly', 'yearly') THEN
    RAISE EXCEPTION 'Unknown plan %', _plan;
  END IF;
  IF _status NOT IN ('active', 'cancelled', 'expired') THEN
    RAISE EXCEPTION 'Unknown status %', _status;
  END IF;
  IF nullif(btrim(coalesce(_subscription_id, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Subscription id is required.';
  END IF;
  IF _current_period_end IS NULL THEN
    RAISE EXCEPTION 'Period end is required.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _profile_id) THEN
    RAISE EXCEPTION 'Member not found.';
  END IF;

  SELECT id, profile_id, provider_event_at
    INTO existing
    FROM public.supporter_subscriptions
   WHERE provider = _provider
     AND provider_subscription_id = _subscription_id;

  IF FOUND THEN
    IF existing.profile_id <> _profile_id THEN
      RAISE EXCEPTION 'Subscription belongs to another member.';
    END IF;
    IF existing.provider_event_at IS NOT NULL AND _event_at < existing.provider_event_at THEN
      PERFORM public._refresh_supporter(_profile_id);
      RETURN jsonb_build_object('ok', true, 'skipped', 'stale', 'subscription_id', existing.id);
    END IF;
    UPDATE public.supporter_subscriptions
       SET provider_customer_id = COALESCE(_customer_id, provider_customer_id),
           plan = _plan,
           status = _status,
           current_period_end = _current_period_end,
           cancel_at_period_end = COALESCE(_cancel_at_period_end, false),
           provider_event_at = _event_at
     WHERE id = existing.id
     RETURNING id INTO v_id;
  ELSE
    INSERT INTO public.supporter_subscriptions (
      profile_id, provider, provider_customer_id, provider_subscription_id,
      plan, status, current_period_end, cancel_at_period_end, provider_event_at
    ) VALUES (
      _profile_id, _provider, _customer_id, _subscription_id,
      _plan, _status, _current_period_end, COALESCE(_cancel_at_period_end, false), _event_at
    )
    RETURNING id INTO v_id;
  END IF;

  -- A paid subscription also pins the customer ↔ profile link. Never steal a
  -- customer id that already belongs to another profile.
  IF _provider = 'stripe' AND nullif(btrim(coalesce(_customer_id, '')), '') IS NOT NULL THEN
    INSERT INTO public.supporter_customers (profile_id, provider, customer_id)
    VALUES (_profile_id, 'stripe', _customer_id)
    ON CONFLICT DO NOTHING;
  END IF;

  PERFORM public._refresh_supporter(_profile_id);
  SELECT supporter_until INTO v_until FROM public.profiles WHERE id = _profile_id;

  RETURN jsonb_build_object('ok', true, 'subscription_id', v_id, 'supporter_until', v_until);
END; $$;
REVOKE ALL ON FUNCTION public.apply_provider_subscription(text, uuid, text, text, text, text, timestamptz, boolean, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_provider_subscription(text, uuid, text, text, text, text, timestamptz, boolean, timestamptz)
  TO service_role;

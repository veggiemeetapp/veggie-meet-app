// Supporter — Stripe webhook.
//
// Stripe calls this (no member JWT; `verify_jwt = false` in config.toml). The
// request is trusted only after its signature checks out against
// STRIPE_WEBHOOK_SECRET. Every handled event ends in
// apply_provider_subscription(), which is idempotent and ignores stale events,
// so Stripe's retries and out-of-order delivery are harmless.
//
// Events to enable on the Stripe endpoint:
//   checkout.session.completed
//   customer.subscription.created
//   customer.subscription.updated
//   customer.subscription.deleted
import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  type AdminClient,
  applyStripeSubscription,
  resolveProfileId,
  stripeRequest,
  verifyStripeSignature,
  type StripeSubscription,
} from '../_shared/stripe.ts';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

type StripeEvent = {
  id: string;
  type: string;
  created: number;
  data: { object: Record<string, unknown> };
};

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const secret = Deno.env.get('STRIPE_WEBHOOK_SECRET');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!secret || !serviceKey) {
    console.error('stripe-webhook: STRIPE_WEBHOOK_SECRET or SUPABASE_SERVICE_ROLE_KEY missing');
    return json({ error: 'not configured' }, 503);
  }

  const rawBody = await req.text();
  const ok = await verifyStripeSignature(rawBody, req.headers.get('stripe-signature'), secret);
  if (!ok) return json({ error: 'invalid signature' }, 400);

  let event: StripeEvent;
  try {
    event = JSON.parse(rawBody) as StripeEvent;
  } catch {
    return json({ error: 'invalid payload' }, 400);
  }

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey, {
    auth: { persistSession: false },
  }) as unknown as AdminClient;

  try {
    let sub: StripeSubscription | null = null;

    switch (event.type) {
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        sub = event.data.object as unknown as StripeSubscription;
        break;
      case 'checkout.session.completed': {
        const session = event.data.object as { mode?: string; subscription?: string | null };
        if (session.mode !== 'subscription' || !session.subscription) return json({ received: true, ignored: 'no subscription' });
        sub = await stripeRequest<StripeSubscription>(`/subscriptions/${session.subscription}`);
        break;
      }
      default:
        return json({ received: true, ignored: event.type });
    }

    const profileId = await resolveProfileId(admin, sub);
    if (!profileId) {
      // Nothing to attach it to (e.g. a subscription created in the Stripe
      // dashboard for an unknown customer). Acknowledge so Stripe stops retrying.
      console.warn('stripe-webhook: no profile for subscription', sub.id, event.type);
      return json({ received: true, ignored: 'unknown profile' });
    }

    const result = await applyStripeSubscription(admin, sub, profileId, event.created);
    return json({ received: true, ...result });
  } catch (e) {
    // 5xx → Stripe retries with backoff, which is what we want for transient
    // database or API failures.
    console.error('stripe-webhook', event.type, e);
    return json({ error: 'processing failed' }, 500);
  }
});

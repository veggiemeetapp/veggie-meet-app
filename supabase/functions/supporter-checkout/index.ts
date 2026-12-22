// Supporter — Stripe Checkout for the web app.
//
// Actions (signed-in members only):
//   { action: "checkout", plan: "monthly" | "yearly" } → { url }  Stripe Checkout
//   { action: "portal" }                               → { url }  Stripe billing portal
//   { action: "sync", session_id }                     → { status } apply the
//       subscription of a just-finished Checkout session right away, so the
//       member sees the badge even before the webhook arrives.
//
// Secrets: STRIPE_SECRET_KEY, STRIPE_PRICE_MONTHLY, STRIPE_PRICE_YEARLY.
// iOS never calls this (Apple requires In-App Purchase there).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import {
  StripeError,
  type AdminClient,
  applyStripeSubscription,
  safeReturnOrigin,
  stripeRequest,
  type StripeSubscription,
} from '../_shared/stripe.ts';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

type Profile = { id: string; display_name?: string | null; deleted_at?: string | null };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    // ---- 1. Authentication ----
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) return json({ error: 'permission denied' }, 403);

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const token = authHeader.replace('Bearer ', '');
    const { data: claims, error: claimsError } = await supabase.auth.getClaims(token);
    if (claimsError || !claims?.claims) return json({ error: 'permission denied' }, 403);

    const { data: profileData, error: profileError } = await supabase.rpc('get_my_profile');
    const profile = (Array.isArray(profileData) ? profileData[0] : profileData) as Profile | null;
    if (profileError || !profile?.id || profile.deleted_at) return json({ error: 'permission denied' }, 403);
    const email = typeof claims.claims.email === 'string' ? claims.claims.email : undefined;

    // ---- 2. Input ----
    const body = await req.json().catch(() => null);
    const action = typeof body?.action === 'string' ? body.action : '';
    if (action !== 'checkout' && action !== 'portal' && action !== 'sync') {
      return json({ error: 'action must be "checkout", "portal" or "sync"' }, 400);
    }

    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!serviceKey) return json({ error: 'Payments are not configured yet.' }, 503);
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey, {
      auth: { persistSession: false },
    }) as unknown as AdminClient;

    const origin = safeReturnOrigin(req.headers.get('origin'));

    // Existing Stripe customer for this member, if any.
    const { data: existing, error: custError } = await admin
      .from('supporter_customers')
      .select('customer_id')
      .eq('profile_id', profile.id)
      .maybeSingle();
    if (custError) throw new Error(custError.message);
    let customerId = (existing?.customer_id as string | undefined) ?? null;

    // ---- 3. Actions ----
    if (action === 'portal') {
      if (!customerId) return json({ error: 'No Stripe subscription to manage.' }, 404);
      const session = await stripeRequest<{ url: string }>('/billing_portal/sessions', {
        customer: customerId,
        return_url: `${origin}/you/support`,
      });
      return json({ url: session.url });
    }

    if (action === 'sync') {
      const sessionId = typeof body?.session_id === 'string' ? body.session_id : '';
      if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return json({ error: 'session_id required' }, 400);
      const session = await stripeRequest<{
        client_reference_id?: string | null;
        metadata?: Record<string, string>;
        subscription?: string | StripeSubscription | null;
        status?: string;
      }>(`/checkout/sessions/${sessionId}`, { 'expand[]': 'subscription' }, 'GET');
      const owner = session.client_reference_id ?? session.metadata?.profile_id;
      if (owner !== profile.id) return json({ error: 'permission denied' }, 403);
      const sub = session.subscription;
      if (!sub || typeof sub === 'string') return json({ status: 'pending' });
      const result = await applyStripeSubscription(admin, sub, profile.id);
      return json({ status: 'applied', supporter_until: result.supporter_until ?? null });
    }

    // action === 'checkout'
    const plan = body?.plan === 'yearly' ? 'yearly' : body?.plan === 'monthly' ? 'monthly' : null;
    if (!plan) return json({ error: 'plan must be "monthly" or "yearly"' }, 400);
    const price = Deno.env.get(plan === 'yearly' ? 'STRIPE_PRICE_YEARLY' : 'STRIPE_PRICE_MONTHLY');
    if (!price) return json({ error: 'Payments are not configured yet.' }, 503);

    if (!customerId) {
      const customer = await stripeRequest<{ id: string }>('/customers', {
        email,
        name: profile.display_name ?? undefined,
        'metadata[profile_id]': profile.id,
      });
      customerId = customer.id;
      const { error: insertError } = await admin
        .from('supporter_customers')
        .insert({ profile_id: profile.id, provider: 'stripe', customer_id: customerId, email: email ?? null });
      if (insertError) throw new Error(insertError.message);
    }

    const session = await stripeRequest<{ url: string }>('/checkout/sessions', {
      mode: 'subscription',
      customer: customerId,
      client_reference_id: profile.id,
      'line_items[0][price]': price,
      'line_items[0][quantity]': 1,
      'metadata[profile_id]': profile.id,
      'metadata[plan]': plan,
      'subscription_data[metadata][profile_id]': profile.id,
      'subscription_data[metadata][plan]': plan,
      allow_promotion_codes: true,
      billing_address_collection: 'auto',
      success_url: `${origin}/you/support?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/you/support?checkout=cancelled`,
    });
    return json({ url: session.url });
  } catch (e) {
    if (e instanceof StripeError) return json({ error: e.message }, e.status);
    console.error('supporter-checkout', e);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
});

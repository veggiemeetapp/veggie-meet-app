// Shared Stripe helpers for `supporter-checkout` and `stripe-webhook`.
//
// Deliberately dependency-free: Stripe's REST API is plain form-encoded HTTP
// and webhook signatures are HMAC-SHA256, both available in Deno without a
// package. Secrets live in Lovable Cloud (STRIPE_SECRET_KEY,
// STRIPE_WEBHOOK_SECRET, STRIPE_PRICE_MONTHLY, STRIPE_PRICE_YEARLY) and are
// never returned to the browser.

const STRIPE_API = 'https://api.stripe.com/v1';

type Params = Record<string, string | number | boolean | undefined>;

/** Flat `a[b][c]=v` form encoding, the shape Stripe's API expects. */
export function encodeForm(params: Params): string {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    body.set(k, String(v));
  }
  return body.toString();
}

export class StripeError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function stripeRequest<T = Record<string, unknown>>(
  path: string,
  params?: Params,
  method: 'GET' | 'POST' = params ? 'POST' : 'GET',
): Promise<T> {
  const key = Deno.env.get('STRIPE_SECRET_KEY');
  if (!key) throw new StripeError('Payments are not configured yet.', 503);
  const url = method === 'GET' && params ? `${STRIPE_API}${path}?${encodeForm(params)}` : `${STRIPE_API}${path}`;
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: method === 'POST' ? encodeForm(params ?? {}) : undefined,
  });
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* non-JSON body */
  }
  if (!res.ok) {
    const msg = (parsed as { error?: { message?: string } })?.error?.message ?? `Stripe error ${res.status}`;
    console.error('stripe', method, path, res.status, msg);
    throw new StripeError(msg, res.status >= 500 ? 502 : 400);
  }
  return parsed as T;
}

/* ------------------------------ Subscriptions ------------------------------ */

export type StripeSubscription = {
  id: string;
  customer: string | { id: string };
  status: string;
  cancel_at_period_end?: boolean;
  /** Pre-Basil API versions carry the period on the subscription... */
  current_period_end?: number;
  /** ...Basil (2025-03-31+) moves it onto each item. */
  items?: { data?: Array<{ current_period_end?: number; price?: { id?: string; recurring?: { interval?: string } } }> };
  metadata?: Record<string, string>;
  ended_at?: number | null;
  canceled_at?: number | null;
};

export type SubscriptionRow = {
  customer_id: string;
  subscription_id: string;
  plan: 'monthly' | 'yearly';
  status: 'active' | 'cancelled' | 'expired';
  current_period_end: string;
  cancel_at_period_end: boolean;
};

const LIVE_STATUSES = new Set(['active', 'trialing', 'past_due']);

/**
 * Map a Stripe subscription onto our supporter_subscriptions vocabulary.
 * `cancelled` keeps the benefits until the period end (cancel at period end);
 * everything that is not live on Stripe's side becomes `expired`.
 */
export function subscriptionToRow(sub: StripeSubscription): SubscriptionRow {
  const item = sub.items?.data?.[0];
  const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id ?? '';
  const interval = item?.price?.recurring?.interval;
  const plan: SubscriptionRow['plan'] = interval === 'year' ? 'yearly' : 'monthly';
  const live = LIVE_STATUSES.has(sub.status);
  const status: SubscriptionRow['status'] = !live ? 'expired' : sub.cancel_at_period_end ? 'cancelled' : 'active';
  let endSec = sub.current_period_end ?? item?.current_period_end;
  if (!endSec || !Number.isFinite(endSec)) {
    if (status === 'expired') endSec = sub.ended_at ?? sub.canceled_at ?? Math.floor(Date.now() / 1000);
    else throw new StripeError(`Subscription ${sub.id} has no period end`, 502);
  }
  // A cancelled subscription whose period already ended: Stripe says
  // `canceled`, we must not extend past that moment.
  if (status === 'expired' && sub.ended_at && sub.ended_at < endSec) endSec = sub.ended_at;
  return {
    customer_id: customer,
    subscription_id: sub.id,
    plan,
    status,
    current_period_end: new Date(endSec * 1000).toISOString(),
    cancel_at_period_end: sub.cancel_at_period_end === true,
  };
}

/**
 * The slice of a service-role supabase-js client these helpers use. Kept
 * structural (not `SupabaseClient`) so the untyped Deno client does not drag
 * the generic table machinery into every call site.
 */
export type AdminClient = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
  from: (table: string) => {
    select: (cols: string) => {
      eq: (col: string, val: string) => {
        maybeSingle: () => PromiseLike<{ data: Record<string, unknown> | null; error: { message: string } | null }>;
      };
    };
    insert: (row: Record<string, unknown>) => PromiseLike<{ error: { message: string } | null }>;
  };
};

/** Find the VeggieMeet profile a subscription belongs to. */
export async function resolveProfileId(admin: AdminClient, sub: StripeSubscription): Promise<string | null> {
  const fromMeta = sub.metadata?.profile_id;
  if (fromMeta && /^[0-9a-f-]{36}$/i.test(fromMeta)) return fromMeta;
  const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id;
  if (!customer) return null;
  const { data, error } = await admin
    .from('supporter_customers')
    .select('profile_id')
    .eq('customer_id', customer)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.profile_id as string | undefined) ?? null;
}

/** Write the subscription into supporter_subscriptions + refresh the profile. */
export async function applyStripeSubscription(
  admin: AdminClient,
  sub: StripeSubscription,
  profileId: string,
  eventAtSec?: number,
): Promise<Record<string, unknown>> {
  const row = subscriptionToRow(sub);
  const { data, error } = await admin.rpc('apply_provider_subscription', {
    _provider: 'stripe',
    _profile_id: profileId,
    _customer_id: row.customer_id || null,
    _subscription_id: row.subscription_id,
    _plan: row.plan,
    _status: row.status,
    _current_period_end: row.current_period_end,
    _cancel_at_period_end: row.cancel_at_period_end,
    _event_at: new Date((eventAtSec ?? Math.floor(Date.now() / 1000)) * 1000).toISOString(),
  });
  if (error) throw new Error(error.message);
  return (data as Record<string, unknown>) ?? {};
}

/* -------------------------------- Webhooks -------------------------------- */

const SIGNATURE_TOLERANCE_SEC = 300;

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/**
 * Verify a `Stripe-Signature` header against the raw request body.
 * https://docs.stripe.com/webhooks#verify-manually
 */
export async function verifyStripeSignature(
  rawBody: string,
  header: string | null,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!header) return false;
  let timestamp = '';
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const [k, v] = part.trim().split('=');
    if (k === 't') timestamp = v;
    else if (k === 'v1' && v) signatures.push(v);
  }
  if (!timestamp || signatures.length === 0) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > SIGNATURE_TOLERANCE_SEC) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${rawBody}`)));
  return signatures.some((sig) => sig.length === mac.length * 2 && timingSafeEqual(hexToBytes(sig), mac));
}

/* ------------------------------- Return URLs ------------------------------- */

const DEFAULT_SITE = 'https://veggiemeet.app';

/** Only send members back to origins we run. */
export function safeReturnOrigin(origin: string | null): string {
  if (!origin) return DEFAULT_SITE;
  try {
    const u = new URL(origin);
    const host = u.hostname;
    const ok =
      host === 'veggiemeet.app' ||
      host === 'www.veggiemeet.app' ||
      host.endsWith('.lovable.app') ||
      host.endsWith('.lovableproject.com') ||
      host === 'localhost' ||
      host === '127.0.0.1';
    if (!ok) return DEFAULT_SITE;
    if (u.protocol !== 'https:' && host !== 'localhost' && host !== '127.0.0.1') return DEFAULT_SITE;
    return u.origin;
  } catch {
    return DEFAULT_SITE;
  }
}

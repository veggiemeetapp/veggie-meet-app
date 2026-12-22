import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Eye, Leaf, Sparkles, Heart } from "lucide-react";
import { AppHeader, BackButton, Card, PrimaryButton, SecondaryButton } from "@/components/app";
import { SupporterBadge } from "@/components/profile/SupporterBadge";
import { useAuth } from "@/hooks/useAuth";
import { logAnalyticsEvent } from "@/lib/analytics";
import { memberSafeMessage } from "@/lib/errors";
import {
  SUPPORTER_BENEFITS,
  SUPPORTER_PLANS,
  fetchMySupporterStatus,
  formatSupporterDate,
  formatSupporterMonth,
  openSupporterPortal,
  startSupporterCheckout,
  supporterCheckoutAvailable,
  syncSupporterCheckout,
  type SupporterPlan,
} from "@/lib/supporter";
import { toast } from "sonner";

const BENEFIT_ICONS = [Leaf, Sparkles, Eye, Heart];

/**
 * "Support VeggieMeet" — the one place the Supporter plan is explained.
 * Deliberately quiet: no popups or banners lead here, members find it from
 * You and Settings (Justin, 2026-12-10). On the web the plan buttons open
 * Stripe Checkout; the iPhone app shows "coming soon" until Apple In-App
 * Purchase is wired. Nothing free is ever locked behind this.
 */
export default function SupportVeggieMeet() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { profile, refreshProfile } = useAuth();
  const [params, setParams] = useSearchParams();
  const [busyPlan, setBusyPlan] = useState<SupporterPlan["id"] | "portal" | null>(null);
  const handledReturn = useRef(false);

  const statusQuery = useQuery({
    queryKey: ["supporter-status", profile?.id],
    enabled: !!profile?.id,
    queryFn: fetchMySupporterStatus,
    staleTime: 60_000,
  });

  useEffect(() => {
    logAnalyticsEvent("support_screen_opened", {});
  }, []);

  // Back from Stripe: `?checkout=success&session_id=…` or `?checkout=cancelled`.
  const checkoutParam = params.get("checkout");
  const sessionId = params.get("session_id");
  useEffect(() => {
    if (!checkoutParam || handledReturn.current || !profile?.id) return;
    handledReturn.current = true;
    const clear = () => setParams({}, { replace: true });
    if (checkoutParam === "cancelled") {
      toast("No charge was made", { description: "You can become a Supporter any time." });
      clear();
      return;
    }
    if (checkoutParam !== "success") {
      clear();
      return;
    }
    (async () => {
      try {
        if (sessionId) await syncSupporterCheckout(sessionId);
      } catch {
        /* the webhook will catch up; the status refetch below shows it */
      }
      await qc.invalidateQueries({ queryKey: ["supporter-status"] });
      await refreshProfile();
      toast.success("Thank you for supporting VeggieMeet!", {
        description: "Your Supporter badge is on its way to your profile.",
      });
      clear();
    })();
  }, [checkoutParam, sessionId, profile?.id, qc, refreshProfile, setParams]);

  const status = statusQuery.data;
  const isSupporter = status?.is_supporter === true;
  const since = formatSupporterMonth(status?.supporter_since);
  const until = formatSupporterDate(status?.supporter_until);
  const canCheckout = supporterCheckoutAvailable();

  const choosePlan = async (planId: SupporterPlan["id"]) => {
    logAnalyticsEvent("support_plan_tapped", { plan: planId, enabled: canCheckout });
    if (!canCheckout) {
      toast("Coming soon on iPhone", {
        description: "Supporting VeggieMeet from the app is almost ready. Thank you for wanting to help!",
      });
      return;
    }
    setBusyPlan(planId);
    try {
      const url = await startSupporterCheckout(planId);
      window.location.assign(url);
    } catch (e) {
      toast.error(memberSafeMessage(e));
      setBusyPlan(null);
    }
  };

  const manageSubscription = async () => {
    setBusyPlan("portal");
    try {
      const url = await openSupporterPortal();
      window.location.assign(url);
    } catch (e) {
      toast.error(memberSafeMessage(e));
      setBusyPlan(null);
    }
  };

  return (
    <>
      <AppHeader left={<BackButton fallback="/you" />} title="Support VeggieMeet" />

      <div className="px-5 pt-4 pb-28 space-y-6 animate-fade-in">
        {isSupporter ? (
          <Card padding="md" className="bg-soft-green/60 border-primary/20" data-testid="supporter-thanks">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center shrink-0">
                <Leaf className="w-5 h-5" aria-hidden />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-semibold text-charcoal">Thank you for being a Supporter</h2>
                <p className="mt-1 text-sm text-charcoal-muted">
                  {since ? `Supporter since ${since}. ` : ""}
                  {status?.plan === "gift"
                    ? `Your Supporter gift runs until ${until ?? "later"}.`
                    : status?.cancel_at_period_end
                      ? `Your plan ends on ${until ?? "the renewal date"}.`
                      : `Renews on ${until ?? "the renewal date"}.`}
                </p>
                <div className="mt-2">
                  <SupporterBadge />
                </div>
                {status?.provider === "stripe" && canCheckout && (
                  <SecondaryButton
                    className="mt-3"
                    onClick={manageSubscription}
                    disabled={busyPlan !== null}
                    data-testid="supporter-manage"
                  >
                    {busyPlan === "portal" ? "Opening…" : "Manage subscription"}
                  </SecondaryButton>
                )}
              </div>
            </div>
          </Card>
        ) : (
          <section>
            <h2 className="text-lg font-semibold text-charcoal">Keep VeggieMeet growing</h2>
            <p className="mt-2 text-sm text-charcoal leading-relaxed">
              VeggieMeet is built by a tiny team and paid for by the community, not by ads or by selling your data.
              Becoming a Supporter is optional and changes nothing for anyone else: every feature stays free for every
              Veggie. It's simply a way to say "keep going".
            </p>
          </section>
        )}

        <section aria-labelledby="supporter-benefits-h">
          <h2 id="supporter-benefits-h" className="text-sm font-semibold text-charcoal">
            {isSupporter ? "Your Supporter perks" : "What Supporters get"}
          </h2>
          <ul className="mt-3 space-y-2">
            {SUPPORTER_BENEFITS.map((b, i) => {
              const Icon = BENEFIT_ICONS[i] ?? Check;
              return (
                <li key={b.title}>
                  <Card padding="md" className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-card bg-soft-green text-primary flex items-center justify-center shrink-0">
                      <Icon className="w-[18px] h-[18px]" aria-hidden />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-charcoal">{b.title}</div>
                      <div className="text-xs text-charcoal-muted mt-0.5">{b.detail}</div>
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
        </section>

        {!isSupporter && canCheckout && (
          <section aria-labelledby="supporter-plans-h">
            <h2 id="supporter-plans-h" className="text-sm font-semibold text-charcoal">
              Choose a plan
            </h2>
            <div className="mt-3 grid grid-cols-2 gap-3" data-testid="supporter-plans">
              {SUPPORTER_PLANS.map((p) => (
                <Card key={p.id} padding="md" className="flex flex-col">
                  <div className="text-xs font-medium text-charcoal-muted">{p.label}</div>
                  <div className="mt-1 text-2xl font-semibold text-charcoal">{p.price}</div>
                  <div className="text-xs text-charcoal-muted">{p.cadence}</div>
                  {p.note && <div className="mt-1 text-[11px] font-medium text-primary">{p.note}</div>}
                  <div className="mt-3">
                    <PrimaryButton
                      className="w-full"
                      onClick={() => choosePlan(p.id)}
                      disabled={busyPlan !== null}
                      data-testid={`supporter-plan-${p.id}`}
                    >
                      {busyPlan === p.id ? "Opening…" : "Become a Supporter"}
                    </PrimaryButton>
                  </div>
                </Card>
              ))}
            </div>
            <p className="mt-3 text-[11px] text-charcoal-muted leading-relaxed">
              Cancel any time. Prices are in US dollars; your bank may convert them. Payments are handled securely by
              Stripe; VeggieMeet never sees your card. By supporting you agree to our{" "}
              <Link to="/terms" className="underline">
                Terms
              </Link>{" "}
              and{" "}
              <Link to="/privacy" className="underline">
                Privacy
              </Link>
              .
            </p>
          </section>
        )}

        {!isSupporter && !canCheckout && (
          <Card padding="md" className="bg-soft-green/40 border-primary/20" data-testid="supporter-native-note">
            <div className="text-sm font-semibold text-charcoal">Coming soon on iPhone</div>
            <p className="mt-1 text-xs text-charcoal-muted leading-relaxed">
              Supporting VeggieMeet from the app is almost ready. Thank you for wanting to help!
            </p>
          </Card>
        )}

        <section>
          <SecondaryButton className="w-full" onClick={() => navigate("/you/viewers")}>
            <Eye className="w-4 h-4 mr-2" aria-hidden />
            Who viewed my profile
          </SecondaryButton>
        </section>
      </div>
    </>
  );
}

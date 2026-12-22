import { useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Eye, Leaf, MapPin } from "lucide-react";
import { AppHeader, BackButton, Card, EmptyState, SecondaryButton, UserAvatar } from "@/components/app";
import { SupporterBadge } from "@/components/profile/SupporterBadge";
import { useAuth } from "@/hooks/useAuth";
import { logAnalyticsEvent } from "@/lib/analytics";
import { fetchMyProfileViewers, type ProfileViewer } from "@/lib/supporter";

const REL_LABEL: Record<ProfileViewer["relationship"], string | null> = {
  none: null,
  pending: "Request pending",
  connected: "Connected",
  verified: "Met in person",
};

function relativeDay(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const days = Math.floor((Date.now() - t) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 14) return "Last week";
  return `${Math.floor(days / 7)} weeks ago`;
}

/**
 * Who viewed my profile. Counts are free for everyone (unchanged); the names
 * for the last 30 days are the Supporter perk. Viewers who hid themselves from
 * Discovery are never named, only counted.
 */
export default function ProfileViewers() {
  const navigate = useNavigate();
  const { profile } = useAuth();

  const query = useQuery({
    queryKey: ["profile-viewers", profile?.id],
    enabled: !!profile?.id,
    queryFn: () => fetchMyProfileViewers(50),
    staleTime: 30_000,
  });

  useEffect(() => {
    logAnalyticsEvent("profile_viewers_opened", {});
  }, []);

  const data = query.data;

  return (
    <>
      <AppHeader left={<BackButton fallback="/you" />} title="Who viewed my profile" />

      <div className="px-5 pt-4 pb-24 space-y-5 animate-fade-in">
        {query.isLoading ? (
          <p className="text-sm text-charcoal-muted">Loading…</p>
        ) : query.isError || !data ? (
          <EmptyState icon={<Eye />} title="Couldn't load profile views" description="Please try again in a moment." />
        ) : (
          <>
            <div className="grid grid-cols-3 gap-3" data-testid="viewers-counts">
              <Card variant="metric" padding="sm" className="text-center">
                <div className="text-xl font-semibold text-charcoal">{data.week}</div>
                <div className="text-[11px] text-charcoal-muted">this week</div>
              </Card>
              <Card variant="metric" padding="sm" className="text-center">
                <div className="text-xl font-semibold text-charcoal">{data.month}</div>
                <div className="text-[11px] text-charcoal-muted">last 30 days</div>
              </Card>
              <Card variant="metric" padding="sm" className="text-center">
                <div className="text-xl font-semibold text-charcoal">{data.total}</div>
                <div className="text-[11px] text-charcoal-muted">all time</div>
              </Card>
            </div>

            {data.is_supporter ? (
              <section aria-labelledby="viewers-list-h">
                <h2 id="viewers-list-h" className="text-sm font-semibold text-charcoal">
                  Last 30 days
                </h2>
                {data.viewers.length === 0 ? (
                  <p className="mt-2 text-sm text-charcoal-muted">
                    No views in the last 30 days yet. Joining a Meetup is the fastest way to get noticed.
                  </p>
                ) : (
                  <ul className="mt-3 space-y-2" data-testid="viewers-list">
                    {data.viewers.map((v) => (
                      <li key={v.profile_id}>
                        <Link
                          to={`/veggie/${v.profile_id}`}
                          className="block focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 rounded-card"
                        >
                          <Card interactive padding="md" className="flex items-center gap-3">
                            <UserAvatar name={v.display_name} src={v.avatar_url ?? undefined} size="md" />
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="font-semibold text-sm text-charcoal truncate">{v.display_name}</span>
                                {v.is_supporter && <SupporterBadge variant="inline" />}
                              </div>
                              <div className="text-[11px] text-charcoal-muted mt-0.5 flex flex-wrap gap-x-2">
                                {v.city_name && (
                                  <span className="inline-flex items-center gap-1">
                                    <MapPin className="w-3 h-3" aria-hidden />
                                    {v.city_name}
                                  </span>
                                )}
                                {REL_LABEL[v.relationship] && <span>{REL_LABEL[v.relationship]}</span>}
                              </div>
                            </div>
                            <div className="text-[11px] text-charcoal-muted shrink-0 text-right">
                              <div>{relativeDay(v.last_viewed_at)}</div>
                              {v.views > 1 && <div>{v.views} visits</div>}
                            </div>
                          </Card>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                {data.hidden_count > 0 && (
                  <p className="mt-3 text-[11px] text-charcoal-muted">
                    {data.hidden_count === 1
                      ? "1 viewer keeps their profile hidden from Discovery and isn't shown."
                      : `${data.hidden_count} viewers keep their profile hidden from Discovery and aren't shown.`}
                  </p>
                )}
              </section>
            ) : (
              <Card padding="md" className="bg-soft-green/40 border-primary/20" data-testid="viewers-supporter-note">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-card bg-primary text-primary-foreground flex items-center justify-center shrink-0">
                    <Leaf className="w-4 h-4" aria-hidden />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-charcoal">Supporters can see who</div>
                    <p className="mt-1 text-xs text-charcoal-muted leading-relaxed">
                      Names of the Veggies who viewed your profile in the last 30 days are a small thank-you for
                      Supporters. Everything else in VeggieMeet stays free for everyone.
                    </p>
                    <SecondaryButton className="mt-3" onClick={() => navigate("/you/support")}>
                      About supporting VeggieMeet
                    </SecondaryButton>
                  </div>
                </div>
              </Card>
            )}
          </>
        )}
      </div>
    </>
  );
}

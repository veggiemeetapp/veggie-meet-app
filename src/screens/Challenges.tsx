import { useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CheckCircle2, ChevronRight, Flag, Trophy, Users } from "lucide-react";
import { AppHeader, BackButton, Card, EmptyState, SecondaryButton } from "@/components/app";
import { useLocationContext } from "@/hooks/useLocation";
import { useChallengeList } from "@/hooks/useChallenges";
import { logAnalyticsEvent } from "@/lib/analytics";
import { memberSafeMessage } from "@/lib/errors";
import { deadlineLabel, progressFraction, type ChallengeSummary } from "@/lib/challenges";

function ChallengeRow({ c }: { c: ChallengeSummary }) {
  const navigate = useNavigate();
  const done = c.me.completed_at != null;
  const frac = progressFraction(c.me.done_count, c.required_count);
  const deadline = deadlineLabel(c.me.joined ? c.me.deadline : c.ends_at);
  return (
    <Card
      interactive
      padding="md"
      tabIndex={0}
      role="link"
      aria-label={`${c.title}, ${done ? "completed" : `${c.me.done_count} of ${c.required_count} places`}`}
      onClick={() => navigate(`/challenges/${c.id}`)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          navigate(`/challenges/${c.id}`);
        }
      }}
      className="flex items-start gap-3"
      data-testid="challenge-row"
    >
      <div className="w-12 h-12 rounded-card bg-soft-green flex items-center justify-center text-2xl shrink-0" aria-hidden>
        {c.emoji}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <div className="text-sm font-semibold text-charcoal truncate">{c.title}</div>
          {done && <CheckCircle2 className="w-4 h-4 text-primary shrink-0" aria-label="Completed" />}
        </div>
        {c.description && <p className="text-xs text-charcoal-muted mt-0.5 line-clamp-2">{c.description}</p>}
        <div className="mt-2 h-1.5 rounded-full bg-muted overflow-hidden">
          <div className="h-full bg-primary rounded-full transition-[width]" style={{ width: `${Math.round(frac * 100)}%` }} />
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-charcoal-muted">
          <span>{c.kind === "starter" ? "Any 1 place" : `${c.me.done_count}/${c.required_count} places`}</span>
          <span className="inline-flex items-center gap-1"><Users className="w-3 h-3" aria-hidden /> {c.participants_count}</span>
          {deadline && <span>{deadline}</span>}
          {!c.me.joined && !done && <span className="text-primary font-semibold">+{c.completion_points} pts to finish</span>}
        </div>
      </div>
      <ChevronRight className="w-4 h-4 text-charcoal-muted shrink-0 mt-3" aria-hidden />
    </Card>
  );
}

export default function Challenges() {
  const location = useLocationContext();
  const city = location.data?.selected_city ?? null;
  const cityId = city?.id ?? null;
  const q = useChallengeList(cityId);

  useEffect(() => {
    logAnalyticsEvent("challenges_opened", { city_id: cityId });
  }, [cityId]);

  const data = q.data;

  return (
    <div className="pb-16 animate-fade-in">
      <AppHeader
        left={<BackButton fallback="/community" />}
        title="Challenges"
        subtitle={city ? `Explore ${city.name}, earn badges` : "Pick a city to see Challenges"}
        right={
          cityId ? (
            <Link
              to="/challenges/leaderboard"
              aria-label="Open leaderboard"
              className="w-11 h-11 rounded-full inline-flex items-center justify-center hover:bg-muted text-charcoal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Trophy className="w-5 h-5" aria-hidden />
            </Link>
          ) : undefined
        }
      />

      <div className="page-x pt-3 space-y-4">
        {!cityId ? (
          <EmptyState
            icon={<Flag className="w-5 h-5" />}
            title="Choose a city first"
            description="Challenges are per city. Pick yours on the Community tab."
            action={<SecondaryButton size="sm" onClick={() => (window.location.href = "/community")}>Go to Community</SecondaryButton>}
          />
        ) : q.isPending ? (
          <>
            <Card className="h-20 animate-pulse" />
            <Card className="h-24 animate-pulse" />
            <Card className="h-24 animate-pulse" />
          </>
        ) : q.isError ? (
          <EmptyState
            icon={<Flag className="w-5 h-5" />}
            title="We couldn't load Challenges."
            description={memberSafeMessage(q.error)}
            action={<SecondaryButton size="sm" onClick={() => q.refetch()}>Try again</SecondaryButton>}
          />
        ) : (
          <>
            {data?.spot_of_week && (
              <Link to={`/place/${data.spot_of_week.place_id}`} className="block" data-testid="spot-of-week">
                <Card padding="md" className="flex items-center gap-3 bg-soft-green/70 border-primary/20">
                  <div className="w-10 h-10 rounded-full bg-card flex items-center justify-center text-primary shrink-0">
                    <Flag className="w-5 h-5" aria-hidden />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[11px] uppercase tracking-wider text-primary font-semibold">Spot of the week</div>
                    <div className="text-sm font-semibold text-charcoal truncate">{data.spot_of_week.name}</div>
                    <div className="text-xs text-charcoal-muted">
                      {data.spot_of_week.neighborhood ? `${data.spot_of_week.neighborhood} · ` : ""}Double points this week{deadlineLabel(data.spot_of_week.until) ? ` · ${deadlineLabel(data.spot_of_week.until)!.toLowerCase()}` : ""}
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-charcoal-muted shrink-0" aria-hidden />
                </Card>
              </Link>
            )}

            <Link to="/challenges/leaderboard" className="block" data-testid="my-points">
              <Card padding="md" className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-card bg-soft-green text-primary flex items-center justify-center shrink-0">
                  <Trophy className="w-5 h-5" aria-hidden />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-charcoal">{data?.my_month_points ?? 0} pts this month</div>
                  <div className="text-xs text-charcoal-muted">See the {city?.name} leaderboard</div>
                </div>
                <ChevronRight className="w-4 h-4 text-charcoal-muted shrink-0" aria-hidden />
              </Card>
            </Link>

            {(data?.active.length ?? 0) === 0 ? (
              <EmptyState
                icon={<Flag className="w-5 h-5" />}
                title={`No Challenges in ${city?.name} yet`}
                description="We're starting in Ho Chi Minh City. New Challenges show up here as the community grows."
              />
            ) : (
              <section aria-label="Active Challenges" className="space-y-2">
                {data!.active.map((c) => (
                  <ChallengeRow key={c.id} c={c} />
                ))}
              </section>
            )}

            {(data?.completed.length ?? 0) > 0 && (
              <section aria-label="Badges earned" className="space-y-2">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-charcoal-muted">Badges earned</h2>
                <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-5 px-5 pb-1">
                  {data!.completed.map((b) => (
                    <Link
                      key={b.challenge_id}
                      to={`/challenges/${b.challenge_id}`}
                      className="shrink-0 inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-soft-green text-primary text-xs font-semibold"
                    >
                      <span aria-hidden>{b.emoji}</span> {b.title}
                    </Link>
                  ))}
                </div>
              </section>
            )}

            <p className="text-[11px] text-charcoal-muted px-1">
              10 pts per check-in, +5 as the first Veggie at a place, x2 when you check in within 30 minutes of another Veggie,
              x2 at the spot of the week. Leaderboard resets every month.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

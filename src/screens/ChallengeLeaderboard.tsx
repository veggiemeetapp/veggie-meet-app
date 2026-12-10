import { useState } from "react";
import { Link } from "react-router-dom";
import { Trophy } from "lucide-react";
import { AppHeader, BackButton, Card, EmptyState, SecondaryButton, UserAvatar } from "@/components/app";
import { SegmentedTabs } from "@/components/app/SegmentedTabs";
import { useLocationContext } from "@/hooks/useLocation";
import { useLeaderboard } from "@/hooks/useChallenges";
import { memberSafeMessage } from "@/lib/errors";
import { formatArrival } from "@/lib/collection";

type Period = "month" | "all";

const MEDAL: Record<number, string> = { 1: "🥇", 2: "🥈", 3: "🥉" };

export default function ChallengeLeaderboard() {
  const location = useLocationContext();
  const city = location.data?.selected_city ?? null;
  const [period, setPeriod] = useState<Period>("month");
  const q = useLeaderboard(city?.id ?? null, period);
  const data = q.data;
  const meInTop = data?.entries.some((e) => e.is_me) ?? false;

  return (
    <div className="pb-16 animate-fade-in">
      <AppHeader left={<BackButton fallback="/challenges" />} title="Leaderboard" subtitle={city?.name} />
      <div className="page-x pt-3 space-y-3">
        <SegmentedTabs<Period>
          ariaLabel="Leaderboard period"
          items={[
            { key: "month", label: data?.period === "month" && data.label ? data.label : "This month" },
            { key: "all", label: "All time" },
          ]}
          value={period}
          onChange={setPeriod}
        />
        {!city ? (
          <EmptyState icon={<Trophy className="w-5 h-5" />} title="Choose a city first" description="Leaderboards are per city." />
        ) : q.isPending ? (
          <Card className="h-64 animate-pulse" />
        ) : q.isError ? (
          <EmptyState icon={<Trophy className="w-5 h-5" />} title="We couldn't load the leaderboard." description={memberSafeMessage(q.error)} action={<SecondaryButton size="sm" onClick={() => q.refetch()}>Try again</SecondaryButton>} />
        ) : (data?.entries.length ?? 0) === 0 ? (
          <EmptyState icon={<Trophy className="w-5 h-5" />} title="Nobody on the board yet" description="The first check-in of the month takes the top spot." action={<Link to="/challenges" className="text-sm font-semibold text-primary">See Challenges</Link>} />
        ) : (
          <>
            <Card padding="none" className="overflow-hidden" data-testid="leaderboard">
              <ol>
                {data!.entries.map((e) => (
                  <li key={e.profile_id} className={`flex items-center gap-3 px-4 py-2.5 border-b border-border last:border-b-0 ${e.is_me ? "bg-soft-green/50" : ""}`}>
                    <span className="w-7 text-center text-sm font-bold text-charcoal" aria-label={`Rank ${e.rank}`}>{MEDAL[e.rank] ?? e.rank}</span>
                    <Link to={`/veggie/${e.profile_id}`}><UserAvatar name={e.display_name} src={e.avatar_url ?? undefined} size="sm" /></Link>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-charcoal truncate">{e.display_name}{e.is_me ? " (you)" : ""}</div>
                      <div className="text-[11px] text-charcoal-muted">{e.checkins} check-in{e.checkins === 1 ? "" : "s"}{e.completed > 0 ? ` · ${e.completed} finished` : ""}</div>
                    </div>
                    <div className="text-sm font-bold text-primary">{e.points}</div>
                  </li>
                ))}
              </ol>
            </Card>
            {data?.me && !meInTop && (
              <Card padding="md" className="flex items-center justify-between text-sm">
                <span className="text-charcoal">You're #{data.me.rank} of {data.total}</span>
                <span className="font-bold text-primary">{data.me.points} pts</span>
              </Card>
            )}
            {period === "month" && data?.resets_at && (
              <p className="text-[11px] text-charcoal-muted px-1">Resets {formatArrival(data.resets_at)}. Points stay on your All time total.</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

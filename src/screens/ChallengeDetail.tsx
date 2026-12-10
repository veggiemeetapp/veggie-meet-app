import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Camera, CheckCircle2, Flag, Images, MapPin, Navigation, PlusCircle, Users } from "lucide-react";
import { toast } from "sonner";
import { AppHeader, BackButton, Card, EmptyState, PrimaryButton, SecondaryButton, TertiaryButton } from "@/components/app";
import { ChallengeCheckInSheet } from "@/components/challenges/ChallengeCheckInSheet";
import { CheckInDialog } from "@/components/challenges/CheckInDialog";
import { useChallenge, useJoinChallenge, useLeaveChallenge } from "@/hooks/useChallenges";
import { logAnalyticsEvent } from "@/lib/analytics";
import { fetchCommunityPlacesByCity } from "@/lib/backend";
import { challengeErrorMessage, deadlineLabel, progressFraction, shortDate, type ChallengePlace } from "@/lib/challenges";
import { memberSafeMessage } from "@/lib/errors";
import { directionsHref } from "@/lib/mapPrototype";

function PlaceRow({
  p,
  canCheckIn,
  onCheckIn,
  onOpenPhoto,
}: {
  p: ChallengePlace;
  canCheckIn: boolean;
  onCheckIn: () => void;
  onOpenPhoto: (id: string) => void;
}) {
  return (
    <li className="flex items-start gap-3 py-3 border-b border-border last:border-b-0" data-testid="challenge-place">
      {p.done && p.thumb_data_url ? (
        <button type="button" onClick={() => p.checkin_id && onOpenPhoto(p.checkin_id)} className="w-12 h-12 rounded-card overflow-hidden bg-muted shrink-0" aria-label={`Your photo at ${p.name}`}>
          <img src={p.thumb_data_url} alt="" className="w-full h-full object-cover" />
        </button>
      ) : (
        <div className={`w-12 h-12 rounded-card flex items-center justify-center shrink-0 ${p.done ? "bg-soft-green text-primary" : "bg-muted text-charcoal-muted"}`} aria-hidden>
          {p.done ? <CheckCircle2 className="w-5 h-5" /> : <MapPin className="w-5 h-5" />}
        </div>
      )}
      <div className="flex-1 min-w-0">
        <Link to={`/place/${p.id}`} className="text-sm font-semibold text-charcoal hover:underline underline-offset-2">
          {p.name}
        </Link>
        <div className="text-xs text-charcoal-muted">
          {p.neighborhood ?? ""}
          {p.is_spot_of_week && (
            <span className="ml-1 inline-flex items-center gap-0.5 text-primary font-semibold">
              <Flag className="w-3 h-3" aria-hidden /> x2 this week
            </span>
          )}
        </div>
        {p.hint && <div className="text-xs text-charcoal mt-0.5">{p.hint}</div>}
        {p.done ? (
          <div className="text-[11px] text-primary mt-1">
            Done{p.done_at ? ` · ${shortDate(p.done_at)}` : ""}{p.source === "meetup" ? " · via a Meetup" : ""}
          </div>
        ) : (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {canCheckIn && (
              <PrimaryButton size="sm" onClick={onCheckIn}>
                <Camera className="w-3.5 h-3.5" aria-hidden /> Check in
              </PrimaryButton>
            )}
            {p.latitude != null && p.longitude != null && (
              <a
                href={directionsHref(p.name, p.latitude, p.longitude)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 h-9 px-3 rounded-full bg-soft-green text-primary text-xs font-semibold"
              >
                <Navigation className="w-3.5 h-3.5" aria-hidden /> Directions
              </a>
            )}
            <Link
              to={`/host?community_place=${p.id}`}
              className="inline-flex items-center gap-1 h-9 px-3 rounded-full bg-muted text-charcoal text-xs font-semibold"
            >
              <PlusCircle className="w-3.5 h-3.5" aria-hidden /> Go together
            </Link>
          </div>
        )}
        {p.checkins_count > 0 && !p.done && (
          <div className="text-[11px] text-charcoal-muted mt-1">{p.checkins_count} {p.checkins_count === 1 ? "Veggie has" : "Veggies have"} checked in</div>
        )}
      </div>
    </li>
  );
}

export default function ChallengeDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const q = useChallenge(id);
  const join = useJoinChallenge();
  const leave = useLeaveChallenge();
  const [checkInPlace, setCheckInPlace] = useState<{ id: string; name: string; spot: boolean } | null>(null);
  const [openPhoto, setOpenPhoto] = useState<string | null>(null);
  const c = q.data;

  useEffect(() => {
    if (id) logAnalyticsEvent("challenge_opened", { challenge_id: id });
  }, [id]);

  // Starter challenges accept any verified place in the city: offer the list.
  const cityId = c?.city?.id ?? null;
  const starterPlaces = useQuery({
    queryKey: ["challenge-starter-places", cityId],
    enabled: !!cityId && c?.kind === "starter" && !c?.me?.completed_at,
    queryFn: () => fetchCommunityPlacesByCity(cityId as string),
    staleTime: 60_000,
  });

  const me = c?.me;
  const joined = !!me?.joined;
  const completed = !!me?.completed_at;
  const required = c?.required_count ?? 0;
  const frac = progressFraction(me?.done_count ?? 0, required);
  const deadline = deadlineLabel(joined ? me?.deadline : c?.ends_at);
  const canCheckIn = !!c?.is_open && !completed && (deadline !== "Closed");

  const places = useMemo(() => c?.places ?? [], [c?.places]);

  return (
    <div className="pb-16 animate-fade-in">
      <AppHeader left={<BackButton fallback="/challenges" />} title={c?.title ?? "Challenge"} subtitle={c?.city?.name} />

      <div className="page-x pt-3 space-y-4">
        {q.isPending ? (
          <>
            <Card className="h-36 animate-pulse" />
            <Card className="h-48 animate-pulse" />
          </>
        ) : q.isError ? (
          <EmptyState icon={<Flag className="w-5 h-5" />} title="We couldn't load this Challenge." description={memberSafeMessage(q.error)} action={<SecondaryButton size="sm" onClick={() => q.refetch()}>Try again</SecondaryButton>} />
        ) : !c || !c.available ? (
          <EmptyState icon={<Flag className="w-5 h-5" />} title="This Challenge isn't available." action={<SecondaryButton size="sm" onClick={() => navigate("/challenges")}>All Challenges</SecondaryButton>} />
        ) : (
          <>
            <Card padding="lg" className="space-y-3" data-testid="challenge-hero">
              <div className="flex items-start gap-3">
                <div className="w-14 h-14 rounded-card bg-soft-green flex items-center justify-center text-3xl shrink-0" aria-hidden>
                  {c.emoji}
                </div>
                <div className="flex-1 min-w-0">
                  <h1 className="text-lg font-semibold text-charcoal leading-tight">{c.title}</h1>
                  {c.description && <p className="text-sm text-charcoal-muted mt-1">{c.description}</p>}
                </div>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-charcoal-muted">
                <span className="inline-flex items-center gap-1"><Users className="w-3.5 h-3.5" aria-hidden /> {c.participants_count} joined · {c.completed_count} finished</span>
                {c.days_to_complete && !joined && <span>{c.days_to_complete} days once you join</span>}
                {deadline && <span>{deadline}</span>}
                <span className="text-primary font-semibold">+{c.completion_points} pts on completion</span>
              </div>

              {completed ? (
                <div className="flex items-center gap-2 rounded-card bg-soft-green/70 p-3 text-sm text-charcoal" data-testid="challenge-completed">
                  <CheckCircle2 className="w-5 h-5 text-primary" aria-hidden />
                  <span>Completed {me?.completed_at ? shortDate(me.completed_at) : ""}. Badge added to your Collection.</span>
                </div>
              ) : (
                <>
                  <div>
                    <div className="flex items-center justify-between text-xs text-charcoal-muted mb-1">
                      <span>{c.kind === "starter" ? "Check in at any 1 place" : `${me?.done_count ?? 0} of ${required} places`}</span>
                      {(me?.points ?? 0) > 0 && <span className="text-primary font-semibold">{me?.points} pts</span>}
                    </div>
                    <div className="h-2 rounded-full bg-muted overflow-hidden">
                      <div className="h-full bg-primary rounded-full transition-[width]" style={{ width: `${Math.round(frac * 100)}%` }} />
                    </div>
                  </div>
                  {!joined ? (
                    <PrimaryButton
                      fullWidth
                      disabled={!c.is_open || join.isPending}
                      onClick={() => id && join.mutate(id, { onSuccess: () => toast.success("You're in. Go explore!"), onError: (e) => toast.error(challengeErrorMessage(e)) })}
                    >
                      {c.is_open ? "Join this Challenge" : "Not open right now"}
                    </PrimaryButton>
                  ) : (
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-charcoal-muted">You're in. Tap Check in when you arrive at a place.</span>
                      <TertiaryButton size="sm" disabled={leave.isPending} onClick={() => { if (id && window.confirm("Leave this Challenge? Your check-ins here will be removed.")) leave.mutate(id, { onError: (e) => toast.error(challengeErrorMessage(e)) }); }}>
                        Leave
                      </TertiaryButton>
                    </div>
                  )}
                </>
              )}
            </Card>

            {c.kind === "trail" ? (
              <Card padding="md">
                <h2 className="text-sm font-semibold text-charcoal">Places</h2>
                <ul className="mt-1">
                  {places.map((p) => (
                    <PlaceRow key={p.id} p={p} canCheckIn={canCheckIn} onCheckIn={() => setCheckInPlace({ id: p.id, name: p.name, spot: p.is_spot_of_week })} onOpenPhoto={setOpenPhoto} />
                  ))}
                </ul>
              </Card>
            ) : (
              <Card padding="md">
                <h2 className="text-sm font-semibold text-charcoal">{completed ? "Your check-in" : "Pick any Community Place"}</h2>
                {completed ? (
                  <ul className="mt-1">{places.map((p) => <PlaceRow key={p.id} p={p} canCheckIn={false} onCheckIn={() => undefined} onOpenPhoto={setOpenPhoto} />)}</ul>
                ) : starterPlaces.isPending ? (
                  <div className="mt-2 h-24 animate-pulse rounded-card bg-muted" />
                ) : (
                  <ul className="mt-1">
                    {(starterPlaces.data ?? []).slice(0, 12).map((p) => (
                      <li key={p.id} className="flex items-center gap-3 py-2.5 border-b border-border last:border-b-0">
                        <div className="flex-1 min-w-0">
                          <Link to={`/place/${p.id}`} className="text-sm font-semibold text-charcoal hover:underline underline-offset-2">{p.name}</Link>
                          <div className="text-xs text-charcoal-muted">{p.neighborhood ?? ""}</div>
                        </div>
                        {canCheckIn && (
                          <PrimaryButton size="sm" onClick={() => setCheckInPlace({ id: p.id, name: p.name, spot: c.spot_of_week?.place_id === p.id })}>
                            <Camera className="w-3.5 h-3.5" aria-hidden /> Check in
                          </PrimaryButton>
                        )}
                      </li>
                    ))}
                    {(starterPlaces.data ?? []).length > 12 && (
                      <li className="pt-2"><Link to="/community/places" className="text-xs font-semibold text-primary">See all places ›</Link></li>
                    )}
                  </ul>
                )}
              </Card>
            )}

            <section aria-label="Photo wall" className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-charcoal inline-flex items-center gap-1.5"><Images className="w-4 h-4 text-primary" aria-hidden /> Photo wall</h2>
                <Link to={`/challenges/${c.id}/photos`} className="text-xs font-semibold text-primary">See all ›</Link>
              </div>
              {(c.recent ?? []).length === 0 ? (
                <p className="text-xs text-charcoal-muted">No photos yet. Be the first Veggie on the wall.</p>
              ) : (
                <div className="grid grid-cols-3 gap-1.5">
                  {(c.recent ?? []).map((it) => (
                    <button key={it.id} type="button" onClick={() => setOpenPhoto(it.id)} className="relative aspect-square rounded-card overflow-hidden bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${it.display_name} at ${it.place_name}`}>
                      {it.thumb_data_url && <img src={it.thumb_data_url} alt="" className="w-full h-full object-cover" />}
                      <span className="absolute bottom-1 left-1 right-1 text-[10px] text-white font-semibold truncate drop-shadow">{it.display_name}</span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {c?.id && checkInPlace && (
        <ChallengeCheckInSheet
          open={!!checkInPlace}
          onOpenChange={(o) => !o && setCheckInPlace(null)}
          challengeId={c.id}
          challengeTitle={c.title ?? "Challenge"}
          placeId={checkInPlace.id}
          placeName={checkInPlace.name}
          isSpotOfWeek={checkInPlace.spot}
        />
      )}
      <CheckInDialog checkinId={openPhoto} onClose={() => setOpenPhoto(null)} />
    </div>
  );
}

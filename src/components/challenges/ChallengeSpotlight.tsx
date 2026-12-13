/**
 * Explore spotlight popup (2026-12-10): one animated card for a Challenge the
 * member has not joined yet. Rises in after the map settles, the emoji halo
 * pulses to draw the eye, the whole card opens the Challenge, and the close
 * button remembers the dismissal per device (see lib/challengeSpotlight).
 */
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight, X } from "lucide-react";
import type { ChallengeSummary } from "@/lib/challenges";
import { dismissSpotlight, pickSpotlightChallenge, readDismissedSpotlights, spotlightSummaryLine } from "@/lib/challengeSpotlight";
import { reducedMotion } from "@/lib/celebrations";
import { cn } from "@/lib/utils";

interface Props {
  profileId: string | undefined;
  active: readonly ChallengeSummary[] | undefined;
  /** Delay before the card rises in, so the map paints first. */
  delayMs?: number;
  className?: string;
}

export function ChallengeSpotlight({ profileId, active, delayMs = 900, className }: Props) {
  const navigate = useNavigate();
  const [dismissed, setDismissed] = useState<Set<string>>(() => (profileId ? readDismissedSpotlights(profileId) : new Set()));
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (profileId) setDismissed(readDismissedSpotlights(profileId));
  }, [profileId]);

  const challenge = useMemo(() => pickSpotlightChallenge(active, dismissed), [active, dismissed]);

  useEffect(() => {
    if (!challenge) {
      setArmed(false);
      return;
    }
    const t = window.setTimeout(() => setArmed(true), delayMs);
    return () => window.clearTimeout(t);
  }, [challenge, delayMs]);

  if (!challenge || !armed) return null;
  const still = reducedMotion();

  const open = () => navigate(`/challenges/${challenge.id}?from=map`);
  const close = () => {
    if (profileId) dismissSpotlight(profileId, challenge.id);
    setDismissed((prev) => new Set(prev).add(challenge.id));
  };

  return (
    <div
      data-testid="challenge-spotlight"
      className={cn("pointer-events-auto relative", still ? "" : "animate-rise-in", className)}
      style={still ? undefined : { animationDuration: "0.55s" }}
    >
      <div className={cn("rounded-card border border-primary/30 bg-card/95 shadow-lg backdrop-blur-xl", still ? "" : "animate-float")}>
        <button
          type="button"
          onClick={open}
          aria-label={`New Challenge: ${challenge.title}. Open`}
          className="flex w-full items-center gap-3 p-3 pr-12 text-left"
        >
          <span className="relative grid h-12 w-12 shrink-0 place-items-center" aria-hidden>
            {!still && <span className="absolute inset-0 rounded-full bg-primary/35 animate-halo" />}
            <span className={cn("grid h-12 w-12 place-items-center rounded-full bg-soft-green text-2xl", still ? "" : "animate-wiggle-slow")}>
              {challenge.emoji}
            </span>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-primary">New Challenge</span>
            <span className="block truncate text-sm font-semibold text-charcoal">{challenge.title}</span>
            <span className="block truncate text-xs text-charcoal-muted">{spotlightSummaryLine(challenge)}</span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0 text-primary" aria-hidden />
        </button>
        <button
          type="button"
          onClick={close}
          aria-label="Dismiss Challenge popup"
          className="absolute right-1 top-1 grid h-11 w-11 place-items-center rounded-full text-charcoal-muted hover:bg-muted"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}

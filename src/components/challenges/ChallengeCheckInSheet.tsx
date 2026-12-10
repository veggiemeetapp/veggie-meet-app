import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Camera, Flag, Loader2, MapPin, PartyPopper, Trophy } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PrimaryButton, SecondaryButton, TertiaryButton } from "@/components/app";
import { logAnalyticsEvent } from "@/lib/analytics";
import { fireConfetti } from "@/lib/celebrations";
import { MEMORY_CARD_ERROR_COPY, processMemoryCardPhoto } from "@/lib/memoryCard";
import { CHECK_IN_ERROR_COPY, pointsBreakdown, type ChallengeCheckInReason, type ChallengeCheckInResult } from "@/lib/challenges";
import { useCheckInToChallenge } from "@/hooks/useChallenges";

type Phase = "photo" | "preview" | "checking" | "success" | "error";

export const CHALLENGE_CAPTION_MAX = 120;

/**
 * Challenge check-in: photo first (camera on phones), then one GPS read, then
 * the server prices the check-in. The photo never leaves the device until the
 * member taps Check in, and the position is never stored client-side.
 */
export function ChallengeCheckInSheet({
  open,
  onOpenChange,
  challengeId,
  challengeTitle,
  placeId,
  placeName,
  isSpotOfWeek,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  challengeId: string;
  challengeTitle: string;
  placeId: string;
  placeName: string;
  isSpotOfWeek: boolean;
}) {
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [phase, setPhase] = useState<Phase>("photo");
  const [processing, setProcessing] = useState(false);
  const [pending, setPending] = useState<{ photo: string; thumb: string } | null>(null);
  const [caption, setCaption] = useState("");
  const [reason, setReason] = useState<Exclude<ChallengeCheckInReason, "success">>("location_unavailable");
  const [result, setResult] = useState<ChallengeCheckInResult | null>(null);
  const checkIn = useCheckInToChallenge();

  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) {
      setPhase("photo");
      setPending(null);
      setCaption("");
      setResult(null);
    }
    wasOpen.current = open;
  }, [open]);

  useEffect(() => {
    if (phase === "success") {
      fireConfetti({ origin: { x: 0.5, y: 0.4 } });
    }
  }, [phase]);

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setProcessing(true);
    try {
      const res = await processMemoryCardPhoto(file);
      if (res.status === "error") {
        setReason("photo_invalid");
        setPhase("error");
        return;
      }
      setPending({ photo: res.photoDataUrl, thumb: res.thumbDataUrl });
      setPhase("preview");
    } finally {
      setProcessing(false);
    }
  };

  const run = async () => {
    if (!pending) return;
    setPhase("checking");
    logAnalyticsEvent("challenge_check_in_started", { challenge_id: challengeId, place_id: placeId });
    const r = await checkIn.mutateAsync({
      challengeId,
      placeId,
      photoDataUrl: pending.photo,
      thumbDataUrl: pending.thumb,
      caption: caption.trim().slice(0, CHALLENGE_CAPTION_MAX),
    });
    if (r.ok) {
      logAnalyticsEvent("challenge_check_in_succeeded", {
        challenge_id: challengeId,
        place_id: placeId,
        points: r.points,
        together: !!r.together,
        completed: !!r.completed,
      });
      setResult(r);
      setPhase("success");
      return;
    }
    logAnalyticsEvent("challenge_check_in_failed", { challenge_id: challengeId, place_id: placeId, safe_reason_code: r.reason });
    setReason(r.reason === "success" ? "location_unavailable" : r.reason);
    setPhase("error");
  };

  const copy = CHECK_IN_ERROR_COPY[reason];
  const breakdown = result ? pointsBreakdown({ together_bonus: !!result.together, first_at_place: !!result.first_at_place, spot_of_week: !!result.spot_of_week }) : [];

  return (
    <Dialog open={open} onOpenChange={(o) => phase !== "checking" && onOpenChange(o)}>
      <DialogContent className="rounded-dialog border-0 sm:max-w-sm max-h-[90dvh] overflow-y-auto" data-testid="challenge-checkin-sheet">
        <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={onFile} data-testid="challenge-photo-input" />

        {phase === "photo" && (
          <>
            <DialogHeader>
              <div className="mx-auto mb-1 w-14 h-14 rounded-full bg-soft-green flex items-center justify-center text-primary">
                <Camera className="w-7 h-7" aria-hidden />
              </div>
              <DialogTitle className="text-center text-xl">Prove you're at {placeName}</DialogTitle>
              <DialogDescription className="text-center">
                Take a photo here, then VeggieMeet checks your location once (within 150 m). The photo goes on the
                Challenge wall for other Veggies to see.
                {isSpotOfWeek && (
                  <span className="mt-2 flex items-center justify-center gap-1 text-primary font-semibold">
                    <Flag className="w-3.5 h-3.5" aria-hidden /> Spot of the week: double points
                  </span>
                )}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="flex-col gap-2 sm:flex-col">
              <PrimaryButton fullWidth onClick={() => fileRef.current?.click()} disabled={processing}>
                {processing ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <Camera className="w-4 h-4" aria-hidden />}
                Take a photo
              </PrimaryButton>
              <TertiaryButton fullWidth onClick={() => onOpenChange(false)}>Not now</TertiaryButton>
            </DialogFooter>
          </>
        )}

        {phase === "preview" && pending && (
          <>
            <DialogHeader>
              <DialogTitle className="text-center text-xl">Looks good?</DialogTitle>
              <DialogDescription className="text-center">{challengeTitle} · {placeName}</DialogDescription>
            </DialogHeader>
            <div className="mx-auto w-full max-w-[260px] overflow-hidden rounded-card bg-muted">
              <img src={pending.photo} alt="Your check-in photo" className="block w-full aspect-[4/5] object-cover" />
            </div>
            <label className="block">
              <span className="text-xs font-medium text-charcoal-muted">Caption (optional)</span>
              <input
                value={caption}
                onChange={(e) => setCaption(e.target.value.slice(0, CHALLENGE_CAPTION_MAX))}
                placeholder="Best tofu in District 1"
                className="mt-1 w-full h-11 px-3 rounded-card border border-border bg-card text-sm text-charcoal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                maxLength={CHALLENGE_CAPTION_MAX}
              />
            </label>
            <DialogFooter className="flex-col gap-2 sm:flex-col">
              <PrimaryButton fullWidth onClick={() => void run()}>
                <MapPin className="w-4 h-4" aria-hidden /> Verify location & check in
              </PrimaryButton>
              <SecondaryButton fullWidth onClick={() => fileRef.current?.click()}>Retake</SecondaryButton>
            </DialogFooter>
          </>
        )}

        {phase === "checking" && (
          <div className="py-8 text-center" role="status" aria-live="polite">
            <Loader2 className="mx-auto w-8 h-8 animate-spin text-primary" aria-hidden />
            <div className="mt-3 text-sm font-semibold text-charcoal">Checking your location…</div>
            <div className="text-xs text-charcoal-muted">Hold on, this takes a few seconds.</div>
          </div>
        )}

        {phase === "success" && result && (
          <>
            <DialogHeader>
              <div className="mx-auto mb-1 w-14 h-14 rounded-full bg-soft-green flex items-center justify-center text-primary motion-safe:animate-pop">
                {result.completed ? <Trophy className="w-7 h-7" aria-hidden /> : <PartyPopper className="w-7 h-7" aria-hidden />}
              </div>
              <DialogTitle className="text-center text-xl">
                {result.completed ? "Challenge complete!" : "Checked in!"}
              </DialogTitle>
              <DialogDescription className="text-center">
                <span className="block text-3xl font-bold text-primary">+{result.points ?? 0} pts</span>
                {breakdown.length > 0 && <span className="block mt-1 text-xs">{breakdown.join(" · ")}</span>}
                {result.completed && (
                  <span className="block mt-2">
                    You finished {challengeTitle}. The badge is in your Collection.
                  </span>
                )}
                {!result.completed && !result.together && (
                  <span className="block mt-2 text-xs">Tip: check in within 30 minutes of another Veggie and you both get x2.</span>
                )}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="flex-col gap-2 sm:flex-col">
              <PrimaryButton fullWidth onClick={() => onOpenChange(false)}>Done</PrimaryButton>
              <TertiaryButton fullWidth onClick={() => { onOpenChange(false); navigate(`/challenges/${challengeId}/photos`); }}>
                See the photo wall
              </TertiaryButton>
            </DialogFooter>
          </>
        )}

        {phase === "error" && (
          <>
            <DialogHeader>
              <div className="mx-auto mb-1 w-14 h-14 rounded-full bg-muted flex items-center justify-center text-charcoal-muted">
                <MapPin className="w-7 h-7" aria-hidden />
              </div>
              <DialogTitle className="text-center text-xl">{copy.title}</DialogTitle>
              <DialogDescription className="text-center">
                {reason === "photo_invalid" ? MEMORY_CARD_ERROR_COPY.PROCESSING_FAILED : copy.body}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="flex-col gap-2 sm:flex-col">
              {copy.retry ? (
                <PrimaryButton fullWidth onClick={() => (pending ? void run() : fileRef.current?.click())}>Try again</PrimaryButton>
              ) : (
                <PrimaryButton fullWidth onClick={() => onOpenChange(false)}>Got it</PrimaryButton>
              )}
              {copy.retry && <TertiaryButton fullWidth onClick={() => onOpenChange(false)}>Cancel</TertiaryButton>}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

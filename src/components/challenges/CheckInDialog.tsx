import { useState } from "react";
import { Link } from "react-router-dom";
import { Flag, Leaf, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { TertiaryButton, UserAvatar } from "@/components/app";
import { useAuth } from "@/hooks/useAuth";
import { useChallengeCheckIn, useDeleteChallengeCheckIn, useReportCheckIn, useToggleReaction } from "@/hooks/useChallenges";
import { challengeErrorMessage, pointsBreakdown, shortDate } from "@/lib/challenges";

/** Full-size photo of one check-in with reactions, report and delete. */
export function CheckInDialog({ checkinId, onClose }: { checkinId: string | null; onClose: () => void }) {
  const { profile } = useAuth();
  const q = useChallengeCheckIn(checkinId);
  const react = useToggleReaction();
  const report = useReportCheckIn();
  const remove = useDeleteChallengeCheckIn();
  const [reported, setReported] = useState(false);
  const item = q.data;

  const onReport = () => {
    if (!item?.id) return;
    const reason = window.prompt("Why are you reporting this photo? (optional)") ?? "";
    report.mutate(
      { id: item.id, reason },
      {
        onSuccess: () => {
          setReported(true);
          toast.success("Thanks. The VeggieMeet team will take a look.");
        },
        onError: (e) => toast.error(challengeErrorMessage(e)),
      },
    );
  };

  const onDelete = () => {
    if (!item?.id) return;
    if (!window.confirm("Remove this check-in? Its points go with it.")) return;
    remove.mutate(item.id, {
      onSuccess: () => {
        toast.success("Check-in removed.");
        onClose();
      },
      onError: (e) => toast.error(challengeErrorMessage(e)),
    });
  };

  return (
    <Dialog open={!!checkinId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="rounded-dialog border-0 p-0 overflow-hidden sm:max-w-sm max-h-[92dvh] overflow-y-auto" data-testid="checkin-dialog">
        {q.isPending || !item ? (
          <div className="h-80 animate-pulse bg-muted" />
        ) : !item.available ? (
          <div className="p-6 text-center">
            <DialogTitle className="text-base">This photo isn't available.</DialogTitle>
            <DialogDescription className="mt-1">It may have been removed.</DialogDescription>
          </div>
        ) : (
          <>
            <div className="bg-muted">
              <img src={item.photo_data_url ?? item.thumb_data_url ?? ""} alt={`${item.display_name} at ${item.place_name}`} className="block w-full max-h-[60dvh] object-contain" />
            </div>
            <div className="p-4 space-y-3">
              <div className="flex items-center gap-2.5">
                <Link to={`/veggie/${item.profile_id}`} onClick={onClose}>
                  <UserAvatar name={item.display_name} src={item.avatar_url ?? undefined} size="sm" />
                </Link>
                <div className="flex-1 min-w-0">
                  <DialogTitle className="text-sm font-semibold text-charcoal truncate">{item.display_name}</DialogTitle>
                  <DialogDescription className="text-xs text-charcoal-muted truncate">
                    <Link to={`/place/${item.place_id}`} onClick={onClose} className="underline-offset-2 hover:underline">{item.place_name}</Link>
                    {" · "}{shortDate(item.created_at)}
                  </DialogDescription>
                </div>
                <div className="text-right">
                  <div className="text-sm font-bold text-primary">+{item.points}</div>
                  {item.spot_of_week && <Flag className="inline w-3 h-3 text-primary" aria-label="Spot of the week" />}
                </div>
              </div>
              {item.caption && <p className="text-sm text-charcoal">{item.caption}</p>}
              {pointsBreakdown(item).length > 0 && (
                <p className="text-[11px] text-charcoal-muted">{pointsBreakdown(item).join(" · ")}</p>
              )}
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => react.mutate(item.id, { onError: (e) => toast.error(challengeErrorMessage(e)) })}
                  aria-pressed={item.reacted}
                  className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-full text-xs font-semibold transition-colors ${item.reacted ? "bg-primary text-primary-foreground" : "bg-soft-green text-primary"}`}
                >
                  <Leaf className="w-3.5 h-3.5" aria-hidden /> {item.reactions}
                </button>
                <span className="flex-1" />
                {item.is_me || item.profile_id === profile?.id ? (
                  <TertiaryButton size="sm" onClick={onDelete} disabled={remove.isPending}>
                    <Trash2 className="w-3.5 h-3.5" aria-hidden /> Remove
                  </TertiaryButton>
                ) : (
                  <TertiaryButton size="sm" onClick={onReport} disabled={reported || report.isPending}>
                    {reported ? "Reported" : "Report"}
                  </TertiaryButton>
                )}
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight, Handshake } from "lucide-react";
import { Card, UserAvatar } from "@/components/app";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { VeggieProfileBundle } from "@/lib/veggieProfile";

type Mutual = VeggieProfileBundle["mutualConnections"][number];

function meetupsLabel(n: number): string {
  return `${n} ${n === 1 ? "meetup" : "meetups"}`;
}

/**
 * NomadTable-style "Mutuals": people you and this member both know, plus how
 * many meetups each of you has been to with them, and how many meetups you
 * and this member have shared. Hidden when there is nothing to say.
 */
export function MutualsCard({
  firstName,
  meetupsTogether,
  mutuals,
}: {
  firstName: string;
  meetupsTogether: number;
  mutuals: Mutual[];
}) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  if (mutuals.length === 0 && meetupsTogether === 0) return null;

  const mutualLine =
    mutuals.length > 0 ? `${mutuals.length} mutual ${mutuals.length === 1 ? "connection" : "connections"}` : null;
  const togetherLine =
    meetupsTogether > 0 ? `You and ${firstName} have been to ${meetupsLabel(meetupsTogether)} together` : null;

  return (
    <>
      <Card
        padding="md"
        interactive={mutuals.length > 0}
        onClick={mutuals.length > 0 ? () => setOpen(true) : undefined}
        className="flex items-center gap-3"
        aria-label={mutuals.length > 0 ? "See mutual connections" : undefined}
        data-testid="mutuals-card"
      >
        {mutuals.length > 0 ? (
          <div className="flex -space-x-2 shrink-0">
            {mutuals.slice(0, 4).map((m) => (
              <UserAvatar key={m.profileId} name={m.displayName} src={m.avatarUrl ?? undefined} size="sm" ring />
            ))}
          </div>
        ) : (
          <div className="w-9 h-9 rounded-full bg-soft-green text-primary flex items-center justify-center shrink-0">
            <Handshake className="w-4 h-4" />
          </div>
        )}
        <div className="min-w-0 flex-1 text-xs text-charcoal-muted leading-snug">
          {mutualLine && <div className="text-sm font-medium text-charcoal">{mutualLine}</div>}
          {togetherLine && <div>{togetherLine}</div>}
        </div>
        {mutuals.length > 0 && <ChevronRight className="w-5 h-5 text-charcoal-muted shrink-0" />}
      </Card>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="rounded-t-3xl border-t border-border max-h-[85dvh] overflow-y-auto">
          <SheetHeader className="text-left">
            <SheetTitle>Mutual connections</SheetTitle>
            <SheetDescription>People you and {firstName} both know, and the meetups you have each shared with them.</SheetDescription>
          </SheetHeader>
          <ul className="mt-4 divide-y divide-border">
            {mutuals.map((m) => {
              const first = m.displayName.split(/\s+/)[0] || m.displayName;
              return (
                <li key={m.profileId}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      navigate(`/veggie/${m.profileId}`);
                    }}
                    className="w-full flex items-center gap-3 py-3 text-left"
                  >
                    <UserAvatar name={m.displayName} src={m.avatarUrl ?? undefined} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-charcoal truncate">{first}</div>
                      <div className="text-xs text-charcoal-muted">
                        {meetupsLabel(m.meetupsWithMe)} with you · {meetupsLabel(m.meetupsWithThem)} with {firstName}
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-charcoal-muted shrink-0" />
                  </button>
                </li>
              );
            })}
          </ul>
        </SheetContent>
      </Sheet>
    </>
  );
}

export default MutualsCard;

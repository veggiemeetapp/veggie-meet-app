import { ThumbsDown, ThumbsUp } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Card, UserAvatar } from "@/components/app";
import { fetchKudosCandidates, giveKudos, kudosKey, type Kudos, type KudosCandidates } from "@/lib/kudos";
import { memberSafeMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

/**
 * "Who did you enjoy meeting?" — private 👍 / 👎 per person after a meetup.
 * Renders nothing until the meetup has ended and the member was there.
 */
export function KudosCard({ meetupId }: { meetupId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: kudosKey(meetupId), queryFn: () => fetchKudosCandidates(meetupId), staleTime: 30_000 });

  const vote = useMutation({
    mutationFn: ({ to, kudos }: { to: string; kudos: Kudos | null }) => giveKudos(meetupId, to, kudos),
    onMutate: async ({ to, kudos }) => {
      await qc.cancelQueries({ queryKey: kudosKey(meetupId) });
      const prev = qc.getQueryData<KudosCandidates>(kudosKey(meetupId));
      if (prev) {
        qc.setQueryData<KudosCandidates>(kudosKey(meetupId), {
          ...prev,
          people: prev.people.map((p) => (p.id === to ? { ...p, my_kudos: kudos } : p)),
        });
      }
      return { prev };
    },
    onError: (e, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(kudosKey(meetupId), ctx.prev);
      toast.error(memberSafeMessage(e instanceof Error ? e : new Error("Couldn't save that.")));
    },
    onSuccess: (_d, { to }) => {
      qc.invalidateQueries({ queryKey: ["profile-kudos", to] });
    },
  });

  const data = q.data;
  if (!data?.eligible || data.people.length === 0) return null;

  return (
    <Card padding="lg">
      <h3 className="text-sm font-semibold text-charcoal">Who did you enjoy meeting?</h3>
      <p className="mt-0.5 text-xs text-charcoal-muted">
        Private. Only a person's total thumbs up ever shows on their profile.
      </p>
      <ul className="mt-3 space-y-2">
        {data.people.map((p) => {
          const first = p.display_name.split(/\s+/)[0] || p.display_name;
          const set = (k: Kudos) => vote.mutate({ to: p.id, kudos: p.my_kudos === k ? null : k });
          return (
            <li key={p.id} className="flex items-center gap-3">
              <UserAvatar name={p.display_name} src={p.avatar_url ?? undefined} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-charcoal truncate">{first}</div>
                {p.is_host && <div className="text-[11px] text-charcoal-muted">Host</div>}
              </div>
              <div className="flex items-center gap-1.5" role="group" aria-label={`Rate ${first}`}>
                <button
                  type="button"
                  onClick={() => set("up")}
                  aria-pressed={p.my_kudos === "up"}
                  aria-label={`Thumbs up ${first}`}
                  className={cn(
                    "w-10 h-10 rounded-full flex items-center justify-center border transition-[transform,background-color,color] active:scale-95",
                    p.my_kudos === "up" ? "bg-primary text-primary-foreground border-primary" : "bg-card text-charcoal-muted border-border hover:bg-muted",
                  )}
                >
                  <ThumbsUp className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => set("down")}
                  aria-pressed={p.my_kudos === "down"}
                  aria-label={`Thumbs down ${first}`}
                  className={cn(
                    "w-10 h-10 rounded-full flex items-center justify-center border transition-[transform,background-color,color] active:scale-95",
                    p.my_kudos === "down" ? "bg-charcoal text-card border-charcoal" : "bg-card text-charcoal-muted border-border hover:bg-muted",
                  )}
                >
                  <ThumbsDown className="w-4 h-4" />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export default KudosCard;

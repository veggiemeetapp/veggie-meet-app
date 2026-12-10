import { useState } from "react";
import { useParams } from "react-router-dom";
import { Images, Leaf } from "lucide-react";
import { AppHeader, BackButton, Card, EmptyState, SecondaryButton } from "@/components/app";
import { CheckInDialog } from "@/components/challenges/CheckInDialog";
import { useChallenge, useChallengeFeed } from "@/hooks/useChallenges";
import { memberSafeMessage } from "@/lib/errors";

export default function ChallengeFeed() {
  const { id } = useParams<{ id: string }>();
  const c = useChallenge(id);
  const feed = useChallengeFeed(id);
  const [open, setOpen] = useState<string | null>(null);
  const items = feed.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="pb-16 animate-fade-in">
      <AppHeader left={<BackButton fallback={id ? `/challenges/${id}` : "/challenges"} />} title="Photo wall" subtitle={c.data?.title} />
      <div className="page-x pt-3 space-y-3">
        {feed.isPending ? (
          <div className="grid grid-cols-3 gap-1.5">{Array.from({ length: 9 }).map((_, i) => <div key={i} className="aspect-square rounded-card bg-muted animate-pulse" />)}</div>
        ) : feed.isError ? (
          <EmptyState icon={<Images className="w-5 h-5" />} title="We couldn't load the wall." description={memberSafeMessage(feed.error)} action={<SecondaryButton size="sm" onClick={() => feed.refetch()}>Try again</SecondaryButton>} />
        ) : items.length === 0 ? (
          <EmptyState icon={<Images className="w-5 h-5" />} title="No photos yet" description="Check in at a place on this Challenge and your photo lands here." />
        ) : (
          <>
            <div className="grid grid-cols-3 gap-1.5" data-testid="challenge-wall">
              {items.map((it) => (
                <button key={it.id} type="button" onClick={() => setOpen(it.id)} className="relative aspect-square rounded-card overflow-hidden bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${it.display_name} at ${it.place_name}`}>
                  {it.thumb_data_url && <img src={it.thumb_data_url} alt="" className="w-full h-full object-cover" loading="lazy" />}
                  <span className="absolute bottom-1 left-1 right-1 flex items-center justify-between text-[10px] text-white font-semibold drop-shadow">
                    <span className="truncate">{it.display_name}</span>
                    {it.reactions > 0 && <span className="inline-flex items-center gap-0.5 shrink-0"><Leaf className="w-3 h-3" aria-hidden /> {it.reactions}</span>}
                  </span>
                </button>
              ))}
            </div>
            {feed.hasNextPage && (
              <SecondaryButton fullWidth size="sm" disabled={feed.isFetchingNextPage} onClick={() => feed.fetchNextPage()}>
                {feed.isFetchingNextPage ? "Loading…" : "Load more"}
              </SecondaryButton>
            )}
            <Card padding="md" className="text-[11px] text-charcoal-muted">
              Photos are public to signed-in Veggies. Tap one to react, or report it if it doesn't belong here.
            </Card>
          </>
        )}
      </div>
      <CheckInDialog checkinId={open} onClose={() => setOpen(null)} />
    </div>
  );
}

import { ThumbsUp } from "lucide-react";
import { useProfileKudos } from "@/hooks/useProfileKudos";
import { cn } from "@/lib/utils";

/**
 * "👍 12" chip for the profile header. Renders nothing until the member has
 * at least one thumbs up, so a new profile never shows a zero.
 */
export function KudosPill({ profileId, className }: { profileId: string | null | undefined; className?: string }) {
  const q = useProfileKudos(profileId);
  const n = q.data?.available ? q.data.thumbs_up : 0;
  if (!n) return null;
  return (
    <span
      className={cn("inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-soft-green text-primary", className)}
      aria-label={`${n} thumbs up from Veggies they met`}
      title="Thumbs up from Veggies after meetups"
    >
      <ThumbsUp className="w-3 h-3" aria-hidden />
      <span className="tabular-nums">{n}</span>
    </span>
  );
}

export default KudosPill;

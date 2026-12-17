/**
 * 2026-12-16: the "friends count" every social app puts under the name. Loan
 * asked how to see the Veggies she is connected with; it lived four taps deep
 * (You → Impact → View → Veggie Network). Now: "12 Veggies" under the name,
 * tap → the network screen.
 */
import { useNavigate } from "react-router-dom";
import { cn } from "@/lib/utils";

interface Props {
  connections: number | null;
  meetupsHosted: number | null;
  level: number | null;
  className?: string;
}

export function ProfileStatsRow({ connections, meetupsHosted, level, className }: Props) {
  const navigate = useNavigate();
  const dash = "—";
  return (
    <div
      className={cn("flex items-center justify-center gap-1 text-sm text-charcoal-muted", className)}
      data-testid="profile-stats-row"
    >
      <button
        type="button"
        onClick={() => navigate("/network")}
        className="min-h-11 rounded-full px-2 -mx-1 inline-flex items-center gap-1 hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        aria-label={`${connections ?? 0} Veggies you are connected with. Open your Veggies`}
      >
        <span className="font-semibold text-charcoal tabular-nums">{connections ?? dash}</span>
        <span>{connections === 1 ? "Veggie" : "Veggies"}</span>
      </button>
      <span aria-hidden>·</span>
      <span className="inline-flex items-center gap-1 px-1">
        <span className="font-semibold text-charcoal tabular-nums">{meetupsHosted ?? dash}</span>
        <span>Hosted</span>
      </span>
      <span aria-hidden>·</span>
      <span className="inline-flex items-center gap-1 px-1">
        <span>Level</span>
        <span className="font-semibold text-charcoal tabular-nums">{level ?? dash}</span>
      </span>
    </div>
  );
}

import { Leaf } from "lucide-react";
import { SUPPORTER_NAME } from "@/lib/supporter";
import { cn } from "@/lib/utils";

/**
 * The Supporter thank-you mark. `pill` sits in a profile's chip row; `inline`
 * is a bare leaf that follows a name in lists and chat without widening the
 * row. Both carry an accessible label.
 */
export function SupporterBadge({
  variant = "pill",
  className,
}: {
  variant?: "pill" | "inline";
  className?: string;
}) {
  if (variant === "inline") {
    return (
      <span
        className={cn("inline-flex items-center text-primary align-[-1px]", className)}
        title={SUPPORTER_NAME}
        data-testid="supporter-badge"
      >
        <Leaf className="w-3 h-3" aria-hidden />
        <span className="sr-only">{SUPPORTER_NAME}</span>
      </span>
    );
  }
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-soft-green text-primary",
        className,
      )}
      data-testid="supporter-badge"
    >
      <Leaf className="w-3 h-3" aria-hidden />
      {SUPPORTER_NAME}
    </span>
  );
}

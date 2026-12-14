/**
 * One-time card under "Veggies nearby" (2026-12-14): invites the member to
 * allow location so they show as "Here now" when they travel. Shown only
 * until the device answers our prompt or the member taps "Not now".
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Navigation } from "lucide-react";
import { toast } from "sonner";
import { requestLocationPermission } from "@/lib/permissions";
import { dismissHereNowOptIn, shouldOfferHereNowOptIn } from "@/lib/presence";

export function HereNowOptIn() {
  const qc = useQueryClient();
  const [show, setShow] = useState(() => shouldOfferHereNowOptIn());
  const [busy, setBusy] = useState(false);
  if (!show) return null;

  const turnOn = async () => {
    setBusy(true);
    try {
      const r = await requestLocationPermission();
      if (r === "granted") {
        toast.success("You'll show as Here now when you travel", {
          description:
            "Only your city is shared. Turn it off any time in Settings → Privacy.",
        });
        qc.invalidateQueries({ queryKey: ["community-feed"] });
        qc.invalidateQueries({ queryKey: ["veggies-here"] });
      } else if (r === "denied") {
        toast("Location is off for VeggieMeet", {
          description: "Allow it in your device settings to show as Here now.",
        });
      }
    } finally {
      setBusy(false);
      setShow(false);
    }
  };

  return (
    <div className="page-x mb-3" data-testid="herenow-optin">
      <div className="rounded-card border border-primary/25 bg-soft-green/60 p-3 flex items-start gap-3">
        <span
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-card text-primary"
          aria-hidden
        >
          <Navigation className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-charcoal">
            Travelling? Show up as "Here now"
          </p>
          <p className="mt-0.5 text-xs text-charcoal-muted">
            Allow location and you'll appear in Veggies nearby of any VeggieMeet
            city you visit. Only the city is shared, never your exact location.
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={turnOn}
              disabled={busy}
              className="inline-flex min-h-9 items-center rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-60"
            >
              Turn on location
            </button>
            <button
              type="button"
              onClick={() => {
                dismissHereNowOptIn();
                setShow(false);
              }}
              className="inline-flex min-h-9 items-center rounded-full px-3 text-xs font-medium text-charcoal-muted"
            >
              Not now
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

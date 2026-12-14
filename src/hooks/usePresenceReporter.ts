/**
 * Keeps "Here now" presence fresh (2026-12-14): on app open and whenever the
 * app returns to the foreground, at most every 30 minutes, read one low-
 * accuracy position and let the server map it to a city. Runs only when the
 * device already granted location to VeggieMeet, so it never prompts.
 * When the detected city differs from the Selected City, offer to switch.
 */
import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  locationAlreadyGranted,
  readDevicePosition,
  readLastPresenceReport,
  reportPresence,
  shouldReportPresence,
  writeLastPresenceReport,
} from "@/lib/presence";
import { useLocationContext, useSetSelectedCity } from "@/hooks/useLocation";

export function usePresenceReporter(enabled: boolean) {
  const qc = useQueryClient();
  const location = useLocationContext();
  const setSelected = useSetSelectedCity();
  const selectedCityId = location.data?.selected_city?.id ?? null;
  const selectedRef = useRef(selectedCityId);
  selectedRef.current = selectedCityId;
  const offeredRef = useRef<string | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    if (!enabled) return;

    const run = async () => {
      if (busyRef.current) return;
      if (!(await locationAlreadyGranted())) return;
      if (!shouldReportPresence(Date.now(), readLastPresenceReport())) return;
      busyRef.current = true;
      try {
        const pos = await readDevicePosition();
        if (!pos) return;
        const res = await reportPresence(pos);
        writeLastPresenceReport(Date.now());
        if (!res.ok || !res.city) return;
        qc.invalidateQueries({ queryKey: ["community-feed"] });
        qc.invalidateQueries({ queryKey: ["member-map-veggies"] });
        qc.invalidateQueries({ queryKey: ["veggies-here"] });
        const city = res.city;
        if (selectedRef.current && city.id !== selectedRef.current && offeredRef.current !== city.id) {
          offeredRef.current = city.id;
          toast(`You're in ${city.name}`, {
            description: "Switch your city to see Veggies and Meetups here.",
            action: { label: "Switch", onClick: () => setSelected.mutate(city.id) },
            duration: 8000,
          });
        }
      } catch {
        /* presence is best-effort */
      } finally {
        busyRef.current = false;
      }
    };

    void run();
    const onVisible = () => {
      if (document.visibilityState === "visible") void run();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
    // setSelected is a stable mutation object; qc is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, qc]);
}

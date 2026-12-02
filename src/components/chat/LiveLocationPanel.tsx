import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Loader2, LocateFixed, Navigation } from "lucide-react";
import { toast } from "sonner";
import { Card, UserAvatar } from "@/components/app";
import { supabase } from "@/integrations/supabase/client";
import { useRealtimeEpoch } from "@/hooks/useRealtimeEpoch";
import { memberSafeMessage } from "@/lib/errors";
import { formatDistanceMeters, distanceMeters } from "@/lib/distance";
import {
  LIVE_LOCATION_PUSH_MS,
  fetchLiveLocationContext,
  liveLocationKey,
  mapsUrlFor,
  shareLiveLocation,
  stopLiveLocation,
  updatedAgoLabel,
  type LiveLocationContext,
} from "@/lib/liveLocation";

interface Props {
  chatId: string;
  meetupId: string;
  /** Hidden entirely unless the member can read this chat. */
  enabled: boolean;
}

type Fix = { latitude: number; longitude: number; accuracy: number | null };

/**
 * "Find each other" — opt-in live location for the people in a meetup chat
 * (group B, 2026-12-02). Shown only inside the sharing window the server
 * defines (2 h before start → 1 h after end). While sharing, the device's
 * position is sent every 30 s; the server drops positions that stop being
 * refreshed. Leaving the screen stops sharing.
 */
export function LiveLocationPanel({ chatId, meetupId, enabled }: Props) {
  const qc = useQueryClient();
  const key = liveLocationKey(chatId);
  const ctxQuery = useQuery({
    queryKey: key,
    enabled,
    queryFn: () => fetchLiveLocationContext(chatId),
    staleTime: 15_000,
    refetchInterval: (q) => (q.state.data?.available ? 45_000 : false),
  });
  const ctx = ctxQuery.data;

  const [sharing, setSharing] = useState(false);
  const [starting, setStarting] = useState(false);
  const [myFix, setMyFix] = useState<Fix | null>(null);
  const watchRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const lastFixRef = useRef<Fix | null>(null);
  const [, setTick] = useState(0);

  const setCtx = useCallback(
    (next: LiveLocationContext) => {
      qc.setQueryData(key, next);
    },
    [qc, key],
  );

  // Realtime: any change to this meetup's rows → re-read through the RPC.
  const realtimeEpoch = useRealtimeEpoch();
  useEffect(() => {
    if (!enabled || !ctx?.available) return;
    const refresh = () => {
      qc.invalidateQueries({ queryKey: key });
    };
    const channel = supabase
      .channel(`live-location:${meetupId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "meetup_live_locations", filter: `meetup_id=eq.${meetupId}` },
        refresh,
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, ctx?.available, meetupId, realtimeEpoch]);

  // "updated n s ago" labels tick every 10 s.
  useEffect(() => {
    if (!ctx?.available || ctx.people.length === 0) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 10_000);
    return () => window.clearInterval(t);
  }, [ctx?.available, ctx?.people.length]);

  const push = useCallback(
    async (fix: Fix) => {
      try {
        const next = await shareLiveLocation(chatId, fix.latitude, fix.longitude, fix.accuracy);
        setCtx(next);
      } catch (err) {
        toast.error(memberSafeMessage(err));
        stop();
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chatId, setCtx],
  );

  const stop = useCallback(() => {
    if (watchRef.current != null && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchRef.current);
    }
    watchRef.current = null;
    if (timerRef.current != null) window.clearInterval(timerRef.current);
    timerRef.current = null;
    setSharing(false);
  }, []);

  const stopAndClear = useCallback(async () => {
    stop();
    try {
      const next = await stopLiveLocation(chatId);
      setCtx(next);
    } catch {
      qc.invalidateQueries({ queryKey: key });
    }
  }, [stop, chatId, setCtx, qc, key]);

  const start = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      toast.error("Location is not available on this device.");
      return;
    }
    setStarting(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const fix: Fix = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
        };
        lastFixRef.current = fix;
        setMyFix(fix);
        setStarting(false);
        setSharing(true);
        void push(fix);
        watchRef.current = navigator.geolocation.watchPosition(
          (p) => {
            const f: Fix = {
              latitude: p.coords.latitude,
              longitude: p.coords.longitude,
              accuracy: Number.isFinite(p.coords.accuracy) ? p.coords.accuracy : null,
            };
            lastFixRef.current = f;
            setMyFix(f);
          },
          () => undefined,
          { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 },
        );
        timerRef.current = window.setInterval(() => {
          if (lastFixRef.current) void push(lastFixRef.current);
        }, LIVE_LOCATION_PUSH_MS);
      },
      (err) => {
        setStarting(false);
        toast.error(
          err.code === err.PERMISSION_DENIED
            ? "Allow location access in your device settings to share where you are."
            : "We couldn't get your location. Try again outdoors.",
        );
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 },
    );
  }, [push]);

  // Leaving the chat stops sharing so a position never lingers by accident.
  useEffect(() => {
    return () => {
      if (watchRef.current != null || timerRef.current != null) {
        stop();
        void stopLiveLocation(chatId).catch(() => undefined);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);

  // Server says the window closed (or the server-side row expired) → reflect it.
  useEffect(() => {
    if (ctx && !ctx.available && sharing) stop();
  }, [ctx, sharing, stop]);

  if (!enabled || !ctx?.available) return null;

  const others = ctx.people.filter((p) => !p.is_me);
  const me = myFix;
  const now = Date.now();

  return (
    <div className="page-x pt-3" data-testid="live-location">
      <Card padding="md">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-card bg-soft-green text-primary flex items-center justify-center shrink-0">
            <Navigation className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold text-charcoal">Find each other</div>
            <p className="text-xs text-charcoal-muted mt-0.5">
              {sharing
                ? "Sharing your live location with this chat. It stops when you leave or 1 hour after the Meetup ends."
                : "Share where you are so the group can spot you. Only people in this chat can see it, and only around the Meetup time."}
            </p>
          </div>
        </div>

        <div className="mt-3 flex items-center gap-2">
          {sharing ? (
            <button
              type="button"
              onClick={() => void stopAndClear()}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-muted text-charcoal text-xs font-semibold"
            >
              Stop sharing
            </button>
          ) : (
            <button
              type="button"
              onClick={start}
              disabled={starting}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-primary text-primary-foreground text-xs font-semibold disabled:opacity-60"
            >
              {starting ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <LocateFixed className="w-4 h-4" aria-hidden />}
              Share my location
            </button>
          )}
          {others.length > 0 && (
            <span className="text-xs text-charcoal-muted">
              {others.length} {others.length === 1 ? "person" : "people"} sharing
            </span>
          )}
        </div>

        {others.length > 0 && (
          <ul className="mt-3 space-y-2">
            {others.map((p) => {
              const dist = me ? formatDistanceMeters(distanceMeters(me, p)) : null;
              return (
                <li key={p.id} className="flex items-center gap-2.5">
                  <UserAvatar name={p.display_name} src={p.avatar_url ?? undefined} size="sm" />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-charcoal truncate">{p.display_name}</div>
                    <div className="text-[11px] text-charcoal-muted">
                      {dist ? `${dist} · ` : ""}
                      {updatedAgoLabel(p.updated_at, now)}
                    </div>
                  </div>
                  <a
                    href={mapsUrlFor(p.latitude, p.longitude, p.display_name)}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open ${p.display_name}'s location in Maps`}
                    className="inline-flex items-center gap-1 h-8 px-2.5 rounded-full bg-soft-green text-primary text-[11px] font-semibold"
                  >
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden />
                    Maps
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

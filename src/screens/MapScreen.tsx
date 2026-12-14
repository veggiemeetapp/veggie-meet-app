import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useChallengeList } from "@/hooks/useChallenges";
import { ChallengeSpotlight } from "@/components/challenges/ChallengeSpotlight";
import { Link } from "react-router-dom";
import { Leaf, List, MapPin, Users, WifiOff } from "lucide-react";
import "mapbox-gl/dist/mapbox-gl.css";
import "maplibre-gl/dist/maplibre-gl.css";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import {
  fetchMemberMapData,
  type MemberMapMeetup,
  type MemberMapPlace,
} from "@/lib/memberMap";
import { fetchFeaturedPlaceIds } from "@/lib/mapLab";
import { fetchNearbyVeggiesByCity, type NearbyVeggie } from "@/lib/backend";
import { useAuth } from "@/hooks/useAuth";
import { useLocationContext } from "@/hooks/useLocation";
import { formatMeetupDate, formatTime12h } from "@/lib/format";
import { logAnalyticsEvent } from "@/lib/analytics";
import { UserAvatar } from "@/components/app/UserAvatar";
import { MeetupMapSheetContent } from "@/components/map/MeetupMapSheetContent";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import {
  meetupMarkerEmoji,
  placeStickerGroup,
  PLACE_STICKER_PLACEHOLDERS,
} from "@/lib/mapMarkers";
import { attachCoverImage, clusterMarkerElement, pointMarkerElement } from "@/lib/mapMarkerElements";
import { usePlaceCoverUrls } from "@/hooks/usePlacePhotos";
import { ProgressiveImage } from "@/components/app/ProgressiveImage";
import { CLASSIFICATION_LABEL, PLACE_CATEGORY_LABEL } from "@/lib/placeDetail";
import {
  CITY_OVERVIEW_ZOOM,
  CLUSTER_CONFIG,
  MAPBOX_PUBLIC_TOKEN,
  MAPBOX_STYLE,
  UNAUTHORIZED_FALLBACK_STYLE,
  directionsHref,
  nearbyVeggieCountLabel,
  normalizeFallbackGlyphUrl,
  prefersReducedMotion,
  veggieCountLabel,
  veggieEmptyCopy,
  webglSupported,
} from "@/lib/mapPrototype";

/**
 * The member-facing VeggieMeet Explore map, built from the founder-approved
 * WO-153C visual direction and available to every onboarded member.
 *
 * Scope guarantees:
 *  - PRODUCTION DATA ONLY. No fixtures, no density tools, no prototype chrome.
 *  - Explore is the primary home and bottom-navigation tab, with secondary
 *    shortcuts from Today and Community.
 *  - Privacy (WO-152 Option A) is unchanged: Veggies appear only in the
 *    city-level pill and sheet, never as markers. No coordinates, distance,
 *    presence or GPS permission are read for members.
 */

type Filter = "all" | "meetups" | "places" | "challenges";

type Selection =
  | { kind: "meetup"; item: MemberMapMeetup }
  | { kind: "place"; item: MemberMapPlace }
  | null;

type MapState = "loading" | "ready" | "error" | "unsupported";

const HCMC_CENTER: [number, number] = [106.7009, 10.7769];

interface PointFeature {
  type: "Feature";
  id: number;
  properties: Record<string, string | number | boolean>;
  geometry: { type: "Point"; coordinates: [number, number] };
}

function featureCollection(features: PointFeature[]) {
  return { type: "FeatureCollection" as const, features };
}

export default function MapScreen() {
  const { profile } = useAuth();
  const location = useLocationContext();
  const cityId = location.data?.selected_city?.id ?? null;
  const cityName = location.data?.selected_city?.name ?? "your city";
  const cityLat = location.data?.selected_city?.latitude ?? null;
  const cityLng = location.data?.selected_city?.longitude ?? null;

  const [filter, setFilter] = useState<Filter>("all");
  const [selection, setSelection] = useState<Selection>(null);
  const [veggiesOpen, setVeggiesOpen] = useState(false);
  const [mapState, setMapState] = useState<MapState>("loading");
  const [reloadKey, setReloadKey] = useState(0);
  const [styleMode, setStyleMode] = useState<"mapbox" | "fallback">(() =>
    MAPBOX_PUBLIC_TOKEN ? "mapbox" : "fallback",
  );
  const [offline, setOffline] = useState(
    typeof navigator !== "undefined" ? navigator.onLine === false : false,
  );

  useEffect(() => {
    logAnalyticsEvent("map_opened", {});
  }, []);

  useEffect(() => {
    const on = () => setOffline(false);
    const off = () => setOffline(true);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  const containerRef = useRef<HTMLDivElement | null>(null);
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const mapRef = useRef<any>(null);
  const mapEngineRef = useRef<any>(null);
  const markersRef = useRef<Record<string, any>>({});
  const onScreenRef = useRef<Record<string, any>>({});
  /* eslint-enable @typescript-eslint/no-explicit-any */
  const selectionIdRef = useRef<string | null>(null);

  const dataQ = useQuery({
    queryKey: ["member-map", cityId],
    queryFn: () => fetchMemberMapData(cityId as string),
    enabled: !!cityId,
    staleTime: 60_000,
  });

  const featuredQ = useQuery({
    queryKey: ["member-map-featured", cityId],
    queryFn: () => fetchFeaturedPlaceIds(cityId),
    enabled: !!cityId,
    staleTime: 60_000,
  });

  // Challenges (2026-12-10): the "Challenges" layer shows only places that
  // belong to an active trail in this city, flagged 🏁.
  const challengesQ = useChallengeList(cityId);
  const challengePlaceIds = useMemo(() => {
    const ids = new Set<string>();
    for (const c of challengesQ.data?.active ?? []) for (const id of c.place_ids ?? []) ids.add(id);
    return ids;
  }, [challengesQ.data]);

  const veggiesQ = useQuery({
    queryKey: ["member-map-veggies", cityId, profile?.id ?? null],
    queryFn: () => fetchNearbyVeggiesByCity(cityId as string, profile?.id as string, 24),
    enabled: !!cityId && !!profile?.id,
    staleTime: 60_000,
  });

  const center = useMemo<[number, number]>(
    () => (cityLng != null && cityLat != null ? [cityLng, cityLat] : HCMC_CENTER),
    [cityLat, cityLng],
  );

  const meetups = useMemo(() => dataQ.data?.meetups ?? [], [dataQ.data?.meetups]);
  const places = useMemo(() => dataQ.data?.places ?? [], [dataQ.data?.places]);

  const lookupRef = useRef<Record<string, Selection>>({});
  useEffect(() => {
    const next: Record<string, Selection> = {};
    meetups.forEach((m) => (next[`meetup:${m.id}`] = { kind: "meetup", item: m }));
    places.forEach((p) => (next[`place:${p.id}`] = { kind: "place", item: p }));
    places.forEach((p) => (next[`cplace:${p.id}`] = { kind: "place", item: p }));
    lookupRef.current = next;
  }, [meetups, places]);

  // Owner-managed cover photos for the places on the map. Markers are cached
  // DOM nodes, so covers that arrive after a marker was built are patched in.
  const placeIds = useMemo(() => places.map((p) => p.id), [places]);
  const placeCoversQ = usePlaceCoverUrls(placeIds);
  const placeCoversRef = useRef<Record<string, string>>({});
  useEffect(() => {
    const covers = placeCoversQ.data ?? {};
    placeCoversRef.current = covers;
    for (const [id, marker] of Object.entries(markersRef.current)) {
      if (!id.startsWith("place:")) continue;
      const url = covers[id.slice("place:".length)];
      if (!url) continue;
      const el = marker.getElement() as HTMLElement;
      if (el.querySelector("[data-place-cover]")) continue;
      const disc = el.querySelector<HTMLElement>("[data-marker-disc]") ?? el;
      attachCoverImage(disc, url, "placeCover");
      el.dataset.markerContent = "cover-or-emoji";
    }
  }, [placeCoversQ.data]);

  const meetupData = useMemo(
    () =>
      featureCollection(
        meetups.map((m, i) => ({
          type: "Feature" as const,
          id: i + 1,
          properties: {
            kind: "meetup",
            key: `meetup:${m.id}`,
            glyph: meetupMarkerEmoji(m.primary_interest_id),
            label: m.title,
          },
          geometry: {
            type: "Point" as const,
            coordinates: [m.longitude, m.latitude] as [number, number],
          },
        })),
      ),
    [meetups],
  );

  const featuredIds = useMemo(() => featuredQ.data ?? [], [featuredQ.data]);
  const placeData = useMemo(
    () =>
      featureCollection(
        places.map((p, i) => ({
          type: "Feature" as const,
          id: i + 1,
          properties: {
            kind: "place",
            key: `place:${p.id}`,
            glyph: PLACE_STICKER_PLACEHOLDERS[placeStickerGroup(p.category)],
            group: placeStickerGroup(p.category),
            label: p.name,
            featured: featuredIds.includes(p.id),
          },
          geometry: {
            type: "Point" as const,
            coordinates: [p.longitude, p.latitude] as [number, number],
          },
        })),
      ),
    [places, featuredIds],
  );
  const challengePlaceData = useMemo(
    () =>
      featureCollection(
        places
          .filter((p) => challengePlaceIds.has(p.id))
          .map((p, i) => ({
            type: "Feature" as const,
            id: i + 1,
            properties: {
              kind: "place",
              key: `cplace:${p.id}`,
              glyph: "🏁",
              group: placeStickerGroup(p.category),
              label: p.name,
              featured: true,
            },
            geometry: {
              type: "Point" as const,
              coordinates: [p.longitude, p.latitude] as [number, number],
            },
          })),
      ),
    [places, challengePlaceIds],
  );

  const select = useCallback((key: string) => {
    setSelection(lookupRef.current[key] ?? null);
    selectionIdRef.current = key;
  }, []);

  const updateMarkers = useCallback(() => {
    const map = mapRef.current;
    const mapEngine = mapEngineRef.current;
    if (!map || !mapEngine) return;
    const next: Record<string, unknown> = {};

    for (const src of ["vm-meetups", "vm-places"] as const) {
      if (!map.getSource(src) || !map.isSourceLoaded(src)) continue;
      const kind = src === "vm-meetups" ? "meetup" : "place";
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const features: any[] = map.querySourceFeatures(src);
      for (const f of features) {
        const coords = f.geometry.coordinates as [number, number];
        const props = f.properties ?? {};
        const isCluster = !!props.cluster;
        const id = isCluster ? `cluster:${kind}:${props.cluster_id}` : String(props.key);
        if (next[id]) continue;
        next[id] = true;
        let marker = markersRef.current[id];
        if (!marker) {
          const el = isCluster
            ? clusterMarkerElement(kind, Number(props.point_count), () => {
                const source = map.getSource(src);
                const easeToCluster = (zoom: number) => {
                  map.easeTo({
                    center: coords,
                    zoom,
                    duration: prefersReducedMotion() ? 0 : 400,
                  });
                };
                const expansion = source.getClusterExpansionZoom(
                  props.cluster_id,
                  (err: unknown, zoom: number) => !err && easeToCluster(zoom),
                );
                if (typeof expansion?.then === "function") {
                  expansion.then(easeToCluster).catch(() => {});
                }
              })
            : pointMarkerElement(
                kind,
                String(props.glyph),
                String(props.label),
                String(props.group ?? "other"),
                props.featured === true || props.featured === "true",
                false,
                kind === "meetup"
                  ? lookupRef.current[id]?.kind === "meetup"
                    ? lookupRef.current[id].item.cover_image_url
                    : null
                  : placeCoversRef.current[String(props.key).slice("place:".length)] ?? null,
                () => select(id),
              );
          marker = new mapEngine.Marker({ element: el }).setLngLat(coords);
          markersRef.current[id] = marker;
        }
        if (!onScreenRef.current[id]) marker.addTo(map);
      }
    }

    for (const id of Object.keys(onScreenRef.current)) {
      if (!next[id]) onScreenRef.current[id].remove();
    }
    const onScreen: Record<string, unknown> = {};
    for (const id of Object.keys(next)) onScreen[id] = markersRef.current[id];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    onScreenRef.current = onScreen as any;

    Object.entries(markersRef.current).forEach(([id, m]) => {
      const el = m.getElement() as HTMLElement;
      el.dataset.selected = String(id === selectionIdRef.current);
    });
  }, [select]);

  // ---- map lifecycle ----
  useEffect(() => {
    if (!webglSupported()) {
      setMapState("unsupported");
      return;
    }
    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;
    let resizeFrame: number | null = null;
    setMapState("loading");
    (async () => {
      try {
        const mod = (styleMode === "mapbox"
          ? await import("mapbox-gl")
          : await import("maplibre-gl")) as unknown as { default?: unknown };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const mapEngine = (mod.default ?? mod) as any;
        if (cancelled || !containerRef.current) return;
        mapEngineRef.current = mapEngine;
        if (styleMode === "mapbox") {
          mapEngine.accessToken = MAPBOX_PUBLIC_TOKEN;
        } else {
          mapEngine.setWorkerUrl(maplibreWorkerUrl);
        }
        const map = new mapEngine.Map({
          container: containerRef.current,
          style: styleMode === "mapbox" ? MAPBOX_STYLE : UNAUTHORIZED_FALLBACK_STYLE,
          center,
          zoom: CITY_OVERVIEW_ZOOM,
          attributionControl: true,
          transformRequest:
            styleMode === "fallback"
              ? (url: string) => ({ url: normalizeFallbackGlyphUrl(url) })
              : undefined,
          // No GeolocateControl: the Map never requests GPS permission.
        });
        mapRef.current = map;
        if (typeof ResizeObserver !== "undefined") {
          resizeObserver = new ResizeObserver(() => {
            if (resizeFrame != null) cancelAnimationFrame(resizeFrame);
            resizeFrame = requestAnimationFrame(() => {
              resizeFrame = null;
              if (!cancelled) map.resize();
            });
          });
          resizeObserver.observe(containerRef.current);
        }
        map.addControl(new mapEngine.NavigationControl({ showCompass: false }), "top-right");
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        map.on("error", (e: any) => {
          const status = e?.error?.status;
          const msg = String(e?.error?.message ?? "");
          if (
            (status === 401 ||
              status === 403 ||
              /401|403|Unauthorized|Forbidden|access token/i.test(msg)) &&
            styleMode === "mapbox"
          ) {
            setStyleMode("fallback");
            return;
          }
          // A basemap can report individual tile/sprite/glyph failures while
          // the style and our own markers remain usable. Do not replace the
          // whole Explore surface with a fatal error for a recoverable resource
          // request (the previous handler caused the blank screen seen in
          // production when one fallback tile failed).
          const resourceId = e?.sourceId ?? e?.source?.id ?? e?.tile?.tileID;
          if (resourceId || /tile|sprite|glyph|image/i.test(msg)) return;
          setMapState((s) => (s === "ready" ? s : "error"));
        });

        // `load` waits for every visible tile. `style.load` means the map can
        // already render and lets Explore become ready even if one remote tile
        // is slow or temporarily unavailable.
        map.on("style.load", () => {
          if (cancelled) return;
          map.resize();
          for (const src of ["vm-meetups", "vm-places"]) {
            map.addSource(src, {
              type: "geojson",
              data: featureCollection([]),
              ...CLUSTER_CONFIG,
            });
            map.addLayer({
              id: `${src}-hidden`,
              type: "circle",
              source: src,
              paint: { "circle-radius": 1, "circle-opacity": 0 },
            });
          }
          for (const layer of map.getStyle().layers ?? []) {
            if (layer.type === "symbol" && /poi|transit/i.test(layer.id)) {
              map.setLayoutProperty(layer.id, "visibility", "none");
            }
          }
          setMapState("ready");
          map.on("render", updateMarkers);
        });
      } catch {
        if (!cancelled) setMapState("error");
      }
    })();
    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      if (resizeFrame != null) cancelAnimationFrame(resizeFrame);
      Object.values(markersRef.current).forEach((m) => m.remove?.());
      markersRef.current = {};
      onScreenRef.current = {};
      mapRef.current?.remove?.();
      mapRef.current = null;
      mapEngineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey, styleMode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || mapState !== "ready") return;
    map.easeTo({ center, zoom: CITY_OVERVIEW_ZOOM, duration: prefersReducedMotion() ? 0 : 300 });
  }, [center, mapState]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || mapState !== "ready") return;
    map.getSource("vm-meetups")?.setData(filter === "places" || filter === "challenges" ? featureCollection([]) : meetupData);
    map.getSource("vm-places")?.setData(filter === "meetups" ? featureCollection([]) : filter === "challenges" ? challengePlaceData : placeData);
    updateMarkers();
  }, [filter, meetupData, placeData, challengePlaceData, mapState, updateMarkers]);

  useEffect(() => {
    if (!selection) selectionIdRef.current = null;
    updateMarkers();
  }, [selection, updateMarkers]);

  const veggies = veggiesQ.data ?? [];
  const visibleMeetups = filter === "places" || filter === "challenges" ? 0 : meetups.length;
  const visiblePlaces = filter === "meetups" ? 0 : filter === "challenges" ? challengePlaceIds.size : places.length;
  const cityEmpty = mapState === "ready" && !dataQ.isPending && visibleMeetups === 0 && visiblePlaces === 0;

  return (
    // `flex-1` fills the app shell above the bottom navigation.
    <main className="relative flex-1 min-h-[32rem] w-full overflow-hidden bg-muted" aria-label="VeggieMeet Explore map">
      <div className="absolute inset-0">
        <div ref={containerRef} data-testid="member-map-canvas" className="h-full w-full" />

        {mapState === "loading" && (
          <div aria-hidden data-testid="member-map-shimmer" className="image-shimmer absolute inset-0" />
        )}

        {mapState === "unsupported" && (
          <div className="absolute inset-0 grid place-items-center bg-card/95 p-6 text-center">
            <div>
              <p className="text-sm font-medium text-charcoal">This device can't display the map.</p>
              <Link
                to="/community"
                className="mt-3 inline-flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground"
              >
                View as list
              </Link>
            </div>
          </div>
        )}

        {(mapState === "error" || dataQ.isError) && mapState !== "unsupported" && (
          <div className="absolute inset-0 grid place-items-center bg-card/95 p-6 text-center">
            <div>
              <p className="text-sm font-medium text-charcoal">We couldn't load the map.</p>
              <div className="mt-3 flex justify-center gap-2">
                <Button
                  type="button"
                  onClick={() => {
                    setReloadKey((k) => k + 1);
                    dataQ.refetch();
                  }}
                  className="min-h-11 rounded-full px-5"
                >
                  Try again
                </Button>
                <Button asChild variant="outline" className="min-h-11 rounded-full px-5">
                  <Link to="/community">View as list</Link>
                </Button>
              </div>
            </div>
          </div>
        )}

      </div>

      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="pointer-events-auto inline-flex min-h-11 shrink-0 items-center rounded-full border border-border bg-card/95 px-4 text-base font-semibold text-charcoal shadow-md">
            Explore
          </h1>
          <Button
            type="button"
            variant="outline"
            onClick={() => setVeggiesOpen(true)}
            className="pointer-events-auto min-h-11 min-w-0 rounded-full border-primary/30 bg-card/95 px-4 text-charcoal shadow-md"
          >
            <Users className="shrink-0 text-primary" aria-hidden />
            <span className="truncate">{nearbyVeggieCountLabel(veggies.length)}</span>
            <span className="shrink-0" aria-hidden>›</span>
          </Button>
        </div>

        <div
          className="pointer-events-auto mt-2 flex max-w-full gap-1.5 overflow-x-auto no-scrollbar"
          role="group"
          aria-label="Map layers"
        >
          {(["all", "meetups", "places", ...(challengePlaceIds.size > 0 ? ["challenges" as const] : [])] as Filter[]).map((f) => (
            <Button
              key={f}
              type="button"
              size="sm"
              variant={filter === f ? "default" : "outline"}
              onClick={() => setFilter(f)}
              aria-pressed={filter === f}
              className={`min-h-10 shrink-0 rounded-full px-3.5 shadow-sm ${filter === f ? "" : "bg-card/95"}`}
            >
              {f === "all" ? "All" : f === "meetups" ? "Meetups" : f === "places" ? "Community Places" : "🏁 Challenges"}
            </Button>
          ))}
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-3 bottom-[max(1.75rem,env(safe-area-inset-bottom))] z-10 flex flex-col gap-3 sm:inset-x-5">
        {cityEmpty && (
          <div className="rounded-card border border-border bg-card/95 p-4 text-center shadow-md sm:mx-auto sm:w-96">
            <p className="text-sm text-charcoal">
              Nothing on the map in {cityName} yet. Community Places and Meetups appear here as they
              are published.
            </p>
          </div>
        )}
        {/* Challenges (2026-12-10): one animated popup for a Challenge the
            member has not joined yet; tap opens it, close remembers per device. */}
        {mapState === "ready" && (
          <ChallengeSpotlight profileId={profile?.id} active={challengesQ.data?.active} className="sm:mx-auto sm:w-96" />
        )}
        <div className="flex items-end justify-between gap-2">
          <Button
            asChild
            variant="outline"
            size="sm"
            className="pointer-events-auto rounded-full border-border bg-card/95 shadow-md"
          >
            <Link to="/community">
              <List aria-hidden /> View as list
            </Link>
          </Button>
          {offline && (
            <p className="pointer-events-auto max-w-64 rounded-card border border-warning-border bg-warning-soft p-3 text-xs text-warning-foreground shadow-md">
              <WifiOff className="mr-1 inline h-4 w-4" aria-hidden /> You're offline. The Community list
              may still contain recently loaded content.
            </p>
          )}
        </div>
      </div>

      <p className="sr-only" aria-live="polite">
        {dataQ.data
          ? `${visibleMeetups} Meetups and ${visiblePlaces} Community Places on the map.`
          : "Loading map data…"}
      </p>
      {styleMode === "fallback" && <p className="sr-only">The fallback basemap is active.</p>}

      {/* ---- Meetup / Place bottom sheet ---- */}
      <Sheet open={!!selection} onOpenChange={(o) => !o && setSelection(null)}>
        <SheetContent
          side="bottom"
          overlayClassName="bg-foreground/20"
          className="left-1/2 max-h-[58vh] w-full max-w-xl -translate-x-1/2 overflow-y-auto rounded-t-dialog pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-lg"
        >
          {selection?.kind === "meetup" && (
            <MeetupMapSheetContent
              title={selection.item.title}
              dateLabel={formatMeetupDate(selection.item.date)}
              timeLabel={formatTime12h(selection.item.start_time)}
              locationLabel={selection.item.location_name ?? "Location to be confirmed"}
              glyph={meetupMarkerEmoji(selection.item.primary_interest_id)}
              coverImageUrl={selection.item.cover_image_url}
              action={
                <Link
                  to={`/meetup/${selection.item.id}?from=map`}
                  className="inline-flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground"
                >
                  View Meetup
                </Link>
              }
            />
          )}
          {selection?.kind === "place" && (
            <div className="space-y-5">
              {/* 2026-11-22: same cover treatment as the Meetup sheet; the
                  owner-managed photo when one exists, category emoji otherwise. */}
              {placeCoversQ.data?.[selection.item.id] ? (
                <ProgressiveImage
                  src={placeCoversQ.data[selection.item.id]}
                  alt={`${selection.item.name} cover`}
                  containerClassName="aspect-[16/7] max-h-44 w-full rounded-card border-2 border-card shadow-lg ring-1 ring-border"
                  imageClassName="object-cover object-center"
                />
              ) : (
                <span
                  className="grid aspect-[16/7] max-h-44 w-full place-items-center overflow-hidden rounded-card border-2 border-card bg-primary-soft text-5xl shadow-lg ring-1 ring-border"
                  aria-hidden="true"
                >
                  {PLACE_STICKER_PLACEHOLDERS[placeStickerGroup(selection.item.category)]}
                </span>
              )}
              <div className="space-y-4">
                <SheetHeader className="space-y-2 pr-8 text-left">
                  <SheetTitle className="text-xl leading-snug sm:text-2xl">{selection.item.name}</SheetTitle>
                </SheetHeader>
                <dl className="grid gap-2.5 text-sm text-charcoal-muted">
                  <div className="flex items-center gap-3">
                    <Leaf className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                    <dd>
                      {PLACE_CATEGORY_LABEL[selection.item.category ?? ""] ?? "Place"}
                      {" · "}
                      {CLASSIFICATION_LABEL[selection.item.veggie_classification ?? ""] ??
                        (selection.item.veggie_classification ? "Veggie friendly" : "—")}
                    </dd>
                  </div>
                  <div className="flex items-start gap-3">
                    <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                    <dd>{selection.item.address ?? "—"}</dd>
                  </div>
                </dl>
                <div className="flex flex-wrap gap-2">
                  <Link
                    to={`/place/${selection.item.id}?from=map`}
                    className="inline-flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground"
                  >
                    View Place
                  </Link>
                  <a
                    href={directionsHref(
                      selection.item.name,
                      selection.item.latitude,
                      selection.item.longitude,
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center rounded-full border border-border px-5 text-sm font-medium text-charcoal"
                  >
                    Get directions
                  </a>
                </div>
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* ---- Veggies sheet: city-level only, no location of any kind ---- */}
      <Sheet open={veggiesOpen} onOpenChange={setVeggiesOpen}>
        <SheetContent
          side="bottom"
          overlayClassName="bg-foreground/20"
          className="left-1/2 max-h-[68vh] w-full max-w-xl -translate-x-1/2 overflow-y-auto rounded-t-dialog pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-lg"
        >
          <SheetHeader>
            <SheetTitle className="text-left">{veggieCountLabel(veggies.length, cityName)}</SheetTitle>
          </SheetHeader>
          {veggies.length === 0 ? (
            <p className="mt-2 text-sm text-charcoal-muted">{veggieEmptyCopy(cityName)}</p>
          ) : (
            <ul className="mt-2 divide-y divide-border">
              {veggies.map((v: NearbyVeggie) => (
                <li key={v.id} className="flex items-center gap-3 py-3">
                  <UserAvatar name={v.displayName} src={v.avatarUrl ?? undefined} seed={v.id} size="md" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-charcoal">{v.displayName}</p>
                    <p className="truncate text-xs text-charcoal-muted">
                      {v.presence === "here_now" ? (
                        <span className="font-medium text-primary">Here now</span>
                      ) : v.presence === "visiting" ? (
                        <span className="font-medium text-primary">Visiting</span>
                      ) : (
                        v.cityName ?? cityName
                      )}
                      {v.interests.length > 0 ? ` · ${v.interests.slice(0, 3).join(", ")}` : ""}
                    </p>
                  </div>
                  <Link
                    to={`/veggie/${v.id}?from=map`}
                    className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-medium text-charcoal"
                  >
                    View profile
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </SheetContent>
      </Sheet>
    </main>
  );
}

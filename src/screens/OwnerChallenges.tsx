import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Eye, EyeOff, Plus } from "lucide-react";
import { toast } from "sonner";
import { AppHeader, Card, PrimaryButton, SecondaryButton, TertiaryButton } from "@/components/app";
import { SegmentedTabs } from "@/components/app/SegmentedTabs";
import { IconButton } from "@/components/app";
import { useActiveCities } from "@/hooks/useLocation";
import { safeBack } from "@/lib/navigation";
import {
  challengeErrorMessage,
  challengeKeys,
  ownerFetchChallenges,
  ownerFetchPlaces,
  ownerFetchReports,
  ownerSetHidden,
  ownerUpsertChallenge,
  type ChallengeKind,
  type ChallengeStatus,
  type OwnerChallenge,
  type OwnerChallengePayload,
} from "@/lib/challenges";

type Tab = "challenges" | "reports";

const inputCls = "mt-1 w-full h-11 px-3 rounded-card border border-border bg-card text-sm text-charcoal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

interface FormState {
  id?: string;
  city_id: string;
  title: string;
  emoji: string;
  description: string;
  kind: ChallengeKind;
  status: ChallengeStatus;
  days_to_complete: string;
  ends_at: string;
  completion_points: string;
  place_ids: string[];
}

const blank = (cityId: string): FormState => ({
  city_id: cityId, title: "", emoji: "🥢", description: "", kind: "trail", status: "draft",
  days_to_complete: "30", ends_at: "", completion_points: "50", place_ids: [],
});

function fromChallenge(c: OwnerChallenge): FormState {
  return {
    id: c.id, city_id: c.city_id, title: c.title, emoji: c.emoji, description: c.description, kind: c.kind, status: c.status,
    days_to_complete: c.days_to_complete ? String(c.days_to_complete) : "",
    ends_at: c.ends_at ? c.ends_at.slice(0, 10) : "",
    completion_points: String(c.completion_points), place_ids: c.place_ids,
  };
}

function ChallengeForm({ initial, onDone }: { initial: FormState; onDone: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState<FormState>(initial);
  const [search, setSearch] = useState("");
  const cities = useActiveCities();
  const places = useQuery({ queryKey: challengeKeys.ownerPlaces(f.city_id), enabled: !!f.city_id, queryFn: () => ownerFetchPlaces(f.city_id) });
  const save = useMutation({
    mutationFn: (p: OwnerChallengePayload) => ownerUpsertChallenge(p),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["challenges"] });
      toast.success("Challenge saved.");
      onDone();
    },
    onError: (e) => toast.error(challengeErrorMessage(e)),
  });
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));
  const toggle = (id: string) => set("place_ids", f.place_ids.includes(id) ? f.place_ids.filter((x) => x !== id) : [...f.place_ids, id]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (places.data ?? []).filter((p) => !q || p.name.toLowerCase().includes(q) || (p.neighborhood ?? "").toLowerCase().includes(q));
  }, [places.data, search]);

  const submit = () => {
    if (f.title.trim().length < 3) return toast.error("Title needs at least 3 characters.");
    save.mutate({
      id: f.id, city_id: f.city_id, title: f.title.trim(), description: f.description.trim(), emoji: f.emoji.trim() || "🥗",
      kind: f.kind, status: f.status,
      days_to_complete: f.days_to_complete ? Number(f.days_to_complete) : null,
      ends_at: f.ends_at ? new Date(`${f.ends_at}T23:59:59`).toISOString() : null,
      completion_points: Number(f.completion_points) || 50,
      place_ids: f.kind === "trail" ? f.place_ids : [],
    });
  };

  return (
    <Card padding="lg" className="space-y-3" data-testid="challenge-form">
      <h2 className="text-sm font-semibold text-charcoal">{f.id ? "Edit Challenge" : "New Challenge"}</h2>
      <label className="block text-xs font-medium text-charcoal-muted">City
        <select className={inputCls} value={f.city_id} onChange={(e) => { set("city_id", e.target.value); set("place_ids", []); }}>
          <option value="">Choose…</option>
          {(cities.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <div className="grid grid-cols-[4.5rem_1fr] gap-2">
        <label className="block text-xs font-medium text-charcoal-muted">Emoji
          <input className={inputCls} value={f.emoji} onChange={(e) => set("emoji", e.target.value.slice(0, 8))} />
        </label>
        <label className="block text-xs font-medium text-charcoal-muted">Title
          <input className={inputCls} value={f.title} maxLength={60} onChange={(e) => set("title", e.target.value)} placeholder="Saigon Vegan Trail" />
        </label>
      </div>
      <label className="block text-xs font-medium text-charcoal-muted">Description
        <textarea className={`${inputCls} h-20 py-2`} value={f.description} maxLength={500} onChange={(e) => set("description", e.target.value)} placeholder="Visit 5 classics across 5 districts in 30 days." />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-xs font-medium text-charcoal-muted">Kind
          <select className={inputCls} value={f.kind} onChange={(e) => set("kind", e.target.value as ChallengeKind)}>
            <option value="trail">Trail (listed places)</option>
            <option value="starter">Starter (any 1 place)</option>
          </select>
        </label>
        <label className="block text-xs font-medium text-charcoal-muted">Status
          <select className={inputCls} value={f.status} onChange={(e) => set("status", e.target.value as ChallengeStatus)}>
            <option value="draft">Draft (hidden)</option>
            <option value="active">Active</option>
            <option value="archived">Archived</option>
          </select>
        </label>
        <label className="block text-xs font-medium text-charcoal-muted">Days to complete
          <input className={inputCls} inputMode="numeric" value={f.days_to_complete} onChange={(e) => set("days_to_complete", e.target.value.replace(/\D/g, ""))} placeholder="blank = no limit" />
        </label>
        <label className="block text-xs font-medium text-charcoal-muted">Ends on
          <input className={inputCls} type="date" value={f.ends_at} onChange={(e) => set("ends_at", e.target.value)} />
        </label>
        <label className="block text-xs font-medium text-charcoal-muted">Completion points
          <input className={inputCls} inputMode="numeric" value={f.completion_points} onChange={(e) => set("completion_points", e.target.value.replace(/\D/g, ""))} />
        </label>
      </div>
      {f.kind === "trail" && (
        <div>
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-charcoal-muted">Places ({f.place_ids.length} selected, in tap order)</span>
          </div>
          <input className={inputCls} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search places" />
          <ul className="mt-2 max-h-64 overflow-y-auto rounded-card border border-border divide-y divide-border">
            {places.isPending && f.city_id ? <li className="p-3 text-xs text-charcoal-muted">Loading…</li> : null}
            {filtered.map((p) => (
              <li key={p.id}>
                <label className={`flex items-center gap-2 px-3 py-2 text-sm ${p.has_coordinates ? "" : "opacity-50"}`}>
                  <input type="checkbox" checked={f.place_ids.includes(p.id)} onChange={() => toggle(p.id)} disabled={!p.has_coordinates} />
                  <span className="flex-1 min-w-0">
                    <span className="block truncate text-charcoal">{p.name}</span>
                    <span className="block text-[11px] text-charcoal-muted">{p.neighborhood ?? ""}{!p.has_coordinates ? " · no coordinates" : ""}</span>
                  </span>
                  {f.place_ids.includes(p.id) && <span className="text-[11px] text-primary font-semibold">#{f.place_ids.indexOf(p.id) + 1}</span>}
                </label>
              </li>
            ))}
            {!places.isPending && filtered.length === 0 && <li className="p-3 text-xs text-charcoal-muted">No verified places match.</li>}
          </ul>
        </div>
      )}
      <div className="flex gap-2 pt-1">
        <PrimaryButton onClick={submit} disabled={save.isPending || !f.city_id}>{save.isPending ? "Saving…" : "Save"}</PrimaryButton>
        <TertiaryButton onClick={onDone}>Cancel</TertiaryButton>
      </div>
    </Card>
  );
}

export default function OwnerChallenges() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("challenges");
  const [editing, setEditing] = useState<FormState | null>(null);
  const cities = useActiveCities();
  const list = useQuery({ queryKey: challengeKeys.ownerList, queryFn: ownerFetchChallenges });
  const reports = useQuery({ queryKey: challengeKeys.ownerReports, queryFn: ownerFetchReports, enabled: tab === "reports" });
  const hide = useMutation({
    mutationFn: ({ id, hidden }: { id: string; hidden: boolean }) => ownerSetHidden(id, hidden),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["challenges"] }),
    onError: (e) => toast.error(challengeErrorMessage(e)),
  });
  const defaultCity = useMemo(() => (cities.data ?? []).find((c) => /ho chi minh/i.test(c.name))?.id ?? cities.data?.[0]?.id ?? "", [cities.data]);

  useEffect(() => {
    if (editing && !editing.city_id && defaultCity) setEditing({ ...editing, city_id: defaultCity });
  }, [defaultCity, editing]);

  return (
    <div className="pb-16 animate-fade-in">
      <AppHeader
        left={<IconButton aria-label="Back" onClick={() => safeBack(navigate, "/you")}><ArrowLeft className="w-5 h-5" /></IconButton>}
        title="Challenges (owner)"
        subtitle="Create trails, review reported photos"
      />
      <div className="page-x pt-3 space-y-3">
        <SegmentedTabs<Tab>
          ariaLabel="Owner challenge sections"
          items={[{ key: "challenges", label: "Challenges", count: list.data?.length }, { key: "reports", label: "Reports", count: reports.data?.length }]}
          value={tab}
          onChange={setTab}
        />
        {tab === "challenges" && (
          <>
            {editing ? (
              <ChallengeForm initial={editing} onDone={() => setEditing(null)} />
            ) : (
              <SecondaryButton fullWidth onClick={() => setEditing(blank(defaultCity))}>
                <Plus className="w-4 h-4" aria-hidden /> New Challenge
              </SecondaryButton>
            )}
            {list.isPending ? <Card className="h-24 animate-pulse" /> : (list.data ?? []).map((c) => (
              <Card key={c.id} padding="md" className="flex items-start gap-3" data-testid="owner-challenge">
                <div className="w-10 h-10 rounded-card bg-soft-green flex items-center justify-center text-xl shrink-0" aria-hidden>{c.emoji}</div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-charcoal truncate">{c.title}</div>
                  <div className="text-[11px] text-charcoal-muted">
                    <span className={`font-semibold ${c.status === "active" ? "text-primary" : ""}`}>{c.status}</span> · {c.kind} · {c.city_name ?? "?"} · {c.place_count} places · {c.participants_count} joined · {c.completed_count} finished · {c.checkins_count} check-ins
                  </div>
                </div>
                <TertiaryButton size="sm" onClick={() => setEditing(fromChallenge(c))}>Edit</TertiaryButton>
              </Card>
            ))}
            {!list.isPending && (list.data ?? []).length === 0 && !editing && (
              <p className="text-xs text-charcoal-muted px-1">No Challenges yet. Start with "First Bite" (starter) and a 5-place trail in Ho Chi Minh City.</p>
            )}
          </>
        )}
        {tab === "reports" && (
          reports.isPending ? <Card className="h-24 animate-pulse" /> : (reports.data ?? []).length === 0 ? (
            <p className="text-xs text-charcoal-muted px-1">Nothing reported. Photos hidden by three reports or by you show here.</p>
          ) : (reports.data ?? []).map((r) => (
            <Card key={r.id} padding="md" className="flex items-start gap-3" data-testid="owner-report">
              <div className="w-16 h-16 rounded-card overflow-hidden bg-muted shrink-0">{r.thumb_data_url && <img src={r.thumb_data_url} alt="" className="w-full h-full object-cover" />}</div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-charcoal truncate">{r.display_name} · {r.place_name}</div>
                <div className="text-[11px] text-charcoal-muted">{r.reports} report{r.reports === 1 ? "" : "s"}{r.hidden ? ` · hidden (${r.hidden_reason ?? ""})` : " · visible"}</div>
                {r.reasons.filter(Boolean).length > 0 && <div className="text-xs text-charcoal mt-1">“{r.reasons.filter(Boolean).join("” · “")}”</div>}
                {r.caption && <div className="text-xs text-charcoal-muted mt-0.5">{r.caption}</div>}
              </div>
              <SecondaryButton size="sm" disabled={hide.isPending} onClick={() => hide.mutate({ id: r.id, hidden: !r.hidden })}>
                {r.hidden ? <><Eye className="w-3.5 h-3.5" aria-hidden /> Show</> : <><EyeOff className="w-3.5 h-3.5" aria-hidden /> Hide</>}
              </SecondaryButton>
            </Card>
          ))
        )}
      </div>
    </div>
  );
}

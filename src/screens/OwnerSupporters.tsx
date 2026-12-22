import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Leaf, Search } from "lucide-react";
import { toast } from "sonner";
import { AppHeader, Card, IconButton, PrimaryButton, SecondaryButton, UserAvatar } from "@/components/app";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { safeBack } from "@/lib/navigation";
import { memberSafeMessage } from "@/lib/errors";
import {
  formatSupporterDate,
  grantSupporter,
  listSupporters,
  revokeSupporter,
  searchMembersForOwner,
  type MemberSearchRow,
  type SupporterRow,
} from "@/lib/supporter";

const MONTH_OPTIONS = [1, 3, 6, 12];

/**
 * Owner-only Supporter operations: gift Supporter months to a member (testing,
 * thank-yous) and see who is currently a Supporter. Paid subscriptions will
 * appear here too once Stripe / Apple are connected; they can only be ended
 * through their provider.
 */
export default function OwnerSupporters() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [selected, setSelected] = useState<MemberSearchRow | SupporterRow | null>(null);
  const [months, setMonths] = useState(3);
  const [note, setNote] = useState("");
  const [mode, setMode] = useState<"grant" | "revoke">("grant");

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  const supportersQuery = useQuery({
    queryKey: ["owner-supporters"],
    queryFn: listSupporters,
    staleTime: 15_000,
  });

  const searchQuery = useQuery({
    queryKey: ["owner-member-search", debounced],
    enabled: debounced.length >= 2,
    queryFn: () => searchMembersForOwner(debounced, 10),
    staleTime: 15_000,
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["owner-supporters"] });
    qc.invalidateQueries({ queryKey: ["owner-member-search"] });
  };

  const grantM = useMutation({
    mutationFn: async () => {
      if (!selected) throw new Error("Pick a member first.");
      await grantSupporter(selected.profile_id, months, note.trim());
    },
    onSuccess: () => {
      toast.success(`${selected?.display_name ?? "Member"} is now a Supporter for ${months} month${months === 1 ? "" : "s"}.`);
      setSelected(null);
      setNote("");
      invalidate();
    },
    onError: (e) => toast.error(memberSafeMessage(e)),
  });

  const revokeM = useMutation({
    mutationFn: async () => {
      if (!selected) throw new Error("Pick a member first.");
      await revokeSupporter(selected.profile_id, note.trim());
    },
    onSuccess: () => {
      toast.success(`Supporter gift ended for ${selected?.display_name ?? "member"}.`);
      setSelected(null);
      setNote("");
      invalidate();
    },
    onError: (e) => toast.error(memberSafeMessage(e)),
  });

  const pick = (row: MemberSearchRow | SupporterRow, m: "grant" | "revoke") => {
    setSelected(row);
    setMode(m);
    setNote("");
  };

  const busy = grantM.isPending || revokeM.isPending;
  const supporters = supportersQuery.data?.items ?? [];

  return (
    <>
      <AppHeader
        left={
          <IconButton aria-label="Back" onClick={() => safeBack(navigate, "/you")}>
            <ArrowLeft className="w-5 h-5" />
          </IconButton>
        }
        title="Supporter operations"
        subtitle="Owner only"
      />

      <div className="px-5 pt-4 pb-28 space-y-6">
        <section aria-labelledby="sup-grant-h">
          <h2 id="sup-grant-h" className="text-sm font-semibold text-charcoal">
            Gift Supporter
          </h2>
          <p className="mt-1 text-xs text-charcoal-muted">
            Search a member by name, choose how many months, add an internal note. Months stack on top of any current
            Supporter period.
          </p>
          <div className="mt-3 relative">
            <Search className="w-4 h-4 text-charcoal-muted absolute left-3 top-1/2 -translate-y-1/2" aria-hidden />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Member name"
              aria-label="Search members"
              className="pl-9"
            />
          </div>
          {debounced.length >= 2 && (
            <ul className="mt-2 space-y-2" data-testid="owner-member-results">
              {searchQuery.isLoading ? (
                <li className="text-xs text-charcoal-muted">Searching…</li>
              ) : (searchQuery.data ?? []).length === 0 ? (
                <li className="text-xs text-charcoal-muted">No members match.</li>
              ) : (
                (searchQuery.data ?? []).map((m) => (
                  <li key={m.profile_id}>
                    <Card padding="sm" className="flex items-center gap-3">
                      <UserAvatar name={m.display_name} src={m.avatar_url ?? undefined} size="sm" />
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium text-charcoal truncate">{m.display_name}</div>
                        <div className="text-[11px] text-charcoal-muted">
                          {m.city_name ?? "No city"}
                          {m.is_supporter && m.supporter_until
                            ? ` · Supporter until ${formatSupporterDate(m.supporter_until)}`
                            : ""}
                        </div>
                      </div>
                      <SecondaryButton onClick={() => pick(m, "grant")} disabled={busy}>
                        Gift
                      </SecondaryButton>
                    </Card>
                  </li>
                ))
              )}
            </ul>
          )}

          {selected && (
            <Card variant="form" className="mt-3 space-y-3" data-testid="owner-supporter-form">
              <div className="flex items-center gap-3">
                <UserAvatar name={selected.display_name} src={selected.avatar_url ?? undefined} size="sm" />
                <div className="text-sm font-semibold text-charcoal truncate">{selected.display_name}</div>
              </div>
              {mode === "grant" && (
                <div>
                  <div className="text-xs font-medium text-charcoal mb-1.5">Months</div>
                  <div className="flex gap-2 flex-wrap">
                    {MONTH_OPTIONS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMonths(m)}
                        className={
                          "px-3 py-1.5 rounded-full text-xs font-medium border " +
                          (months === m
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-card text-charcoal border-border")
                        }
                        aria-pressed={months === m}
                      >
                        {m} {m === 1 ? "month" : "months"}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div>
                <label htmlFor="sup-note" className="text-xs font-medium text-charcoal">
                  Internal note (required)
                </label>
                <Textarea
                  id="sup-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={mode === "grant" ? "e.g. Beta tester thank-you" : "e.g. Test finished"}
                  rows={2}
                  maxLength={300}
                  className="mt-1"
                />
              </div>
              <div className="flex gap-2">
                <SecondaryButton onClick={() => setSelected(null)} disabled={busy}>
                  Cancel
                </SecondaryButton>
                {mode === "grant" ? (
                  <PrimaryButton onClick={() => grantM.mutate()} disabled={busy || note.trim().length === 0}>
                    {grantM.isPending ? "Saving…" : `Gift ${months} ${months === 1 ? "month" : "months"}`}
                  </PrimaryButton>
                ) : (
                  <PrimaryButton onClick={() => revokeM.mutate()} disabled={busy || note.trim().length === 0}>
                    {revokeM.isPending ? "Saving…" : "End Supporter gift"}
                  </PrimaryButton>
                )}
              </div>
            </Card>
          )}
        </section>

        <section aria-labelledby="sup-list-h">
          <h2 id="sup-list-h" className="text-sm font-semibold text-charcoal">
            Supporters
            {supportersQuery.data ? (
              <span className="ml-2 text-xs font-normal text-charcoal-muted">
                {supportersQuery.data.active_count} active
              </span>
            ) : null}
          </h2>
          {supportersQuery.isLoading ? (
            <p className="mt-2 text-xs text-charcoal-muted">Loading…</p>
          ) : supporters.length === 0 ? (
            <p className="mt-2 text-xs text-charcoal-muted">No Supporters yet.</p>
          ) : (
            <ul className="mt-3 space-y-2" data-testid="owner-supporter-list">
              {supporters.map((s) => (
                <li key={s.profile_id}>
                  <Card padding="sm" className="flex items-center gap-3">
                    <UserAvatar name={s.display_name} src={s.avatar_url ?? undefined} size="sm" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-sm font-medium text-charcoal truncate">{s.display_name}</span>
                        {s.active && <Leaf className="w-3 h-3 text-primary shrink-0" aria-label="Active" />}
                      </div>
                      <div className="text-[11px] text-charcoal-muted">
                        {s.active ? "Until " : "Ended "}
                        {formatSupporterDate(s.supporter_until) ?? "—"}
                        {s.provider ? ` · ${s.provider}${s.plan ? ` / ${s.plan}` : ""}` : ""}
                      </div>
                    </div>
                    {s.active && s.provider === "manual" ? (
                      <SecondaryButton onClick={() => pick(s, "revoke")} disabled={busy}>
                        End
                      </SecondaryButton>
                    ) : (
                      <SecondaryButton onClick={() => pick(s, "grant")} disabled={busy}>
                        Gift
                      </SecondaryButton>
                    )}
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

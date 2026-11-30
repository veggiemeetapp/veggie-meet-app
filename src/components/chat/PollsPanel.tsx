import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BarChart3, Check, Lock, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useRealtimeEpoch } from "@/hooks/useRealtimeEpoch";
import { memberSafeMessage } from "@/lib/errors";
import {
  closeChatPoll,
  createChatPoll,
  fetchChatPolls,
  POLL_MAX_OPTIONS,
  POLL_OPTION_MAX,
  POLL_QUESTION_MAX,
  pollsKey,
  voteChatPoll,
  type ChatPoll,
  type ChatPolls,
  type PollScope,
} from "@/lib/chatPolls";
import { cn } from "@/lib/utils";

/**
 * Polls strip for a group chat (meetup or city): open polls first, one tap to
 * vote (tap again to take it back), creator/host can close, "New poll"
 * dialog. Vote counts refresh over realtime on chat_polls.
 */
export function PollsPanel({ scope, scopeId, onCreated }: { scope: PollScope; scopeId: string; onCreated?: () => void }) {
  const qc = useQueryClient();
  const key = pollsKey(scope, scopeId);
  const q = useQuery({ queryKey: key, queryFn: () => fetchChatPolls(scope, scopeId), staleTime: 15_000 });
  const [createOpen, setCreateOpen] = useState(false);
  const [showClosed, setShowClosed] = useState(false);

  const realtimeEpoch = useRealtimeEpoch();
  useEffect(() => {
    const channel = supabase
      .channel(`polls:${scope}:${scopeId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_polls", filter: `scope_id=eq.${scopeId}` }, () => {
        qc.invalidateQueries({ queryKey: key });
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, scopeId, qc, realtimeEpoch]);

  const patch = (poll: ChatPoll) =>
    qc.setQueryData<ChatPolls>(key, (prev) =>
      prev ? { ...prev, polls: prev.polls.map((p) => (p.id === poll.id ? poll : p)) } : prev,
    );

  const vote = useMutation({
    mutationFn: ({ poll, index }: { poll: ChatPoll; index: number | null }) => voteChatPoll(poll.id, index),
    onMutate: ({ poll, index }) => {
      // Optimistic: move my vote.
      const options = poll.options.map((o, i) => ({
        ...o,
        votes: o.votes - (poll.my_vote === i ? 1 : 0) + (index === i ? 1 : 0),
      }));
      const total = poll.total_votes - (poll.my_vote !== null ? 1 : 0) + (index !== null ? 1 : 0);
      patch({ ...poll, options, total_votes: total, my_vote: index });
    },
    onSuccess: patch,
    onError: (e) => {
      qc.invalidateQueries({ queryKey: key });
      toast.error(memberSafeMessage(e));
    },
  });

  const close = useMutation({
    mutationFn: (poll: ChatPoll) => closeChatPoll(poll.id),
    onSuccess: patch,
    onError: (e) => toast.error(memberSafeMessage(e)),
  });

  const polls = q.data?.polls ?? [];
  const canPost = q.data?.can_post === true;
  const open = polls.filter((p) => !p.closed_at);
  const closed = polls.filter((p) => !!p.closed_at);
  if (!q.data || (polls.length === 0 && !canPost)) return null;

  return (
    <section className="page-x pt-3 space-y-2" aria-label="Polls">
      {open.map((p) => (
        <PollCard key={p.id} poll={p} canVote={canPost} onVote={(i) => vote.mutate({ poll: p, index: i })} onClose={() => close.mutate(p)} />
      ))}
      {showClosed && closed.map((p) => <PollCard key={p.id} poll={p} canVote={false} onVote={() => undefined} onClose={() => undefined} />)}
      <div className="flex items-center gap-3">
        {canPost && (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary px-3 py-1.5 rounded-full bg-soft-green/60 hover:bg-soft-green"
          >
            <BarChart3 className="w-3.5 h-3.5" aria-hidden />
            New poll
          </button>
        )}
        {closed.length > 0 && (
          <button type="button" onClick={() => setShowClosed((v) => !v)} className="text-xs text-charcoal-muted underline-offset-2 hover:underline">
            {showClosed ? "Hide closed polls" : `${closed.length} closed ${closed.length === 1 ? "poll" : "polls"}`}
          </button>
        )}
      </div>
      <CreatePollDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreate={async (question, options) => {
          const poll = await createChatPoll(scope, scopeId, question, options);
          qc.setQueryData<ChatPolls>(key, (prev) => (prev ? { ...prev, polls: [poll, ...prev.polls] } : prev));
          onCreated?.();
        }}
      />
    </section>
  );
}

function PollCard({ poll, canVote, onVote, onClose }: { poll: ChatPoll; canVote: boolean; onVote: (i: number | null) => void; onClose: () => void }) {
  const closed = !!poll.closed_at;
  const by = poll.created_by.display_name?.split(/\s+/)[0] ?? "Someone";
  return (
    <div className={cn("rounded-card border border-border/60 bg-card p-3", closed && "opacity-80")} data-testid="poll-card">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-charcoal">{poll.question}</div>
          <div className="text-[11px] text-charcoal-muted mt-0.5">
            {closed ? "Closed · " : ""}
            {poll.total_votes} {poll.total_votes === 1 ? "vote" : "votes"} · by {poll.is_mine ? "you" : by}
          </div>
        </div>
        {poll.can_close && !closed && (
          <button type="button" onClick={onClose} aria-label="Close poll" className="w-8 h-8 rounded-full flex items-center justify-center text-charcoal-muted hover:bg-muted">
            <Lock className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      <ul className="mt-2 space-y-1.5">
        {poll.options.map((o, i) => {
          const pct = poll.total_votes > 0 ? Math.round((o.votes / poll.total_votes) * 100) : 0;
          const mine = poll.my_vote === i;
          return (
            <li key={i}>
              <button
                type="button"
                disabled={!canVote || closed}
                onClick={() => onVote(mine ? null : i)}
                aria-pressed={mine}
                className={cn(
                  "relative w-full overflow-hidden rounded-xl border text-left text-sm px-3 py-2 transition-colors disabled:cursor-default",
                  mine ? "border-primary" : "border-border/60",
                )}
              >
                <span className="absolute inset-y-0 left-0 bg-soft-green/70" style={{ width: `${pct}%` }} aria-hidden />
                <span className="relative flex items-center gap-2">
                  {mine && <Check className="w-3.5 h-3.5 text-primary shrink-0" aria-label="Your vote" />}
                  <span className="flex-1 min-w-0 truncate text-charcoal">{o.label}</span>
                  <span className="text-[11px] text-charcoal-muted tabular-nums">
                    {o.votes} · {pct}%
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function CreatePollDialog({
  open,
  onOpenChange,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCreate: (question: string, options: string[]) => Promise<void>;
}) {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState<string[]>(["", ""]);
  const [busy, setBusy] = useState(false);
  const clean = options.map((o) => o.trim()).filter(Boolean);
  const distinct = new Set(clean.map((o) => o.toLowerCase())).size;
  const valid = question.trim().length > 0 && question.trim().length <= POLL_QUESTION_MAX && distinct >= 2 && clean.every((o) => o.length <= POLL_OPTION_MAX);

  const reset = () => {
    setQuestion("");
    setOptions(["", ""]);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (busy) return;
        onOpenChange(o);
        if (!o) reset();
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>New poll</DialogTitle>
          <DialogDescription>Everyone in this chat can vote once and change their mind.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!valid || busy) return;
            setBusy(true);
            try {
              await onCreate(question.trim(), clean);
              onOpenChange(false);
              reset();
            } catch (err) {
              toast.error(memberSafeMessage(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={POLL_QUESTION_MAX}
            placeholder="Where should we eat?"
            aria-label="Poll question"
            autoFocus
            className="w-full h-11 rounded-control border border-border bg-card px-3 text-base text-charcoal placeholder:text-charcoal-muted focus:outline-none focus:ring-2 focus:ring-ring"
          />
          <div className="space-y-2">
            {options.map((o, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  value={o}
                  onChange={(e) => setOptions((prev) => prev.map((x, j) => (j === i ? e.target.value : x)))}
                  maxLength={POLL_OPTION_MAX}
                  placeholder={`Option ${i + 1}`}
                  aria-label={`Option ${i + 1}`}
                  className="flex-1 h-10 rounded-control border border-border bg-card px-3 text-sm text-charcoal placeholder:text-charcoal-muted focus:outline-none focus:ring-2 focus:ring-ring"
                />
                {options.length > 2 && (
                  <button
                    type="button"
                    onClick={() => setOptions((prev) => prev.filter((_, j) => j !== i))}
                    aria-label={`Remove option ${i + 1}`}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-charcoal-muted hover:bg-muted"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
            {options.length < POLL_MAX_OPTIONS && (
              <button type="button" onClick={() => setOptions((prev) => [...prev, ""])} className="inline-flex items-center gap-1 text-xs font-semibold text-primary">
                <Plus className="w-3.5 h-3.5" aria-hidden />
                Add option
              </button>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid || busy}>
              {busy ? "Starting…" : "Start poll"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default PollsPanel;

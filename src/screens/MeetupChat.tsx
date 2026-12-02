import { memberSafeMessage } from "@/lib/errors";
import { useUnsavedWork } from "@/lib/unsavedWork";
import { safeBack } from "@/lib/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Send,
  Calendar,
  Clock,
  MapPin,
  Users,
  EyeOff,
  MoreVertical,
  Pencil,
  Trash2,
  Loader2,
  Reply,
  Forward,
  X,
} from "lucide-react";
import { AppHeader, Card, UserAvatar, BackButton } from "@/components/app";
import { ProfilePeekSheet } from "@/components/profile/ProfilePeekSheet";
import { PollsPanel } from "@/components/chat/PollsPanel";
import { LiveLocationPanel } from "@/components/chat/LiveLocationPanel";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  formatMeetupDate,
  formatTime12h,
  formatMeetupTimeRange,
} from "@/lib/format";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { isUuid } from "@/lib/backend";
import { toast } from "@/hooks/use-toast";
import { useSendToken } from "@/hooks/useSendToken";
import {
  fetchInbox,
  MESSAGE_DELETED_LABEL,
  MESSAGE_MAX,
  sendDirectMessage,
  type DMInboxItem,
} from "@/lib/directMessages";
import {
  buildForwardedMeetupMessage,
  buildMeetupReplyBody,
  meetupReplyPrefix,
} from "@/lib/chatMessageActions";
import {
  fetchMeetupChatContext,
  fetchMeetupChatSnapshot,
  fetchMeetupChatThread,
  sendMeetupChatMessage,
  editMeetupChatMessage,
  deleteMeetupChatMessage,
  isDeletedChatMessage,
  postBlockedCopy,
  CHAT_MESSAGE_MAX,
  MEETUP_CHAT_TIMEOUT_MESSAGE,
  type ChatMessage,
  type MeetupChatContext,
  type MeetupChatSnapshot,
} from "@/lib/meetupChat";
import {
  ReactionPills,
  AddReactionButton,
} from "@/components/chat/MessageReactions";
import {
  optimisticToggle,
  reactionName,
  toggleMeetupMessageReaction,
} from "@/lib/chatReactions";
import { messageRowAlignment } from "@/lib/chatMessageLayout";
import { useRealtimeEpoch } from "@/hooks/useRealtimeEpoch";

/** WO-137: message-specific accessible name for reaction controls. */
function reactionMessageLabel(m: ChatMessage, isMe: boolean): string {
  const time = new Date(m.created_at).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  return isMe
    ? `your message sent ${time}`
    : `message from ${m.sender_name ?? "a Veggie"} sent ${time}`;
}



export default function MeetupChat() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { profile, loading: authLoading } = useAuth();
  const isDb = !!id && isUuid(id);
  const qc = useQueryClient();
  const chatKey = useMemo(
    () => ["meetup-chat", id ?? null, profile?.id ?? null] as const,
    [id, profile?.id],
  );

  // The snapshot is scoped to both the chat and signed-in profile so cached
  // member-only content can never cross accounts. A cached snapshot renders
  // immediately on repeat visits while an always-on-mount background refresh
  // catches messages that arrived while this screen was closed.
  const chatQuery = useQuery<MeetupChatSnapshot>({
    queryKey: chatKey,
    enabled: isDb && !!profile?.id && !authLoading,
    queryFn: () => fetchMeetupChatSnapshot(id!),
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: false,
  });

  const [context, setContext] = useState<MeetupChatContext | null>(
    () => chatQuery.data?.context ?? null,
  );
  const [messages, setMessages] = useState<ChatMessage[]>(
    () => chatQuery.data?.messages ?? [],
  );
  const [hasMore, setHasMore] = useState(
    () => chatQuery.data?.hasMore ?? false,
  );
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const composerRef = useRef<HTMLInputElement | null>(null);
  const [replyTarget, setReplyTarget] = useState<ChatMessage | null>(null);
  const [forwardTarget, setForwardTarget] = useState<ChatMessage | null>(null);
  const [forwardOptions, setForwardOptions] = useState<DMInboxItem[]>([]);
  const [loadingForwardOptions, setLoadingForwardOptions] = useState(false);
  const [forwardingConversationId, setForwardingConversationId] = useState<string | null>(null);
  const [forwardError, setForwardError] = useState<string | null>(null);
  const forwardRequestIdRef = useRef(0);
  const forwardTriggerIdRef = useRef<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  // WO-083: idempotency token so an ambiguous retry cannot duplicate a post.
  const sendToken = useSendToken();
  // WO-136: author-only edit/delete state.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");

  // WO-145: an unsent message (new or in-place edit) blocks a silent reload.
  useUnsavedWork(
    "meetup-chat",
    "composer",
    draft.trim().length > 0 || editDraft.trim().length > 0,
  );
  const [savingEdit, setSavingEdit] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ChatMessage | null>(null);
  // DEF-136A-02: remembers the originating menu for focus restoration.
  const deleteTriggerIdRef = useRef<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [mutationStatus, setMutationStatus] = useState("");
  // Tap a sender's avatar or name → quick profile popup (connect / message / block).
  const [peekProfileId, setPeekProfileId] = useState<string | null>(null);


  const mergeMessages = useCallback((incoming: ChatMessage[]) => {
    setMessages((prev) => {
      const map = new Map(prev.map((m) => [m.id, m]));
      for (const m of incoming) map.set(m.id, m);
      return [...map.values()].sort((a, b) =>
        a.created_at === b.created_at
          ? a.id.localeCompare(b.id)
          : a.created_at.localeCompare(b.created_at),
      );
    });
  }, []);

  // Hydrate local, mutation-friendly state whenever the cached/background
  // snapshot changes. On a cache hit the state initializers above avoid even a
  // one-frame empty state.
  useLayoutEffect(() => {
    const snapshot = chatQuery.data;
    if (!snapshot) return;
    setContext(snapshot.context);
    setMessages(snapshot.messages);
    setHasMore(snapshot.hasMore);
  }, [chatQuery.data]);

  // Keep the cached snapshot aligned with sends, edits, deletes, reactions,
  // pagination and realtime merges performed against local screen state.
  const hasChatCache = !!chatQuery.data;
  useEffect(() => {
    if (!hasChatCache || !context) return;
    qc.setQueryData<MeetupChatSnapshot>(chatKey, (cached) => {
      if (!cached) return cached;
      if (
        cached.context === context &&
        cached.messages === messages &&
        cached.hasMore === hasMore
      ) {
        return cached;
      }
      return { context, messages, hasMore };
    });
  }, [chatKey, context, hasChatCache, hasMore, messages, qc]);

  // Realtime: RLS-scoped inserts for this chat. Re-read the row via the RPC
  // page so blocking suppression and sender identity stay server-derived.
  // WO-136: UPDATEs (edits and deletions) converge the same way.
  // WO-145R — re-subscribe once when a cancelled update restores live updates.
  const realtimeEpoch = useRealtimeEpoch();
  useEffect(() => {
    if (!isDb || !id || authLoading || !context?.can_read) return;
    const refresh = () => {
      fetchMeetupChatThread(id)
        .then((page) => mergeMessages(page.messages))
        .catch(() => undefined);
    };
    const channel = supabase
      .channel(`meetup-chat:${id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: `chat_id=eq.${id}` },
        refresh,
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "messages", filter: `chat_id=eq.${id}` },
        refresh,
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [id, isDb, authLoading, context?.can_read, mergeMessages, realtimeEpoch]);


  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  const meetup = context?.meetup;
  const canPost = !!context?.can_post;
  const blockedCopy = useMemo(
    () => postBlockedCopy(context?.post_block_reason ?? null),
    [context?.post_block_reason],
  );
  const replyIsOwn = !!(
    replyTarget &&
    (replyTarget.is_mine ||
      (!!profile?.id && replyTarget.sender_id === profile.id))
  );
  const replyDisplayAuthor = replyTarget
    ? replyIsOwn
      ? "yourself"
      : replyTarget.sender_name ?? "a Veggie"
    : "";
  const replySourceAuthor = replyTarget
    ? replyTarget.sender_name ??
      (replyIsOwn ? profile?.display_name ?? "the host" : "a Veggie")
    : "";
  const replyPrefix = useMemo(
    () =>
      replyTarget
        ? meetupReplyPrefix(replySourceAuthor, replyTarget.body ?? "")
        : "",
    [replySourceAuthor, replyTarget],
  );
  const replyDraftMax = Math.max(0, CHAT_MESSAGE_MAX - replyPrefix.length);
  const replyDraftTooLong = draft.trim().length > replyDraftMax;

  const loadOlder = async () => {
    if (!id || messages.length === 0 || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const first = messages[0];
      const page = await fetchMeetupChatThread(id, {
        createdAt: first.created_at,
        id: first.id,
      });
      mergeMessages(page.messages);
      setHasMore(page.has_more);
    } catch {
      /* keep current view */
    } finally {
      setLoadingOlder(false);
    }
  };

  /* -------- WO-136: edit / delete own group messages -------- */

  const startReply = (m: ChatMessage) => {
    setReplyTarget(m);
    requestAnimationFrame(() => composerRef.current?.focus());
  };

  const startEdit = (m: ChatMessage) => {
    setReplyTarget(null);
    setEditingId(m.id);
    setEditDraft(m.body ?? "");
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditDraft("");
  };

  const saveEdit = async () => {
    const mid = editingId;
    if (!mid || savingEdit) return;
    const trimmed = editDraft.trim();
    if (!trimmed || trimmed.length > CHAT_MESSAGE_MAX) return;
    setSavingEdit(true);
    try {
      const saved = await editMeetupChatMessage(mid, trimmed);
      mergeMessages([saved]);
      cancelEdit();
      setMutationStatus("Message edited.");
    } catch (err) {
      // Editor stays open with the draft; the bubble keeps server truth.
      toast({
        title: "Message not updated",
        description: memberSafeMessage(err),
        variant: "destructive",
      });
    } finally {
      setSavingEdit(false);
    }
  };

  /* -------- WO-137: emoji reactions (server-authoritative) -------- */
  const toggleReaction = async (m: ChatMessage, emoji: string) => {
    const previous = m.reactions ?? [];
    setMessages((list) =>
      list.map((x) =>
        x.id === m.id ? { ...x, reactions: optimisticToggle(previous, emoji) } : x,
      ),
    );
    try {
      const res = await toggleMeetupMessageReaction(m.id, emoji);
      setMessages((list) =>
        list.map((x) => (x.id === m.id ? { ...x, reactions: res.reactions } : x)),
      );
      setMutationStatus(
        `${reactionName(emoji)} reaction ${res.reacted ? "added" : "removed"}.`,
      );
    } catch (err) {
      // Rollback to the last known server truth.
      setMessages((list) =>
        list.map((x) => (x.id === m.id ? { ...x, reactions: previous } : x)),
      );
      toast({
        title: "Reaction not saved",
        description: memberSafeMessage(err),
        variant: "destructive",
      });
    }
  };

  const confirmDelete = async () => {

    const target = deleteTarget;
    if (!target || deleting) return;
    setDeleting(true);
    try {
      const saved = await deleteMeetupChatMessage(target.id);
      mergeMessages([saved]);
      if (editingId === target.id) cancelEdit();
      setDeleteTarget(null);
      setMutationStatus("Message deleted.");
    } catch (err) {
      toast({
        title: "Message not deleted",
        description: memberSafeMessage(err),
        variant: "destructive",
      });
    } finally {
      setDeleting(false);
    }
  };

  const closeForward = () => {
    forwardRequestIdRef.current += 1;
    setForwardTarget(null);
    setForwardOptions([]);
    setForwardError(null);
    setLoadingForwardOptions(false);
  };

  const loadForwardOptions = (m: ChatMessage) => {
    const requestId = ++forwardRequestIdRef.current;
    setForwardTarget(m);
    setForwardOptions([]);
    setForwardError(null);
    setLoadingForwardOptions(true);
    void fetchInbox()
      .then((items) => {
        if (requestId !== forwardRequestIdRef.current) return;
        setForwardOptions(items);
      })
      .catch((err) => {
        if (requestId !== forwardRequestIdRef.current) return;
        setForwardError(memberSafeMessage(err));
      })
      .finally(() => {
        if (requestId === forwardRequestIdRef.current) {
          setLoadingForwardOptions(false);
        }
      });
  };

  const forwardToConversation = async (destination: DMInboxItem) => {
    const target = forwardTarget;
    if (!target || forwardingConversationId) return;
    const isMine =
      target.is_mine || (!!profile?.id && target.sender_id === profile.id);
    const author =
      target.sender_name ??
      (isMine ? profile?.display_name ?? "the host" : "a Veggie");
    const body = buildForwardedMeetupMessage(
      author,
      target.body ?? "",
      MESSAGE_MAX,
    );
    setForwardingConversationId(destination.conversationId);
    try {
      const token = globalThis.crypto?.randomUUID?.() ?? null;
      await sendDirectMessage(destination.conversationId, body, token);
      setMutationStatus(`Message forwarded to ${destination.other.firstName}.`);
      toast({
        title: "Message forwarded",
        description: `Sent to ${destination.other.firstName}.`,
      });
      closeForward();
    } catch (err) {
      toast({
        title: "Message not forwarded",
        description: memberSafeMessage(err),
        variant: "destructive",
      });
    } finally {
      setForwardingConversationId(null);
    }
  };



  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const plainBody = draft.trim();
    if (!plainBody || !id || !canPost || sending || replyDraftTooLong) return;
    const body = replyTarget
      ? buildMeetupReplyBody(
          replySourceAuthor,
          replyTarget.body ?? "",
          plainBody,
          CHAT_MESSAGE_MAX,
        )
      : plainBody;
    setSending(true);
    try {
      const saved = await sendMeetupChatMessage(id, body, sendToken.tokenFor(body));
      sendToken.clear();
      setDraft("");
      setReplyTarget(null);
      mergeMessages([saved]);
    } catch (err) {
      toast({
        title: "Message not sent",
        description: memberSafeMessage(err),
        variant: "destructive",
      });
      const ctx = await fetchMeetupChatContext(id).catch(() => null);
      if (ctx) setContext(ctx);
    } finally {
      setSending(false);
    }
  };

  const hasCachedChat = !!chatQuery.data || !!context;
  const loadingChat =
    authLoading ||
    (!hasCachedChat && (chatQuery.isPending || chatQuery.isFetching));
  const loadError = !context?.can_read
    ? context
      ? "This chat is only open to Veggies going to this Meetup."
      : chatQuery.error instanceof Error &&
          chatQuery.error.message === MEETUP_CHAT_TIMEOUT_MESSAGE
        ? "Chat is taking longer than expected. Check your connection and try again."
        : chatQuery.error
          ? memberSafeMessage(chatQuery.error)
          : null
    : null;

  if (isDb && loadingChat) {
    return (
      <div className="flex flex-col min-h-dvh" aria-busy="true">
        <AppHeader
          title="Meetup chat"
          left={<BackButton fallback="/chats" />}
        />
        <div
          className="flex-1 flex items-center justify-center"
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center gap-2 text-sm font-medium text-charcoal-muted">
            <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
            <span>Loading chat…</span>
          </div>
        </div>
      </div>
    );
  }

  if (!isDb || loadError || !context) {
    return (
      <div className="flex flex-col min-h-dvh">
        <AppHeader
          title="Meetup chat"
          left={
            <BackButton fallback="/chats" />
          }
        />
        <div className="flex-1 flex flex-col items-center justify-center px-8 text-center gap-3">
          <p className="text-charcoal font-medium">
            {loadError ??
              "This chat isn't available. You may need to join the Meetup first."}
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => void chatQuery.refetch()}
              className="text-sm font-semibold text-primary px-4 py-2 rounded-full bg-soft-green/50"
            >
              Try again
            </button>
            <button
              onClick={() => navigate("/")}
              className="text-sm font-semibold text-charcoal-muted px-4 py-2"
            >
              Back to Explore
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    // WO-093 DEF-093-03: dynamic-viewport shell so the group composer stays
    // reachable while the virtual keyboard is open (see DirectMessage).
    <div className="app-viewport flex flex-col bg-muted/20">

      <AppHeader
        title={meetup?.title ?? "Meetup chat"}
        subtitle={
          meetup
            ? `${formatMeetupDate(meetup.date)} · ${formatTime12h(meetup.start_time.slice(0, 5))}`
            : undefined
        }
        left={
          <BackButton fallback="/chats" />
        }
      />

      {meetup && (
        <div className="page-x pt-3">
          <Card padding="md" className="bg-soft-green/40 border-primary/20">
            <div className="text-[11px] font-semibold text-primary uppercase tracking-wider">
              Pinned
            </div>
            <div className="mt-1 text-sm font-semibold text-charcoal">
              {context.post_block_reason === "cancelled"
                ? "This Meetup was cancelled."
                : context.post_block_reason === "completed"
                  ? `This Meetup happened ${formatMeetupDate(meetup.date).toLowerCase()}.`
                  : context.post_block_reason === "archived"
                    ? `This Meetup wrapped up on ${formatMeetupDate(meetup.date)}.`
                    : `See everyone ${formatMeetupDate(meetup.date).toLowerCase()} at ${formatTime12h(meetup.start_time.slice(0, 5))}.`}
            </div>

            <div className="mt-2 space-y-1.5 text-xs text-charcoal">
              <div className="flex items-center gap-2">
                <Calendar className="w-3.5 h-3.5 text-primary" />
                <span>{formatMeetupDate(meetup.date)}</span>
              </div>
              <div className="flex items-center gap-2">
                <Clock className="w-3.5 h-3.5 text-primary" />
                <span>
                  {formatMeetupTimeRange(meetup.start_time, meetup.end_time)}

                </span>
              </div>
              {meetup.location_name && (
                <div className="flex items-start gap-2">
                  <MapPin className="w-3.5 h-3.5 text-primary mt-0.5" />
                  <span>
                    <span className="font-medium">{meetup.location_name}</span>
                    {meetup.address && (
                      <span className="text-charcoal-muted"> · {meetup.address}</span>
                    )}
                  </span>
                </div>
              )}
              {!!context.participant_count && (
                <div className="flex items-center gap-2">
                  <Users className="w-3.5 h-3.5 text-primary" />
                  <span>{context.participant_count} Veggies going</span>
                </div>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* Group B: opt-in live location, only inside the meetup's time window. */}
      {isDb && id && meetup && context.can_read && (
        <LiveLocationPanel chatId={id} meetupId={meetup.id} enabled />
      )}

      {/* Polls (meetup scope = this chat id). Creating one posts a system line
          into the thread, which arrives through the realtime refresh. */}
      {isDb && id && context.can_read && <PollsPanel scope="meetup" scopeId={id} />}

      <div className="flex-1 min-h-0 min-w-0 page-x py-4 space-y-3 overflow-y-auto overflow-x-hidden">
        {hasMore && (
          <div className="flex justify-center">
            <button
              onClick={loadOlder}
              disabled={loadingOlder}
              className="text-xs font-semibold text-primary px-4 py-2 rounded-full bg-soft-green/50 disabled:opacity-50"
            >
              {loadingOlder ? "Loading…" : "Load earlier messages"}
            </button>
          </div>
        )}
        <div
          data-chat-content="group"
          className="space-y-3 motion-safe:animate-chat-content-in"
        >
          {messages.length === 0 && (
            <div className="flex flex-col items-center text-center page-x py-12">
              <p className="text-sm font-medium text-charcoal">
                Be the first to say hello 👋
              </p>
            </div>
          )}
          {messages.map((m) => {
          if (m.type === "system") {
            return (
              <div
                key={m.id}
                className="text-center text-[11px] text-charcoal-muted py-1"
              >
                {m.body}
              </div>
            );
          }
          if (m.is_suppressed) {
            return (
              <div
                key={m.id}
                className="flex items-center justify-center gap-1.5 text-[11px] text-charcoal-muted py-1"
              >
                <EyeOff className="w-3 h-3" />
                <span>Message hidden</span>
              </div>
            );
          }
          const isMe = m.is_mine || (!!profile?.id && m.sender_id === profile.id);
          const deleted = isDeletedChatMessage(m);
          if (deleted) {
            return (
              <div
                key={m.id}
                className={`flex ${isMe ? "justify-end" : "justify-start"}`}
              >
                <div className="max-w-[75%] rounded-card border border-dashed border-border px-3.5 py-2 text-sm italic text-charcoal-muted">
                  {MESSAGE_DELETED_LABEL}
                </div>
              </div>
            );
          }
          if (isMe && editingId === m.id) {
            const trimmed = editDraft.trim();
            const tooLong = trimmed.length > CHAT_MESSAGE_MAX;
            return (
              <div key={m.id} className="flex justify-end">
                <div className="w-full max-w-[85%] rounded-card border border-primary/40 bg-background p-2">
                  <Textarea
                    autoFocus
                    aria-label="Edit message"
                    value={editDraft}
                    onChange={(e) => setEditDraft(e.target.value)}
                    rows={2}
                    className="min-h-[52px] max-h-40 resize-none text-sm"
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        e.preventDefault();
                        cancelEdit();
                      }
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        if (trimmed && !tooLong) saveEdit();
                      }
                    }}
                  />
                  {tooLong && (
                    <p className="mt-1 text-[11px] text-destructive">
                      Messages must be under {CHAT_MESSAGE_MAX} characters.
                    </p>
                  )}
                  {!trimmed && (
                    <p className="mt-1 text-[11px] text-charcoal-muted">
                      A message can't be empty. Use Delete message instead.
                    </p>
                  )}
                  <div className="mt-2 flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={cancelEdit}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={!trimmed || tooLong || savingEdit}
                      onClick={saveEdit}
                    >
                      {savingEdit ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        "Save"
                      )}
                    </Button>
                  </div>
                </div>
              </div>
            );
          }
          return (
            <div
              key={m.id}
              data-message-row={m.id}
              data-message-owner={isMe ? "self" : "other"}
              className={`flex min-w-0 max-w-full items-end gap-2 ${messageRowAlignment(isMe)}`}
            >
              {!isMe && m.sender_name && (
                <button
                  type="button"
                  onClick={() => m.sender_id && setPeekProfileId(m.sender_id)}
                  aria-label={`View ${m.sender_name}'s profile`}
                  className="shrink-0 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                >
                  <UserAvatar
                    name={m.sender_name}
                    src={m.sender_avatar_url ?? undefined}
                    size="sm"
                  />
                </button>
              )}
              <div
                className={`min-w-0 max-w-[75%] flex flex-col ${
                  isMe ? "items-end" : "items-start"
                }`}
              >
                <div
                  className={`w-fit min-w-0 max-w-full rounded-card px-3.5 py-2 text-sm leading-snug whitespace-pre-wrap break-words [overflow-wrap:anywhere] ${
                    isMe
                      ? "bg-primary text-primary-foreground"
                      : "bg-card text-charcoal border border-border/60"
                  }`}
                >
                  {!isMe && m.sender_name && (
                    <button
                      type="button"
                      onClick={() => m.sender_id && setPeekProfileId(m.sender_id)}
                      className="block text-[11px] font-semibold mb-0.5 text-primary text-left hover:underline focus:outline-none focus-visible:underline"
                    >
                      {m.sender_name}
                    </button>
                  )}
                  {m.body}
                  {m.edited_at && (
                    <span
                      className={`ml-1.5 align-baseline text-[10px] ${
                        isMe ? "text-primary-foreground" : "text-charcoal-muted"
                      }`}

                    >
                      (Edited)
                    </span>
                  )}
                </div>
                {/* WO-137: aggregate reaction pills (never on tombstones). */}
                <ReactionPills
                  reactions={m.reactions ?? []}
                  align={isMe ? "end" : "start"}
                  messageLabel={reactionMessageLabel(m, isMe)}
                  interactive={canPost}
                  onToggle={(emoji) => toggleReaction(m, emoji)}
                />

              </div>
              {canPost && (
                <AddReactionButton
                  messageLabel={reactionMessageLabel(m, isMe)}
                  selected={(m.reactions ?? []).filter((r) => r.mine).map((r) => r.emoji)}
                  onSelect={(emoji) => toggleReaction(m, emoji)}
                />
              )}

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    data-msg-menu={m.id}
                    aria-label={`Message options for ${reactionMessageLabel(m, isMe)}`}
                    className="w-9 h-9 rounded-full flex items-center justify-center text-charcoal-muted hover:bg-muted"
                  >
                    <MoreVertical className="w-4 h-4" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align={isMe ? "end" : "start"}>
                  <DropdownMenuItem
                    disabled={!canPost}
                    onClick={() => startReply(m)}
                  >
                    <Reply className="w-4 h-4" />
                    Reply
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      forwardTriggerIdRef.current = m.id;
                      loadForwardOptions(m);
                    }}
                  >
                    <Forward className="w-4 h-4" />
                    Forward
                  </DropdownMenuItem>
                  {isMe && (
                    <DropdownMenuItem onClick={() => startEdit(m)}>
                      <Pencil className="w-4 h-4" />
                      Edit
                    </DropdownMenuItem>
                  )}
                  {isMe && (
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onClick={() => {
                        deleteTriggerIdRef.current = m.id;
                        setDeleteTarget(m);
                      }}
                    >
                      <Trash2 className="w-4 h-4" />
                      Delete message
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
          })}
        </div>
        {/* WO-141: keep the status announcement accessible without allowing
            its static position after the message list to enlarge the page. */}
        <p
          role="status"
          aria-live="polite"
          data-chat-status="group"
          className="sr-only left-0 top-0"
        >
          {mutationStatus}
        </p>

        <div ref={bottomRef} />
      </div>

      {canPost ? (
        <form
          onSubmit={handleSend}
          className="safe-bottom border-t border-border/60 p-3 bg-background"
        >
          {replyTarget && (
            <div className="mb-2 flex items-center gap-2 rounded-xl border-l-4 border-primary bg-muted/70 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-primary">
                  Replying to {replyDisplayAuthor}
                </p>
                <p className="truncate text-xs text-charcoal-muted">
                  {replyTarget.body}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setReplyTarget(null);
                  requestAnimationFrame(() => composerRef.current?.focus());
                }}
                aria-label="Cancel reply"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-charcoal-muted hover:bg-background"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
          <div className="flex items-center gap-2">
            <input
              ref={composerRef}
              aria-label="Message"
              data-chat-composer="group"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={replyDraftMax}
              placeholder="Introduce yourself or ask a meetup question..."
              className="flex-1 h-11 rounded-full bg-muted px-4 text-sm outline-none placeholder:text-charcoal-muted focus:ring-2 focus:ring-primary/30"
            />
            <button
              type="submit"
              disabled={!draft.trim() || sending || replyDraftTooLong}
              aria-label="Send"
              className="w-11 h-11 rounded-full bg-primary text-primary-foreground flex items-center justify-center disabled:opacity-40 transition-opacity"
            >
              <Send className="w-5 h-5" />
            </button>
          </div>
          {replyDraftTooLong && (
            <p className="mt-1 text-xs text-destructive">
              Shorten your message to leave room for the reply quote.
            </p>
          )}
        </form>
      ) : (
        <div className="safe-bottom border-t border-border/60 p-4 bg-background">
          <p className="text-xs text-charcoal-muted text-center">
            {blockedCopy ?? "This chat is read-only."}
          </p>
        </div>
      )}

      {/* WO-136: deletion removes the message for everyone in the group. */}
      <Dialog
        open={!!deleteTarget}
        onOpenChange={(o) => {
          if (!o && !deleting) setDeleteTarget(null);
        }}
      >
        <DialogContent
          className="max-w-sm"
          onCloseAutoFocus={(e) => {
            // DEF-136A-02: restore focus to the originating message menu.
            const id = deleteTriggerIdRef.current;
            const trigger = id
              ? document.querySelector<HTMLElement>(`[data-msg-menu="${id}"]`)
              : null;
            if (trigger) {
              e.preventDefault();
              trigger.focus();
              return;
            }
            // DEF-136A-03: deleted message removes its trigger; land focus on
            // the composer rather than <body>.
            const composer = document.querySelector<HTMLElement>(
              '[data-chat-composer="group"]',
            );
            if (composer) {
              e.preventDefault();
              composer.focus();
            }
          }}

        >
          <DialogHeader>
            <DialogTitle>Delete this message?</DialogTitle>
            <DialogDescription>
              It will be removed for everyone in this Meetup chat and replaced
              with “{MESSAGE_DELETED_LABEL}”. This can't be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setDeleteTarget(null)}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={confirmDelete}
              disabled={deleting}
            >
              {deleting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                "Delete message"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!forwardTarget}
        onOpenChange={(open) => {
          if (!open && !forwardingConversationId) closeForward();
        }}
      >
        <DialogContent
          className="max-w-sm"
          onCloseAutoFocus={(e) => {
            const id = forwardTriggerIdRef.current;
            const trigger = id
              ? document.querySelector<HTMLElement>(`[data-msg-menu="${id}"]`)
              : null;
            if (trigger) {
              e.preventDefault();
              trigger.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Forward message</DialogTitle>
            <DialogDescription>
              Choose an existing direct chat. The message will be sent as soon
              as you select a person.
            </DialogDescription>
          </DialogHeader>

          {loadingForwardOptions ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-charcoal-muted">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading conversations…
            </div>
          ) : forwardError ? (
            <div className="rounded-card bg-muted p-4 text-center">
              <p className="text-sm text-charcoal-muted">{forwardError}</p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="mt-2"
                onClick={() => forwardTarget && loadForwardOptions(forwardTarget)}
              >
                Try again
              </Button>
            </div>
          ) : forwardOptions.length === 0 ? (
            <p className="rounded-card bg-muted p-4 text-center text-sm text-charcoal-muted">
              You don't have an existing direct conversation to forward this
              message to yet.
            </p>
          ) : (
            <div className="max-h-72 space-y-1 overflow-y-auto">
              {forwardOptions.map((destination) => {
                const isForwarding =
                  forwardingConversationId === destination.conversationId;
                return (
                  <button
                    key={destination.conversationId}
                    type="button"
                    disabled={!!forwardingConversationId}
                    onClick={() => forwardToConversation(destination)}
                    className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-muted disabled:opacity-50"
                  >
                    <UserAvatar
                      name={destination.other.displayName}
                      src={destination.other.avatarUrl}
                      seed={destination.other.profileId}
                      size="md"
                    />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-charcoal">
                      {destination.other.displayName}
                    </span>
                    {isForwarding && (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={closeForward}
              disabled={!!forwardingConversationId}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ProfilePeekSheet profileId={peekProfileId} onClose={() => setPeekProfileId(null)} />
    </div>

  );
}

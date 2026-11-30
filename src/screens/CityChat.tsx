import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { EyeOff, Loader2, MoreVertical, Plane, Send, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { AppHeader, BackButton, UserAvatar } from "@/components/app";
import { ProfilePeekSheet } from "@/components/profile/ProfilePeekSheet";
import { PollsPanel } from "@/components/chat/PollsPanel";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useRealtimeEpoch } from "@/hooks/useRealtimeEpoch";
import { useSendToken } from "@/hooks/useSendToken";
import { isUuid } from "@/lib/backend";
import {
  deleteCityChatMessage,
  fetchCityChatContext,
  fetchCityChatThread,
  sendCityChatMessage,
  type CityChatContext,
} from "@/lib/cityChat";
import { memberSafeMessage } from "@/lib/errors";
import { CHAT_MESSAGE_MAX, isDeletedChatMessage, type ChatMessage } from "@/lib/meetupChat";
import { MESSAGE_DELETED_LABEL } from "@/lib/directMessages";
import { messageRowAlignment } from "@/lib/chatMessageLayout";
import { useUnsavedWork } from "@/lib/unsavedWork";
import { flagEmoji } from "@/lib/countries";

/**
 * City group chat — "Da Nang Veggies". One open room per city for everyone
 * living there or visiting (NomadTable's city chat). Reading is open to every
 * member; posting needs the city as Home City or a trip there, which the
 * server enforces. Polls sit above the thread.
 *
 * Route: /city/:id/chat
 */
export default function CityChat() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const qc = useQueryClient();
  const valid = !!id && isUuid(id);

  const contextQuery = useQuery<CityChatContext>({
    queryKey: ["city-chat-context", id, profile?.id],
    enabled: valid && !!profile?.id,
    queryFn: () => fetchCityChatContext(id!),
    staleTime: 60_000,
  });
  const threadQuery = useQuery({
    queryKey: ["city-chat-thread", id, profile?.id],
    enabled: valid && !!profile?.id,
    queryFn: () => fetchCityChatThread(id!),
    staleTime: 30_000,
    refetchOnMount: "always",
  });

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [peekProfileId, setPeekProfileId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLInputElement | null>(null);
  const sendToken = useSendToken();
  useUnsavedWork("city-chat", "composer", draft.trim().length > 0);

  const mergeMessages = useCallback((incoming: ChatMessage[]) => {
    setMessages((prev) => {
      const map = new Map(prev.map((m) => [m.id, m]));
      for (const m of incoming) map.set(m.id, m);
      return [...map.values()].sort((a, b) =>
        a.created_at === b.created_at ? a.id.localeCompare(b.id) : a.created_at.localeCompare(b.created_at),
      );
    });
  }, []);

  useEffect(() => {
    if (!threadQuery.data) return;
    mergeMessages(threadQuery.data.messages);
    setHasMore(threadQuery.data.has_more);
  }, [threadQuery.data, mergeMessages]);

  // Scroll to the newest message when the thread (re)loads or I send.
  const lastId = messages[messages.length - 1]?.id;
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [lastId]);

  // Realtime: any insert/update for this city → re-read the latest page
  // through the RPC so block suppression stays server-side.
  const realtimeEpoch = useRealtimeEpoch();
  useEffect(() => {
    if (!valid || !id || !profile?.id) return;
    const refresh = () => {
      fetchCityChatThread(id).then((page) => mergeMessages(page.messages)).catch(() => undefined);
    };
    const channel = supabase
      .channel(`city-chat:${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "city_chat_messages", filter: `city_id=eq.${id}` }, refresh)
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [valid, id, profile?.id, mergeMessages, realtimeEpoch]);

  const context = contextQuery.data;
  const city = context?.city ?? null;
  const canPost = !!context?.can_post;

  const loadOlder = async () => {
    if (!id || messages.length === 0 || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const first = messages[0];
      const page = await fetchCityChatThread(id, { createdAt: first.created_at, id: first.id });
      mergeMessages(page.messages);
      setHasMore(page.has_more);
    } catch {
      /* keep current view */
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = draft.trim();
    if (!id || !body || sending) return;
    if (body.length > CHAT_MESSAGE_MAX) {
      toast.error(`Messages must be under ${CHAT_MESSAGE_MAX} characters`);
      return;
    }
    setSending(true);
    try {
      const sent = await sendCityChatMessage(id, body, sendToken.tokenFor(body));
      mergeMessages([{ ...sent, sender_name: profile?.display_name ?? null, sender_avatar_url: profile?.avatar_url ?? null }]);
      setDraft("");
      sendToken.clear();
      qc.invalidateQueries({ queryKey: ["city-rooms"] });
      requestAnimationFrame(() => composerRef.current?.focus());
    } catch (err) {
      toast.error(memberSafeMessage(err));
    } finally {
      setSending(false);
    }
  };

  const handleDelete = async (m: ChatMessage) => {
    try {
      const row = await deleteCityChatMessage(m.id);
      mergeMessages([row]);
    } catch (err) {
      toast.error(memberSafeMessage(err));
    }
  };

  if (!valid || (contextQuery.data && !contextQuery.data.can_read) || contextQuery.isError) {
    return (
      <div className="flex flex-col min-h-dvh">
        <AppHeader title="City chat" left={<BackButton fallback="/chats" />} />
        <div className="flex-1 flex flex-col items-center justify-center px-8 text-center gap-3">
          <p className="text-charcoal font-medium">This city chat isn't available.</p>
          <button onClick={() => navigate("/chats")} className="text-sm font-semibold text-primary px-4 py-2 rounded-full bg-soft-green/50">
            Back to Chats
          </button>
        </div>
      </div>
    );
  }

  const loading = contextQuery.isPending || (threadQuery.isPending && messages.length === 0);

  return (
    <div className="app-viewport flex flex-col bg-muted/20" data-testid="city-chat">
      <AppHeader
        title={city ? `${city.name} Veggies` : "City chat"}
        subtitle={
          city && context?.present_count
            ? `${flagEmoji(city.country_code)} ${context.present_count} ${context.present_count === 1 ? "veggie" : "veggies"} here today`
            : undefined
        }
        left={<BackButton fallback="/chats" />}
        right={
          city ? (
            <button
              type="button"
              onClick={() => navigate("/veggies")}
              aria-label="See who's here"
              className="w-9 h-9 rounded-full flex items-center justify-center text-charcoal hover:bg-muted"
            >
              <Users className="w-5 h-5" />
            </button>
          ) : undefined
        }
      />

      {valid && id && !loading && <PollsPanel scope="city" scopeId={id} />}

      <div className="flex-1 min-h-0 min-w-0 page-x py-4 space-y-3 overflow-y-auto overflow-x-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-12 text-sm text-charcoal-muted" role="status">
            <Loader2 className="w-5 h-5 animate-spin mr-2" aria-hidden />
            Loading chat…
          </div>
        ) : (
          <>
            {hasMore && (
              <div className="flex justify-center">
                <button onClick={loadOlder} disabled={loadingOlder} className="text-xs font-semibold text-primary px-4 py-2 rounded-full bg-soft-green/50 disabled:opacity-50">
                  {loadingOlder ? "Loading…" : "Load earlier messages"}
                </button>
              </div>
            )}
            {messages.length === 0 && (
              <div className="flex flex-col items-center text-center page-x py-12">
                <p className="text-sm font-medium text-charcoal">Be the first to say hello 👋</p>
                <p className="mt-1 text-xs text-charcoal-muted">Ask where to eat tonight, or who's up for a walk.</p>
              </div>
            )}
            {messages.map((m) => {
              if (m.type === "system") {
                return (
                  <div key={m.id} className="text-center text-[11px] text-charcoal-muted py-1">
                    {m.body}
                  </div>
                );
              }
              if (m.is_suppressed) {
                return (
                  <div key={m.id} className="flex items-center justify-center gap-1.5 text-[11px] text-charcoal-muted py-1">
                    <EyeOff className="w-3 h-3" />
                    <span>Message hidden</span>
                  </div>
                );
              }
              const isMe = m.is_mine || (!!profile?.id && m.sender_id === profile.id);
              if (isDeletedChatMessage(m)) {
                return (
                  <div key={m.id} className={`flex ${messageRowAlignment(isMe)}`}>
                    <div className="max-w-[75%] rounded-card border border-dashed border-border px-3.5 py-2 text-sm italic text-charcoal-muted">
                      {MESSAGE_DELETED_LABEL}
                    </div>
                  </div>
                );
              }
              return (
                <div key={m.id} data-message-row={m.id} className={`flex min-w-0 max-w-full items-end gap-2 ${messageRowAlignment(isMe)}`}>
                  {!isMe && m.sender_name && (
                    <button
                      type="button"
                      onClick={() => m.sender_id && setPeekProfileId(m.sender_id)}
                      aria-label={`View ${m.sender_name}'s profile`}
                      className="shrink-0 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                    >
                      <UserAvatar name={m.sender_name} src={m.sender_avatar_url ?? undefined} size="sm" />
                    </button>
                  )}
                  <div className={`min-w-0 max-w-[75%] flex flex-col ${isMe ? "items-end" : "items-start"}`}>
                    <div
                      className={`w-fit min-w-0 max-w-full rounded-card px-3.5 py-2 text-sm leading-snug whitespace-pre-wrap break-words [overflow-wrap:anywhere] ${
                        isMe ? "bg-primary text-primary-foreground" : "bg-card text-charcoal border border-border/60"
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
                    </div>
                  </div>
                  {isMe && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button aria-label="Message options" className="w-9 h-9 rounded-full flex items-center justify-center text-charcoal-muted hover:bg-muted">
                          <MoreVertical className="w-4 h-4" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => void handleDelete(m)}>
                          <Trash2 className="w-4 h-4" />
                          Delete message
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              );
            })}
          </>
        )}
        <div ref={bottomRef} />
      </div>

      {canPost ? (
        <form onSubmit={handleSend} className="safe-bottom border-t border-border/60 p-3 bg-background">
          <div className="flex items-center gap-2">
            <input
              ref={composerRef}
              aria-label="Message"
              data-chat-composer="city"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={CHAT_MESSAGE_MAX}
              placeholder={city ? `Message ${city.name} Veggies…` : "Message…"}
              className="flex-1 h-11 rounded-full bg-muted px-4 text-sm outline-none placeholder:text-charcoal-muted focus:ring-2 focus:ring-primary/30"
            />
            <button
              type="submit"
              disabled={!draft.trim() || sending}
              aria-label="Send"
              className="w-11 h-11 rounded-full bg-primary text-primary-foreground flex items-center justify-center disabled:opacity-40 transition-opacity"
            >
              <Send className="w-5 h-5" />
            </button>
          </div>
        </form>
      ) : context && city ? (
        <div className="safe-bottom border-t border-border/60 p-4 bg-background flex items-center gap-3">
          <p className="flex-1 text-xs text-charcoal-muted">Add a trip to {city.name} (or make it your Home City) to join the conversation.</p>
          <button
            type="button"
            onClick={() => navigate(`/you/trips?add=${city.id}`)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary px-3 py-2 rounded-full bg-soft-green/60"
          >
            <Plane className="w-3.5 h-3.5" aria-hidden />
            Add trip
          </button>
        </div>
      ) : null}

      <ProfilePeekSheet profileId={peekProfileId} onClose={() => setPeekProfileId(null)} />
    </div>
  );
}

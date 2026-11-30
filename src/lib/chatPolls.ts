import { supabase } from "@/integrations/supabase/client";

/**
 * Polls in group chats — migration 20261129140000_chat_polls.sql.
 * scope "meetup" + chats.id, or scope "city" + cities.id.
 */
export type PollScope = "meetup" | "city";

export interface PollOption {
  label: string;
  votes: number;
}

export interface ChatPoll {
  id: string;
  scope: PollScope;
  scope_id: string;
  question: string;
  options: PollOption[];
  total_votes: number;
  /** Index into options, or null when I haven't voted. */
  my_vote: number | null;
  created_by: { id: string | null; display_name: string | null; avatar_url: string | null };
  is_mine: boolean;
  can_close: boolean;
  closed_at: string | null;
  created_at: string;
}

export interface ChatPolls {
  can_post: boolean;
  polls: ChatPoll[];
}

export const POLL_QUESTION_MAX = 140;
export const POLL_OPTION_MAX = 60;
export const POLL_MAX_OPTIONS = 6;

export const pollsKey = (scope: PollScope, scopeId: string) => ["chat-polls", scope, scopeId] as const;

type RpcFn = <T>(name: string, args?: Record<string, unknown>) => Promise<{ data: T | null; error: { message: string } | null }>;
const rpc: RpcFn = <T,>(name: string, args?: Record<string, unknown>) =>
  (supabase.rpc as unknown as (n: string, a?: Record<string, unknown>) => Promise<{ data: T | null; error: { message: string } | null }>).call(supabase, name, args);

export async function fetchChatPolls(scope: PollScope, scopeId: string): Promise<ChatPolls> {
  const { data, error } = await rpc<ChatPolls>("get_chat_polls", { _scope: scope, _scope_id: scopeId });
  if (error) throw new Error(error.message);
  return { can_post: data?.can_post === true, polls: Array.isArray(data?.polls) ? data!.polls : [] };
}

export async function createChatPoll(scope: PollScope, scopeId: string, question: string, options: string[]): Promise<ChatPoll> {
  const { data, error } = await rpc<ChatPoll>("create_chat_poll", {
    _scope: scope,
    _scope_id: scopeId,
    _question: question,
    _options: options,
  });
  if (error) throw new Error(error.message);
  return data as ChatPoll;
}

/** `null` takes my vote back. */
export async function voteChatPoll(pollId: string, optionIndex: number | null): Promise<ChatPoll> {
  const { data, error } = await rpc<ChatPoll>("vote_chat_poll", { _poll_id: pollId, _option_index: optionIndex });
  if (error) throw new Error(error.message);
  return data as ChatPoll;
}

export async function closeChatPoll(pollId: string): Promise<ChatPoll> {
  const { data, error } = await rpc<ChatPoll>("close_chat_poll", { _poll_id: pollId });
  if (error) throw new Error(error.message);
  return data as ChatPoll;
}

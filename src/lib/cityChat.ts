import { supabase } from "@/integrations/supabase/client";
import type { ChatMessage, ChatThreadPage } from "@/lib/meetupChat";

/**
 * City group chat ("Da Nang Veggies") — migration 20261129130000_city_chat.sql.
 * Same message shape as meetup chat (`chat_id` carries the city id). Anyone
 * signed in can read; posting needs the city as Home City or a current/soon
 * trip there. All rules live server-side.
 */
export interface CityChatContext {
  can_read: boolean;
  can_post: boolean;
  post_block_reason?: "not_here" | null;
  city: { id: string; name: string; country_code: string; timezone: string } | null;
  /** Veggies in the city today (including me). */
  present_count?: number;
}

export interface CityRoom {
  city_id: string;
  city_name: string;
  country_code: string;
  why: "home" | "trip";
  present_count: number;
  last_message_at: string | null;
  last_message_body: string | null;
  last_message_is_deleted: boolean;
  last_sender_id: string | null;
  last_sender_name: string | null;
}

export const CITY_CHAT_PAGE_SIZE = 40;

type RpcFn = <T>(name: string, args?: Record<string, unknown>) => Promise<{ data: T | null; error: { message: string } | null }>;
const rpc: RpcFn = <T,>(name: string, args?: Record<string, unknown>) =>
  (supabase.rpc as unknown as (n: string, a?: Record<string, unknown>) => Promise<{ data: T | null; error: { message: string } | null }>).call(supabase, name, args);

export async function fetchCityChatContext(cityId: string): Promise<CityChatContext> {
  const { data, error } = await rpc<CityChatContext>("get_city_chat_context", { _city_id: cityId });
  if (error) throw new Error(error.message);
  return data ?? { can_read: false, can_post: false, city: null };
}

export async function fetchCityChatThread(
  cityId: string,
  before?: { createdAt: string; id: string } | null,
): Promise<ChatThreadPage> {
  const { data, error } = await rpc<ChatThreadPage>("get_city_chat_thread", {
    _city_id: cityId,
    _before_created_at: before?.createdAt ?? null,
    _before_id: before?.id ?? null,
    _limit: CITY_CHAT_PAGE_SIZE,
  });
  if (error) throw new Error(error.message);
  return { messages: data?.messages ?? [], has_more: !!data?.has_more };
}

export async function sendCityChatMessage(cityId: string, body: string, clientToken?: string | null): Promise<ChatMessage> {
  const { data, error } = await rpc<ChatMessage>("send_city_chat_message", {
    _city_id: cityId,
    _body: body,
    _client_token: clientToken ?? null,
  });
  if (error) throw new Error(error.message);
  return data as ChatMessage;
}

export async function deleteCityChatMessage(messageId: string): Promise<ChatMessage> {
  const { data, error } = await rpc<ChatMessage>("delete_city_chat_message", { _message_id: messageId });
  if (error) throw new Error(error.message);
  return data as ChatMessage;
}

export async function fetchMyCityChats(): Promise<CityRoom[]> {
  const { data, error } = await rpc<CityRoom[]>("get_my_city_chats");
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? data : [];
}

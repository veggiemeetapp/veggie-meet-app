import { supabase } from "@/integrations/supabase/client";

/**
 * Thumbs up / down after a meetup (migration 20261129110000_meetup_kudos.sql).
 * Private votes; only a member's 👍 total ever shows, on their profile.
 */
export type Kudos = "up" | "down";

export interface KudosCandidate {
  id: string;
  display_name: string;
  avatar_url: string | null;
  is_host: boolean;
  my_kudos: Kudos | null;
}

export interface KudosCandidates {
  eligible: boolean;
  people: KudosCandidate[];
}

export const kudosKey = (meetupId: string) => ["meetup-kudos", meetupId] as const;

export interface ProfileKudos {
  available: boolean;
  thumbs_up: number;
}

type RpcFn = <T>(name: string, args?: Record<string, unknown>) => Promise<{ data: T | null; error: { message: string } | null }>;
const rpc: RpcFn = <T,>(name: string, args?: Record<string, unknown>) =>
  (supabase.rpc as unknown as (n: string, a?: Record<string, unknown>) => Promise<{ data: T | null; error: { message: string } | null }>).call(supabase, name, args);

export async function fetchKudosCandidates(meetupId: string): Promise<KudosCandidates> {
  const { data, error } = await rpc<KudosCandidates>("get_meetup_kudos_candidates", { _meetup_id: meetupId });
  if (error) throw new Error(error.message);
  return { eligible: data?.eligible === true, people: Array.isArray(data?.people) ? data!.people : [] };
}

/** `null` withdraws my vote. */
export async function giveKudos(meetupId: string, toProfileId: string, kudos: Kudos | null): Promise<Kudos | null> {
  const { data, error } = await rpc<{ my_kudos: Kudos | null }>("give_meetup_kudos", {
    _meetup_id: meetupId,
    _to_profile_id: toProfileId,
    _up: kudos === null ? null : kudos === "up",
  });
  if (error) throw new Error(error.message);
  return data?.my_kudos ?? null;
}

export async function fetchProfileKudos(profileId: string): Promise<ProfileKudos> {
  const { data, error } = await rpc<ProfileKudos>("get_profile_kudos", { _profile_id: profileId });
  if (error) throw new Error(error.message);
  return { available: data?.available === true, thumbs_up: Math.max(0, Number(data?.thumbs_up ?? 0) || 0) };
}

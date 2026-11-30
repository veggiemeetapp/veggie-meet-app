import { supabase } from "@/integrations/supabase/client";

/** "n Veggies viewed your profile this week" — counts only, never who. */
export interface ProfileViews {
  week: number;
  total: number;
}

type RpcFn = <T>(name: string, args?: Record<string, unknown>) => Promise<{ data: T | null; error: { message: string } | null }>;
const rpc: RpcFn = <T,>(name: string, args?: Record<string, unknown>) =>
  (supabase.rpc as unknown as (n: string, a?: Record<string, unknown>) => Promise<{ data: T | null; error: { message: string } | null }>).call(supabase, name, args);

/** Fire-and-forget; the server ignores self views, blocks and repeats within an hour. */
export async function recordProfileView(profileId: string): Promise<void> {
  try {
    await rpc<null>("record_profile_view", { _profile_id: profileId });
  } catch {
    /* never block the profile on telemetry */
  }
}

export async function fetchMyProfileViews(): Promise<ProfileViews> {
  const { data, error } = await rpc<ProfileViews>("get_my_profile_views");
  if (error) throw new Error(error.message);
  return { week: Math.max(0, Number(data?.week ?? 0) || 0), total: Math.max(0, Number(data?.total ?? 0) || 0) };
}

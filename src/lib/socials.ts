import { supabase } from "@/integrations/supabase/client";

/** Optional Instagram / TikTok handles on a profile (20261129160000). */
export interface SocialHandles {
  instagram_handle: string | null;
  tiktok_handle: string | null;
}

const HANDLE_RE = /^[A-Za-z0-9._]{1,30}$/;

/** Accepts "@name", "name" or a profile URL; returns the bare handle or null. */
export function cleanSocialHandle(raw: string): string | null {
  const h = raw
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?(instagram\.com|tiktok\.com)\/@?/i, "")
    .replace(/^@/, "")
    .replace(/[/?#].*$/, "");
  return h && HANDLE_RE.test(h) ? h : null;
}

export const instagramUrl = (h: string) => `https://www.instagram.com/${encodeURIComponent(h)}/`;
export const tiktokUrl = (h: string) => `https://www.tiktok.com/@${encodeURIComponent(h)}`;

/** Handles of any member (public profile columns). */
export async function fetchSocialHandles(profileId: string): Promise<SocialHandles> {
  const { data, error } = await supabase
    .from("profiles")
    .select("instagram_handle, tiktok_handle" as "id")
    .eq("id", profileId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const row = (data ?? {}) as unknown as Partial<SocialHandles>;
  return { instagram_handle: row.instagram_handle ?? null, tiktok_handle: row.tiktok_handle ?? null };
}

export async function setMySocialHandles(instagram: string | null, tiktok: string | null): Promise<SocialHandles> {
  const { data, error } = await (supabase.rpc as unknown as (n: string, a: Record<string, unknown>) => Promise<{ data: SocialHandles | null; error: { message: string } | null }>).call(
    supabase,
    "set_my_social_handles",
    { _instagram: instagram, _tiktok: tiktok },
  );
  if (error) throw new Error(error.message);
  return { instagram_handle: data?.instagram_handle ?? null, tiktok_handle: data?.tiktok_handle ?? null };
}

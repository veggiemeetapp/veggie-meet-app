import { useQuery } from "@tanstack/react-query";
import { fetchProfileKudos } from "@/lib/kudos";
import { mockDelay } from "@/lib/collectionMock";
import { useTestMode } from "@/lib/testMode";

export const KUDOS_KEYS = {
  of: (profileId: string) => ["profile-kudos", profileId] as const,
};

/** 👍 total a member has received after meetups. */
export function useProfileKudos(profileId: string | null | undefined) {
  const test = useTestMode();
  return useQuery({
    queryKey: [...KUDOS_KEYS.of(profileId ?? ""), test ? "test" : "live"],
    enabled: !!profileId,
    staleTime: 60_000,
    queryFn: () => (test ? mockDelay({ available: true, thumbs_up: 12 }) : fetchProfileKudos(profileId!)),
  });
}

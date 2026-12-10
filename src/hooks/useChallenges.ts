import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  challengeKeys,
  checkInToChallenge,
  deleteChallengeCheckIn,
  fetchChallenge,
  fetchChallengeBadges,
  fetchChallengeCheckIn,
  fetchChallengeFeed,
  fetchChallenges,
  fetchLeaderboard,
  joinChallenge,
  leaveChallenge,
  reportChallengeCheckIn,
  toggleChallengeReaction,
  type ChallengeDetail,
  type CheckInInput,
} from "@/lib/challenges";

export function useChallengeList(cityId: string | null) {
  return useQuery({
    queryKey: challengeKeys.list(cityId),
    enabled: !!cityId,
    queryFn: () => fetchChallenges(cityId as string),
    staleTime: 30_000,
  });
}

export function useChallenge(id: string | undefined) {
  return useQuery({
    queryKey: challengeKeys.detail(id ?? ""),
    enabled: !!id,
    queryFn: () => fetchChallenge(id as string),
    staleTime: 15_000,
  });
}

export function useChallengeFeed(id: string | undefined) {
  return useInfiniteQuery({
    queryKey: challengeKeys.feed(id ?? ""),
    enabled: !!id,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => fetchChallengeFeed(id as string, pageParam),
    getNextPageParam: (last) => (last.has_more && last.items.length ? last.items[last.items.length - 1].created_at : undefined),
    staleTime: 15_000,
  });
}

export function useChallengeCheckIn(checkinId: string | null) {
  return useQuery({
    queryKey: challengeKeys.checkin(checkinId ?? ""),
    enabled: !!checkinId,
    queryFn: () => fetchChallengeCheckIn(checkinId as string),
    staleTime: 60_000,
  });
}

export function useLeaderboard(cityId: string | null, period: "month" | "all") {
  return useQuery({
    queryKey: challengeKeys.leaderboard(cityId, period),
    enabled: !!cityId,
    queryFn: () => fetchLeaderboard(cityId as string, period),
    staleTime: 30_000,
  });
}

export function useChallengeBadges(profileId: string | undefined) {
  return useQuery({
    queryKey: challengeKeys.badges(profileId ?? ""),
    enabled: !!profileId,
    queryFn: () => fetchChallengeBadges(profileId as string),
    staleTime: 60_000,
  });
}

/** Everything that changes after a check-in, join or leave. */
function useInvalidateChallenges() {
  const qc = useQueryClient();
  return (detail?: ChallengeDetail) => {
    if (detail?.id) qc.setQueryData(challengeKeys.detail(detail.id), detail);
    qc.invalidateQueries({ queryKey: ["challenges"] });
    qc.invalidateQueries({ queryKey: ["collection"] });
    qc.invalidateQueries({ queryKey: ["me-impact-overview"] });
    qc.invalidateQueries({ queryKey: ["impact-overview"] });
  };
}

export function useJoinChallenge() {
  const done = useInvalidateChallenges();
  return useMutation({ mutationFn: (id: string) => joinChallenge(id), onSuccess: done });
}

export function useLeaveChallenge() {
  const done = useInvalidateChallenges();
  return useMutation({ mutationFn: (id: string) => leaveChallenge(id), onSuccess: done });
}

export function useCheckInToChallenge() {
  const done = useInvalidateChallenges();
  return useMutation({
    mutationFn: (input: CheckInInput) => checkInToChallenge(input),
    onSuccess: (r) => {
      if (r.ok) done(r.challenge);
    },
  });
}

export function useDeleteChallengeCheckIn() {
  const done = useInvalidateChallenges();
  return useMutation({ mutationFn: (id: string) => deleteChallengeCheckIn(id), onSuccess: done });
}

export function useToggleReaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => toggleChallengeReaction(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["challenges", "feed"] });
      qc.invalidateQueries({ queryKey: ["challenges", "checkin"] });
      qc.invalidateQueries({ queryKey: ["challenges", "detail"] });
    },
  });
}

export function useReportCheckIn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => reportChallengeCheckIn(id, reason),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["challenges"] }),
  });
}
